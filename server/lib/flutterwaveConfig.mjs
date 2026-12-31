import crypto from 'node:crypto';
import axios from 'axios';
import { createPaymentLogger } from './paymentLogger.mjs';
import { getBreaker } from './circuitBreaker.mjs';
import { validateDisbursementAmount } from './amountLimits.mjs';
import { getServerBaseUrl } from './env.ts';
import { redisEnabled, rGet, rSet } from './redis.mjs';

const log = createPaymentLogger('flutterwave');

const TRANSFER_TIMEOUT_MS = 20_000;
const VERIFY_TIMEOUT_MS = 15_000;
const TRANSFER_ID_CACHE_TTL_SEC = 7 * 24 * 60 * 60;
const MAX_LOCAL_TRANSFER_CACHE = 2_000;
const DEFINITE_REJECT_HTTP_STATUSES = new Set([400, 401, 403, 404, 422]);
const DUPLICATE_REF_REGEX = /duplicate|already exist/i;

const localTransferIdCache = new Map();

export function getFlutterwaveBaseUrl() {
  const raw = process.env.FLW_BASE_URL?.trim() || 'https://api.flutterwave.com/v3';
  return raw.replace(/\/+$/, '');
}

export const FLW_BASE_URL = getFlutterwaveBaseUrl();

function getSecretKey() {
  return process.env.FLW_SECRET_KEY?.trim() || '';
}

function getWebhookSecretHash() {
  return process.env.FLW_WEBHOOK_SECRET_HASH?.trim() || process.env.FLW_SECRET_HASH?.trim() || '';
}

export function isFlutterwaveConfigured() {
  return Boolean(getSecretKey());
}

export function isFlutterwaveSandbox() {
  const key = getSecretKey();
  if (key.startsWith('FLWSECK_TEST-')) return true;
  if (key.startsWith('FLWSECK-')) return false;
  return process.env.NODE_ENV !== 'production';
}

export function normalizeFlutterwaveUgandaPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  let normalized = digits;

  if (normalized.startsWith('0') && normalized.length === 10) {
    normalized = `256${normalized.slice(1)}`;
  } else if (/^(7\d{8}|39\d{7})$/.test(normalized)) {
    normalized = `256${normalized}`;
  }

  if (!/^256(7[05678]|39)\d{7}$/.test(normalized)) {
    throw new Error('Invalid Uganda Mobile Money phone number format');
  }

  return normalized;
}

export function detectUgandaNetwork(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  let local = digits;
  if (local.startsWith('256') && local.length === 12) {
    local = `0${local.slice(3)}`;
  } else if (local.length === 9 && /^[37]/.test(local)) {
    local = `0${local}`;
  }
  if (/^0(7[678]|39)\d{7}$/.test(local)) return 'MTN';
  if (/^07[05]\d{7}$/.test(local)) return 'AIRTEL';
  return null;
}

export function resolveUgandaAccountBank(provider) {
  const normalized = typeof provider === 'string' ? provider.trim().toUpperCase() : '';
  if (normalized === 'MTN' && process.env.FLW_UG_MTN_BANK_CODE?.trim()) {
    return process.env.FLW_UG_MTN_BANK_CODE.trim();
  }
  if (normalized === 'AIRTEL' && process.env.FLW_UG_AIRTEL_BANK_CODE?.trim()) {
    return process.env.FLW_UG_AIRTEL_BANK_CODE.trim();
  }
  return process.env.FLW_UG_MOMO_BANK_CODE?.trim() || 'MPS';
}

export function resolveFlutterwaveCallbackUrl() {
  const explicit = process.env.FLW_WEBHOOK_URL?.trim();
  if (explicit && explicit.startsWith('https://')) {
    return explicit;
  }
  const base = getServerBaseUrl();
  if (base.startsWith('https://')) {
    return `${base}/api/payments/webhooks/flutterwave`;
  }
  return undefined;
}

function sha256Equal(a, b) {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function verifyFlutterwaveWebhookHash(req) {
  const secret = getWebhookSecretHash();
  if (!secret) {
    return { ok: false, status: 503, reason: 'webhook_not_configured' };
  }

  const headerVal = req?.headers?.['verif-hash'];
  if (typeof headerVal !== 'string' || !headerVal.trim()) {
    return { ok: false, status: 401, reason: 'missing_verif_hash' };
  }

  if (!sha256Equal(headerVal.trim(), secret)) {
    return { ok: false, status: 401, reason: 'invalid_verif_hash' };
  }

  return { ok: true };
}

export function classifyFlutterwaveTransferStatus(rawStatus) {
  const upper = typeof rawStatus === 'string' ? rawStatus.trim().toUpperCase() : '';
  if (upper === 'SUCCESSFUL') return 'SUCCESSFUL';
  if (upper === 'FAILED') return 'FAILED';
  return 'PENDING';
}

function pruneLocalTransferCache() {
  while (localTransferIdCache.size >= MAX_LOCAL_TRANSFER_CACHE) {
    const oldest = localTransferIdCache.keys().next().value;
    if (oldest === undefined) break;
    localTransferIdCache.delete(oldest);
  }
}

export async function cacheTransferIdForReference(reference, transferId) {
  if (!reference || transferId == null || String(transferId).trim() === '') return;
  const ref = String(reference).trim();
  const tid = String(transferId).trim();
  pruneLocalTransferCache();
  localTransferIdCache.set(ref, tid);
  if (redisEnabled) {
    await rSet(`flw:tid:${ref}`, tid, { ex: TRANSFER_ID_CACHE_TTL_SEC }, 800).catch(() => {});
  }
}

export async function getCachedTransferIdForReference(reference) {
  if (!reference) return null;
  const ref = String(reference).trim();
  const local = localTransferIdCache.get(ref);
  if (local) return local;
  if (redisEnabled) {
    const shared = await rGet(`flw:tid:${ref}`, 800).catch(() => null);
    if (typeof shared === 'string' && shared.trim()) {
      pruneLocalTransferCache();
      localTransferIdCache.set(ref, shared.trim());
      return shared.trim();
    }
  }
  return null;
}

export function resetFlutterwaveCacheForTests() {
  localTransferIdCache.clear();
}

function parseTransferRecord(data, fallbackTransferId = null) {
  if (!data || typeof data !== 'object') {
    return {
      state: 'NOT_FOUND',
      transferId: fallbackTransferId,
      reference: null,
      amount: NaN,
      currency: '',
      accountNumber: null,
      completeMessage: null,
      rawStatus: null,
    };
  }
  const amount = Number(data.amount);
  return {
    state: classifyFlutterwaveTransferStatus(data.status),
    transferId: data.id != null ? String(data.id) : fallbackTransferId,
    reference: typeof data.reference === 'string' ? data.reference : null,
    amount: Number.isFinite(amount) ? amount : NaN,
    currency: typeof data.currency === 'string' ? data.currency.trim().toUpperCase() : '',
    accountNumber: data.account_number != null ? String(data.account_number) : null,
    completeMessage: typeof data.complete_message === 'string' ? data.complete_message : null,
    rawStatus: typeof data.status === 'string' ? data.status.trim().toUpperCase() : null,
  };
}

export async function initiateFlutterwaveTransfer({
  amount,
  phoneNumber,
  provider,
  beneficiaryName,
  reference,
  narration,
  meta,
}) {
  const ref = reference || crypto.randomUUID();
  const secretKey = getSecretKey();
  if (!secretKey) {
    log.error('FLW_SECRET_KEY is not configured — cannot initiate transfer', { reference: ref });
    return {
      dispatched: false,
      pending: false,
      definiteFailure: true,
      transferId: null,
      reference: ref,
      retryable: false,
      message: 'Flutterwave secret key is not configured',
    };
  }

  let requestDispatched = false;
  try {
    validateDisbursementAmount(amount, provider || 'FLUTTERWAVE');
    const accountNumber = normalizeFlutterwaveUgandaPhone(phoneNumber);
    const normalizedProvider = typeof provider === 'string' ? provider.trim().toUpperCase() : null;
    if (normalizedProvider === 'MTN' || normalizedProvider === 'AIRTEL') {
      const detected = detectUgandaNetwork(accountNumber);
      if (detected !== normalizedProvider) {
        throw new Error(`Phone number does not match ${normalizedProvider} network prefix`);
      }
    }

    const callbackUrl = resolveFlutterwaveCallbackUrl();
    const rawDebitCurrency = process.env.FLW_DEBIT_CURRENCY?.trim().toUpperCase() || 'UGX';
    const isValidDebitCurrency = /^[A-Z]{3}$/.test(rawDebitCurrency);
    if (!isValidDebitCurrency) {
      log.warn('Invalid FLW_DEBIT_CURRENCY format — defaulting to UGX', { value: rawDebitCurrency });
    }
    const debitCurrency = isValidDebitCurrency ? rawDebitCurrency : 'UGX';
    const payload = {
      account_bank: resolveUgandaAccountBank(normalizedProvider),
      account_number: accountNumber,
      amount: Math.trunc(amount),
      currency: 'UGX',
      debit_currency: debitCurrency,
      beneficiary_name:
        beneficiaryName && String(beneficiaryName).trim()
          ? String(beneficiaryName).trim().slice(0, 100)
          : 'DelipuCash User',
      narration: String(narration || 'DelipuCash reward payout').slice(0, 100),
      reference: ref,
      ...(callbackUrl ? { callback_url: callbackUrl } : {}),
      ...(meta && typeof meta === 'object' ? { meta } : {}),
    };

    const response = await getBreaker('flutterwave').exec(() => {
      requestDispatched = true;
      return axios.post(`${getFlutterwaveBaseUrl()}/transfers`, payload, {
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        timeout: TRANSFER_TIMEOUT_MS,
      });
    });

    const body = response?.data || {};
    if (String(body.status || '').toLowerCase() === 'error') {
      const msg = String(body.message || 'Flutterwave transfer error');
      if (DUPLICATE_REF_REGEX.test(msg)) {
        log.warn('Flutterwave duplicate reference returned — holding PENDING', { reference: ref });
        return {
          dispatched: true,
          pending: true,
          definiteFailure: false,
          transferId: null,
          reference: ref,
          retryable: false,
          message: msg,
        };
      }
      return {
        dispatched: false,
        pending: false,
        definiteFailure: true,
        transferId: null,
        reference: ref,
        retryable: false,
        message: msg,
      };
    }

    const data = body.data || {};
    const transferId = data.id != null ? String(data.id) : null;
    const responseRef = typeof data.reference === 'string' && data.reference.trim()
      ? data.reference.trim()
      : ref;
    const status = classifyFlutterwaveTransferStatus(data.status);

    if (status === 'FAILED') {
      return {
        dispatched: true,
        pending: false,
        definiteFailure: true,
        transferId,
        reference: responseRef,
        retryable: false,
        message: data.complete_message || body.message || 'Transfer rejected by Flutterwave',
      };
    }

    if (transferId) {
      await cacheTransferIdForReference(responseRef, transferId);
    }

    log.info('Flutterwave transfer initiated — awaiting webhook confirmation', {
      reference: responseRef,
      transferId,
      rawStatus: data.status || 'NEW',
      provider: normalizedProvider,
    });

    return {
      dispatched: true,
      pending: true,
      definiteFailure: false,
      transferId,
      reference: responseRef,
      rawStatus: typeof data.status === 'string' ? data.status.trim().toUpperCase() : 'NEW',
      message: data.complete_message || body.message || 'Transfer queued via Flutterwave',
    };
  } catch (error) {
    const httpStatus = error?.response?.status;
    const errMsg = String(error?.response?.data?.message || error?.message || '');

    if (DUPLICATE_REF_REGEX.test(errMsg)) {
      log.warn('Flutterwave duplicate reference error — holding PENDING', { reference: ref });
      return {
        dispatched: true,
        pending: true,
        definiteFailure: false,
        transferId: null,
        reference: ref,
        retryable: false,
        message: errMsg,
      };
    }

    const definiteReject =
      !requestDispatched ||
      error?.circuitOpen === true ||
      (httpStatus !== undefined && DEFINITE_REJECT_HTTP_STATUSES.has(httpStatus));

    log.error('Flutterwave transfer error', {
      reference: ref,
      status: httpStatus,
      requestDispatched,
      definiteReject,
      message: errMsg,
    });

    if (definiteReject) {
      return {
        dispatched: false,
        pending: false,
        definiteFailure: true,
        transferId: null,
        reference: ref,
        retryable: false,
        message: errMsg || 'Transfer rejected',
      };
    }

    return {
      dispatched: true,
      pending: true,
      definiteFailure: false,
      transferId: null,
      reference: ref,
      retryable: true,
      message: errMsg || 'Transfer status pending confirmation',
    };
  }
}

export async function verifyFlutterwaveTransferById(transferId, { throwOnError = false } = {}) {
  const idStr = String(transferId ?? '').trim();
  if (!/^\d+$/.test(idStr)) {
    return { state: 'NOT_FOUND', transferId: idStr || null, reference: null, completeMessage: null };
  }

  const secretKey = getSecretKey();
  if (!secretKey) {
    const err = new Error('FLW_SECRET_KEY is not configured');
    if (throwOnError) throw err;
    log.error('FLW_SECRET_KEY missing during transfer verification', { transferId: idStr });
    return { state: 'PENDING', transferId: idStr, reference: null, completeMessage: null };
  }

  try {
    const response = await axios.get(`${getFlutterwaveBaseUrl()}/transfers/${encodeURIComponent(idStr)}`, {
      headers: {
        Authorization: `Bearer ${secretKey}`,
        Accept: 'application/json',
      },
      timeout: VERIFY_TIMEOUT_MS,
    });
    const parsed = parseTransferRecord(response?.data?.data, idStr);
    if (parsed.reference && parsed.transferId) {
      await cacheTransferIdForReference(parsed.reference, parsed.transferId);
    }
    return parsed;
  } catch (error) {
    if (error?.response?.status === 404) {
      return { state: 'NOT_FOUND', transferId: idStr, reference: null, completeMessage: null };
    }
    log.error('Flutterwave transfer verification error', {
      transferId: idStr,
      status: error?.response?.status,
      message: error?.message,
    });
    if (throwOnError) throw error;
    return { state: 'PENDING', transferId: idStr, reference: null, completeMessage: null };
  }
}

export async function lookupFlutterwaveTransferByReference(reference, { throwOnError = false } = {}) {
  const ref = String(reference ?? '').trim();
  if (!ref) return { state: 'NOT_FOUND', reference: null, transferId: null, completeMessage: null };

  const cachedId = await getCachedTransferIdForReference(ref);
  if (cachedId) {
    const verified = await verifyFlutterwaveTransferById(cachedId, { throwOnError });
    if (verified.state === 'PENDING' && verified.reference === null) {
      return verified;
    }
    if (verified.state !== 'NOT_FOUND' && verified.reference === ref) {
      return verified;
    }
  }

  const secretKey = getSecretKey();
  if (!secretKey) {
    const err = new Error('FLW_SECRET_KEY is not configured');
    if (throwOnError) throw err;
    return { state: 'PENDING', reference: ref, transferId: null, completeMessage: null };
  }

  const MAX_LOOKUP_PAGES = 10;
  try {
    let page = 1;
    let totalPages = 1;
    let exact = null;

    while (page <= totalPages && page <= MAX_LOOKUP_PAGES) {
      const response = await axios.get(`${getFlutterwaveBaseUrl()}/transfers`, {
        params: { reference: ref, page },
        headers: {
          Authorization: `Bearer ${secretKey}`,
          Accept: 'application/json',
        },
        timeout: VERIFY_TIMEOUT_MS,
      });
      const rows = Array.isArray(response?.data?.data) ? response.data.data : [];
      exact = rows.find((item) => item && item.reference === ref) || null;
      if (exact) break;

      const reportedTotalPages = Number(response?.data?.meta?.page_info?.total_pages);
      if (Number.isInteger(reportedTotalPages) && reportedTotalPages > totalPages) {
        totalPages = reportedTotalPages;
      }
      if (totalPages > MAX_LOOKUP_PAGES) break;
      if (rows.length === 0) break;
      page += 1;
    }

    if (!exact) {
      if (totalPages > MAX_LOOKUP_PAGES) {
        log.warn('Flutterwave reference lookup truncated across pages — holding PENDING', {
          reference: ref,
          totalPages,
          maxLookupPages: MAX_LOOKUP_PAGES,
        });
        return {
          state: 'PENDING',
          reference: ref,
          transferId: null,
          completeMessage: 'Transfer lookup truncated across pages',
        };
      }
      return { state: 'NOT_FOUND', reference: ref, transferId: null, completeMessage: null };
    }
    if (exact.id != null) {
      await cacheTransferIdForReference(ref, exact.id);
      return verifyFlutterwaveTransferById(exact.id, { throwOnError });
    }
    return parseTransferRecord(exact);
  } catch (error) {
    if (error?.response?.status === 404) {
      return { state: 'NOT_FOUND', reference: ref, transferId: null, completeMessage: null };
    }
    log.error('Flutterwave reference lookup error', {
      reference: ref,
      status: error?.response?.status,
      message: error?.message,
    });
    if (throwOnError) throw error;
    return { state: 'PENDING', reference: ref, transferId: null, completeMessage: null };
  }
}
