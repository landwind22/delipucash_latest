import crypto from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { RequestHandler } from 'express';
import prisma from '../lib/prisma.mjs';
import {
  verifyTransferMatchesRecord,
  settleRedemption,
  settleInstantWinner,
} from '../lib/disbursementSettlement.mjs';
import {
  enqueueReconciliationCheck,
  verifyInternalJobAuth,
} from '../lib/payoutQueue.ts';
import type { PayoutJobKindValue } from '../lib/payoutQueue.ts';
import {
  processFlutterwaveDisbursement,
  checkFlutterwaveDisbursementStatus,
  checkMtnCollectionStatus,
  checkAirtelCollectionStatus,
} from './paymentController.mjs';
import { publishEvent } from '../lib/eventBus.mjs';
import { createLogger } from '../lib/logger.ts';
import { jobPayloadSchema } from '../lib/validation.ts';

const log = createLogger('internal-jobs');

const BACKOFF_SECONDS = [60, 300, 900, 1800, 3600] as const;
const STALE_PENDING_MS = 5 * 60 * 1000;
const JOB_LEASE_MS = 2 * 60 * 1000;

function nextBackoffDelay(attemptCount: number): number {
  const idx = Math.min(Math.max(0, attemptCount - 1), BACKOFF_SECONDS.length - 1);
  return BACKOFF_SECONDS[idx] ?? 900;
}

function detectProvider(phone: string | null): 'MTN' | 'AIRTEL' | null {
  const digits = String(phone || '').replace(/\D/g, '');
  let local = digits;
  if (local.startsWith('256') && local.length === 12) local = '0' + local.slice(3);
  else if (local.length === 9 && /^[37]/.test(local)) local = '0' + local;
  if (!/^0(7[05678]|39)\d{7}$/.test(local)) return null;
  if (/^0(7[678]|39)/.test(local)) return 'MTN';
  if (/^07[05]/.test(local)) return 'AIRTEL';
  return null;
}

interface SettlementOutcome {
  status: 'SUCCESSFUL' | 'FAILED' | 'PENDING' | 'SKIPPED';
  reference?: string | null;
  missingTarget?: boolean;
  deadLetter?: boolean;
  errorReason?: string;
}

async function claimPayoutJobLease(kind: PayoutJobKindValue, targetId: string): Promise<
  | { claimed: true; attempts: number; maxAttempts: number }
  | { claimed: false; status: string }
> {
  const now = new Date();
  await prisma.payoutJob.upsert({
    where: { kind_targetId: { kind, targetId } },
    update: {},
    create: {
      id: crypto.randomUUID(),
      kind,
      targetId,
      status: 'QUEUED',
      attempts: 0,
      maxAttempts: 5,
      scheduledFor: now,
    },
  });

  const leaseCutoff = new Date(now.getTime() - JOB_LEASE_MS);
  const res = await prisma.payoutJob.updateMany({
    where: {
      kind,
      targetId,
      OR: [
        { status: 'QUEUED' },
        { status: 'PROCESSING', lastAttemptAt: { lt: leaseCutoff } },
      ],
    },
    data: {
      status: 'PROCESSING',
      attempts: { increment: 1 },
      lastAttemptAt: now,
    },
  });

  const current = await prisma.payoutJob.findUnique({
    where: { kind_targetId: { kind, targetId } },
    select: { status: true, attempts: true, maxAttempts: true },
  });

  if (res.count !== 1) {
    return { claimed: false, status: current?.status ?? 'PROCESSING' };
  }

  return {
    claimed: true,
    attempts: current?.attempts ?? 1,
    maxAttempts: current?.maxAttempts ?? 5,
  };
}

async function canEnqueueMoreReconciliation(kind: PayoutJobKindValue, targetId: string): Promise<boolean> {
  const job = await prisma.payoutJob.findUnique({
    where: { kind_targetId: { kind, targetId } },
    select: { attempts: true, maxAttempts: true },
  });
  if (!job) return true;
  return job.attempts < job.maxAttempts;
}

async function executeRedemptionJob(targetId: string, reconcileOnly: boolean): Promise<SettlementOutcome> {
  const redemption = await prisma.rewardRedemption.findUnique({ where: { id: targetId } });
  if (!redemption) return { status: 'SKIPPED', missingTarget: true };
  if (redemption.status !== 'PENDING') {
    return { status: 'SKIPPED', reference: redemption.transactionRef };
  }

  const provider = redemption.provider === 'MTN' || redemption.provider === 'AIRTEL'
    ? redemption.provider
    : detectProvider(redemption.phoneNumber);
  if (!provider) {
    await settleRedemption({
      redemptionId: redemption.id,
      finalStatus: 'FAILED',
      reference: redemption.transactionRef,
      errorMessage: 'Invalid or unsupported payout provider.',
    });
    return { status: 'FAILED', reference: redemption.transactionRef };
  }

  let referenceId = redemption.transactionRef;
  if (!referenceId) {
    const candidateRef = crypto.randomUUID();
    const claimedRef = await prisma.rewardRedemption.updateMany({
      where: { id: redemption.id, transactionRef: null },
      data: { transactionRef: candidateRef },
    });
    if (claimedRef.count === 1) {
      referenceId = candidateRef;
    } else {
      const refreshed = await prisma.rewardRedemption.findUnique({
        where: { id: redemption.id },
        select: { transactionRef: true },
      });
      referenceId = refreshed?.transactionRef ?? candidateRef;
    }
  }

  const existing = await checkFlutterwaveDisbursementStatus(referenceId, {
    transferId: redemption.transferId,
  });
  let transferId: string | null = existing.transferId ?? redemption.transferId ?? null;
  let finalStatus: 'SUCCESSFUL' | 'FAILED' | 'PENDING';
  let errorMessage: string | null = null;

  if (existing.state === 'SUCCESSFUL') {
    const match = verifyTransferMatchesRecord({
      verified: existing,
      expectedReference: referenceId,
      expectedAmount: redemption.cashValue,
      expectedPhone: redemption.phoneNumber,
    });
    if (!match.ok) {
      const reason = `Verification mismatch (${match.reason}) — awaiting manual review.`;
      log.error({ redemptionId: redemption.id, referenceId, reason: match.reason }, 'redemption_transfer_mismatch');
      await prisma.rewardRedemption.updateMany({
        where: { id: redemption.id, status: 'PENDING' },
        data: { lastAttemptAt: new Date(), nextRetryAt: null, errorMessage: reason },
      });
      return { status: 'PENDING', reference: referenceId, deadLetter: true, errorReason: reason };
    } else {
      finalStatus = 'SUCCESSFUL';
    }
  } else if (existing.state === 'PENDING') {
    finalStatus = 'PENDING';
    errorMessage = 'Transfer is awaiting Flutterwave webhook confirmation.';
  } else if (existing.state === 'FAILED') {
    finalStatus = 'FAILED';
    errorMessage = existing.completeMessage || 'Flutterwave transfer failed.';
  } else if (reconcileOnly) {
    finalStatus = 'PENDING';
    errorMessage = 'Transfer not yet visible at Flutterwave.';
  } else {
    const user = await prisma.appUser.findUnique({
      where: { id: redemption.userId },
      select: { firstName: true, lastName: true },
    }).catch(() => null);
    const beneficiaryName = [user?.firstName, user?.lastName]
      .filter(Boolean)
      .join(' ')
      .trim() || 'DelipuCash User';

    const paymentResult = await processFlutterwaveDisbursement({
      amount: redemption.cashValue,
      phoneNumber: redemption.phoneNumber,
      provider,
      userId: redemption.userId,
      beneficiaryName,
      reason: redemption.type === 'AIRTIME'
        ? 'DelipuCash airtime reward (via Mobile Money)'
        : 'DelipuCash reward redemption',
      referenceId,
      meta: { redemptionId: redemption.id, type: redemption.type },
    });

    if (paymentResult?.transferId) {
      transferId = String(paymentResult.transferId);
    }

    if (paymentResult?.definiteFailure) {
      finalStatus = 'FAILED';
      errorMessage = paymentResult.message || 'Flutterwave transfer rejected.';
    } else {
      finalStatus = 'PENDING';
      errorMessage = 'Transfer initiated via Flutterwave — awaiting webhook confirmation.';
    }
  }

  const nextAttemptCount = (redemption.attemptCount || 0) + 1;

  if (finalStatus === 'PENDING') {
    const delaySec = nextBackoffDelay(nextAttemptCount);
    await prisma.rewardRedemption.updateMany({
      where: { id: redemption.id, status: 'PENDING' },
      data: {
        attemptCount: { increment: 1 },
        lastAttemptAt: new Date(),
        nextRetryAt: new Date(Date.now() + delaySec * 1000),
        errorMessage,
        ...(transferId ? { transferId } : {}),
      },
    });
    if (await canEnqueueMoreReconciliation('REDEMPTION', redemption.id)) {
      await enqueueReconciliationCheck('REDEMPTION', redemption.id, delaySec);
    }
    return { status: 'PENDING', reference: referenceId };
  }

  await settleRedemption({
    redemptionId: redemption.id,
    finalStatus,
    reference: referenceId,
    transferId,
    errorMessage,
  });

  return { status: finalStatus, reference: referenceId };
}

async function executeInstantWinnerJob(targetId: string, reconcileOnly: boolean): Promise<SettlementOutcome> {
  const winner = await prisma.instantRewardWinner.findUnique({ where: { id: targetId } });
  if (!winner) return { status: 'SKIPPED', missingTarget: true };
  if (winner.paymentStatus !== 'PENDING') {
    return { status: 'SKIPPED', reference: winner.paymentReference };
  }

  const winnerUser = await prisma.appUser.findUnique({
    where: { email: winner.userEmail },
    select: { id: true, firstName: true, lastName: true },
  }).catch(() => null);
  const logUserId = winnerUser?.id;

  const provider = winner.paymentProvider === 'MTN' || winner.paymentProvider === 'AIRTEL'
    ? winner.paymentProvider
    : detectProvider(winner.phoneNumber);
  if (!provider || !winner.phoneNumber) {
    await settleInstantWinner({
      winnerId: winner.id,
      finalStatus: 'FAILED',
      reference: winner.paymentReference || null,
      errorMessage: 'Invalid or missing payout details.',
    });
    return { status: 'FAILED', reference: winner.paymentReference };
  }

  let referenceId = winner.paymentReference;
  if (!referenceId) {
    const candidateRef = crypto.randomUUID();
    const claimedRef = await prisma.instantRewardWinner.updateMany({
      where: { id: winner.id, paymentReference: null },
      data: { paymentReference: candidateRef, paymentProvider: provider },
    });
    if (claimedRef.count === 1) {
      referenceId = candidateRef;
    } else {
      const refreshed = await prisma.instantRewardWinner.findUnique({
        where: { id: winner.id },
        select: { paymentReference: true },
      });
      referenceId = refreshed?.paymentReference ?? candidateRef;
    }
  }

  const existing = await checkFlutterwaveDisbursementStatus(referenceId, {
    transferId: winner.transferId,
  });
  let transferId: string | null = existing.transferId ?? winner.transferId ?? null;
  let finalStatus: 'SUCCESSFUL' | 'FAILED' | 'PENDING';
  let errorMessage: string | null = null;

  if (existing.state === 'SUCCESSFUL') {
    const match = verifyTransferMatchesRecord({
      verified: existing,
      expectedReference: referenceId,
      expectedAmount: winner.amountAwarded,
      expectedPhone: winner.phoneNumber,
    });
    if (!match.ok) {
      const reason = `Verification mismatch (${match.reason}) — awaiting manual review.`;
      log.error({ winnerId: winner.id, referenceId, reason: match.reason }, 'winner_transfer_mismatch');
      await prisma.instantRewardWinner.updateMany({
        where: { id: winner.id, paymentStatus: 'PENDING' },
        data: { lastAttemptAt: new Date(), nextRetryAt: null },
      });
      return { status: 'PENDING', reference: referenceId, deadLetter: true, errorReason: reason };
    } else {
      finalStatus = 'SUCCESSFUL';
    }
  } else if (existing.state === 'PENDING') {
    finalStatus = 'PENDING';
  } else if (existing.state === 'FAILED') {
    finalStatus = 'FAILED';
    errorMessage = existing.completeMessage || 'Flutterwave transfer failed.';
  } else if (reconcileOnly) {
    finalStatus = 'PENDING';
  } else {
    const beneficiaryName = [winnerUser?.firstName, winnerUser?.lastName]
      .filter(Boolean)
      .join(' ')
      .trim() || 'DelipuCash Winner';

    const paymentResult = await processFlutterwaveDisbursement({
      amount: winner.amountAwarded,
      phoneNumber: winner.phoneNumber,
      provider,
      userId: logUserId ?? winner.userEmail,
      beneficiaryName,
      reason: `Instant reward payment - Winner #${winner.position}`,
      referenceId,
      meta: { winnerId: winner.id, rewardQuestionId: winner.rewardQuestionId },
    });
    if (paymentResult?.transferId) {
      transferId = String(paymentResult.transferId);
    }
    if (paymentResult?.definiteFailure) {
      finalStatus = 'FAILED';
      errorMessage = paymentResult.message || 'Flutterwave transfer rejected.';
    } else {
      finalStatus = 'PENDING';
    }
  }

  const nextAttemptCount = (winner.attemptCount || 0) + 1;
  if (finalStatus === 'PENDING') {
    const delaySec = nextBackoffDelay(nextAttemptCount);
    await prisma.instantRewardWinner.updateMany({
      where: { id: winner.id, paymentStatus: 'PENDING' },
      data: {
        attemptCount: { increment: 1 },
        lastAttemptAt: new Date(),
        nextRetryAt: new Date(Date.now() + delaySec * 1000),
        ...(transferId ? { transferId } : {}),
      },
    });
    if (await canEnqueueMoreReconciliation('INSTANT_WINNER', winner.id)) {
      await enqueueReconciliationCheck('INSTANT_WINNER', winner.id, delaySec);
    }
    return { status: 'PENDING', reference: referenceId };
  }

  await settleInstantWinner({
    winnerId: winner.id,
    finalStatus,
    reference: referenceId,
    transferId,
    errorMessage,
  });

  return { status: finalStatus, reference: referenceId };
}

async function markPayoutJobResult(
  kind: PayoutJobKindValue,
  targetId: string,
  outcome: SettlementOutcome,
) {
  const existing = await prisma.payoutJob.findUnique({
    where: { kind_targetId: { kind, targetId } },
    select: { attempts: true, maxAttempts: true, lastError: true },
  });
  if (!existing) return;

  if (outcome.deadLetter) {
    await prisma.payoutJob.update({
      where: { kind_targetId: { kind, targetId } },
      data: {
        status: 'DEAD_LETTER',
        lastError: outcome.errorReason?.slice(0, 500) || 'Flagged for manual review',
      },
    });
    return;
  }

  if (outcome.status === 'PENDING') {
    const isDead = existing.attempts >= existing.maxAttempts;
    await prisma.payoutJob.update({
      where: { kind_targetId: { kind, targetId } },
      data: {
        status: isDead ? 'DEAD_LETTER' : 'QUEUED',
        scheduledFor: new Date(Date.now() + nextBackoffDelay(existing.attempts) * 1000),
        lastError: isDead ? 'Exceeded max reconciliation attempts' : 'Awaiting provider settlement',
      },
    });
    return;
  }

  if (outcome.status === 'SKIPPED' && outcome.missingTarget) {
    await prisma.payoutJob.update({
      where: { kind_targetId: { kind, targetId } },
      data: {
        status: 'DEAD_LETTER',
        lastError: 'Target record not found',
      },
    });
    return;
  }

  await prisma.payoutJob.update({
    where: { kind_targetId: { kind, targetId } },
    data: {
      status: 'COMPLETED',
      completedAt: new Date(),
      lastError: outcome.status === 'FAILED'
        ? (existing.lastError || outcome.errorReason || 'Provider returned definite failure')
        : null,
    },
  });
}

async function markJobFailure(kind: PayoutJobKindValue, targetId: string, msg: string) {
  const existing = await prisma.payoutJob.findUnique({
    where: { kind_targetId: { kind, targetId } },
    select: { attempts: true, maxAttempts: true },
  }).catch(() => null);
  const isDead = existing ? existing.attempts >= existing.maxAttempts : false;
  await prisma.payoutJob.update({
    where: { kind_targetId: { kind, targetId } },
    data: {
      status: isDead ? 'DEAD_LETTER' : 'QUEUED',
      lastError: msg.slice(0, 500),
    },
  }).catch(() => {});
}

export const requireInternalJobAuth: RequestHandler = async (req, res, next) => {
  const verdict = await verifyInternalJobAuth(req);
  if (!verdict.ok) {
    res.status(401).json({ success: false, error: 'UNAUTHORIZED_JOB', reason: verdict.reason });
    return;
  }
  next();
};

export const handlePayoutJob: RequestHandler = async (req, res) => {
  const parsed = jobPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'INVALID_JOB_PAYLOAD', issues: parsed.error.issues });
    return;
  }

  const { kind, targetId } = parsed.data;
  const lease = await claimPayoutJobLease(kind, targetId);
  if (!lease.claimed) {
    res.json({ success: true, skipped: true, status: lease.status });
    return;
  }

  try {
    const outcome = kind === 'REDEMPTION'
      ? await executeRedemptionJob(targetId, false)
      : await executeInstantWinnerJob(targetId, false);
    await markPayoutJobResult(kind, targetId, outcome);
    res.status(200).json({ success: true, kind, targetId, ...outcome });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error({ kind, targetId, err: msg }, 'payout_job_execution_error');
    await markJobFailure(kind, targetId, msg);
    res.status(500).json({ success: false, error: 'JOB_EXECUTION_FAILED' });
  }
};

export const handleReconcileOneJob: RequestHandler = async (req, res) => {
  const parsed = jobPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'INVALID_JOB_PAYLOAD', issues: parsed.error.issues });
    return;
  }

  const { kind, targetId } = parsed.data;
  const lease = await claimPayoutJobLease(kind, targetId);
  if (!lease.claimed) {
    res.json({ success: true, skipped: true, status: lease.status });
    return;
  }

  try {
    const outcome = kind === 'REDEMPTION'
      ? await executeRedemptionJob(targetId, true)
      : await executeInstantWinnerJob(targetId, true);
    await markPayoutJobResult(kind, targetId, outcome);
    res.json({ success: true, kind, targetId, ...outcome });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error({ kind, targetId, err: msg }, 'reconcile_job_execution_error');
    await markJobFailure(kind, targetId, msg);
    res.status(500).json({ success: false, error: 'JOB_EXECUTION_FAILED' });
  }
};

export const handleReconcileSweep: RequestHandler = async (_req, res) => {
  const now = new Date();
  const cutoff = new Date(now.getTime() - STALE_PENDING_MS);

  const deadLetterJobs = prisma.payoutJob?.findMany
    ? await prisma.payoutJob.findMany({
        where: { status: 'DEAD_LETTER', kind: { in: ['REDEMPTION', 'INSTANT_WINNER'] } },
        select: { kind: true, targetId: true },
      })
    : [];
  const deadRedemptionIds: string[] = [];
  const deadWinnerIds: string[] = [];
  for (const job of deadLetterJobs) {
    if (job.kind === 'REDEMPTION') deadRedemptionIds.push(job.targetId);
    else if (job.kind === 'INSTANT_WINNER') deadWinnerIds.push(job.targetId);
  }

  const [staleRedemptions, staleWinners, stalePayments] = await Promise.all([
    prisma.rewardRedemption.findMany({
      where: {
        status: 'PENDING',
        requestedAt: { lt: cutoff },
        ...(deadRedemptionIds.length > 0 ? { id: { notIn: deadRedemptionIds } } : {}),
        OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
      },
      orderBy: [{ nextRetryAt: 'asc' }, { requestedAt: 'asc' }],
      take: 20,
      select: { id: true },
    }),
    prisma.instantRewardWinner.findMany({
      where: {
        paymentStatus: 'PENDING',
        updatedAt: { lt: cutoff },
        ...(deadWinnerIds.length > 0 ? { id: { notIn: deadWinnerIds } } : {}),
        OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
      },
      orderBy: [{ nextRetryAt: 'asc' }, { updatedAt: 'asc' }],
      take: 20,
      select: { id: true },
    }),
    prisma.payment.findMany({
      where: { status: 'PENDING', createdAt: { lt: cutoff } },
      orderBy: { createdAt: 'asc' },
      take: 20,
      select: { id: true, TransactionId: true, provider: true, userId: true, featureType: true, endDate: true },
    }),
  ]);

  let errors = 0;
  const redemptionResults: Array<{ id: string } & SettlementOutcome> = [];
  for (const row of staleRedemptions) {
    try {
      const lease = await claimPayoutJobLease('REDEMPTION', row.id);
      if (!lease.claimed) continue;
      const outcome = await executeRedemptionJob(row.id, true);
      await markPayoutJobResult('REDEMPTION', row.id, outcome);
      redemptionResults.push({ id: row.id, ...outcome });
    } catch (err) {
      errors += 1;
      const msg = err instanceof Error ? err.message : String(err);
      await markJobFailure('REDEMPTION', row.id, msg);
      log.error({ id: row.id, err: msg }, 'sweep_redemption_error');
    }
  }

  const winnerResults: Array<{ id: string } & SettlementOutcome> = [];
  for (const row of staleWinners) {
    try {
      const lease = await claimPayoutJobLease('INSTANT_WINNER', row.id);
      if (!lease.claimed) continue;
      const outcome = await executeInstantWinnerJob(row.id, true);
      await markPayoutJobResult('INSTANT_WINNER', row.id, outcome);
      winnerResults.push({ id: row.id, ...outcome });
    } catch (err) {
      errors += 1;
      const msg = err instanceof Error ? err.message : String(err);
      await markJobFailure('INSTANT_WINNER', row.id, msg);
      log.error({ id: row.id, err: msg }, 'sweep_winner_error');
    }
  }

  let paymentsConfirmed = 0;
  let paymentsFailed = 0;
  for (const payment of stalePayments) {
    try {
      if (payment.provider !== 'MTN' && payment.provider !== 'AIRTEL') {
        log.warn({ paymentId: payment.id, provider: payment.provider }, 'sweep_unknown_payment_provider');
        continue;
      }
      const liveStatus = payment.provider === 'MTN'
        ? await checkMtnCollectionStatus(payment.TransactionId)
        : await checkAirtelCollectionStatus(payment.TransactionId);
      if (liveStatus === 'PENDING') continue;

      const statusField = payment.featureType === 'VIDEO' ? 'videoSubscriptionStatus' : 'surveysubscriptionStatus';
      let transitioned = false;
      await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const guarded = await tx.payment.updateMany({
          where: { id: payment.id, status: 'PENDING' },
          data: { status: liveStatus },
        });
        if (guarded.count !== 1) return;
        transitioned = true;
        if (liveStatus === 'SUCCESSFUL' && (!payment.endDate || payment.endDate > new Date())) {
          await tx.appUser.update({
            where: { id: payment.userId },
            data: { [statusField]: 'ACTIVE', currentSubscriptionId: payment.id },
          });
        }
      });
      if (transitioned) {
        publishEvent(payment.userId, 'payment.status', {
          paymentId: payment.id,
          status: liveStatus,
          featureType: payment.featureType,
        }).catch(() => {});
        if (liveStatus === 'SUCCESSFUL') paymentsConfirmed += 1;
        else paymentsFailed += 1;
      }
    } catch (err) {
      errors += 1;
      log.error({ paymentId: payment.id, err: err instanceof Error ? err.message : String(err) }, 'sweep_payment_error');
    }
  }

  res.json({
    success: true,
    redemptionsChecked: redemptionResults.length,
    winnersChecked: winnerResults.length,
    paymentsConfirmed,
    paymentsFailed,
    errors,
  });
};
