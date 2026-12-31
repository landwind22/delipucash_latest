import test, { mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const Q1 = '11111111-1111-4111-8111-111111111111';
const Q2 = '22222222-2222-4222-8222-222222222222';
const Q3 = '33333333-3333-4333-8333-333333333333';

let creditReplayed = false;
const creditCalls = [];
const ledgerKeys = new Set();
const attemptedKeys = new Set();
let lastQuestionFindManyArgs = null;

const prismaMock = {
  appUser: {
    findUnique: mock.fn(async () => ({ id: 'u-1', email: 'u@example.com', deletedAt: null })),
    update: mock.fn(async () => ({})),
  },
  rewardQuestion: {
    findMany: mock.fn(async (args) => {
      lastQuestionFindManyArgs = args;
      return [
        {
          id: Q1,
          correctAnswer: 'Kampala',
          questionType: 'single_choice',
          matchMode: 'case_insensitive',
          rewardAmount: 10,
        },
      ];
    }),
  },
  rewardQuestionAttempt: {
    createManyAndReturn: mock.fn(async ({ data, skipDuplicates }) => {
      const inserted = [];
      for (const row of data) {
        const key = `${row.userEmail}:${row.rewardQuestionId}`;
        if (attemptedKeys.has(key)) {
          if (skipDuplicates) continue;
          const err = new Error('Unique constraint violation');
          err.code = 'P2002';
          throw err;
        }
        attemptedKeys.add(key);
        inserted.push({ rewardQuestionId: row.rewardQuestionId });
      }
      return inserted;
    }),
  },
  ledgerTransaction: {
    findUnique: mock.fn(async ({ where }) =>
      ledgerKeys.has(where.idempotencyKey) ? { id: 'ltx-existing' } : null,
    ),
  },
  reward: {
    create: mock.fn(async () => ({})),
  },
  $transaction: mock.fn(async (fn) => {
    const prevAttempts = new Set(attemptedKeys);
    const prevLedger = new Set(ledgerKeys);
    try {
      return await fn(prismaMock);
    } catch (err) {
      attemptedKeys.clear();
      for (const k of prevAttempts) attemptedKeys.add(k);
      ledgerKeys.clear();
      for (const k of prevLedger) ledgerKeys.add(k);
      throw err;
    }
  }),
};

mock.module('../lib/prisma.mjs', { exports: { default: prismaMock } });
mock.module('../lib/eventBus.mjs', { exports: { publishEvent: async () => {} } });
mock.module('../controllers/paymentController.mjs', {
  exports: {
    processFlutterwaveDisbursement: async ({ referenceId }) => ({
      success: false,
      pending: true,
      definiteFailure: false,
      reference: referenceId,
      transferId: 'flw-quiz-1',
    }),
  },
});
mock.module('../lib/ledger.ts', {
  exports: {
    recordPointsCredit: async (_tx, args) => {
      creditCalls.push(args);
      const replayed = creditReplayed || ledgerKeys.has(args.idempotencyKey);
      if (!replayed) ledgerKeys.add(args.idempotencyKey);
      return { id: 'ltx-1', idempotencyKey: args.idempotencyKey, replayed };
    },
  },
});

const { saveQuizSession, getUploadedQuestions, initiateDisbursement } = await import('../controllers/quizSessionController.mjs');

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

beforeEach(() => {
  creditReplayed = false;
  creditCalls.length = 0;
  ledgerKeys.clear();
  attemptedKeys.clear();
  lastQuestionFindManyArgs = null;
  prismaMock.appUser.findUnique = mock.fn(async () => ({ id: 'u-1', email: 'u@example.com', deletedAt: null }));
  prismaMock.appUser.update = mock.fn(async () => ({}));
  prismaMock.reward.create = mock.fn(async () => ({}));
  prismaMock.rewardQuestionAttempt.createManyAndReturn.mock.resetCalls();
  prismaMock.ledgerTransaction.findUnique.mock.resetCalls();
  prismaMock.rewardQuestion.findMany = mock.fn(async (args) => {
    lastQuestionFindManyArgs = args;
    return [
      {
        id: Q1,
        correctAnswer: 'Kampala',
        questionType: 'single_choice',
        matchMode: 'case_insensitive',
        rewardAmount: 10,
      },
      {
        id: Q2,
        correctAnswer: 'Nile',
        questionType: 'single_choice',
        matchMode: 'case_insensitive',
        rewardAmount: 10,
      },
      {
        id: Q3,
        correctAnswer: 'Victoria',
        questionType: 'single_choice',
        matchMode: 'case_insensitive',
        rewardAmount: 10,
      },
    ];
  });
  prismaMock.$transaction = mock.fn(async (fn) => {
    const prevAttempts = new Set(attemptedKeys);
    const prevLedger = new Set(ledgerKeys);
    try {
      return await fn(prismaMock);
    } catch (err) {
      attemptedKeys.clear();
      for (const k of prevAttempts) attemptedKeys.add(k);
      ledgerKeys.clear();
      for (const k of prevLedger) ledgerKeys.add(k);
      throw err;
    }
  });
});

test('saveQuizSession grades server-side, excludes self/expired questions, and records attempt', async () => {
  const res = makeRes();
  await saveQuizSession(
    {
      user: { id: 'u-1' },
      body: {
        sessionId: 'quiz_sess_123456',
        answers: [{ questionId: Q1, selectedAnswer: 'Kampala', timeTaken: 4 }],
      },
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.id, 'quiz_sess_123456');
  assert.equal(res.body.totalPoints, 10);
  assert.equal(res.body.correctCount, 1);
  assert.equal(res.body.skippedAlreadyAttempted, 0);
  assert.equal(res.body.replayed, false);
  assert.equal(creditCalls[0].idempotencyKey, 'quiz:session:u-1:quiz_sess_123456');
  assert.equal(prismaMock.appUser.update.mock.callCount(), 1);
  assert.equal(prismaMock.reward.create.mock.callCount(), 1);
  assert.equal(attemptedKeys.has(`u@example.com:${Q1}`), true);
  assert.deepEqual(lastQuestionFindManyArgs.where.userId, { not: 'u-1' });
  assert.equal(lastQuestionFindManyArgs.where.isCompleted, false);
  assert.ok(Array.isArray(lastQuestionFindManyArgs.where.OR));
  assert.equal(lastQuestionFindManyArgs.where.OR[0].expiryTime, null);
  assert.ok(lastQuestionFindManyArgs.where.OR[1].expiryTime.gt instanceof Date);
});

test('saveQuizSession same-session replay does not double-credit or insert duplicate rows', async () => {
  ledgerKeys.add('quiz:session:u-1:quiz_sess_123456');
  const res = makeRes();
  await saveQuizSession(
    {
      user: { id: 'u-1' },
      body: {
        sessionId: 'quiz_sess_123456',
        answers: [{ questionId: Q1, selectedAnswer: 'Kampala', timeTaken: 4 }],
      },
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.replayed, true);
  assert.equal(prismaMock.rewardQuestionAttempt.createManyAndReturn.mock.callCount(), 0);
  assert.equal(prismaMock.appUser.update.mock.callCount(), 0);
  assert.equal(prismaMock.reward.create.mock.callCount(), 0);
});

test('initiateDisbursement queues via Flutterwave and returns 202 PENDING awaiting webhook', async () => {
  const res = makeRes();
  await initiateDisbursement(
    {
      user: { id: 'u-1' },
      body: { amount: 2000, phoneNumber: '0771234567', provider: 'MTN', reason: 'Quiz payout' },
    },
    res,
  );
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.success, true);
  assert.equal(res.body.status, 'PENDING');
  assert.equal(res.body.transferId, 'flw-quiz-1');
  assert.match(res.body.message, /Flutterwave/i);
});

test('saveQuizSession blocks cross-session replay of previously attempted question', async () => {
  attemptedKeys.add(`u@example.com:${Q1}`);
  const res = makeRes();
  await saveQuizSession(
    {
      user: { id: 'u-1' },
      body: {
        sessionId: 'quiz_sess_different_2',
        answers: [{ questionId: Q1, selectedAnswer: 'Kampala', timeTaken: 3 }],
      },
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.totalPoints, 0);
  assert.equal(res.body.correctCount, 0);
  assert.equal(res.body.skippedAlreadyAttempted, 1);
  assert.equal(res.body.replayed, false);
  assert.equal(creditCalls.length, 0);
  assert.equal(prismaMock.appUser.update.mock.callCount(), 0);
  assert.equal(prismaMock.reward.create.mock.callCount(), 0);
});

test('initiateDisbursement queues via Flutterwave and returns 202 PENDING awaiting webhook', async () => {
  const res = makeRes();
  await initiateDisbursement(
    {
      user: { id: 'u-1' },
      body: { amount: 2000, phoneNumber: '0771234567', provider: 'MTN', reason: 'Quiz payout' },
    },
    res,
  );
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.success, true);
  assert.equal(res.body.status, 'PENDING');
  assert.equal(res.body.transferId, 'flw-quiz-1');
  assert.match(res.body.message, /Flutterwave/i);
});

test('saveQuizSession credits only newly attempted correct answers and records wrong attempts', async () => {
  attemptedKeys.add(`u@example.com:${Q1}`);
  const res = makeRes();
  await saveQuizSession(
    {
      user: { id: 'u-1' },
      body: {
        sessionId: 'quiz_sess_mixed_3',
        answers: [
          { questionId: Q1, selectedAnswer: 'Kampala', timeTaken: 2 },
          { questionId: Q2, selectedAnswer: 'Nile', timeTaken: 5 },
          { questionId: Q3, selectedAnswer: 'Wrong', timeTaken: 7 },
        ],
      },
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.totalPoints, 10);
  assert.equal(res.body.correctCount, 1);
  assert.equal(res.body.incorrectCount, 1);
  assert.equal(res.body.skippedAlreadyAttempted, 1);
  assert.equal(res.body.averageTimePerQuestion, 6);
  assert.equal(attemptedKeys.has(`u@example.com:${Q2}`), true);
  assert.equal(attemptedKeys.has(`u@example.com:${Q3}`), true);
  assert.equal(creditCalls[0].points, 10);
});

test('getUploadedQuestions excludes self-authored and previously attempted questions', async () => {
  const res = makeRes();
  await getUploadedQuestions({ user: { id: 'u-1' }, query: { limit: '10', shuffle: 'false' } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(lastQuestionFindManyArgs.where.isCompleted, false);
  assert.deepEqual(lastQuestionFindManyArgs.where.userId, { not: 'u-1' });
  assert.deepEqual(lastQuestionFindManyArgs.where.rewardAttempts, {
    none: { userEmail: 'u@example.com' },
  });
});

test('saveQuizSession rolls back newly inserted attempts when credit.replayed fires concurrently', async () => {
  creditReplayed = true;
  const res = makeRes();
  await saveQuizSession(
    {
      user: { id: 'u-1' },
      body: {
        sessionId: 'quiz_sess_race_4',
        answers: [{ questionId: Q2, selectedAnswer: 'Nile', timeTaken: 4 }],
      },
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.replayed, true);
  assert.equal(res.body.totalPoints, 0);
  assert.equal(res.body.correctCount, 0);
  assert.equal(res.body.incorrectCount, 0);
  assert.equal(res.body.skippedAlreadyAttempted, 0);
  assert.equal(attemptedKeys.has(`u@example.com:${Q2}`), false);
  assert.equal(prismaMock.appUser.update.mock.callCount(), 0);
  assert.equal(prismaMock.reward.create.mock.callCount(), 0);
});

test('initiateDisbursement queues via Flutterwave and returns 202 PENDING awaiting webhook', async () => {
  const res = makeRes();
  await initiateDisbursement(
    {
      user: { id: 'u-1' },
      body: { amount: 2000, phoneNumber: '0771234567', provider: 'MTN', reason: 'Quiz payout' },
    },
    res,
  );
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.success, true);
  assert.equal(res.body.status, 'PENDING');
  assert.equal(res.body.transferId, 'flw-quiz-1');
  assert.match(res.body.message, /Flutterwave/i);
});
