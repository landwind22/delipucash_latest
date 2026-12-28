import { Platform } from 'react-native';

export type DeviceAttestationProvider = () => Promise<Record<string, string>>;

let attestationProvider: DeviceAttestationProvider | null = null;

export function registerDeviceAttestationProvider(provider: DeviceAttestationProvider | null): void {
  attestationProvider = provider;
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
  } catch {
    return baseHeaders;
  }
}
