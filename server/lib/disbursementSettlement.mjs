import prisma from './prisma.mjs';
import { recordWithdrawalSettlement, recordWithdrawalRelease } from './ledger.ts';
import { publishEvent } from './eventBus.mjs';
import { createNotificationFromTemplateHelper } from '../controllers/notificationController.mjs';
import { checkAndUnlockAchievements } from './achievementChecker.mjs';
import { createPaymentLogger, maskPhone } from './paymentLogger.mjs';

const log = createPaymentLogger('settlement');

export function verifyTransferMatchesRecord({ verified, expectedReference, expectedAmount, expectedPhone }) {
  if (!verified || typeof verified !== 'object') {
    return { ok: false, reason: 'missing_verified_transfer' };
  }
  if (!expectedReference || verified.reference !== expectedReference) {
    return { ok: false, reason: 'reference_mismatch' };
  }
  if (verified.currency !== 'UGX') {
    return { ok: false, reason: 'currency_mismatch' };
  }
  const expAmt = Math.round(Number(expectedAmount));
  if (!Number.isFinite(verified.amount) || !Number.isFinite(expAmt) || Math.round(verified.amount) !== expAmt) {
    return { ok: false, reason: 'amount_mismatch' };
  }
  if (expectedPhone) {
    if (!verified.accountNumber) {
      return { ok: false, reason: 'missing_account_number' };
    }
    const vRaw = String(verified.accountNumber).trim();
    const vDigits = vRaw.replace(/\D/g, '');
    const eDigits = String(expectedPhone).replace(/\D/g, '');
    const eCanonical = eDigits.startsWith('0') && eDigits.length === 10
      ? `256${eDigits.slice(1)}`
      : eDigits.length === 9
        ? `256${eDigits}`
        : eDigits;

    if (!vRaw.includes('*')) {
      if (vDigits.length < 9 || eCanonical.length < 9) {
        return { ok: false, reason: 'invalid_account_number' };
      }
      if (vDigits.slice(-9) !== eCanonical.slice(-9)) {
        return { ok: false, reason: 'phone_mismatch' };
      }
    } else {
      const prefixDigits = vRaw.slice(0, vRaw.indexOf('*')).replace(/\D/g, '');
      const suffixDigits = vRaw.slice(vRaw.lastIndexOf('*') + 1).replace(/\D/g, '');
      if (suffixDigits.length < 3 || eCanonical.length < 3) {
        return { ok: false, reason: 'invalid_account_number' };
      }
      if (!eCanonical.endsWith(suffixDigits)) {
        return { ok: false, reason: 'phone_mismatch' };
      }
      if (prefixDigits.length > 0) {
        const prefixMatches = prefixDigits.startsWith('0') && eCanonical.startsWith('256')
          ? eCanonical.slice(3).startsWith(prefixDigits.slice(1))
          : eCanonical.startsWith(prefixDigits)
            || (eCanonical.startsWith('256') && eCanonical.slice(3).startsWith(prefixDigits));
        if (!prefixMatches) {
          return { ok: false, reason: 'phone_mismatch' };
        }
      }
    }
  }
  return { ok: true };
}

async function markPayoutJobCompleted(kind, targetId, errorMessage) {
  if (!prisma.payoutJob?.updateMany) return;
  await prisma.payoutJob.updateMany({
    where: { kind, targetId },
    data: {
      status: 'COMPLETED',
      completedAt: new Date(),
      lastError: errorMessage ? String(errorMessage).slice(0, 500) : null,
    },
  }).catch(() => {});
}

export async function settleRedemption({
  redemptionId,
  finalStatus,
  reference,
  transferId = /** @type {string | null} */ (null),
  errorMessage,
}) {
  const redemption = await prisma.rewardRedemption.findUnique({ where: { id: redemptionId } });
  if (!redemption) {
    return { settled: false, alreadyResolved: false, status: null, missingTarget: true };
  }
  if (redemption.status !== 'PENDING') {
    return { settled: false, alreadyResolved: true, status: redemption.status };
  }

  const heldPoints = redemption.pointsDeducted || 0;
  const resolvedRef = reference ?? redemption.transactionRef;
  const resolvedError = finalStatus === 'SUCCESSFUL'
    ? null
    : (errorMessage || 'Flutterwave transfer failed.');

  let settled = false;
  await prisma.$transaction(async (tx) => {
    const guarded = await tx.rewardRedemption.updateMany({
      where: { id: redemption.id, status: 'PENDING' },
      data: {
        status: finalStatus,
        transactionRef: resolvedRef,
        ...(transferId ? { transferId: String(transferId) } : {}),
        nextRetryAt: null,
        lastAttemptAt: new Date(),
        errorMessage: resolvedError,
        completedAt: finalStatus === 'SUCCESSFUL' ? new Date() : null,
      },
    });
    if (guarded.count !== 1) return;
    settled = true;

    if (finalStatus === 'SUCCESSFUL' && heldPoints > 0) {
      await recordWithdrawalSettlement(tx, {
        userId: redemption.userId,
        points: heldPoints,
        redemptionId: redemption.id,
        transactionRef: resolvedRef,
      });
    } else if (finalStatus === 'FAILED' && heldPoints > 0) {
      await tx.appUser.update({
        where: { id: redemption.userId },
        data: { points: { increment: heldPoints } },
      });
      await recordWithdrawalRelease(tx, {
        userId: redemption.userId,
        points: heldPoints,
        redemptionId: redemption.id,
        reason: resolvedError || 'Flutterwave transfer failed',
      });
    }
  });

  if (!settled) {
    return { settled: false, alreadyResolved: true, status: null };
  }

  await markPayoutJobCompleted('REDEMPTION', redemption.id, resolvedError);

  publishEvent(redemption.userId, 'transaction.statusUpdate', {
    transactionId: redemption.id,
    status: finalStatus,
    amount: redemption.cashValue,
    provider: redemption.provider,
    reference: resolvedRef,
  }).catch(() => {});

  if (finalStatus === 'SUCCESSFUL') {
    createNotificationFromTemplateHelper(redemption.userId, 'REWARD_REDEEMED', {
      amount: redemption.cashValue.toLocaleString(),
      phoneNumber: maskPhone(redemption.phoneNumber),
    }).catch(() => {});
    checkAndUnlockAchievements(redemption.userId).catch(() => {});
    import('../controllers/rewardController.mjs')
      .then((mod) => mod.qualifyReferralOnFirstRedemption?.(redemption.userId, redemption.id))
      .catch((err) => {
        log.warn('Referral qualification skipped', { redemptionId: redemption.id, error: err?.message });
      });
  } else {
    createNotificationFromTemplateHelper(redemption.userId, 'PAYMENT_FAILED', {
      amount: redemption.cashValue.toLocaleString(),
    }).catch(() => {});
  }

  return { settled: true, alreadyResolved: false, status: finalStatus, reference: resolvedRef };
}

export async function settleInstantWinner({
  winnerId,
  finalStatus,
  reference,
  transferId = /** @type {string | null} */ (null),
  errorMessage,
}) {
  const winner = await prisma.instantRewardWinner.findUnique({ where: { id: winnerId } });
  if (!winner) {
    return { settled: false, alreadyResolved: false, status: null, missingTarget: true };
  }
  if (winner.paymentStatus !== 'PENDING') {
    return { settled: false, alreadyResolved: true, status: winner.paymentStatus };
  }

  const resolvedRef = reference ?? winner.paymentReference;
  const updated = await prisma.instantRewardWinner.updateMany({
    where: { id: winner.id, paymentStatus: 'PENDING' },
    data: {
      paymentStatus: finalStatus,
      paymentReference: resolvedRef,
      ...(transferId ? { transferId: String(transferId) } : {}),
      nextRetryAt: null,
      lastAttemptAt: new Date(),
      ...(finalStatus === 'SUCCESSFUL' ? { paidAt: new Date() } : {}),
      updatedAt: new Date(),
    },
  });

  if (updated.count !== 1) {
    return { settled: false, alreadyResolved: true, status: null };
  }

  await markPayoutJobCompleted(
    'INSTANT_WINNER',
    winner.id,
    finalStatus === 'FAILED' ? (errorMessage || 'Flutterwave transfer failed.') : null,
  );

  const winnerUser = await prisma.appUser.findUnique({
    where: { email: winner.userEmail },
    select: { id: true },
  }).catch(() => null);

  if (winnerUser?.id) {
    publishEvent(winnerUser.id, 'transaction.statusUpdate', {
      type: 'instant_reward',
      status: finalStatus,
      amount: winner.amountAwarded,
      reference: resolvedRef,
      winnerId: winner.id,
    }).catch(() => {});

    if (finalStatus === 'SUCCESSFUL') {
      createNotificationFromTemplateHelper(winnerUser.id, 'PAYMENT_SUCCESS', {
        amount: winner.amountAwarded.toLocaleString(),
      }).catch(() => {});
    } else {
      createNotificationFromTemplateHelper(winnerUser.id, 'PAYMENT_FAILED', {
        amount: winner.amountAwarded.toLocaleString(),
      }).catch(() => {});
    }
  }

  return { settled: true, alreadyResolved: false, status: finalStatus, reference: resolvedRef };
}
