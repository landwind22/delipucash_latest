import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {
  attestAppleKey,
  generateAppleAssertion,
  generateAppleKey,
  isNativeAttestationSupported,
  requestPlayIntegrityToken,
} from '@/modules/device-attestation';
import { attestationApi } from '@/services/api';
import { useAuthStore } from '@/utils/auth/store';

export type DeviceAttestationProvider = () => Promise<Record<string, string>>;

let attestationProvider: DeviceAttestationProvider | null = null;
let nativeProviderInitialized = false;
const inFlightAppleRegistrations = new Map<string, Promise<string>>();
const inMemoryAppleKeys = new Map<string, string>();

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function utf8ToStrictBase64(input: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    let code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }

  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : NaN;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : NaN;

    const triplet = (b0 << 16) | ((Number.isNaN(b1) ? 0 : b1) << 8) | (Number.isNaN(b2) ? 0 : b2);
    output += BASE64_ALPHABET[(triplet >> 18) & 0x3f];
    output += BASE64_ALPHABET[(triplet >> 12) & 0x3f];
    output += Number.isNaN(b1) ? '=' : BASE64_ALPHABET[(triplet >> 6) & 0x3f];
    output += Number.isNaN(b2) ? '=' : BASE64_ALPHABET[triplet & 0x3f];
  }
  return output;
}

function getAppleKeyStorageKey(userId: string): string {
  return `delipucash_apple_attest_key_${userId.replace(/[^A-Za-z0-9._-]/g, '_')}`;
}

export async function getStoredAppleAttestKey(userId: string): Promise<string | null> {
  if (!userId) return null;
  const memoryKey = inMemoryAppleKeys.get(userId);
  if (memoryKey) return memoryKey;
  if (!(await SecureStore.isAvailableAsync())) return null;
  return SecureStore.getItemAsync(getAppleKeyStorageKey(userId));
}

export async function clearStoredAppleAttestKey(userId: string): Promise<void> {
  if (!userId) return;
  inMemoryAppleKeys.delete(userId);
  if (!(await SecureStore.isAvailableAsync())) return;
  await SecureStore.deleteItemAsync(getAppleKeyStorageKey(userId));
}

async function ensureAppleAttestKey(userId: string): Promise<string> {
  const memoryKey = inMemoryAppleKeys.get(userId);
  if (memoryKey) return memoryKey;

  const storageKey = getAppleKeyStorageKey(userId);
  const storageAvailable = await SecureStore.isAvailableAsync();
  if (storageAvailable) {
    const cached = await SecureStore.getItemAsync(storageKey);
    if (cached) {
      inMemoryAppleKeys.set(userId, cached);
      return cached;
    }
  }

  const existing = inFlightAppleRegistrations.get(userId);
  if (existing) return existing;

  const registration = (async () => {
    const challengeRes = await attestationApi.getChallenge();
    const challenge = challengeRes.data?.challenge;
    if (!challengeRes.success || !challenge) {
      throw new Error(challengeRes.error || 'Failed to obtain App Attest challenge.');
    }

    const keyId = await generateAppleKey();
    const attestationObject = await attestAppleKey(keyId, challenge);
    const registerRes = await attestationApi.registerAppleKey({
      keyId,
      attestationObject,
      challenge,
    });
    if (!registerRes.success || !registerRes.data?.success) {
      throw new Error(
        registerRes.data?.message || registerRes.error || 'Failed to register Apple App Attest key.',
      );
    }

    if (storageAvailable) {
      await SecureStore.setItemAsync(storageKey, keyId);
    }
    if (useAuthStore.getState().auth?.user?.id === userId) {
      inMemoryAppleKeys.set(userId, keyId);
    }
    return keyId;
  })().finally(() => {
    inFlightAppleRegistrations.delete(userId);
  });

  inFlightAppleRegistrations.set(userId, registration);
  return registration;
}

function parseCloudProjectNumber(): number | undefined {
  const raw = process.env.EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER?.trim();
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function createNativeAttestationProvider(): DeviceAttestationProvider {
  return async (): Promise<Record<string, string>> => {
    if (Platform.OS === 'android') {
      if (!isNativeAttestationSupported()) {
        return { 'X-Client-Platform': 'android' };
      }

      const challengeRes = await attestationApi.getChallenge();
      const nonce = challengeRes.data?.nonce;
      if (!challengeRes.success || !nonce) {
        throw new Error(challengeRes.error || 'Failed to obtain Play Integrity nonce.');
      }

      const token = await requestPlayIntegrityToken(nonce, parseCloudProjectNumber());
      return {
        'X-Client-Platform': 'android',
        'X-Play-Integrity-Token': token,
        'X-Play-Integrity-Nonce': nonce,
      };
    }

    if (Platform.OS === 'ios') {
      if (!isNativeAttestationSupported()) {
        return { 'X-Client-Platform': 'ios' };
      }

      const userId = useAuthStore.getState().auth?.user?.id;
      if (!userId) {
        return { 'X-Client-Platform': 'ios' };
      }

      const keyId = await ensureAppleAttestKey(userId);
      const challengeRes = await attestationApi.getChallenge();
      const challenge = challengeRes.data?.challenge;
      if (!challengeRes.success || !challenge) {
        throw new Error(challengeRes.error || 'Failed to obtain App Attest assertion challenge.');
      }

      const clientDataBase64 = utf8ToStrictBase64(
        JSON.stringify({ challenge, ts: Date.now() }),
      );
      const assertion = await generateAppleAssertion(keyId, clientDataBase64);
      return {
        'X-Client-Platform': 'ios',
        'X-Apple-Attest-Key-Id': keyId,
        'X-Apple-Attest-Assertion': assertion,
        'X-Apple-Attest-Client-Data': clientDataBase64,
        'X-Apple-Attest-Challenge': challenge,
      };
    }

    return { 'X-Client-Platform': Platform.OS };
  };
}

export function registerDeviceAttestationProvider(provider: DeviceAttestationProvider | null): void {
  attestationProvider = provider;
  if (provider === null) {
    nativeProviderInitialized = false;
  }
}

export function initializeDeviceAttestation(): void {
  if (Platform.OS === 'web' || nativeProviderInitialized) return;
  nativeProviderInitialized = true;
  attestationProvider = createNativeAttestationProvider();
}

export async function getDeviceAttestationHeaders(): Promise<Record<string, string>> {
  const baseHeaders: Record<string, string> = {
    'X-Client-Platform': Platform.OS,
  };

  if (!attestationProvider) {
    return baseHeaders;
  }

  try {
    const providerHeaders = await attestationProvider();
    return { ...baseHeaders, ...providerHeaders };
  } catch (err) {
    console.warn(
      '[DeviceAttestation] Failed to generate attestation headers:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return baseHeaders;
  }
}
