import test, { mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const prismaMock = {
  survey: {
    findUnique: mock.fn(async () => null),
    findMany: mock.fn(async () => []),
    count: mock.fn(async () => 0),
    updateMany: mock.fn(async () => ({ count: 1 })),
  },
  surveyResponse: {
    findFirst: mock.fn(async () => null),
    findMany: mock.fn(async () => []),
    create: mock.fn(async () => ({ id: 'resp-1', createdAt: new Date('2026-01-01T00:00:00.000Z') })),
    count: mock.fn(async () => 0),
  },
  appUser: {
    findUnique: mock.fn(async () => ({ role: 'USER' })),
    update: mock.fn(async () => ({})),
  },
  $queryRaw: mock.fn(async () => []),
  $transaction: mock.fn(async (fn) => fn(prismaMock)),
};

mock.module('../lib/prisma.mjs', { exports: { default: prismaMock } });
mock.module('../lib/eventBus.mjs', { exports: { publishEvent: async () => {} } });
mock.module('../lib/webhookDispatcher.mjs', { exports: { dispatchWebhooks: async () => {} } });
mock.module('../controllers/notificationController.mjs', { exports: { createNotificationFromTemplateHelper: async () => {} } });
mock.module('../lib/achievementChecker.mjs', { exports: { checkAndUnlockAchievements: async () => {} } });
mock.module('../lib/ledger.ts', {
  exports: { recordPointsCredit: async () => ({ id: 'ltx-1', idempotencyKey: 'k', replayed: false }) },
});
mock.module('../lib/rewardConfig.mjs', {
  exports: {
    getRewardConfig: async () => ({ surveyCompletionPoints: 10, pointsToCashNumerator: 2000, pointsToCashDenominator: 50 }),
    pointsToUgx: (p, c) => Math.floor((p * c.pointsToCashNumerator) / c.pointsToCashDenominator),
  },
});

const { validateConditionalLogic } = await import('../lib/surveyConditionalLogic.mjs');
const {
  submitSurveyResponse,
  getSurveyById,
  getSurveyAnalytics,
  getSurveyResponses,
  getSurveyPayoutSummary,
  getAllSurveys,
  getSurveysByStatus,
} = await import('../controllers/surveyController.mjs');

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}
const next = (err) => { if (err) throw err; };

const HOUR = 60 * 60 * 1000;
function cappedSurvey(overrides = {}) {
  return {
    id: 's1',
    title: 'Capped survey',
    userId: 'owner',
    maxResponses: 100,
    startDate: new Date(Date.now() - HOUR),
    endDate: new Date(Date.now() + HOUR),
    uploads: [],
    ...overrides,
  };
}

beforeEach(() => {
  prismaMock.survey.findUnique = mock.fn(async () => cappedSurvey());
  prismaMock.survey.findMany = mock.fn(async () => []);
  prismaMock.survey.count = mock.fn(async () => 0);
  prismaMock.survey.updateMany = mock.fn(async () => ({ count: 1 }));
  prismaMock.surveyResponse.findFirst = mock.fn(async () => null);
  prismaMock.surveyResponse.findMany = mock.fn(async () => []);
  prismaMock.surveyResponse.create = mock.fn(async () => ({ id: 'resp-1', createdAt: new Date('2026-01-01T00:00:00.000Z') }));
  prismaMock.surveyResponse.count = mock.fn(async () => 0);
  prismaMock.appUser.findUnique = mock.fn(async () => ({ role: 'USER' }));
  prismaMock.appUser.update = mock.fn(async () => ({}));
  prismaMock.$queryRaw = mock.fn(async () => []);
  prismaMock.$transaction = mock.fn(async (fn) => fn(prismaMock));
});

test('the guard carries the cap condition + increment in ONE statement', async () => {
  let captured;
  prismaMock.survey.updateMany = mock.fn(async (args) => { captured = args; return { count: 1 }; });

  const res = makeRes();
  await submitSurveyResponse(
    { params: { surveyId: 's1' }, body: { responses: { q1: 'Yes' } }, user: { id: 'u1' } },
    res, next,
  );

  assert.equal(res.statusCode, 201);
  assert.deepEqual(captured.where, { id: 's1', responsesSubmitted: { lt: 100 } });
  assert.deepEqual(captured.data, { responsesSubmitted: { increment: 1 } });
});

test('cap reached → 410 SURVEY_FULL, no response row, no points', async () => {
  prismaMock.survey.updateMany = mock.fn(async () => ({ count: 0 }));

  const res = makeRes();
  await submitSurveyResponse(
    { params: { surveyId: 's1' }, body: { responses: { q1: 'Yes' } }, user: { id: 'u1' } },
    res, next,
  );

  assert.equal(res.statusCode, 410);
  assert.equal(res.body.code, 'SURVEY_FULL');
  assert.equal(res.body.submitted, false);
  assert.equal(prismaMock.surveyResponse.create.mock.callCount(), 0);
  assert.equal(prismaMock.appUser.update.mock.callCount(), 0);
});

test('a survey without a cap still increments the counter (no lt condition)', async () => {
  prismaMock.survey.findUnique = mock.fn(async () => cappedSurvey({ maxResponses: null }));
  let captured;
  prismaMock.survey.updateMany = mock.fn(async (args) => { captured = args; return { count: 1 }; });

  const res = makeRes();
  await submitSurveyResponse(
    { params: { surveyId: 's1' }, body: { responses: { q1: 'Yes' } }, user: { id: 'u1' } },
    res, next,
  );

  assert.equal(res.statusCode, 201);
  assert.deepEqual(captured.where, { id: 's1' });
  assert.deepEqual(captured.data, { responsesSubmitted: { increment: 1 } });
});

test('duplicate-attempt race (P2002) still returns 409 from inside the guarded transaction', async () => {
  prismaMock.surveyResponse.create = mock.fn(async () => {
    const e = new Error('dup'); e.code = 'P2002'; throw e;
  });

  const res = makeRes();
  await submitSurveyResponse(
    { params: { surveyId: 's1' }, body: { responses: { q1: 'Yes' } }, user: { id: 'u1' } },
    res, next,
  );

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.alreadyAttempted, true);
});

test('points are still credited atomically on success (201 carries the reward fields)', async () => {
  const res = makeRes();
  await submitSurveyResponse(
    { params: { surveyId: 's1' }, body: { responses: { q1: 'Yes' } }, user: { id: 'u1' } },
    res, next,
  );

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.pointsAwarded, 10);
  assert.equal(res.body.cashEquivalent, 400);
  assert.deepEqual(prismaMock.appUser.update.mock.calls[0].arguments[0], {
    where: { id: 'u1' },
    data: { points: { increment: 10 } },
  });
});

test('getSurveyById orders uploads deterministically and avoids logging full payload', async () => {
  const surveyUuid = '11111111-1111-4111-8111-111111111111';
  let capturedArgs;
  prismaMock.survey.findUnique = mock.fn(async (args) => {
    capturedArgs = args;
    return { id: surveyUuid, title: 'Secret Survey', uploads: [] };
  });
  const logs = [];
  const origLog = console.log;
  console.log = (...items) => logs.push(items);
  try {
    const res = makeRes();
    await getSurveyById({ params: { surveyId: surveyUuid } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(capturedArgs.include.uploads, { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    assert.equal(logs.some((args) => args.some((a) => typeof a === 'object' && a?.title === 'Secret Survey')), false);
  } finally {
    console.log = origLog;
  }
});

test('getSurveyAnalytics splits checkbox arrays and includes questionType/minValue/maxValue', async () => {
  prismaMock.survey.findUnique = mock.fn(async () => ({
    id: 's1',
    title: 'Analytics Survey',
    userId: 'owner',
    maxResponses: 10,
    uploads: [{ id: 'q_cb', text: 'Apps?', type: 'checkbox', minValue: null, maxValue: null }],
  }));
  prismaMock.surveyResponse.count = mock.fn(async () => 2);
  prismaMock.surveyResponse.findMany = mock.fn(async ({ select }) => {
    if (select.completedAt) {
      return [
        { createdAt: new Date('2026-01-01T00:00:00Z'), completedAt: new Date('2026-01-01T00:01:00Z') },
        { createdAt: new Date('2026-01-01T00:00:00Z'), completedAt: new Date('2026-01-01T00:02:00Z') },
      ];
    }
    return [
      { responses: JSON.stringify({ q_cb: ['MTN', 'Airtel'] }) },
      { responses: JSON.stringify({ q_cb: ['MTN'] }) },
    ];
  });
  const res = makeRes();
  await getSurveyAnalytics({ params: { surveyId: 's1' }, user: { id: 'owner' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.averageTime, 90);
  const stat = res.body.data.questionStats[0];
  assert.equal(stat.questionType, 'checkbox');
  assert.equal(stat.minValue, null);
  assert.equal(stat.maxValue, null);
  assert.deepEqual(stat.responseDistribution, [
    { option: 'MTN', count: 2, percentage: 67 },
    { option: 'Airtel', count: 1, percentage: 33 },
  ]);
});

test('getSurveyResponses includes respondent profile select and gates email by privacySettings', async () => {
  let capturedArgs;
  prismaMock.survey.findUnique = mock.fn(async () => ({ userId: 'owner' }));
  prismaMock.surveyResponse.findMany = mock.fn(async (args) => {
    capturedArgs = args;
    return [
      { id: 'r1', user: { id: 'u1', firstName: 'Grace', lastName: 'N', email: 'g@example.com', privacySettings: { showEmail: true } } },
      { id: 'r2', user: { id: 'u2', firstName: 'Ivan', lastName: 'M', email: 'i@example.com', privacySettings: null } },
    ];
  });
  const res = makeRes();
  await getSurveyResponses({ params: { surveyId: 's1' }, query: {}, user: { id: 'owner' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(capturedArgs.include, {
    user: { select: { id: true, firstName: true, lastName: true, email: true, privacySettings: true } },
  });
  assert.equal(res.body.data[0].user.email, 'g@example.com');
  assert.equal('privacySettings' in res.body.data[0].user, false);
  assert.equal('email' in res.body.data[1].user, false);
});

test('getSurveyPayoutSummary allows ADMIN/MODERATOR and denies regular non-owner', async () => {
  prismaMock.survey.findUnique = mock.fn(async () => ({
    userId: 'owner',
    totalBudget: 10000,
    amountDisbursed: 2000,
    rewardAmount: 2000,
  }));
  prismaMock.appUser.findUnique = mock.fn(async () => ({ role: 'ADMIN' }));
  const adminRes = makeRes();
  await getSurveyPayoutSummary({ params: { surveyId: 's1' }, user: { id: 'admin-1' } }, adminRes);
  assert.equal(adminRes.statusCode, 200);

  prismaMock.appUser.findUnique = mock.fn(async () => ({ role: 'MODERATOR' }));
  const modRes = makeRes();
  await getSurveyPayoutSummary({ params: { surveyId: 's1' }, user: { id: 'mod-1' } }, modRes);
  assert.equal(modRes.statusCode, 200);

  prismaMock.appUser.findUnique = mock.fn(async () => null);
  const missingRes = makeRes();
  await getSurveyPayoutSummary({ params: { surveyId: 's1' }, user: { id: 'gone' } }, missingRes);
  assert.equal(missingRes.statusCode, 403);

  prismaMock.appUser.findUnique = mock.fn(async () => ({ role: 'USER' }));
  const userRes = makeRes();
  await getSurveyPayoutSummary({ params: { surveyId: 's1' }, user: { id: 'other' } }, userRes);
  assert.equal(userRes.statusCode, 403);
});

test('getAllSurveys aliases status=scheduled to upcoming, shares cache, and ignores unknown statuses', async () => {
  let capturedWhere;
  let calls = 0;
  prismaMock.survey.findMany = mock.fn(async (args) => {
    calls += 1;
    capturedWhere = args.where;
    return [];
  });
  const res1 = makeRes();
  await getAllSurveys({ query: { status: 'scheduled', page: '11', limit: '20' } }, res1);
  assert.equal(res1.statusCode, 200);
  assert.ok(capturedWhere.startDate?.gt instanceof Date);

  const res2 = makeRes();
  await getAllSurveys({ query: { status: 'upcoming', page: '11', limit: '20' } }, res2);
  assert.equal(res2.statusCode, 200);
  assert.equal(calls, 1);

  await getAllSurveys({ query: { status: 'bogus1', page: '12', limit: '20' } }, makeRes());
  await getAllSurveys({ query: { status: 'bogus2', page: '12', limit: '20' } }, makeRes());
  assert.equal(calls, 2);
  assert.deepEqual(capturedWhere, {});
});

test('submitSurveyResponse invalidates cached survey lists', async () => {
  let listCalls = 0;
  prismaMock.survey.findMany = mock.fn(async () => {
    listCalls += 1;
    return [];
  });
  await getSurveysByStatus({ params: { status: 'running' }, query: { page: '9', limit: '20' } }, makeRes());
  await getSurveysByStatus({ params: { status: 'running' }, query: { page: '9', limit: '20' } }, makeRes());
  assert.equal(listCalls, 1);

  const submitRes = makeRes();
  await submitSurveyResponse(
    { params: { surveyId: 's1' }, body: { responses: { q1: 'Yes' } }, user: { id: 'u1' } },
    submitRes, next,
  );
  assert.equal(submitRes.statusCode, 201);

  await getSurveysByStatus({ params: { status: 'running' }, query: { page: '9', limit: '20' } }, makeRes());
  assert.equal(listCalls, 2);
});

test('validateConditionalLogic rejects blank, boolean, and non-numeric rule values', () => {
  const base = [{ id: 'q1', text: 'Score' }];
  const withRule = (operator, value) => [
    ...base,
    { id: 'q2', text: 'Why', conditionalLogic: { logicType: 'all', rules: [{ sourceQuestionId: 'q1', operator, value }] } },
  ];

  assert.match(validateConditionalLogic(withRule('equals', '   '))[0]?.message || '', /comparison value/i);
  assert.match(validateConditionalLogic(withRule('contains', ''))[0]?.message || '', /comparison value/i);
  assert.match(validateConditionalLogic(withRule('equals', []))[0]?.message || '', /comparison value/i);
  assert.match(validateConditionalLogic(withRule('greater_than', []))[0]?.message || '', /comparison value/i);
  assert.match(validateConditionalLogic(withRule('greater_than', true))[0]?.message || '', /valid number/i);
  assert.match(validateConditionalLogic(withRule('less_than', 'abc'))[0]?.message || '', /valid number/i);
  assert.match(validateConditionalLogic(withRule('greater_than', { toString: null }))[0]?.message || '', /valid number/i);
  assert.deepEqual(validateConditionalLogic(withRule('greater_than', [5])), []);
  assert.deepEqual(validateConditionalLogic(withRule('greater_than', '5')), []);
  assert.deepEqual(validateConditionalLogic(withRule('greater_than', 0)), []);
  assert.deepEqual(validateConditionalLogic(withRule('is_empty', undefined)), []);
});
