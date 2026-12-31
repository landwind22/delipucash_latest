export type UgandaMomoProvider = 'MTN' | 'AIRTEL';
export type PayoutPurpose = 'CASH' | 'AIRTIME';

export interface NormalizedUgandaPhone {
  local: string;
  national: string;
  canonical: string;
  display: string;
}

export interface UgandaPhoneValidationResult {
  valid: boolean;
  normalized?: NormalizedUgandaPhone;
  detectedProvider?: UgandaMomoProvider | null;
  error?: string;
}

const UGANDA_LOCAL_REGEX = /^0(7[05678]|39)\d{7}$/;
const MTN_PREFIX_REGEX = /^0(7[678]|39)/;
const AIRTEL_PREFIX_REGEX = /^07[05]/;

export function normalizeUgandaPhone(raw: string): NormalizedUgandaPhone | null {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 13) return null;

  let local = digits;
  if (local.startsWith('256') && local.length === 12) {
    local = `0${local.slice(3)}`;
  } else if (local.length === 9 && /^[37]/.test(local)) {
    local = `0${local}`;
  }

  if (!UGANDA_LOCAL_REGEX.test(local)) return null;

  const national = local.slice(1);
  return {
    local,
    national,
    canonical: `256${national}`,
    display: `+256 ${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`,
  };
}

export function stripUgandaPrefixForInput(raw: string): string {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('256')) {
    digits = digits.slice(3);
  }
  while (digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits.slice(0, 9);
}

export function detectUgandaProvider(raw: string): UgandaMomoProvider | null {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;

  let local = digits;
  if (local.startsWith('256') && local.length >= 5) {
    local = `0${local.slice(3)}`;
  } else if (!local.startsWith('0') && /^[37]/.test(local)) {
    local = `0${local}`;
  }

  if (local.length < 3) return null;
  if (MTN_PREFIX_REGEX.test(local)) return 'MTN';
  if (AIRTEL_PREFIX_REGEX.test(local)) return 'AIRTEL';
  return null;
}

export function validateUgandaPhoneForProvider(
  raw: string,
  provider: UgandaMomoProvider,
): UgandaPhoneValidationResult {
  const normalized = normalizeUgandaPhone(raw);
  if (!normalized) {
    return {
      valid: false,
      detectedProvider: detectUgandaProvider(raw),
      error: 'Enter a valid 9-digit Uganda MTN (076/077/078/039) or Airtel (070/075) number.',
    };
  }

  const detectedProvider = detectUgandaProvider(normalized.local);
  if (detectedProvider && detectedProvider !== provider) {
    const label = detectedProvider === 'MTN' ? 'MTN' : 'Airtel';
    const selectedLabel = provider === 'MTN' ? 'MTN' : 'Airtel';
    return {
      valid: false,
      normalized,
      detectedProvider,
      error: `This looks like an ${label} number — switch provider to ${label} or enter a ${selectedLabel} number.`,
    };
  }

  return {
    valid: true,
    normalized,
    detectedProvider,
  };
}

export function maskUgandaPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 4) return raw;
  return `***${digits.slice(-4)}`;
}

export interface PayoutDisclosureCopy {
  title: string;
  shortDesc: string;
  receiptLabel: string;
  confirmNotice: string;
  processingText: string;
  pendingSubtitle: string;
  successSubtitle: string;
  ussdTip?: string;
}

export function getPayoutDisclosureCopy(
  type: PayoutPurpose,
  provider?: UgandaMomoProvider,
): PayoutDisclosureCopy {
  const providerName = provider === 'AIRTEL' ? 'Airtel Money' : provider === 'MTN' ? 'MTN MoMo' : 'MTN MoMo or Airtel Money';
  const ussd = provider === 'AIRTEL' ? '*185#' : provider === 'MTN' ? '*165#' : '*165# (MTN) or *185# (Airtel)';

  if (type === 'AIRTIME') {
    return {
      title: 'Airtime',
      shortDesc: `Sent via Flutterwave to your ${providerName} wallet for instant airtime purchase`,
      receiptLabel: 'Airtime (via Mobile Money)',
      confirmNotice: `Disbursed via Flutterwave as UGX to your ${providerName} wallet so you can buy airtime immediately via ${ussd}.`,
      processingText: `Initiating Flutterwave transfer to your ${providerName} wallet`,
      pendingSubtitle: `Verifying via Flutterwave — we'll notify you once delivered to your ${providerName} wallet (${ussd})`,
      successSubtitle: `Delivered via Flutterwave to your ${providerName} wallet — buy airtime via ${ussd}`,
      ussdTip: ussd,
    };
  }

  return {
    title: 'Mobile Money',
    shortDesc: `Sent to ${providerName} via Flutterwave`,
    receiptLabel: 'Mobile Money',
    confirmNotice: `Processed securely via Flutterwave to your ${providerName} account. Funds are committed after transfer confirmation.`,
    processingText: `Initiating Flutterwave transfer to your ${providerName} number`,
    pendingSubtitle: `Verifying via Flutterwave — we'll notify you once delivered to ${providerName}`,
    successSubtitle: `Delivered to ${providerName} via Flutterwave`,
  };
}
