import { Platform } from 'react-native';
import { renderHook, act, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { createProvidersWrapper, createTestQueryClient } from '@/test-utils';
import { useAuth } from '@/utils/auth/useAuth';
import { useAuthStore } from '@/utils/auth/store';
import { clearStoredAppleAttestKey, getStoredAppleAttestKey } from '@/services/deviceAttestation';
import { UserRole, SubscriptionStatus } from '@/types';
import { useSurveyAttemptStore } from '@/store/SurveyAttemptStore';
import { usePaymentFlowStore } from '@/store/PaymentFlowStore';
import { useSurveyResponseStore } from '@/store/SurveyStore';
import { useAdEventQueueStore } from '@/store/AdEventQueueStore';
import { AdFrequencyManager } from '@/services/adFrequencyManager';
import { useQuizStore } from '@/store/QuizStore';
import { useInstantRewardStore } from '@/store/InstantRewardStore';

jest.mock('expo-router', () => ({
  __esModule: true,
  router: { replace: jest.fn() },
}));

jest.mock('@/services/authHooks', () => ({
  __esModule: true,
  useLoginMutation: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useSignupMutation: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

jest.mock('@/services/purchasesService', () => ({
  __esModule: true,
  purchasesService: { logout: jest.fn(() => Promise.resolve()) },
}));

jest.mock('@/services/deviceAttestation', () => ({
  __esModule: true,
  getStoredAppleAttestKey: jest.fn(() => Promise.resolve(null)),
  clearStoredAppleAttestKey: jest.fn(() => Promise.resolve()),
}));

describe('useAuth.signOut store isolation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({ auth: null, isReady: true });
    useSurveyAttemptStore.getState().reset();
    usePaymentFlowStore.getState().reset();
    useSurveyResponseStore.getState().reset();
    useAdEventQueueStore.getState().clear();
    useQuizStore.getState().resetSession();
    useQuizStore.getState().clearAttemptHistory();
    useInstantRewardStore.getState().resetForUser(null);
  });

  it('resets user-scoped stores including quiz history, instant rewards, and submitted survey attempts', () => {
    useSurveyAttemptStore.setState({
      activeSurveyId: 's-1',
      answers: { q1: 'secret' },
      submissionStatus: 'submitted',
      drafts: {
        's-2': {
          surveyId: 's-2',
          answers: { q1: 'draft' },
          currentIndex: 0,
          startedAt: '2026-12-27T00:00:00.000Z',
          lastSavedAt: '2026-12-27T00:00:00.000Z',
          totalQuestions: 1,
        },
      },
    });
    usePaymentFlowStore.setState({
      preferredMethod: 'MTN_MOMO',
      lastUsedPhone: '+256700000000',
      lastUsedProvider: 'MTN',
    });
    useSurveyResponseStore.setState({
      filters: { searchQuery: 'private-query' },
    });
    useAdEventQueueStore.getState().enqueue({
      kind: 'impression',
      eventId: 'evt-signout',
      payload: { adId: 'ad-1', eventId: 'evt-signout' } as never,
    });
    const adResetSpy = jest.spyOn(AdFrequencyManager, 'reset').mockResolvedValue();
    useQuizStore.setState({
      attemptHistory: {
        userId: 'u-1',
        attemptedQuestionIds: ['q-1'],
        attemptedQuestions: [],
        completedSessions: ['sess-1'],
        lastAttemptAt: '2026-12-27T00:00:00.000Z',
        totalAttemptsCount: 2,
      },
    });
    useInstantRewardStore.setState({
      currentUserEmail: 'user@example.com',
      walletBalance: 5000,
    });

    const queryClient = createTestQueryClient();
    const clearSpy = jest.spyOn(queryClient, 'clear');
    const wrapper = createProvidersWrapper(queryClient);

    const { result } = renderHook(() => useAuth(), { wrapper });
    act(() => {
      result.current.signOut();
    });

    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(useSurveyAttemptStore.getState().activeSurveyId).toBeNull();
    expect(useSurveyAttemptStore.getState().submissionStatus).toBe('idle');
    expect(useSurveyAttemptStore.getState().drafts).toEqual({});
    expect(usePaymentFlowStore.getState().preferredMethod).toBeNull();
    expect(usePaymentFlowStore.getState().lastUsedPhone).toBeNull();
    expect(usePaymentFlowStore.getState().lastUsedProvider).toBeNull();
    expect(useSurveyResponseStore.getState().filters).toEqual({});
    expect(useAdEventQueueStore.getState().pending).toEqual([]);
    expect(adResetSpy).toHaveBeenCalledTimes(1);
    adResetSpy.mockRestore();
    expect(useQuizStore.getState().attemptHistory).toBeNull();
    expect(useInstantRewardStore.getState().currentUserEmail).toBeNull();
    expect(useInstantRewardStore.getState().walletBalance).toBe(0);
    expect(router.replace).toHaveBeenCalledWith('/(auth)/login');
  });

  it('clears stored Apple App Attest key only after server confirms appleAttestUnbound on iOS signOut', async () => {
    const origPlatform = Object.getOwnPropertyDescriptor(Platform, 'OS');
    const mockJsonResponse = (body: object, ok = true): Response =>
      ({
        ok,
        status: ok ? 200 : 500,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => body,
      }) as Response;
    Object.defineProperty(Platform, 'OS', {
      value: 'ios',
      writable: true,
      enumerable: true,
      configurable: true,
    });
    const iosUser = {
      id: 'u-ios-1',
      email: 'ios@example.com',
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
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(mockJsonResponse({ success: true, appleAttestUnbound: true }));
    (getStoredAppleAttestKey as jest.Mock).mockResolvedValue('apple-key-signout');

    try {
      useAuthStore.setState({
        auth: { token: 'tok-ios', refreshToken: 'ref-ios', user: iosUser },
        isReady: true,
      });

      const wrapper = createProvidersWrapper(createTestQueryClient());
      const { result } = renderHook(() => useAuth(), { wrapper });
      act(() => {
        result.current.signOut();
      });

      await waitFor(() => {
        expect(clearStoredAppleAttestKey).toHaveBeenCalledWith('u-ios-1');
      });
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/auth/signout'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ appleAttestKeyId: 'apple-key-signout' }),
        }),
      );
      expect(getStoredAppleAttestKey).toHaveBeenCalledWith('u-ios-1');

      (clearStoredAppleAttestKey as jest.Mock).mockClear();
      fetchSpy.mockResolvedValueOnce(mockJsonResponse({ success: true, appleAttestUnbound: false }));
      useAuthStore.setState({
        auth: { token: 'tok-ios-2', refreshToken: 'ref-ios-2', user: iosUser },
        isReady: true,
      });
      act(() => {
        result.current.signOut();
      });
      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(2);
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(clearStoredAppleAttestKey).not.toHaveBeenCalled();

      (clearStoredAppleAttestKey as jest.Mock).mockClear();
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      fetchSpy.mockRejectedValueOnce(new Error('offline'));
      useAuthStore.setState({
        auth: { token: 'tok-ios-3', refreshToken: 'ref-ios-3', user: iosUser },
        isReady: true,
      });
      act(() => {
        result.current.signOut();
      });
      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(3);
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(clearStoredAppleAttestKey).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    } finally {
      fetchSpy.mockRestore();
      if (origPlatform) {
        Object.defineProperty(Platform, 'OS', origPlatform);
      }
    }
  });
});
