import test, { mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const SURVEY_UUID = '402fbaed-e962-4a1d-9277-ffc4f4c3d70f';

const prismaMock = {
  survey: {
    findUnique: mock.fn(async () => null),
  },
};

mock.module('../lib/prisma.mjs', { exports: { default: prismaMock } });

const { surveyOgRedirect } = await import('../controllers/ogController.mjs');
const { appleAppSiteAssociation } = await import('../controllers/deepLinkController.mjs');

function makeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(key, value) {
      this.headers[key.toLowerCase()] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

beforeEach(() => {
  prismaMock.survey.findUnique = mock.fn(async () => null);
});

test('surveyOgRedirect returns 400 for invalid UUID', async () => {
  const res = makeRes();
  await surveyOgRedirect({ params: { id: 'not-a-uuid' } }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body, /Survey Not Found/);
  assert.match(res.body, /Invalid survey link\./);
  assert.equal(prismaMock.survey.findUnique.mock.callCount(), 0);
});

test('surveyOgRedirect returns 404 when survey does not exist', async () => {
  const res = makeRes();
  await surveyOgRedirect({ params: { id: SURVEY_UUID } }, res);
  assert.equal(res.statusCode, 404);
  assert.equal(res.headers['cache-control'], 'public, max-age=60, s-maxage=300');
  assert.match(res.body, /Survey Not Found/);
  assert.match(res.body, /no longer available/);
});

test('surveyOgRedirect renders escaped OG metadata, JSON-LD, deep link, and Cache-Control', async () => {
  let capturedArgs = null;
  prismaMock.survey.findUnique = mock.fn(async (args) => {
    capturedArgs = args;
    return {
      id: SURVEY_UUID,
      title: 'Coffee <script>alert(1)</script> Survey',
      description: 'Share your thoughts on "roasts" & brewing',
      rewardAmount: 2500,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      endDate: new Date('2027-01-01T00:00:00.000Z'),
      maxResponses: 50,
      responsesSubmitted: 12,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      user: { firstName: 'Grace', lastName: 'Hopper' },
      _count: { uploads: 4 },
    };
  });

  const res = makeRes();
  await surveyOgRedirect({ params: { id: SURVEY_UUID } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(capturedArgs.select.user.select, { firstName: true, lastName: true });
  assert.equal('email' in capturedArgs.select.user.select, false);
  assert.equal(res.headers['cache-control'], 'public, max-age=300, s-maxage=3600');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.match(res.body, /property="og:title"/);
  assert.match(res.body, /property="og:type" content="website"/);
  assert.match(res.body, /application\/ld\+json/);
  assert.match(res.body, /delipucash:\/\/survey\/402fbaed-e962-4a1d-9277-ffc4f4c3d70f/);
  assert.match(res.body, /4 questions/);
  assert.match(res.body, /Reward: UGX 2500/);
  assert.equal(res.body.includes('<script>alert(1)</script>'), false);
  assert.match(res.body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('appleAppSiteAssociation includes /survey/* universal link path', () => {
  const prevTeamId = process.env.APPLE_TEAM_ID;
  process.env.APPLE_TEAM_ID = 'ABCDE12345';
  try {
    const res = makeRes();
    appleAppSiteAssociation({}, res);
    assert.equal(res.statusCode, 200);
    const paths = res.body?.applinks?.details?.[0]?.paths || [];
    assert.ok(paths.includes('/survey/*'));
    assert.ok(paths.includes('/video/*'));
  } finally {
    if (prevTeamId === undefined) delete process.env.APPLE_TEAM_ID;
    else process.env.APPLE_TEAM_ID = prevTeamId;
  }
});
