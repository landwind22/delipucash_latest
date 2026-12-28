import React from 'react';
import { Platform } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor, act } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import {
  clearStoredAppleAttestKey,
  getDeviceAttestationHeaders,
  getStoredAppleAttestKey,
  initializeDeviceAttestation,
  registerDeviceAttestationProvider,
  utf8ToStrictBase64,
} from '@/services/deviceAttestation';
import { attestationApi, api, API_ROUTES } from '@/services/api';
import { useDeleteAccountMutation } from '@/services/authHooks';
import { useSaveQuizSession, quizQueryKeys } from '@/services/quizApi';
import { useAuthStore } from '@/utils/auth/store';
import type { AppUser } from '@/types';
import { UserRole, SubscriptionStatus } from '@/types';
import * as nativeAttestation from '@/modules/device-attestation';

jest.mock('expo-secure-store', () => ({
  isAvailableAsync: jest.fn(),
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

jest.mock('@/modules/device-attestation', () => ({
  isNativeAttestationSupported: jest.fn(),
  requestPlayIntegrityToken: jest.fn(),
  generateAppleKey: jest.fn(),
  attestAppleKey: jest.fn(),
  generateAppleAssertion: jest.fn(),
}));

const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(Platform, 'OS');

function setPlatform(os: 'android' | 'ios' | 'web') {
  Object.defineProperty(Platform, 'OS', {
    value: os,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

const TEST_USER: AppUser = {
  id: 'user:123',
  email: 'u@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  phone: '+256771234567',
  points: 0,
  avatar: null,
  role: UserRole.USER,
  subscriptionStatus: SubscriptionStatus.INACTIVE,
  surveysubscriptionStatus: SubscriptionStatus.INACTIVE,
  currentSubscriptionId: null,
  privacySettings: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('services/deviceAttestation', () => {
  const prevProjectNumber = process.env.EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER;

  beforeEach(async () => {
    jest.clearAllMocks();
    registerDeviceAttestationProvider(null);
    (SecureStore.isAvailableAsync as jest.Mock).mockResolvedValue(true);
    await clearStoredAppleAttestKey('user:123');
    jest.clearAllMocks();
    (SecureStore.isAvailableAsync as jest.Mock).mockResolvedValue(true);
    delete process.env.EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER;
    useAuthStore.setState({
      auth: {
        token: 'tok-1',
        refreshToken: 'ref-1',
        user: TEST_USER,
      },
      isReady: true,
    });
  });

  afterEach(() => {
    registerDeviceAttestationProvider(null);
    jest.restoreAllMocks();
    if (originalPlatformDescriptor) {
      Object.defineProperty(Platform, 'OS', originalPlatformDescriptor);
    }
    if (prevProjectNumber === undefined) delete process.env.EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER;
    else process.env.EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER = prevProjectNumber;
  });

  it('utf8ToStrictBase64 matches canonical UTF-8 base64 encoding', () => {
    const samples = ['{"challenge":"abc_123"}', 'DelipuCash UGX 🇺🇬', 'a', 'ab', 'abc'];
    for (const s of samples) {
      expect(utf8ToStrictBase64(s)).toBe(Buffer.from(s, 'utf8').toString('base64'));
    }
  });

  it('Android emits Play Integrity token and nonce headers when supported', async () => {
    setPlatform('android');
    process.env.EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER = '123456789';
    (nativeAttestation.isNativeAttestationSupported as jest.Mock).mockReturnValue(true);
    (nativeAttestation.requestPlayIntegrityToken as jest.Mock).mockResolvedValue('pi-token-xyz');
    jest.spyOn(attestationApi, 'getChallenge').mockResolvedValue({
      success: true,
      data: { success: true, challenge: 'ch-1', nonce: 'nonce-abc', expiresInSeconds: 300 },
    });

    initializeDeviceAttestation();
    const headers = await getDeviceAttestationHeaders();

    expect(nativeAttestation.requestPlayIntegrityToken).toHaveBeenCalledWith('nonce-abc', 123456789);
    expect(headers).toEqual({
      'X-Client-Platform': 'android',
      'X-Play-Integrity-Token': 'pi-token-xyz',
      'X-Play-Integrity-Nonce': 'nonce-abc',
    });
  });

  it('iOS registers key once, persists sanitized keyId in SecureStore, and signs assertion', async () => {
    setPlatform('ios');
    (nativeAttestation.isNativeAttestationSupported as jest.Mock).mockReturnValue(true);
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
    (nativeAttestation.generateAppleKey as jest.Mock).mockResolvedValue('apple-key-1');
    (nativeAttestation.attestAppleKey as jest.Mock).mockResolvedValue('att-obj-b64');
    (nativeAttestation.generateAppleAssertion as jest.Mock).mockResolvedValue('assert-b64');
    const challengeSpy = jest
      .spyOn(attestationApi, 'getChallenge')
      .mockResolvedValueOnce({
        success: true,
        data: { success: true, challenge: 'reg-ch', nonce: 'n1', expiresInSeconds: 300 },
      })
      .mockResolvedValueOnce({
        success: true,
        data: { success: true, challenge: 'assert-ch', nonce: 'n2', expiresInSeconds: 300 },
      });
    const registerSpy = jest.spyOn(attestationApi, 'registerAppleKey').mockResolvedValue({
      success: true,
      data: { success: true, keyId: 'apple-key-1', environment: 'production' },
    });

    initializeDeviceAttestation();
    const headers = await getDeviceAttestationHeaders();

    expect(challengeSpy).toHaveBeenCalledTimes(2);
    expect(nativeAttestation.attestAppleKey).toHaveBeenCalledWith('apple-key-1', 'reg-ch');
    expect(registerSpy).toHaveBeenCalledWith({
      keyId: 'apple-key-1',
      attestationObject: 'att-obj-b64',
      challenge: 'reg-ch',
    });
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('delipucash_apple_attest_key_user_123', 'apple-key-1');

    expect(headers['X-Client-Platform']).toBe('ios');
    expect(headers['X-Apple-Attest-Key-Id']).toBe('apple-key-1');
    expect(headers['X-Apple-Attest-Assertion']).toBe('assert-b64');
    expect(headers['X-Apple-Attest-Challenge']).toBe('assert-ch');
    const parsedClientData = JSON.parse(
      Buffer.from(headers['X-Apple-Attest-Client-Data'], 'base64').toString('utf8'),
    );
    expect(parsedClientData.challenge).toBe('assert-ch');
  });

  it('iOS reuses cached keyId and does not persist failed registrations', async () => {
    setPlatform('ios');
    (nativeAttestation.isNativeAttestationSupported as jest.Mock).mockReturnValue(true);
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('cached-key');
    (nativeAttestation.generateAppleAssertion as jest.Mock).mockResolvedValue('assert-2');
    jest.spyOn(attestationApi, 'getChallenge').mockResolvedValue({
      success: true,
      data: { success: true, challenge: 'assert-ch-2', nonce: 'n', expiresInSeconds: 300 },
    });
    const registerSpy = jest.spyOn(attestationApi, 'registerAppleKey');

    initializeDeviceAttestation();
    const cachedHeaders = await getDeviceAttestationHeaders();
    expect(nativeAttestation.generateAppleKey).not.toHaveBeenCalled();
    expect(registerSpy).not.toHaveBeenCalled();
    expect(cachedHeaders['X-Apple-Attest-Key-Id']).toBe('cached-key');

    await clearStoredAppleAttestKey('user:123');
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
    (nativeAttestation.generateAppleKey as jest.Mock).mockResolvedValue('bad-key');
    (nativeAttestation.attestAppleKey as jest.Mock).mockResolvedValue('bad-att');
    registerSpy.mockResolvedValue({
      success: false,
      error: 'Attestation failed',
      data: { success: false, message: 'Attestation failed' },
    });
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    const fallbackHeaders = await getDeviceAttestationHeaders();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(fallbackHeaders).toEqual({ 'X-Client-Platform': 'ios' });

    await clearStoredAppleAttestKey('user:123');
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('delipucash_apple_attest_key_user_123');
  });

  it('returns bare platform header without calling challenge when native module is unsupported', async () => {
    setPlatform('android');
    (nativeAttestation.isNativeAttestationSupported as jest.Mock).mockReturnValue(false);
    const challengeSpy = jest.spyOn(attestationApi, 'getChallenge');

    initializeDeviceAttestation();
    const headers = await getDeviceAttestationHeaders();

    expect(challengeSpy).not.toHaveBeenCalled();
    expect(headers).toEqual({ 'X-Client-Platform': 'android' });
  });

  it('getStoredAppleAttestKey reads from SecureStore and in-memory cache', async () => {
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('stored-key-99');
    expect(await getStoredAppleAttestKey('user:123')).toBe('stored-key-99');
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith('delipucash_apple_attest_key_user_123');
    expect(await getStoredAppleAttestKey('')).toBeNull();
  });

  it('persists Apple App Attest key to user-scoped SecureStore even if user signed out mid-registration', async () => {
    setPlatform('ios');
    (nativeAttestation.isNativeAttestationSupported as jest.Mock).mockReturnValue(true);
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
    (nativeAttestation.generateAppleKey as jest.Mock).mockResolvedValue('race-key');
    (nativeAttestation.attestAppleKey as jest.Mock).mockResolvedValue('race-att');
    (nativeAttestation.generateAppleAssertion as jest.Mock).mockResolvedValue('race-assert');

    jest.spyOn(attestationApi, 'getChallenge').mockResolvedValue({
      success: true,
      data: { success: true, challenge: 'race-ch', nonce: 'n', expiresInSeconds: 300 },
    });
    jest.spyOn(attestationApi, 'registerAppleKey').mockImplementation(async () => {
      useAuthStore.setState({ auth: null, isReady: true });
      return {
        success: true,
        data: { success: true, keyId: 'race-key', environment: 'production' },
      };
    });

    initializeDeviceAttestation();
    await getDeviceAttestationHeaders();

    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('delipucash_apple_attest_key_user_123', 'race-key');
  });
});

describe('services/quizApi authenticated saveQuizSession flow', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('posts to /api/quiz/sessions via authenticated api client and invalidates balance caches', async () => {
    const postSpy = jest.spyOn(api, 'post').mockResolvedValue({
      data: {
        id: 'quiz_sess_123',
        userId: 'u-1',
        totalPoints: 20,
        correctCount: 2,
        incorrectCount: 0,
        maxStreak: 2,
        currentStreak: 2,
        averageTimePerQuestion: 5,
        startedAt: null,
        completedAt: '2026-12-29T00:00:00.000Z',
        replayed: false,
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useSaveQuizSession(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({
        sessionId: 'quiz_sess_123',
        answers: [{ questionId: 'q-1', selectedAnswer: 'A', timeTaken: 5 }],
      });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(postSpy).toHaveBeenCalledWith(API_ROUTES.quiz.sessions, {
      sessionId: 'quiz_sess_123',
      answers: [{ questionId: 'q-1', selectedAnswer: 'A', timeTaken: 5 }],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: quizQueryKeys.sessions('u-1') });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: quizQueryKeys.userPoints('u-1') });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['quiz', 'questions'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['user'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['rewards'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['transactions'] });
  });

  it('useDeleteAccountMutation clears stored Apple App Attest key even if auth clears in flight', async () => {
    useAuthStore.setState({
      auth: { token: 'tok-del', refreshToken: 'ref-del', user: TEST_USER },
      isReady: true,
    });
    (SecureStore.isAvailableAsync as jest.Mock).mockResolvedValue(true);
    const mockDeleteResponse: Response = {
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ success: true, message: 'Scheduled for deletion', refundedPoints: 0 }),
    } as Response;
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () => {
      useAuthStore.setState({ auth: null, isReady: true });
      return mockDeleteResponse;
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useDeleteAccountMutation(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ password: 'Password123' });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('delipucash_apple_attest_key_user_123');
    expect(useAuthStore.getState().auth).toBeNull();
    fetchSpy.mockRestore();
  });
});
