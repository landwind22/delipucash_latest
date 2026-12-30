/**
 * Security & authentication regression suite.
 * Covers HS256 pinning, preAuthToken separation, refresh-token replay detection,
 * soft-delete blocking, server-derived subscription status sync, and Apple App Attest
 * unbinding on signOut / account deletion.
 */
import crypto from 'node:crypto';
import test, { mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const TEST_SECRET = 'test-secret-that-is-well-over-thirty-two-bytes-long-123456';
process.env.JWT_SECRET = TEST_SECRET;

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SID_ACTIVE = '22222222-2222-4222-8222-222222222222';
const SID_REVOKED = '22222222-2222-4222-8222-222222222223';

const prismaMock = {
  appUser: {
    findUnique: mock.fn(async () => ({ id: USER_ID, role: 'USER', deletedAt: null })),
    update: mock.fn(async (args) => ({ id: USER_ID, ...args.data })),
    updateMany: mock.fn(async () => ({ count: 1 })),
  },
  loginSession: {
    findFirst: mock.fn(async () => null),
    findUnique: mock.fn(async () => null),
    create: mock.fn(async (args) => args.data),
    updateMany: mock.fn(async () => ({ count: 1 })),
  },
  payment: {
    findFirst: mock.fn(async () => null),
  },
  rewardRedemption: {
    count: mock.fn(async () => 0),
  },
  $transaction: mock.fn(async (arg) => (Array.isArray(arg) ? Promise.all(arg) : arg(prismaMock))),
};

mock.module('../lib/prisma.mjs', { exports: { default: prismaMock } });
mock.module('../controllers/notificationController.mjs', { exports: { createNotificationFromTemplateHelper: async () => {} } });
mock.module('../lib/rewardConfig.mjs', { exports: { getRewardConfig: async () => ({}), ugxToPoints: () => 0 } });
mock.module('../lib/emailService.mjs', {
  exports: {
    send2FACode: async () => ({ success: true }),
    sendPasswordResetEmail: async () => ({ success: true }),
    isEmailConfigured: () => false,
  },
});

const { verifyToken } = await import('../utils/verifyUser.mjs');
const { signPreAuthToken, generateAccessToken, hashToken } = await import('../utils/tokenUtils.mjs');
const {
  send2FALoginCode,
  verify2FALoginCode,
  verifyMagicLink,
  refreshAccessToken,
  updateSubscriptionStatus,
  requestAccountDeletion,
  signOut,
} = await import('../controllers/auth.controller.mjs');

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

function runVerifyToken(token) {
  return new Promise((resolve) => {
    const req = { headers: token ? { authorization: `Bearer ${token}` } : {} };
    verifyToken(req, {}, (err) => resolve({ err, req }));
  });
}

beforeEach(() => {
  prismaMock.appUser.findUnique = mock.fn(async () => ({ id: USER_ID, role: 'USER', deletedAt: null }));
  prismaMock.appUser.update = mock.fn(async (args) => ({ id: USER_ID, ...args.data }));
  prismaMock.appUser.updateMany = mock.fn(async () => ({ count: 1 }));
  prismaMock.loginSession.findFirst = mock.fn(async () => null);
  prismaMock.loginSession.findUnique = mock.fn(async () => ({
    id: SID_ACTIVE,
    isActive: true,
    userId: USER_ID,
  }));
  prismaMock.loginSession.create = mock.fn(async (args) => args.data);
  prismaMock.loginSession.updateMany = mock.fn(async () => ({ count: 1 }));
  prismaMock.payment.findFirst = mock.fn(async () => null);
  prismaMock.rewardRedemption.count = mock.fn(async () => 0);
  prismaMock.$transaction = mock.fn(async (arg) => (Array.isArray(arg) ? Promise.all(arg) : arg(prismaMock)));
});

test('verifyToken rejects alg=none and HS384 tokens (HS256 pinned)', async () => {
  const unsigned = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(`{"id":"${USER_ID}"}`).toString('base64url')}.`;
  const r1 = await runVerifyToken(unsigned);
  assert.equal(r1.err?.statusCode, 403);

  const hs384 = jwt.sign({ id: USER_ID }, TEST_SECRET, { algorithm: 'HS384', expiresIn: '5m' });
  const r2 = await runVerifyToken(hs384);
  assert.equal(r2.err?.statusCode, 403);
});

test('verifyToken rejects preAuthToken (purpose claim separation)', async () => {
  const preAuth = signPreAuthToken(USER_ID);
  const { err } = await runVerifyToken(preAuth);
  assert.equal(err?.statusCode, 403);
});

test('verifyToken rejects soft-deleted users', async () => {
  prismaMock.appUser.findUnique = mock.fn(async () => ({ id: USER_ID, role: 'USER', deletedAt: new Date() }));
  const token = generateAccessToken(USER_ID, SID_ACTIVE);
  const { err } = await runVerifyToken(token);
  assert.equal(err?.statusCode, 401);
});

test('verifyToken rejects malformed non-UUID sid with 401 without querying loginSession', async () => {
  const token = generateAccessToken(USER_ID, 'not-a-uuid');
  const { err } = await runVerifyToken(token);
  assert.equal(err?.statusCode, 401);
  assert.equal(prismaMock.loginSession.findUnique.mock.callCount(), 0);
});

test('verifyToken accepts valid HS256 access token and attaches sid', async () => {
  const token = generateAccessToken(USER_ID, SID_ACTIVE);
  const { err, req } = await runVerifyToken(token);
  assert.equal(err, undefined);
  assert.equal(req.user.id, USER_ID);
  assert.equal(req.user.sid, SID_ACTIVE);
});

test('verifyToken immediately rejects an access token whose sid session is revoked', async () => {
  prismaMock.loginSession.findUnique = mock.fn(async () => ({
    id: SID_REVOKED,
    isActive: false,
    userId: USER_ID,
  }));
  const token = generateAccessToken(USER_ID, SID_REVOKED);
  const { err } = await runVerifyToken(token);
  assert.equal(err?.statusCode, 401);
});

test('2FA login endpoints require a valid preAuthToken', async () => {
  for (const handler of [send2FALoginCode, verify2FALoginCode, verifyMagicLink]) {
    const res = makeRes();
    await handler({ body: { email: 'a@b.com', code: '123456', token: 'abc' } }, res);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.code, 'PRE_AUTH_REQUIRED');
  }
});

test('refreshAccessToken rejects replayed token and revokes the entire tokenFamily', async () => {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const hashed = hashToken(rawToken);
  prismaMock.loginSession.findFirst = mock.fn(async ({ where }) => {
    if (where.isActive === true) return null;
    if (where.isActive === false && where.refreshTokenHash === hashed) {
      return { tokenFamily: 'family-compromised' };
    }
    return null;
  });

  let revokedWhere = null;
  prismaMock.loginSession.updateMany = mock.fn(async (args) => {
    revokedWhere = args.where;
    return { count: 2 };
  });

  const res = makeRes();
  await refreshAccessToken({ body: { refreshToken: rawToken }, headers: {} }, res);

  assert.equal(res.statusCode, 401);
  assert.deepEqual(revokedWhere, { tokenFamily: 'family-compromised' });
});

test('refreshAccessToken rotates an active token and deactivates the old row while preserving hash', async () => {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const hashed = hashToken(rawToken);
  prismaMock.loginSession.findFirst = mock.fn(async ({ where }) => {
    if (where.isActive === true && where.refreshTokenHash === hashed) {
      return {
        id: 'old-session',
        userId: USER_ID,
        tokenFamily: 'fam-1',
        refreshTokenExpiresAt: new Date(Date.now() + 60_000),
      };
    }
    return null;
  });
  prismaMock.loginSession.findUnique = mock.fn(async () => ({
    id: 'old-session',
    userId: USER_ID,
    tokenFamily: 'fam-1',
    isActive: true,
    refreshTokenHash: hashed,
  }));

  let oldDeactivateData = null;
  let newSessionData = null;
  prismaMock.loginSession.updateMany = mock.fn(async (args) => {
    oldDeactivateData = args.data;
    return { count: 1 };
  });
  prismaMock.loginSession.create = mock.fn(async (args) => {
    newSessionData = args.data;
    return args.data;
  });

  const res = makeRes();
  await refreshAccessToken({ body: { refreshToken: rawToken }, headers: {} }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.ok(res.body.token);
  assert.ok(res.body.refreshToken);
  assert.notEqual(res.body.refreshToken, rawToken);
  assert.equal(oldDeactivateData.isActive, false);
  // Keep old refreshTokenHash intact (do not overwrite with null) for replay detection
  assert.equal('refreshTokenHash' in oldDeactivateData, false);
  assert.equal(newSessionData.tokenFamily, 'fam-1');
  assert.notEqual(newSessionData.refreshTokenHash, hashed);
});

test('updateSubscriptionStatus ignores client status and sets INACTIVE when no active SUCCESSFUL payment exists', async () => {
  let paymentWhere = null;
  let updateData = null;
  prismaMock.payment.findFirst = mock.fn(async (args) => {
    paymentWhere = args.where;
    return null;
  });
  prismaMock.appUser.update = mock.fn(async (args) => {
    updateData = args.data;
    return { id: USER_ID, ...args.data };
  });

  const res = makeRes();
  await updateSubscriptionStatus(
    { params: { userId: USER_ID }, user: { id: USER_ID, role: 'USER' }, body: { status: 'ACTIVE' } },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(paymentWhere.status, 'SUCCESSFUL');
  assert.equal(paymentWhere.featureType, 'VIDEO');
  assert.ok('lte' in paymentWhere.startDate);
  assert.ok('gt' in paymentWhere.endDate);
  assert.equal(updateData.videoSubscriptionStatus, 'INACTIVE');
  assert.equal('subscriptionStatus' in updateData, false);
});

test('requestAccountDeletion returns 409 PENDING_WITHDRAWAL and does not refund pending withdrawals', async () => {
  const pwHash = await bcrypt.hash('StrongPass123', 4);
  prismaMock.appUser.findUnique = mock.fn(async () => ({
    id: USER_ID,
    email: 'u@example.com',
    password: pwHash,
    twoFactorEnabled: false,
    deletedAt: null,
  }));
  prismaMock.rewardRedemption.count = mock.fn(async () => 1);

  const res = makeRes();
  await requestAccountDeletion(
    { user: { id: USER_ID }, body: { password: 'StrongPass123' } },
    res,
  );

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'PENDING_WITHDRAWAL');
  assert.equal(prismaMock.appUser.update.mock.callCount(), 0);
});

test('verify2FALoginCode resets attempts after an expired lockout instead of re-locking immediately', async () => {
  const preAuth = signPreAuthToken(USER_ID);
  const storedHash = crypto.createHash('sha256').update('123456').digest('hex');
  prismaMock.appUser.findUnique = mock.fn(async () => ({
    id: USER_ID,
    twoFactorEnabled: true,
    twoFactorCode: storedHash,
    twoFactorCodeExpiry: new Date(Date.now() + 60_000),
    twoFactorAttempts: 5,
    twoFactorLockedUntil: new Date(Date.now() - 10_000),
    deletedAt: null,
  }));
  let capturedUpdate = null;
  prismaMock.appUser.update = mock.fn(async (args) => {
    capturedUpdate = args.data;
    return { id: USER_ID, ...args.data };
  });

  const res = makeRes();
  await verify2FALoginCode({ body: { preAuthToken: preAuth, code: '999999' } }, res);

  assert.equal(res.statusCode, 400);
  assert.equal(capturedUpdate.twoFactorAttempts, 1);
  assert.equal(capturedUpdate.twoFactorLockedUntil, null);
});

test('signOut unbinds Apple App Attest key only when matching appleAttestKeyId is provided', async () => {
  let capturedWhere = null;
  let capturedData = null;
  prismaMock.appUser.updateMany = mock.fn(async (args) => {
    capturedWhere = args.where;
    capturedData = args.data;
    return { count: 1 };
  });

  const resWithKey = makeRes();
  await signOut(
    {
      user: { id: USER_ID, sid: SID_ACTIVE },
      headers: {},
      body: { appleAttestKeyId: '  apple-key-123  ' },
    },
    resWithKey,
  );

  assert.equal(resWithKey.statusCode, 200);
  assert.equal(resWithKey.body.appleAttestUnbound, true);
  assert.deepEqual(capturedWhere, { id: USER_ID, appleAttestKeyId: 'apple-key-123' });
  assert.deepEqual(capturedData, {
    appleAttestKeyId: null,
    appleAttestPublicKey: null,
    appleAttestSignCount: 0,
    appleAttestVerifiedAt: null,
    appleAttestEnvironment: null,
  });

  prismaMock.appUser.updateMany = mock.fn(async () => {
    throw new Error('db down');
  });
  const resDbError = makeRes();
  await signOut(
    {
      user: { id: USER_ID, sid: SID_ACTIVE },
      headers: {},
      body: { appleAttestKeyId: 'apple-key-123' },
    },
    resDbError,
  );
  assert.equal(resDbError.statusCode, 200);
  assert.equal(resDbError.body.appleAttestUnbound, false);

  prismaMock.appUser.updateMany = mock.fn(async () => ({ count: 1 }));
  prismaMock.appUser.updateMany.mock.resetCalls();
  const resWithoutKey = makeRes();
  await signOut(
    { user: { id: USER_ID, sid: SID_ACTIVE }, headers: {}, body: {} },
    resWithoutKey,
  );
  assert.equal(resWithoutKey.statusCode, 200);
  assert.equal('appleAttestUnbound' in resWithoutKey.body, false);
  assert.equal(prismaMock.appUser.updateMany.mock.callCount(), 0);
});

test('requestAccountDeletion clears Apple App Attest fields', async () => {
  const pwHash = await bcrypt.hash('StrongPass123', 4);
  prismaMock.appUser.findUnique = mock.fn(async () => ({
    id: USER_ID,
    email: 'u@example.com',
    password: pwHash,
    twoFactorEnabled: false,
    deletedAt: null,
  }));
  prismaMock.rewardRedemption.count = mock.fn(async () => 0);

  let capturedData = null;
  prismaMock.appUser.update = mock.fn(async (args) => {
    capturedData = args.data;
    return { id: USER_ID, ...args.data };
  });

  const res = makeRes();
  await requestAccountDeletion(
    { user: { id: USER_ID }, body: { password: 'StrongPass123' } },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(capturedData.appleAttestKeyId, null);
  assert.equal(capturedData.appleAttestPublicKey, null);
  assert.equal(capturedData.appleAttestSignCount, 0);
  assert.equal(capturedData.appleAttestVerifiedAt, null);
  assert.equal(capturedData.appleAttestEnvironment, null);
});

test('refreshAccessToken recovers one-shot replay inside grace window by rotating active successor', async () => {
  const staleRaw = crypto.randomBytes(32).toString('hex');
  const staleHash = hashToken(staleRaw);
  const successorHash = hashToken(crypto.randomBytes(32).toString('hex'));
  const logoutTime = new Date(Date.now() - 3_000);

  prismaMock.loginSession.findFirst = mock.fn(async ({ where }) => {
    if (where.isActive === true && where.refreshTokenHash === staleHash) return null;
    if (where.isActive === false && where.refreshTokenHash === staleHash) {
      return {
        id: 'stale-1',
        userId: USER_ID,
        tokenFamily: 'fam-grace',
        logoutTime,
        refreshTokenExpiresAt: new Date(Date.now() + 60_000),
      };
    }
    if (where.tokenFamily === 'fam-grace' && where.isActive === false && where.id?.not === 'stale-1') {
      return null;
    }
    if (where.tokenFamily === 'fam-grace' && where.isActive === true) {
      return {
        id: 'succ-1',
        userId: USER_ID,
        tokenFamily: 'fam-grace',
        isActive: true,
        refreshTokenHash: successorHash,
        createdAt: new Date(logoutTime.getTime() + 50),
      };
    }
    return null;
  });

  const updateCalls = [];
  prismaMock.loginSession.updateMany = mock.fn(async (args) => {
    updateCalls.push(args);
    return { count: 1 };
  });
  let createdSession = null;
  prismaMock.loginSession.create = mock.fn(async (args) => {
    createdSession = args.data;
    return args.data;
  });

  const res = makeRes();
  await refreshAccessToken({ body: { refreshToken: staleRaw }, headers: {} }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.ok(res.body.token);
  assert.ok(res.body.refreshToken);
  assert.equal(updateCalls.length, 3);
  assert.equal(updateCalls[0].where.id, 'stale-1');
  assert.equal(updateCalls[0].where.isActive, false);
  assert.equal(updateCalls[0].where.refreshTokenHash, staleHash);
  assert.ok(updateCalls[0].where.refreshTokenExpiresAt?.gt instanceof Date);
  assert.deepEqual(updateCalls[0].data, { refreshTokenExpiresAt: new Date(0) });
  assert.equal('refreshTokenHash' in updateCalls[0].data, false);
  assert.equal(updateCalls[1].where.tokenFamily, 'fam-grace');
  assert.equal(updateCalls[1].where.isActive, false);
  assert.equal(updateCalls[1].where.id?.not, 'succ-1');
  assert.deepEqual(updateCalls[1].where.refreshTokenExpiresAt, { gt: new Date(0) });
  assert.deepEqual(updateCalls[1].data, { refreshTokenExpiresAt: new Date(0) });
  assert.equal(updateCalls[2].where.id, 'succ-1');
  assert.equal(updateCalls[2].data.isActive, false);
  assert.deepEqual(updateCalls[2].data.refreshTokenExpiresAt, new Date(0));
  assert.equal('refreshTokenHash' in updateCalls[2].data, false);
  assert.equal(createdSession.tokenFamily, 'fam-grace');
});

test('refreshAccessToken revokes family on second replay after grace consumption', async () => {
  const staleRaw = crypto.randomBytes(32).toString('hex');
  const staleHash = hashToken(staleRaw);
  const logoutTime = new Date(Date.now() - 2_000);

  prismaMock.loginSession.findFirst = mock.fn(async ({ where }) => {
    if (where.isActive === false && where.refreshTokenHash === staleHash) {
      return {
        id: 'stale-2',
        userId: USER_ID,
        tokenFamily: 'fam-twice',
        logoutTime,
        refreshTokenExpiresAt: new Date(Date.now() + 60_000),
      };
    }
    if (where.tokenFamily === 'fam-twice' && where.isActive === true) {
      return {
        id: 'succ-2',
        userId: USER_ID,
        tokenFamily: 'fam-twice',
        isActive: true,
        refreshTokenHash: 'succ-hash',
      };
    }
    return null;
  });

  let revokedWhere = null;
  prismaMock.loginSession.updateMany = mock.fn(async (args) => {
    if (args.where.id === 'stale-2') return { count: 0 };
    revokedWhere = args.where;
    return { count: 1 };
  });

  const res = makeRes();
  await refreshAccessToken({ body: { refreshToken: staleRaw }, headers: {} }, res);

  assert.equal(res.statusCode, 401);
  assert.deepEqual(revokedWhere, { tokenFamily: 'fam-twice' });
});

test('refreshAccessToken revokes family when replay is outside grace window', async () => {
  const staleRaw = crypto.randomBytes(32).toString('hex');
  const staleHash = hashToken(staleRaw);

  prismaMock.loginSession.findFirst = mock.fn(async ({ where }) => {
    if (where.isActive === false && where.refreshTokenHash === staleHash) {
      return {
        id: 'stale-old',
        userId: USER_ID,
        tokenFamily: 'fam-expired',
        logoutTime: new Date(Date.now() - 30_000),
        refreshTokenExpiresAt: new Date(Date.now() + 60_000),
      };
    }
    return null;
  });

  let revokedWhere = null;
  prismaMock.loginSession.updateMany = mock.fn(async (args) => {
    revokedWhere = args.where;
    return { count: 2 };
  });

  const res = makeRes();
  await refreshAccessToken({ body: { refreshToken: staleRaw }, headers: {} }, res);

  assert.equal(res.statusCode, 401);
  assert.deepEqual(revokedWhere, { tokenFamily: 'fam-expired' });
});

test('refreshAccessToken revokes family when stale token was expired by a later rotation even inside grace window', async () => {
  const staleRaw = crypto.randomBytes(32).toString('hex');
  const staleHash = hashToken(staleRaw);

  prismaMock.loginSession.findFirst = mock.fn(async ({ where }) => {
    if (where.isActive === false && where.refreshTokenHash === staleHash) {
      return {
        id: 'gen-1',
        userId: USER_ID,
        tokenFamily: 'fam-behind',
        logoutTime: new Date(Date.now() - 1_000),
        refreshTokenExpiresAt: new Date(0),
      };
    }
    return null;
  });

  let revokedWhere = null;
  prismaMock.loginSession.updateMany = mock.fn(async (args) => {
    revokedWhere = args.where;
    return { count: 3 };
  });

  const res = makeRes();
  await refreshAccessToken({ body: { refreshToken: staleRaw }, headers: {} }, res);

  assert.equal(res.statusCode, 401);
  assert.deepEqual(revokedWhere, { tokenFamily: 'fam-behind' });
});

test('refreshAccessToken revokes family including active head when displaced successor B is replayed', async () => {
  const displacedRaw = crypto.randomBytes(32).toString('hex');
  const displacedHash = hashToken(displacedRaw);

  prismaMock.loginSession.findFirst = mock.fn(async ({ where }) => {
    if (where.isActive === false && where.refreshTokenHash === displacedHash) {
      return {
        id: 'succ-b',
        userId: USER_ID,
        tokenFamily: 'fam-displaced',
        logoutTime: new Date(Date.now() - 500),
        refreshTokenExpiresAt: new Date(0),
      };
    }
    return null;
  });

  let revokedWhere = null;
  prismaMock.loginSession.updateMany = mock.fn(async (args) => {
    revokedWhere = args.where;
    return { count: 3 };
  });

  const res = makeRes();
  await refreshAccessToken({ body: { refreshToken: displacedRaw }, headers: {} }, res);

  assert.equal(res.statusCode, 401);
  assert.deepEqual(revokedWhere, { tokenFamily: 'fam-displaced' });
});

test('refreshAccessToken serializes competing rotation race and revokes newly committed successor D', async () => {
  const tokenB = crypto.randomBytes(32).toString('hex');
  const hashB = hashToken(tokenB);
  const tokenC = crypto.randomBytes(32).toString('hex');
  const hashC = hashToken(tokenC);
  const future = new Date(Date.now() + 60_000);
  const sessions = new Map([
    [
      'sess-b',
      { id: 'sess-b', userId: USER_ID, tokenFamily: 'fam-race', isActive: false, refreshTokenHash: hashB, refreshTokenExpiresAt: new Date(0), createdAt: new Date(Date.now() - 5_000) },
    ],
    [
      'sess-c',
      { id: 'sess-c', userId: USER_ID, tokenFamily: 'fam-race', isActive: true, refreshTokenHash: hashC, refreshTokenExpiresAt: future, createdAt: new Date(Date.now() - 1_000) },
    ],
  ]);

  let bReadStaleActive = false;
  let injectedD = false;
  const isolationLevels = [];

  prismaMock.loginSession.findFirst = mock.fn(async ({ where }) => {
    if (where.isActive === true && where.refreshTokenHash === hashB && !bReadStaleActive) {
      bReadStaleActive = true;
      return { id: 'sess-b', userId: USER_ID, tokenFamily: 'fam-race', refreshTokenExpiresAt: future };
    }
    for (const s of sessions.values()) {
      if (where.isActive !== undefined && s.isActive !== where.isActive) continue;
      if (where.refreshTokenHash && s.refreshTokenHash !== where.refreshTokenHash) continue;
      if (where.tokenFamily && s.tokenFamily !== where.tokenFamily) continue;
      return { ...s };
    }
    return null;
  });
  prismaMock.loginSession.findUnique = mock.fn(async ({ where }) => {
    const s = sessions.get(where.id);
    return s ? { ...s } : null;
  });
  prismaMock.loginSession.create = mock.fn(async ({ data }) => {
    sessions.set(data.id, { ...data });
    return data;
  });
  prismaMock.loginSession.updateMany = mock.fn(async ({ where, data }) => {
    let count = 0;
    for (const [id, s] of sessions.entries()) {
      if (where.id && typeof where.id === 'string' && id !== where.id) continue;
      if (where.id?.not && id === where.id.not) continue;
      if (where.tokenFamily && s.tokenFamily !== where.tokenFamily) continue;
      if (where.isActive !== undefined && s.isActive !== where.isActive) continue;
      if (where.refreshTokenHash !== undefined) {
        if (typeof where.refreshTokenHash === 'string' && s.refreshTokenHash !== where.refreshTokenHash) continue;
        if (where.refreshTokenHash?.not === null && s.refreshTokenHash === null) continue;
      }
      if (where.refreshTokenExpiresAt?.gt && !(s.refreshTokenExpiresAt > where.refreshTokenExpiresAt.gt)) continue;
      sessions.set(id, { ...s, ...data });
      count += 1;
    }
    return { count };
  });
  prismaMock.$transaction = mock.fn(async (fn, opts) => {
    isolationLevels.push(opts?.isolationLevel);
    if (opts?.isolationLevel === 'Serializable' && bReadStaleActive && !injectedD && isolationLevels.length === 2) {
      injectedD = true;
      const err = new Error('could not serialize access');
      err.code = 'P2034';
      sessions.set('sess-c', { ...sessions.get('sess-c'), isActive: false });
      sessions.set('sess-d', {
        id: 'sess-d',
        userId: USER_ID,
        tokenFamily: 'fam-race',
        isActive: true,
        refreshTokenHash: hashToken(crypto.randomBytes(32).toString('hex')),
        refreshTokenExpiresAt: future,
        createdAt: new Date(),
      });
      throw err;
    }
    return fn(prismaMock);
  });

  const [resB, resC] = await Promise.all([
    (async () => {
      const r = makeRes();
      await refreshAccessToken({ body: { refreshToken: tokenB }, headers: {} }, r);
      return r;
    })(),
    (async () => {
      const r = makeRes();
      await refreshAccessToken({ body: { refreshToken: tokenC }, headers: {} }, r);
      return r;
    })(),
  ]);

  assert.equal(resB.statusCode, 401);
  assert.ok([200, 401].includes(resC.statusCode));
  assert.ok(isolationLevels.every((lvl) => lvl === 'Serializable'));
  const activeAfter = [...sessions.values()].filter((s) => s.isActive);
  assert.equal(activeAfter.length, 0);
});

test('refreshAccessToken retries transient P2034 on rotation and returns 503 on exhaustion without revoking family', async () => {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const hashed = hashToken(rawToken);
  const future = new Date(Date.now() + 60_000);
  prismaMock.loginSession.findFirst = mock.fn(async ({ where }) => {
    if (where.isActive === true && where.refreshTokenHash === hashed) {
      return { id: 'rot-1', userId: USER_ID, tokenFamily: 'fam-retry', refreshTokenExpiresAt: future };
    }
    return null;
  });
  prismaMock.loginSession.findUnique = mock.fn(async () => ({
    id: 'rot-1',
    userId: USER_ID,
    tokenFamily: 'fam-retry',
    isActive: true,
    refreshTokenHash: hashed,
  }));

  let attempts = 0;
  let familyRevoked = false;
  prismaMock.loginSession.updateMany = mock.fn(async (args) => {
    if (args.where.tokenFamily === 'fam-retry' && args.data?.isActive === false) {
      familyRevoked = true;
    }
    return { count: 1 };
  });
  prismaMock.$transaction = mock.fn(async (fn) => {
    attempts += 1;
    if (attempts === 1) {
      const err = new Error('write conflict');
      err.code = 'P2034';
      throw err;
    }
    return fn(prismaMock);
  });

  const okRes = makeRes();
  await refreshAccessToken({ body: { refreshToken: rawToken }, headers: {} }, okRes);
  assert.equal(okRes.statusCode, 200);
  assert.equal(attempts, 2);
  assert.equal(familyRevoked, false);

  attempts = 0;
  prismaMock.$transaction = mock.fn(async () => {
    attempts += 1;
    const err = new Error('persistent write conflict');
    err.code = 'P2034';
    throw err;
  });

  const busyRes = makeRes();
  await refreshAccessToken({ body: { refreshToken: rawToken }, headers: {} }, busyRes);
  assert.equal(busyRes.statusCode, 503);
  assert.equal(attempts, 3);
  assert.equal(familyRevoked, false);
});

test('refreshAccessToken retries transient P2034 on grace recovery and returns 503 on exhaustion without revoking family', async () => {
  const staleRaw = crypto.randomBytes(32).toString('hex');
  const staleHash = hashToken(staleRaw);
  const logoutTime = new Date(Date.now() - 2_000);
  const future = new Date(Date.now() + 60_000);
  prismaMock.loginSession.findFirst = mock.fn(async ({ where }) => {
    if (where.isActive === false && where.refreshTokenHash === staleHash) {
      return {
        id: 'grace-1',
        userId: USER_ID,
        tokenFamily: 'fam-grace-retry',
        logoutTime,
        refreshTokenExpiresAt: future,
      };
    }
    if (where.tokenFamily === 'fam-grace-retry' && where.isActive === true) {
      return {
        id: 'grace-succ',
        userId: USER_ID,
        tokenFamily: 'fam-grace-retry',
        isActive: true,
        refreshTokenHash: 'succ-hash',
      };
    }
    return null;
  });

  let attempts = 0;
  let familyRevoked = false;
  prismaMock.loginSession.updateMany = mock.fn(async (args) => {
    if (args.where.tokenFamily === 'fam-grace-retry' && args.data?.isActive === false) {
      familyRevoked = true;
    }
    return { count: 1 };
  });
  prismaMock.$transaction = mock.fn(async (fn) => {
    attempts += 1;
    if (attempts === 1) {
      const err = new Error('write conflict');
      err.code = 'P2034';
      throw err;
    }
    return fn(prismaMock);
  });

  const okRes = makeRes();
  await refreshAccessToken({ body: { refreshToken: staleRaw }, headers: {} }, okRes);
  assert.equal(okRes.statusCode, 200);
  assert.equal(attempts, 2);
  assert.equal(familyRevoked, false);

  attempts = 0;
  prismaMock.$transaction = mock.fn(async () => {
    attempts += 1;
    const err = new Error('persistent write conflict');
    err.code = 'P2034';
    throw err;
  });

  const busyRes = makeRes();
  await refreshAccessToken({ body: { refreshToken: staleRaw }, headers: {} }, busyRes);
  assert.equal(busyRes.statusCode, 503);
  assert.equal(attempts, 3);
  assert.equal(familyRevoked, false);
});

test('refreshAccessToken rejects soft-deleted user inside grace window without issuing tokens', async () => {
  const staleRaw = crypto.randomBytes(32).toString('hex');
  const staleHash = hashToken(staleRaw);
  prismaMock.appUser.findUnique = mock.fn(async () => ({ id: USER_ID, deletedAt: new Date() }));
  prismaMock.loginSession.findFirst = mock.fn(async ({ where }) => {
    if (where.isActive === false && where.refreshTokenHash === staleHash) {
      return {
        id: 'stale-del',
        userId: USER_ID,
        tokenFamily: 'fam-del',
        logoutTime: new Date(Date.now() - 2_000),
        refreshTokenExpiresAt: new Date(Date.now() + 60_000),
      };
    }
    return null;
  });

  let revokedWhere = null;
  prismaMock.loginSession.updateMany = mock.fn(async (args) => {
    revokedWhere = args.where;
    return { count: 1 };
  });

  const res = makeRes();
  await refreshAccessToken({ body: { refreshToken: staleRaw }, headers: {} }, res);

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.message, 'Account unavailable');
  assert.deepEqual(revokedWhere, { userId: USER_ID, isActive: true });
  assert.equal(prismaMock.loginSession.create.mock.callCount(), 0);
});
