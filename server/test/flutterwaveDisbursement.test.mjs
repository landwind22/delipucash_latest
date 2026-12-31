import http from 'node:http';
import test, { mock, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const TEST_JWT_SECRET = 'flw-test-jwt-secret-well-over-32-bytes-1234567890';
const TEST_WEBHOOK_HASH = 'flw-webhook-hash-secret-xyz-98765';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const SESSION_ID = '55555555-5555-4555-8555-555555555555';
const REDEMPTION_ID = '22222222-2222-4222-8222-222222222222';
const WINNER_ID = '33333333-3333-4333-8333-333333333333';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = TEST_JWT_SECRET;
process.env.FLW_SECRET_KEY = 'FLWSECK_TEST-mock-secret-key';
process.env.FLW_WEBHOOK_SECRET_HASH = TEST_WEBHOOK_HASH;
process.env.SERVER_URL = 'https://delipucash-latest.vercel.app';

let axiosPostImpl = async () => ({ data: { status: 'success', data: { id: 9001, status: 'SUCCESSFUL', reference: 'ref-1' } } });
let axiosGetImpl = async () => ({ data: { status: 'success', data: {} } });

const state = {
  redemptions: new Map(),
  winners: new Map(),
  users: new Map(),
  ledgerCalls: [],
  payoutJobs: [],
  notifications: [],
  sseEvents: [],
};

function resetState() {
  state.redemptions.clear();
  state.winners.clear();
  state.users.clear();
  state.ledgerCalls.length = 0;
  state.payoutJobs.length = 0;
  state.notifications.length = 0;
  state.sseEvents.length = 0;
  state.users.set(USER_ID, {
    id: USER_ID,
    email: 'user@test.com',
    firstName: 'Jane',
    lastName: 'Doe',
    role: 'USER',
    points: 200,
    verifiedMomoNumbers: ['256771234567'],
    deletedAt: null,
  });
}

const prismaMock = {
  $transaction: mock.fn(async (fn) => (typeof fn === 'function' ? fn(prismaMock) : Promise.all(fn))),
  $queryRaw: mock.fn(async () => [{ ok: 1 }]),
  loginSession: {
    findUnique: mock.fn(async ({ where }) =>
      where.id === SESSION_ID ? { id: SESSION_ID, isActive: true, userId: USER_ID } : null,
    ),
  },
  appUser: {
    findUnique: mock.fn(async ({ where }) => {
      if (where.id) return state.users.get(where.id) ? { ...state.users.get(where.id) } : null;
      if (where.email) {
        const hit = [...state.users.values()].find((u) => u.email === where.email);
        return hit ? { ...hit } : null;
      }
      return null;
    }),
    update: mock.fn(async ({ where, data }) => {
      const u = state.users.get(where.id);
      if (!u) return {};
      if (data.points?.increment) u.points += data.points.increment;
      if (data.points?.decrement) u.points -= data.points.decrement;
      return { ...u };
    }),
    updateMany: mock.fn(async ({ where, data }) => {
      const u = state.users.get(where.id);
      if (!u) return { count: 0 };
      if (where.points?.gte != null && u.points < where.points.gte) return { count: 0 };
      if (data.points?.decrement) u.points -= data.points.decrement;
      return { count: 1 };
    }),
  },
  rewardRedemption: {
    findUnique: mock.fn(async ({ where }) => state.redemptions.get(where.id) ? { ...state.redemptions.get(where.id) } : null),
    findFirst: mock.fn(async ({ where }) => {
      const hit = [...state.redemptions.values()].find((r) => {
        if (where.transactionRef && r.transactionRef !== where.transactionRef) return false;
        if (where.userId && r.userId !== where.userId) return false;
        if (where.idempotencyKey && r.idempotencyKey !== where.idempotencyKey) return false;
        return true;
      });
      return hit ? { ...hit } : null;
    }),
    count: mock.fn(async () => 0),
    create: mock.fn(async ({ data }) => {
      const row = { id: REDEMPTION_ID, requestedAt: new Date(), ...data };
      state.redemptions.set(row.id, row);
      return { ...row };
    }),
    update: mock.fn(async ({ where, data }) => {
      const row = state.redemptions.get(where.id);
      if (!row) return {};
      Object.assign(row, data);
      return { ...row };
    }),
    updateMany: mock.fn(async ({ where, data }) => {
      let count = 0;
      for (const row of state.redemptions.values()) {
        if (where.id && row.id !== where.id) continue;
        if (where.status && row.status !== where.status) continue;
        Object.assign(row, data);
        count += 1;
      }
      return { count };
    }),
  },
  instantRewardWinner: {
    findUnique: mock.fn(async ({ where }) => state.winners.get(where.id) ? { ...state.winners.get(where.id) } : null),
    findFirst: mock.fn(async ({ where }) => {
      const hit = [...state.winners.values()].find(
        (w) => where.paymentReference && w.paymentReference === where.paymentReference,
      );
      return hit ? { ...hit } : null;
    }),
    updateMany: mock.fn(async ({ where, data }) => {
      let count = 0;
      for (const row of state.winners.values()) {
        if (where.id && row.id !== where.id) continue;
        if (where.paymentStatus && row.paymentStatus !== where.paymentStatus) continue;
        Object.assign(row, data);
        count += 1;
      }
      return { count };
    }),
  },
  payoutJob: {
    updateMany: mock.fn(async (args) => {
      state.payoutJobs.push(args);
      return { count: 1 };
    }),
  },
  referral: {
    findUnique: mock.fn(async () => null),
  },
  notification: {
    create: mock.fn(async ({ data }) => {
      state.notifications.push(data);
      return data;
    }),
  },
};

mock.module('axios', {
  exports: {
    default: {
      post: (...args) => axiosPostImpl(...args),
      get: (...args) => axiosGetImpl(...args),
    },
  },
});
mock.module('../lib/prisma.mjs', { exports: { default: prismaMock, disconnectPrisma: async () => {} } });
mock.module('../lib/eventBus.mjs', {
  exports: {
    publishEvent: async (userId, type, payload) => {
      state.sseEvents.push({ userId, type, payload });
    },
    publishEventToMany: async () => {},
    cleanupOldEvents: async () => 0,
  },
});
mock.module('../lib/achievementChecker.mjs', { exports: { checkAndUnlockAchievements: async () => {} } });
mock.module('../lib/rewardConfig.mjs', {
  exports: {
    getRewardConfig: async () => ({
      surveyCompletionPoints: 10,
      pointsToCashNumerator: 2000,
      pointsToCashDenominator: 50,
      minWithdrawalPoints: 50,
    }),
    pointsToUgx: (p, c) => Math.floor((p * c.pointsToCashNumerator) / c.pointsToCashDenominator),
    ugxToPoints: (u, c) => Math.round((u * c.pointsToCashDenominator) / c.pointsToCashNumerator),
    invalidateRewardConfigCache: async () => {},
  },
});
mock.module('../lib/ledger.ts', {
  exports: {
    recordPointsCredit: async () => ({ id: 'ltx-credit', replayed: false }),
    recordPointsAdjustment: async () => ({ id: 'ltx-adj', replayed: false }),
    recordWithdrawalHold: async (_tx, args) => {
      state.ledgerCalls.push({ kind: 'hold', ...args });
      return { id: 'ltx-hold', replayed: false };
    },
    recordWithdrawalSettlement: async (_tx, args) => {
      state.ledgerCalls.push({ kind: 'settle', ...args });
      return { id: 'ltx-settle', replayed: false };
    },
    recordWithdrawalRelease: async (_tx, args) => {
      state.ledgerCalls.push({ kind: 'release', ...args });
      return { id: 'ltx-release', replayed: false };
    },
    reconcileLedger: async () => ({ balanced: true, discrepancies: [] }),
    userPointsAccountCode: (id) => `user:${id}:points`,
  },
});
let queueEnabledMock = false;
let enqueueResultMock = { queued: false, messageId: null };
mock.module('../lib/payoutQueue.ts', {
  exports: {
    isQueueEnabled: () => queueEnabledMock,
    enqueuePayoutJob: async () => enqueueResultMock,
    enqueueRedemptionPayout: async () => enqueueResultMock,
    enqueueInstantWinnerPayout: async () => enqueueResultMock,
    enqueueReconciliationCheck: async () => ({ queued: false, messageId: null }),
    verifyInternalJobAuth: async () => ({ ok: true }),
  },
});

const { createApp } = await import('../app.mjs');
const { generateAccessToken } = await import('../utils/tokenUtils.mjs');
const {
  initiateFlutterwaveTransfer,
  lookupFlutterwaveTransferByReference,
  resetFlutterwaveCacheForTests,
} = await import('../lib/flutterwaveConfig.mjs');
const { redeemRewards } = await import('../controllers/rewardController.mjs');
const { submitRewardQuestionAnswer, retryFailedDisbursements } = await import('../controllers/rewardQuestionController.mjs');
const { checkFlutterwaveDisbursementStatus } = await import('../controllers/paymentController.mjs');
const { verifyTransferMatchesRecord } = await import('../lib/disbursementSettlement.mjs');

let server;
let baseUrl;
let authHeader;

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
  authHeader = { Authorization: `Bearer ${generateAccessToken(USER_ID, SESSION_ID)}` };
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  resetState();
  resetFlutterwaveCacheForTests();
  queueEnabledMock = false;
  enqueueResultMock = { queued: false, messageId: null };
  process.env.FLW_SECRET_KEY = 'FLWSECK_TEST-mock-secret-key';
  process.env.FLW_WEBHOOK_SECRET_HASH = TEST_WEBHOOK_HASH;
  delete process.env.ENABLE_DIRECT_MOMO_COLLECTIONS;
  axiosPostImpl = async (_url, body) => ({
    data: {
      status: 'success',
      data: { id: 9001, status: 'SUCCESSFUL', reference: body.reference },
    },
  });
  axiosGetImpl = async () => ({ data: { status: 'success', data: {} } });
});

test('initiateFlutterwaveTransfer sends Uganda MPS payload and never returns synchronous success', async () => {
  let captured = null;
  axiosPostImpl = async (url, body, config) => {
    captured = { url, body, config };
    return {
      data: {
        status: 'success',
        data: { id: 778899, status: 'SUCCESSFUL', reference: body.reference },
      },
    };
  };

  const result = await initiateFlutterwaveTransfer({
    amount: 2000,
    phoneNumber: '0771234567',
    provider: 'MTN',
    beneficiaryName: 'Jane Doe',
    reference: 'ref-ugx-1',
    narration: 'DelipuCash payout',
  });

  assert.equal(captured.url, 'https://api.flutterwave.com/v3/transfers');
  assert.equal(captured.config.headers.Authorization, 'Bearer FLWSECK_TEST-mock-secret-key');
  assert.equal(captured.body.account_bank, 'MPS');
  assert.equal(captured.body.account_number, '256771234567');
  assert.equal(captured.body.currency, 'UGX');
  assert.equal(captured.body.amount, 2000);
  assert.equal(captured.body.beneficiary_name, 'Jane Doe');
  assert.equal(captured.body.reference, 'ref-ugx-1');
  assert.equal(captured.body.callback_url, 'https://delipucash-latest.vercel.app/api/payments/webhooks/flutterwave');

  assert.equal(result.dispatched, true);
  assert.equal(result.pending, true);
  assert.equal(result.definiteFailure, false);
  assert.equal(result.transferId, '778899');
});

test('redeemRewards holds escrow PENDING even if Flutterwave responds SUCCESSFUL inline; refunds only on definite 4xx; holds on duplicate ref or 5xx', async () => {
  const res = makeRes();
  await redeemRewards(
    { user: { id: USER_ID }, body: { pointsToRedeem: 50, provider: 'MTN', phoneNumber: '0771234567', type: 'CASH' } },
    res,
  );
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.status, 'PENDING');
  assert.equal(res.body.transferId, '9001');
  assert.equal(state.users.get(USER_ID).points, 150);
  assert.equal(state.ledgerCalls.some((c) => c.kind === 'hold'), true);
  assert.equal(state.ledgerCalls.some((c) => c.kind === 'settle'), false);

  resetState();
  axiosPostImpl = async () => {
    const err = new Error('Duplicate reference');
    err.response = { status: 400, data: { status: 'error', message: 'Duplicate transfer reference' } };
    throw err;
  };
  const resDup = makeRes();
  await redeemRewards(
    { user: { id: USER_ID }, body: { pointsToRedeem: 50, provider: 'MTN', phoneNumber: '0771234567', type: 'CASH' } },
    resDup,
  );
  assert.equal(resDup.statusCode, 202);
  assert.equal(resDup.body.status, 'PENDING');
  assert.equal(state.users.get(USER_ID).points, 150);
  assert.equal(state.ledgerCalls.some((c) => c.kind === 'release'), false);

  resetState();
  axiosPostImpl = async () => {
    const err = new Error('Bad account');
    err.response = { status: 400, data: { status: 'error', message: 'Invalid beneficiary account' } };
    throw err;
  };
  const res4xx = makeRes();
  await redeemRewards(
    { user: { id: USER_ID }, body: { pointsToRedeem: 50, provider: 'MTN', phoneNumber: '0771234567', type: 'CASH' } },
    res4xx,
  );
  assert.equal(res4xx.statusCode, 502);
  assert.equal(res4xx.body.error, 'PAYMENT_FAILED');
  assert.equal(state.users.get(USER_ID).points, 200);
  assert.equal(state.ledgerCalls.some((c) => c.kind === 'release'), true);
});

test('POST /api/payments/webhooks/flutterwave validates verif-hash, ignores non-transfer events, and fails closed on GET error', async () => {
  delete process.env.FLW_WEBHOOK_SECRET_HASH;
  let res = await fetch(`${baseUrl}/api/payments/webhooks/flutterwave`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'transfer.completed', data: { id: 1, reference: 'r-1' } }),
  });
  assert.equal(res.status, 503);

  process.env.FLW_WEBHOOK_SECRET_HASH = TEST_WEBHOOK_HASH;
  res = await fetch(`${baseUrl}/api/payments/webhooks/flutterwave`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'verif-hash': 'wrong' },
    body: JSON.stringify({ event: 'transfer.completed', data: { id: 1, reference: 'r-1' } }),
  });
  assert.equal(res.status, 401);

  res = await fetch(`${baseUrl}/api/payments/webhooks/flutterwave`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'verif-hash': TEST_WEBHOOK_HASH },
    body: JSON.stringify({ event: 'charge.completed', data: { id: 1 } }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ignored, true);

  axiosGetImpl = async () => {
    throw new Error('upstream down');
  };
  res = await fetch(`${baseUrl}/api/payments/webhooks/flutterwave`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'verif-hash': TEST_WEBHOOK_HASH },
    body: JSON.stringify({ event: 'transfer.completed', data: { id: 9001, reference: 'ref-1' } }),
  });
  assert.equal(res.status, 503);
});

test('Flutterwave webhook rejects amount/currency/phone mismatch with 409 and settles Redemption SUCCESSFUL/FAILED idempotently', async () => {
  state.redemptions.set(REDEMPTION_ID, {
    id: REDEMPTION_ID,
    userId: USER_ID,
    cashValue: 2000,
    pointsDeducted: 50,
    provider: 'MTN',
    phoneNumber: '256771234567',
    status: 'PENDING',
    transactionRef: 'ref-red-1',
  });
  state.users.get(USER_ID).points = 150;

  axiosGetImpl = async () => ({
    data: {
      data: {
        id: 501,
        reference: 'ref-red-1',
        amount: 9999,
        currency: 'UGX',
        account_number: '256771234567',
        status: 'SUCCESSFUL',
      },
    },
  });
  let res = await fetch(`${baseUrl}/api/payments/webhooks/flutterwave`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'verif-hash': TEST_WEBHOOK_HASH },
    body: JSON.stringify({ event: 'transfer.completed', data: { id: 501, reference: 'ref-red-1', status: 'SUCCESSFUL' } }),
  });
  assert.equal(res.status, 409);
  assert.equal(state.redemptions.get(REDEMPTION_ID).status, 'PENDING');
  assert.equal(state.ledgerCalls.length, 0);

  axiosGetImpl = async () => ({
    data: {
      data: {
        id: 501,
        reference: 'ref-red-1',
        amount: 2000,
        currency: 'UGX',
        account_number: '256771234567',
        status: 'SUCCESSFUL',
      },
    },
  });
  res = await fetch(`${baseUrl}/api/payments/webhooks/flutterwave`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'verif-hash': TEST_WEBHOOK_HASH },
    body: JSON.stringify({ event: 'transfer.completed', data: { id: 501, reference: 'ref-red-1', status: 'SUCCESSFUL' } }),
  });
  assert.equal(res.status, 200);
  assert.equal(state.redemptions.get(REDEMPTION_ID).status, 'SUCCESSFUL');
  assert.ok(state.redemptions.get(REDEMPTION_ID).completedAt instanceof Date);
  assert.equal(state.ledgerCalls.filter((c) => c.kind === 'settle').length, 1);

  res = await fetch(`${baseUrl}/api/payments/webhooks/flutterwave`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'verif-hash': TEST_WEBHOOK_HASH },
    body: JSON.stringify({ event: 'transfer.completed', data: { id: 501, reference: 'ref-red-1', status: 'SUCCESSFUL' } }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).alreadyResolved, true);
  assert.equal(state.ledgerCalls.filter((c) => c.kind === 'settle').length, 1);

  resetState();
  state.redemptions.set(REDEMPTION_ID, {
    id: REDEMPTION_ID,
    userId: USER_ID,
    cashValue: 2000,
    pointsDeducted: 50,
    provider: 'AIRTEL',
    phoneNumber: '256701234567',
    status: 'PENDING',
    transactionRef: 'ref-red-fail',
  });
  state.users.get(USER_ID).points = 150;
  axiosGetImpl = async () => ({
    data: {
      data: {
        id: 502,
        reference: 'ref-red-fail',
        amount: 2000,
        currency: 'UGX',
        account_number: '256701234567',
        status: 'FAILED',
        complete_message: 'Recipient unreachable',
      },
    },
  });
  res = await fetch(`${baseUrl}/api/payments/webhooks/flutterwave`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'verif-hash': TEST_WEBHOOK_HASH },
    body: JSON.stringify({ event: 'transfer.completed', data: { id: 502, reference: 'ref-red-fail', status: 'FAILED' } }),
  });
  assert.equal(res.status, 200);
  assert.equal(state.redemptions.get(REDEMPTION_ID).status, 'FAILED');
  assert.equal(state.users.get(USER_ID).points, 200);
  assert.equal(state.ledgerCalls.filter((c) => c.kind === 'release').length, 1);
});

test('Flutterwave webhook settles InstantRewardWinner SUCCESSFUL with paidAt', async () => {
  state.winners.set(WINNER_ID, {
    id: WINNER_ID,
    userEmail: 'user@test.com',
    amountAwarded: 1000,
    phoneNumber: '256771234567',
    paymentStatus: 'PENDING',
    paymentReference: 'ref-win-1',
  });
  axiosGetImpl = async () => ({
    data: {
      data: {
        id: 601,
        reference: 'ref-win-1',
        amount: 1000,
        currency: 'UGX',
        account_number: '256771234567',
        status: 'SUCCESSFUL',
      },
    },
  });

  const res = await fetch(`${baseUrl}/api/payments/webhooks/flutterwave`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'verif-hash': TEST_WEBHOOK_HASH },
    body: JSON.stringify({ event: 'transfer.completed', data: { id: 601, reference: 'ref-win-1', status: 'SUCCESSFUL' } }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.kind, 'INSTANT_WINNER');
  assert.equal(state.winners.get(WINNER_ID).paymentStatus, 'SUCCESSFUL');
  assert.ok(state.winners.get(WINNER_ID).paidAt instanceof Date);
});

test('Direct MoMo collection endpoints enforce Google Play Billing by default (403 GOOGLE_PLAY_REQUIRED)', async () => {
  for (const path of ['/api/payments/initiate', '/api/survey-payments/initiate']) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: '0771234567', provider: 'MTN', subscriptionType: 'MONTHLY', planType: 'MONTHLY' }),
    });
    assert.equal(res.status, 403, `expected 403 on ${path}`);
    const body = await res.json();
    assert.equal(body.code, 'GOOGLE_PLAY_REQUIRED');
  }
});

test('lookupFlutterwaveTransferByReference paginates across pages and holds PENDING when truncated', async () => {
  axiosGetImpl = async (url, config) => {
    if (String(url).endsWith('/transfers/777')) {
      return {
        data: {
          data: {
            id: 777,
            reference: 'ref-page-2',
            amount: 2000,
            currency: 'UGX',
            account_number: '256771234567',
            status: 'SUCCESSFUL',
          },
        },
      };
    }
    const page = config?.params?.page ?? 1;
    if (page === 1) {
      return {
        data: {
          data: [{ id: 100, reference: 'other-ref', status: 'SUCCESSFUL' }],
          meta: { page_info: { total_pages: 2, current_page: 1 } },
        },
      };
    }
    return {
      data: {
        data: [{ id: 777, reference: 'ref-page-2', status: 'SUCCESSFUL' }],
        meta: { page_info: { total_pages: 2, current_page: 2 } },
      },
    };
  };

  const found = await lookupFlutterwaveTransferByReference('ref-page-2');
  assert.equal(found.state, 'SUCCESSFUL');
  assert.equal(found.transferId, '777');

  resetFlutterwaveCacheForTests();
  axiosGetImpl = async (_url, config) => ({
    data: {
      data: [{ id: 1, reference: `other-${config?.params?.page || 1}`, status: 'SUCCESSFUL' }],
      meta: { page_info: { total_pages: 15, current_page: config?.params?.page || 1 } },
    },
  });
  const truncated = await lookupFlutterwaveTransferByReference('ref-missing-truncated');
  assert.equal(truncated.state, 'PENDING');
});

test('redeemRewards falls back to inline Flutterwave dispatch when QStash enqueue returns queued=false', async () => {
  queueEnabledMock = true;
  enqueueResultMock = { queued: false, messageId: null };
  let postCalled = false;
  axiosPostImpl = async (_url, body) => {
    postCalled = true;
    return {
      data: { status: 'success', data: { id: 9012, status: 'NEW', reference: body.reference } },
    };
  };

  const res = makeRes();
  await redeemRewards(
    { user: { id: USER_ID }, body: { pointsToRedeem: 50, provider: 'MTN', phoneNumber: '0771234567', type: 'CASH' } },
    res,
  );
  assert.equal(res.statusCode, 202);
  assert.equal(postCalled, true);
  assert.equal(res.body.transferId, '9012');
});

test('webhook-beats-caller race does not revert InstantRewardWinner from SUCCESSFUL back to PENDING', async () => {
  const rqId = '44444444-4444-4444-8444-444444444444';
  state.users.get(USER_ID).phone = '0771234567';
  prismaMock.rewardQuestion = {
    findUnique: mock.fn(async () => ({
      id: rqId,
      userId: 'creator-1',
      text: 'Test?',
      correctAnswer: 'A',
      questionType: 'multiple_choice',
      isInstantReward: true,
      isActive: true,
      isCompleted: false,
      maxWinners: 2,
      winnersCount: 0,
      rewardAmount: 1000,
      expiryTime: null,
    })),
    updateMany: mock.fn(async () => ({ count: 1 })),
  };
  prismaMock.rewardQuestionAttempt = {
    findFirst: mock.fn(async () => null),
    create: mock.fn(async () => ({})),
  };
  prismaMock.instantRewardWinner.create = mock.fn(async ({ data }) => {
    const row = { id: WINNER_ID, ...data };
    state.winners.set(row.id, row);
    return { ...row };
  });

  axiosGetImpl = async (url) => {
    if (String(url).endsWith('/transfers/601')) {
      const w = state.winners.get(WINNER_ID);
      return {
        data: {
          data: {
            id: 601,
            reference: w.paymentReference,
            amount: 1000,
            currency: 'UGX',
            account_number: '256771234567',
            status: 'SUCCESSFUL',
          },
        },
      };
    }
    return { data: { data: [] } };
  };

  axiosPostImpl = async (_url, body) => {
    const whRes = await fetch(`${baseUrl}/api/payments/webhooks/flutterwave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'verif-hash': TEST_WEBHOOK_HASH },
      body: JSON.stringify({
        event: 'transfer.completed',
        data: { id: 601, reference: body.reference, status: 'SUCCESSFUL' },
      }),
    });
    assert.equal(whRes.status, 200);
    return {
      data: { status: 'success', data: { id: 601, status: 'PENDING', reference: body.reference } },
    };
  };

  const res = makeRes();
  await submitRewardQuestionAnswer(
    { params: { id: rqId }, body: { selectedAnswer: 'A' }, user: { id: USER_ID } },
    res,
  );
  assert.equal(res.statusCode, 200);
  assert.equal(state.winners.get(WINNER_ID).paymentStatus, 'SUCCESSFUL');
  assert.ok(state.winners.get(WINNER_ID).paidAt instanceof Date);
});

test('verifyTransferMatchesRecord handles masked Uganda MSISDNs strictly', () => {
  const base = { reference: 'ref-m', amount: 2000, currency: 'UGX' };
  const okCases = ['256771234567', '0771234567', '256771***567', '256771**567', '0771***567', '****567'];
  for (const accountNumber of okCases) {
    const res = verifyTransferMatchesRecord({
      verified: { ...base, accountNumber },
      expectedReference: 'ref-m',
      expectedAmount: 2000,
      expectedPhone: '256771234567',
    });
    assert.equal(res.ok, true, `expected ${accountNumber} to match`);
  }

  const mismatchCases = ['25670****567', '256771***999', '0701***567', '256701234567'];
  for (const accountNumber of mismatchCases) {
    const res = verifyTransferMatchesRecord({
      verified: { ...base, accountNumber },
      expectedReference: 'ref-m',
      expectedAmount: 2000,
      expectedPhone: '256771234567',
    });
    assert.equal(res.ok, false, `expected ${accountNumber} to fail`);
    assert.equal(res.reason, 'phone_mismatch');
  }

  const invalid = verifyTransferMatchesRecord({
    verified: { ...base, accountNumber: '256771***12' },
    expectedReference: 'ref-m',
    expectedAmount: 2000,
    expectedPhone: '256771234567',
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, 'invalid_account_number');
});

test('lookupFlutterwaveTransferByReference stops after page 1 when total_pages exceeds cap', async () => {
  let getCalls = 0;
  axiosGetImpl = async () => {
    getCalls += 1;
    return {
      data: {
        data: [{ id: 1, reference: 'other', status: 'SUCCESSFUL' }],
        meta: { page_info: { total_pages: 15, current_page: getCalls } },
      },
    };
  };
  const truncated = await lookupFlutterwaveTransferByReference('ref-early-stop');
  assert.equal(truncated.state, 'PENDING');
  assert.equal(getCalls, 1);
});

test('retryFailedDisbursements skips dispatch when ref-rotation CAS loses race', async () => {
  const winnerRow = {
    id: WINNER_ID,
    userEmail: 'user@test.com',
    amountAwarded: 1000,
    phoneNumber: '256771234567',
    paymentStatus: 'FAILED',
    paymentReference: 'ref-old-failed',
    position: 1,
    rewardQuestionId: 'rq-1',
    updatedAt: new Date(Date.now() - 60_000),
  };
  state.winners.set(WINNER_ID, { ...winnerRow });
  prismaMock.instantRewardWinner.findMany = mock.fn(async () => [{ ...winnerRow }]);
  let postCalled = false;
  axiosPostImpl = async () => {
    postCalled = true;
    return { data: { status: 'success', data: { id: 999, status: 'NEW', reference: 'unexpected' } } };
  };
  axiosGetImpl = async (url) => {
    if (String(url).endsWith('/transfers/700')) {
      return {
        data: {
          data: { id: 700, reference: 'ref-old-failed', status: 'FAILED', complete_message: 'Network failure' },
        },
      };
    }
    return {
      data: {
        data: [{ id: 700, reference: 'ref-old-failed', status: 'FAILED', complete_message: 'Network failure' }],
        meta: { page_info: { total_pages: 1, current_page: 1 } },
      },
    };
  };
  const origUpdateMany = prismaMock.instantRewardWinner.updateMany;
  prismaMock.instantRewardWinner.updateMany = mock.fn(async (args) => {
    if (args?.data?.paymentReference && args.data.paymentReference !== 'ref-old-failed') {
      return { count: 0 };
    }
    return origUpdateMany(args);
  });

  const res = makeRes();
  await retryFailedDisbursements({}, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.retried, 0);
  assert.equal(postCalled, false);
  prismaMock.instantRewardWinner.updateMany = origUpdateMany;
});

test('transferId persists on inline redeemRewards, webhook settle, direct status check, and clears on ref rotation', async () => {
  axiosPostImpl = async (_url, body) => ({
    data: { status: 'success', data: { id: 9988, status: 'NEW', reference: body.reference } },
  });
  const res = makeRes();
  await redeemRewards(
    { user: { id: USER_ID }, body: { pointsToRedeem: 50, provider: 'MTN', phoneNumber: '0771234567', type: 'CASH' } },
    res,
  );
  assert.equal(res.statusCode, 202);
  assert.equal(state.redemptions.get(REDEMPTION_ID).transferId, '9988');

  const requestedUrls = [];
  axiosGetImpl = async (url) => {
    requestedUrls.push(String(url));
    return {
      data: {
        data: {
          id: 9988,
          reference: res.body.transactionRef,
          amount: 2000,
          currency: 'UGX',
          account_number: '256771234567',
          status: 'SUCCESSFUL',
        },
      },
    };
  };
  const checked = await checkFlutterwaveDisbursementStatus(res.body.transactionRef, { transferId: '9988' });
  assert.equal(checked.state, 'SUCCESSFUL');
  assert.deepEqual(requestedUrls, ['https://api.flutterwave.com/v3/transfers/9988']);

  state.redemptions.get(REDEMPTION_ID).transferId = null;
  const whRes = await fetch(`${baseUrl}/api/payments/webhooks/flutterwave`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'verif-hash': TEST_WEBHOOK_HASH },
    body: JSON.stringify({
      event: 'transfer.completed',
      data: { id: 9988, reference: res.body.transactionRef, status: 'SUCCESSFUL' },
    }),
  });
  assert.equal(whRes.status, 200);
  assert.equal(state.redemptions.get(REDEMPTION_ID).transferId, '9988');

  const winnerRow = {
    id: WINNER_ID,
    userEmail: 'user@test.com',
    amountAwarded: 1000,
    phoneNumber: '256771234567',
    paymentStatus: 'FAILED',
    paymentReference: 'ref-rot-old',
    transferId: '7700',
    position: 1,
    rewardQuestionId: 'rq-1',
    updatedAt: new Date(Date.now() - 60_000),
  };
  state.winners.set(WINNER_ID, { ...winnerRow });
  prismaMock.instantRewardWinner.findMany = mock.fn(async () => [{ ...winnerRow }]);
  const retryUrls = [];
  axiosGetImpl = async (url) => {
    retryUrls.push(String(url));
    return {
      data: {
        data: { id: 7700, reference: 'ref-rot-old', status: 'FAILED', complete_message: 'Network down' },
      },
    };
  };
  const rotatedWrites = [];
  const origUpdateMany = prismaMock.instantRewardWinner.updateMany;
  prismaMock.instantRewardWinner.updateMany = mock.fn(async (args) => {
    if (args?.data?.paymentReference && args.data.paymentReference !== 'ref-rot-old') {
      rotatedWrites.push(args.data);
    }
    return origUpdateMany(args);
  });
  axiosPostImpl = async (_url, body) => ({
    data: { status: 'success', data: { id: 7701, status: 'NEW', reference: body.reference } },
  });
  const retryRes = makeRes();
  await retryFailedDisbursements({}, retryRes);
  prismaMock.instantRewardWinner.updateMany = origUpdateMany;
  assert.equal(retryRes.statusCode, 200);
  assert.equal(retryRes.body.retried, 1);
  assert.deepEqual(retryUrls, [
    'https://api.flutterwave.com/v3/transfers/7700',
    'https://api.flutterwave.com/v3/transfers',
  ]);
  assert.equal(rotatedWrites.length, 1);
  assert.equal(rotatedWrites[0].transferId, null);
  assert.notEqual(state.winners.get(WINNER_ID).paymentReference, 'ref-rot-old');
  assert.equal(state.winners.get(WINNER_ID).transferId, '7701');
});

test('checkFlutterwaveDisbursementStatus holds PENDING on transient GET /transfers/:id error instead of falling through to list lookup', async () => {
  const urls = [];
  axiosGetImpl = async (url) => {
    urls.push(String(url));
    if (String(url).endsWith('/transfers/5555')) {
      const err = new Error('upstream 500');
      err.response = { status: 500 };
      throw err;
    }
    return { data: { data: [] } };
  };

  const result = await checkFlutterwaveDisbursementStatus('ref-transient-500', { transferId: '5555' });
  assert.equal(result.state, 'PENDING');
  assert.equal(result.transferId, '5555');
  assert.equal(result.reference, null);
  assert.deepEqual(urls, ['https://api.flutterwave.com/v3/transfers/5555']);
});

test('submitRewardQuestionAnswer sends PAYMENT_PENDING or PAYMENT_FAILED (not REWARD_EARNED) for instant winners', async () => {
  const rqId = '44444444-4444-4444-8444-444444444445';
  prismaMock.rewardQuestion = {
    findUnique: mock.fn(async () => ({
      id: rqId,
      userId: 'creator-1',
      text: 'Test?',
      correctAnswer: 'A',
      questionType: 'multiple_choice',
      isInstantReward: true,
      isActive: true,
      isCompleted: false,
      maxWinners: 2,
      winnersCount: 0,
      rewardAmount: 1500,
      expiryTime: null,
    })),
    updateMany: mock.fn(async () => ({ count: 1 })),
  };
  prismaMock.rewardQuestionAttempt = {
    findFirst: mock.fn(async () => null),
    create: mock.fn(async () => ({})),
  };
  prismaMock.instantRewardWinner.create = mock.fn(async ({ data }) => {
    const row = { id: WINNER_ID, ...data };
    state.winners.set(row.id, row);
    return { ...row };
  });

  state.users.get(USER_ID).phone = '0771234567';
  axiosPostImpl = async (_url, body) => ({
    data: { status: 'success', data: { id: 8801, status: 'NEW', reference: body.reference } },
  });
  await submitRewardQuestionAnswer(
    { params: { id: rqId }, body: { selectedAnswer: 'A' }, user: { id: USER_ID } },
    makeRes(),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.notifications.some((n) => n.type === 'REWARD_EARNED'), false);
  const pendingNotif = state.notifications.find((n) => n.type === 'PAYMENT_PENDING');
  assert.ok(pendingNotif);
  assert.match(pendingNotif.body, /1,500 UGX/);

  resetState();
  state.users.get(USER_ID).phone = '';
  await submitRewardQuestionAnswer(
    { params: { id: rqId }, body: { selectedAnswer: 'A' }, user: { id: USER_ID } },
    makeRes(),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.notifications.some((n) => n.type === 'REWARD_EARNED'), false);
  const failedNotif = state.notifications.find((n) => n.type === 'PAYMENT_FAILED');
  assert.ok(failedNotif);
  assert.match(failedNotif.body, /1,500 UGX/);

  resetState();
  state.users.get(USER_ID).phone = '0771234567';
  axiosPostImpl = async () => {
    const err = new Error('Invalid recipient');
    err.response = { status: 400, data: { status: 'error', message: 'Invalid recipient' } };
    throw err;
  };
  await submitRewardQuestionAnswer(
    { params: { id: rqId }, body: { selectedAnswer: 'A' }, user: { id: USER_ID } },
    makeRes(),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.notifications.filter((n) => n.type === 'PAYMENT_FAILED').length, 1);
  assert.equal(state.notifications.some((n) => n.type === 'REWARD_EARNED'), false);
});
