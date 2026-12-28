import test, { mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let creditReplayed = false;
const creditCalls = [];
const prismaMock = {
  appUser: {
    findUnique: mock.fn(async () => ({ id: 'u-1', email: 'u@example.com' })),
    update: mock.fn(async () => ({})),
  },
  rewardQuestion: {
    findMany: mock.fn(async () => [
      {
        id: '11111111-1111-4111-8111-111111111111',
        correctAnswer: 'Kampala',
        questionType: 'single_choice',
        matchMode: 'case_insensitive',
        rewardAmount: 10,
      },
    ]),
  },
  reward: {
    create: mock.fn(async () => ({})),
  },
  $transaction: mock.fn(async (fn) => fn(prismaMock)),
};

mock.module('../lib/prisma.mjs', { exports: { default: prismaMock } });
mock.module('../lib/eventBus.mjs', { exports: { publishEvent: async () => {} } });
mock.module('../controllers/paymentController.mjs', {
  exports: {
    processMtnPayment: async () => ({ success: true }),
    processAirtelPayment: async () => ({ success: true }),
  },
});
mock.module('../lib/ledger.ts', {
  exports: {
    recordPointsCredit: async (_tx, args) => {
      creditCalls.push(args);
      return { id: 'ltx-1', idempotencyKey: args.idempotencyKey, replayed: creditReplayed };
    },
  },
});

const { saveQuizSession } = await import('../controllers/quizSessionController.mjs');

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
  prismaMock.appUser.findUnique = mock.fn(async () => ({ id: 'u-1', email: 'u@example.com' }));
  prismaMock.appUser.update = mock.fn(async () => ({}));
  prismaMock.reward.create = mock.fn(async () => ({}));
  prismaMock.rewardQuestion.findMany = mock.fn(async () => [
    {
      id: '11111111-1111-4111-8111-111111111111',
      correctAnswer: 'Kampala',
      questionType: 'single_choice',
      matchMode: 'case_insensitive',
      rewardAmount: 10,
    },
  ]);
  prismaMock.$transaction = mock.fn(async (fn) => fn(prismaMock));
});

test('saveQuizSession grades server-side and scopes ledger idempotencyKey by userId and sessionId', async () => {
  const res = makeRes();
  await saveQuizSession(
    {
      user: { id: 'u-1' },
      body: {
        sessionId: 'quiz_sess_123456',
        answers: [
          {
            questionId: '11111111-1111-4111-8111-111111111111',
            selectedAnswer: 'Kampala',
            timeTaken: 4,
          },
        ],
      },
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.id, 'quiz_sess_123456');
  assert.equal(res.body.totalPoints, 10);
  assert.equal(res.body.correctCount, 1);
  assert.equal(res.body.replayed, false);
  assert.equal(creditCalls[0].idempotencyKey, 'quiz:session:u-1:quiz_sess_123456');
  assert.equal(prismaMock.appUser.update.mock.callCount(), 1);
  assert.equal(prismaMock.reward.create.mock.callCount(), 1);
});

test('saveQuizSession replay does not double-credit appUser.points or create duplicate Reward', async () => {
  creditReplayed = true;
  const res = makeRes();
  await saveQuizSession(
    {
      user: { id: 'u-1' },
      body: {
        sessionId: 'quiz_sess_123456',
        answers: [
          {
            questionId: '11111111-1111-4111-8111-111111111111',
            selectedAnswer: 'Kampala',
            timeTaken: 4,
          },
        ],
      },
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.replayed, true);
  assert.equal(prismaMock.appUser.update.mock.callCount(), 0);
  assert.equal(prismaMock.reward.create.mock.callCount(), 0);
});
