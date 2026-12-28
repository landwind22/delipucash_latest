import { requireOptionalNativeModule } from 'expo-modules-core';

interface NativeDeviceAttestationModule {
  isSupported(): boolean;
  requestPlayIntegrityToken?(nonce: string, cloudProjectNumber?: number | null): Promise<string>;
  generateAppleKey?(): Promise<string>;
  attestAppleKey?(keyId: string, challenge: string): Promise<string>;
  generateAppleAssertion?(keyId: string, clientDataBase64: string): Promise<string>;
}

const nativeModule =
  requireOptionalNativeModule<NativeDeviceAttestationModule>('DeviceAttestation');

export function isNativeAttestationSupported(): boolean {
  try {
    return Boolean(nativeModule?.isSupported());
  } catch {
    return false;
  }
}

export async function requestPlayIntegrityToken(
  nonce: string,
  cloudProjectNumber?: number,
): Promise<string> {
  if (!nativeModule?.requestPlayIntegrityToken) {
    throw new Error('Play Integrity native module is unavailable in this build.');
  }
  return nativeModule.requestPlayIntegrityToken(
    nonce,
    typeof cloudProjectNumber === 'number' && Number.isSafeInteger(cloudProjectNumber) && cloudProjectNumber > 0
      ? cloudProjectNumber
      : null,
  );
}

export async function generateAppleKey(): Promise<string> {
  if (!nativeModule?.generateAppleKey) {
    throw new Error('Apple App Attest native module is unavailable in this build.');
  }
  return nativeModule.generateAppleKey();
}

export async function attestAppleKey(keyId: string, challenge: string): Promise<string> {
  if (!nativeModule?.attestAppleKey) {
    throw new Error('Apple App Attest native module is unavailable in this build.');
  }
  return nativeModule.attestAppleKey(keyId, challenge);
}

export async function generateAppleAssertion(
  keyId: string,
  clientDataBase64: string,
): Promise<string> {
  if (!nativeModule?.generateAppleAssertion) {
    throw new Error('Apple App Attest native module is unavailable in this build.');
  }
  return nativeModule.generateAppleAssertion(keyId, clientDataBase64);
}
