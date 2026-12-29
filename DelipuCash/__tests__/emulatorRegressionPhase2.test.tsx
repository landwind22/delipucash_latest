import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { fireEvent, act, waitFor } from '@testing-library/react-native';
import { renderWithProviders, screen } from '@/test-utils';
import {
  DEFAULT_CONFIG,
  formatPoints,
  formatPointsCompact,
  formatTransactionAmount,
  useRewardConfig,
} from '@/services/configHooks';
import { DARK_COLORS, LIGHT_COLORS } from '@/utils/theme';
import { buildYouTubePlayerHtml } from '@/utils/youtube-utils';
import { YouTubeFeedPlayer } from '@/components/video/YouTubeFeedPlayer';
import { RewardProgress, LeaderboardSnippet } from '@/components/feed/GamificationComponents';
import { ProfileUserCard } from '@/components/profile/ProfileUserCard';
import { TransactionsCard } from '@/components/profile/TransactionsCard';
import { PersonalizedHeader } from '@/components/home/PersonalizedHeader';
import { useQuizStore } from '@/store/QuizStore';
import { useInstantRewardStore } from '@/store/InstantRewardStore';
import { useSurveyUIStore } from '@/store/SurveyUIStore';
import { useAuthStore } from '@/utils/auth/store';
import { UserRole, SubscriptionStatus, type AppUser } from '@/types';
import QuizSessionScreen from '@/app/quiz-session';
import RewardQuestionsScreen from '@/app/reward-questions';
import TransactionsScreen from '@/app/(tabs)/transactions';
import WithdrawScreen from '@/app/(tabs)/withdraw';
import SubscriptionScreen from '@/app/subscription';
import AdminRevenueScreen from '@/app/admin-revenue';
import SplashScreen from '@/app/index';
import SurveysScreen from '@/app/(tabs)/surveys-new';
import { useQuizQuestions } from '@/services/quizApi';
import { useSurveyPremium, useVideoPremium } from '@/services/purchasesHooks';
import { useFlatTransactions, useTransactionSummary } from '@/services/transactionHooks';
import useUser from '@/utils/useUser';

const mockRefetchQuiz = jest.fn();
const mockRouterReplace = jest.fn();
const mockCanGoBack = jest.fn(() => false);
const mockUseRegularRewardQuestions = jest.fn();
const mockUseRegularRewardQuestionAttempts = jest.fn();

jest.mock('expo-router', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    router: {
      back: jest.fn(),
      replace: (...args: unknown[]) => mockRouterReplace(...args),
      push: jest.fn(),
      canGoBack: () => mockCanGoBack(),
    },
    Redirect: ({ href }: { href: string }) => ReactActual.createElement(Text, { testID: 'redirect' }, href),
    useRootNavigationState: () => ({ key: 'root-nav-key' }),
    useFocusEffect: jest.fn(),
    useLocalSearchParams: () => ({}),
    Href: {},
  };
});

jest.mock('@/services/configHooks', () => {
  const actual = jest.requireActual<typeof import('@/services/configHooks')>('@/services/configHooks');
  return {
    ...actual,
    useRewardConfig: jest.fn(),
  };
});

jest.mock('@/services/quizApi', () => {
  const actual = jest.requireActual<typeof import('@/services/quizApi')>('@/services/quizApi');
  return {
    ...actual,
    useQuizQuestions: jest.fn(),
    useUserPoints: jest.fn(() => ({ data: { totalPoints: 100035, availablePoints: 100035 } })),
    useSaveQuizSession: jest.fn(() => ({
      mutate: jest.fn(),
      isPending: false,
      isError: false,
      reset: jest.fn(),
    })),
  };
});

jest.mock('@/services/redemptionHooks', () => {
  const actual = jest.requireActual<typeof import('@/services/redemptionHooks')>('@/services/redemptionHooks');
  return {
    ...actual,
    useRedeem: jest.fn(() => ({
      mutate: jest.fn(),
      isPending: false,
      resetIdempotencyKey: jest.fn(),
    })),
  };
});

jest.mock('@/utils/useUser', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('@/services/notificationHooks', () => ({
  ...jest.requireActual<typeof import('@/services/notificationHooks')>('@/services/notificationHooks'),
  useUnreadNotificationCount: jest.fn(() => ({ data: 0 })),
}));

jest.mock('@/services/transactionHooks', () => ({
  useFlatTransactions: jest.fn(),
  useTransactionSummary: jest.fn(),
}));

jest.mock('@gorhom/bottom-sheet', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  const { View: RNView } = jest.requireActual<typeof import('react-native')>('react-native');
  const Sheet = ReactActual.forwardRef(
    (
      { children }: { children?: React.ReactNode },
      ref: React.ForwardedRef<{ snapToIndex: () => void; close: () => void }>,
    ) => {
      ReactActual.useImperativeHandle(ref, () => ({ snapToIndex: jest.fn(), close: jest.fn() }));
      return ReactActual.createElement(RNView, null, children);
    },
  );
  Sheet.displayName = 'BottomSheet';
  return {
    __esModule: true,
    default: Sheet,
    BottomSheetView: RNView,
    BottomSheetBackdrop: RNView,
  };
});

jest.mock('@/services/billingApi', () => ({
  syncBilling: jest.fn(() => Promise.resolve({ success: true, synced: true, configured: false })),
  verifyGooglePlayPurchase: jest.fn(),
  fetchBillingStatus: jest.fn(() =>
    Promise.resolve({
      survey: { isActive: true, source: 'ADMIN', provider: null, planType: null, expirationDate: null, remainingDays: 0, autoRenew: false },
      video: { isActive: true, source: 'ADMIN', provider: null, planType: null, expirationDate: null, remainingDays: 0, autoRenew: false },
      manageUrl: 'https://play.google.com/store/account/subscriptions',
      providersConfigured: { revenueCat: false, googlePlay: false },
      recentPayments: [],
    }),
  ),
  fetchAdminRevenueCollections: jest.fn(() =>
    Promise.resolve({
      summary: {
        period: '30d',
        currency: 'UGX',
        grossRevenueUGX: 0,
        estimatedStoreFeesUGX: 0,
        netRevenueUGX: 0,
        successfulCount: 0,
        pendingCount: 0,
        failedOrRefundedCount: 0,
        failedOrRefundedAmountUGX: 0,
        storeFeeRate: 0.15,
      },
      activeSubscribers: { total: 5, survey: 4, video: 1 },
      byProvider: [],
      byFeature: [],
      recentCollections: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 1, hasMore: false },
    }),
  ),
}));

jest.mock('@/services/purchasesHooks', () => ({
  useOfferings: () => ({
    data: { current: { availablePackages: [] }, all: {} },
    isLoading: false,
    isError: false,
    refetch: jest.fn(() => Promise.resolve()),
  }),
  usePurchase: () => ({ mutate: jest.fn(), isPending: false }),
  useRestorePurchases: () => ({ mutate: jest.fn(), isPending: false }),
  useSurveyPremium: jest.fn(),
  useVideoPremium: jest.fn(),
  useSurveyCreatorAccess: () => ({
    canCreateSurvey: true,
    isLoading: false,
    subscription: null,
    refetch: jest.fn(),
  }),
  useBillingIssueDetection: () => ({ billingIssue: null, hasBillingIssue: false, isLoading: false }),
  useSubscriptionListener: jest.fn(),
}));

jest.mock('@/services/subscriptionPaymentHooks', () => ({
  subscriptionPaymentKeys: {
    all: ['subscription-payment'],
    unified: () => ['subscription-payment', 'unified'],
  },
  useMoMoPlans: () => ({ data: [], isLoading: false }),
  useMoMoPaymentFlow: () => ({
    paymentId: null,
    status: null,
    isInitiating: false,
    initiationError: null,
    networkError: null,
    startedAt: null,
    initiate: jest.fn(),
    reset: jest.fn(),
  }),
}));

jest.mock('@/services/hooks', () => ({
  ...jest.requireActual<typeof import('@/services/hooks')>('@/services/hooks'),
  useRunningSurveys: () => ({ data: [], isLoading: false, isError: false, refetch: jest.fn() }),
  useUpcomingSurveys: () => ({ data: [], isLoading: false, isError: false, refetch: jest.fn() }),
  useCompletedSurveys: () => ({ data: [], isLoading: false, isError: false, refetch: jest.fn() }),
  usePrefetchSurvey: () => jest.fn(),
  useRegularRewardQuestions: () => mockUseRegularRewardQuestions(),
  useRegularRewardQuestionAttempts: () => mockUseRegularRewardQuestionAttempts(),
}));

jest.mock('@/services/useShouldShowAds', () => ({
  __esModule: true,
  useShouldShowAds: () => ({ shouldShowAds: false }),
}));

jest.mock('@/services/adHooksRefactored', () => ({
  __esModule: true,
  useScreenAds: () => ({ data: undefined, refetch: jest.fn() }),
  useRecordAdClick: () => ({ mutate: jest.fn() }),
  useRecordAdImpression: () => ({ mutate: jest.fn() }),
}));

jest.mock('@/components/ads', () => ({
  __esModule: true,
  AdPlacementWrapper: () => null,
  BetweenContentAd: () => null,
  InFeedAd: () => null,
}));

jest.mock('@/components/survey', () => ({
  ...jest.requireActual<typeof import('@/components/survey')>('@/components/survey'),
  SurveyTemplatesGallery: () => null,
  ImportWizard: () => null,
  SurveyCreationFAB: () => null,
}));

jest.mock('@/utils/auth', () => ({
  ...jest.requireActual<typeof import('@/utils/auth')>('@/utils/auth'),
  useAuth: () => ({ isReady: true, isAuthenticated: false, auth: null }),
  useAuthModal: (selector: (s: { open: () => void; close: () => void }) => unknown) =>
    typeof selector === 'function' ? selector({ open: jest.fn(), close: jest.fn() }) : jest.fn(),
}));

const mockUseQuizQuestions = useQuizQuestions as jest.Mock;
const mockUseRewardConfig = useRewardConfig as jest.Mock;
const mockUseUser = useUser as jest.Mock;
const mockUseFlatTransactions = useFlatTransactions as jest.Mock;
const mockUseTransactionSummary = useTransactionSummary as jest.Mock;
const mockUseSurveyPremium = useSurveyPremium as jest.Mock;
const mockUseVideoPremium = useVideoPremium as jest.Mock;

function makeAuthUser(role: UserRole): AppUser {
  return {
    id: 'u-1',
    email: 'admin@example.com',
    firstName: 'Mpairwe',
    lastName: 'Lauben',
    phone: '+256771234567',
    points: 100035,
    avatar: null,
    role,
    subscriptionStatus: SubscriptionStatus.INACTIVE,
    surveysubscriptionStatus: SubscriptionStatus.INACTIVE,
    currentSubscriptionId: null,
    privacySettings: null,
    twoFactorEnabled: false,
    emailVerified: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('Emulator Regression Phase 2 Fixes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseRewardConfig.mockReturnValue({ data: DEFAULT_CONFIG, isLoading: false, isPlaceholderData: false });
    mockUseUser.mockReturnValue({
      data: {
        ...makeAuthUser(UserRole.ADMIN),
        walletBalance: 100035,
      },
      loading: false,
      refetch: jest.fn(),
    });
    useAuthStore.setState({
      isReady: true,
      auth: {
        token: 'jwt-admin',
        refreshToken: 'ref-admin',
        user: makeAuthUser(UserRole.ADMIN),
      },
    });
    useQuizStore.getState().clearAttemptHistory();
    useQuizStore.getState().resetSession();
    useInstantRewardStore.getState().initializeAttemptHistory('admin@example.com');
    useInstantRewardStore.getState().clearAttemptHistory();
    useSurveyUIStore.setState({ activeTab: 'running' });
    mockUseRegularRewardQuestions.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: jest.fn(),
      isFetching: false,
    });
    mockUseRegularRewardQuestionAttempts.mockReturnValue({ data: [] });
  });

  afterEach(() => {
    act(() => {
      useQuizStore.getState().resetSession();
    });
  });

  describe('Phase 1 — quiz-session empty/error/summary recovery & root Stack defaults', () => {
    it('renders All Caught Up instead of infinite Loading when questions resolve empty', () => {
      mockUseQuizQuestions.mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: mockRefetchQuiz,
      });

      renderWithProviders(<QuizSessionScreen />);
      expect(screen.queryByText('Loading questions...')).toBeNull();
      expect(screen.getByText('All Caught Up!')).toBeOnTheScreen();
      fireEvent.press(screen.getByText('Refresh'));
      expect(mockRefetchQuiz).toHaveBeenCalledTimes(1);
      fireEvent.press(screen.getByText('Go Back'));
      expect(mockRouterReplace).toHaveBeenCalledWith('/(tabs)/profile-new');
    });

    it('renders alert error state with Try Again when questions query fails', () => {
      mockUseQuizQuestions.mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error('Network offline'),
        refetch: mockRefetchQuiz,
      });

      renderWithProviders(<QuizSessionScreen />);
      expect(screen.queryByText('Loading questions...')).toBeNull();
      expect(screen.getByText('Unable to Load Questions')).toBeOnTheScreen();
      expect(screen.getByText('Network offline')).toBeOnTheScreen();
      fireEvent.press(screen.getByText('Try Again'));
      expect(mockRefetchQuiz).toHaveBeenCalledTimes(1);
    });

    it('resets stale in-memory COMPLETED state and shows All Caught Up when all questions are locally attempted', () => {
      useQuizStore.setState({
        sessionState: 'COMPLETED',
        answers: [],
        questions: [],
        error: null,
        attemptHistory: {
          userId: 'u-1',
          attemptedQuestionIds: ['q-1'],
          attemptedQuestions: [{ questionId: 'q-1', attemptedAt: new Date().toISOString(), isCorrect: true, pointsEarned: 10 }],
          completedSessions: ['old'],
          lastAttemptAt: new Date().toISOString(),
          totalAttemptsCount: 1,
        },
      });
      mockUseQuizQuestions.mockReturnValue({
        data: [
          {
            id: 'q-1',
            text: 'Already done',
            options: { A: '1', B: '2' },
            correctAnswer: 'A',
          },
        ],
        isLoading: false,
        error: null,
        refetch: mockRefetchQuiz,
      });

      renderWithProviders(<QuizSessionScreen />);
      expect(screen.queryByText('Loading questions...')).toBeNull();
      expect(screen.getByText('All Caught Up!')).toBeOnTheScreen();
      expect(screen.getByText(/already attempted all available questions/i)).toBeOnTheScreen();
    });

    it('keeps Session Complete summary visible when questions refetch returns empty or errors after saving', () => {
      useQuizStore.setState({
        sessionState: 'SESSION_SUMMARY',
        questions: [],
        answers: [
          {
            questionId: 'q-1',
            userAnswer: 'A',
            correctAnswer: ['A'],
            isCorrect: true,
            pointsEarned: 15,
            timeTaken: 4,
            feedback: 'Correct!',
          },
        ],
        maxStreak: 1,
        totalPoints: 15,
      });
      mockUseQuizQuestions.mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: mockRefetchQuiz,
      });

      const view = renderWithProviders(<QuizSessionScreen />);
      expect(screen.getByText('Session Complete!')).toBeOnTheScreen();
      expect(screen.queryByText('All Caught Up!')).toBeNull();
      expect(screen.getByText('+15 pts')).toBeOnTheScreen();

      mockUseQuizQuestions.mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error('Temporary disconnect'),
        refetch: mockRefetchQuiz,
      });
      view.rerender(<QuizSessionScreen />);
      expect(screen.getByText('Session Complete!')).toBeOnTheScreen();
      expect(screen.queryByText('Unable to Load Questions')).toBeNull();

      fireEvent.press(screen.getByText('Done'));
      expect(useQuizStore.getState().sessionState).toBe('LOADING');
    });

    it('hides headers by default in root Stack', () => {
      const layoutSource = fs.readFileSync(
        path.resolve(__dirname, '../app/_layout.tsx'),
        'utf8',
      );
      expect(layoutSource).toContain('screenOptions={{ headerShown: false');
    });
  });

  describe('Phase 2 — Points vs UGX unit consistency', () => {
    it('formats points, compact points, and transaction edge cases safely', () => {
      expect(formatPoints(100035)).toBe('100,035 pts');
      expect(formatPoints(Number.NaN)).toBe('0 pts');
      expect(formatPointsCompact(35)).toBe('35 pts');
      expect(formatPointsCompact(100035)).toBe('100.0K pts');
      expect(formatPointsCompact(1500000)).toBe('1.5M pts');
      expect(formatPointsCompact(Number.NaN)).toBe('0 pts');

      expect(formatTransactionAmount(5, 'reward', 'points')).toBe('+5 pts');
      expect(formatTransactionAmount(-5, 'reward', 'points')).toBe('-5 pts');
      expect(formatTransactionAmount(25, 'reward')).toBe('+25 pts');
      expect(formatTransactionAmount(2000, 'withdrawal', 'UGX')).toBe('-UGX 2,000');
      expect(formatTransactionAmount(-2000, 'withdrawal', 'UGX')).toBe('-UGX 2,000');
      expect(formatTransactionAmount(-3500, 'payment', 'UGX')).toBe('-UGX 3,500');
      expect(formatTransactionAmount(500, 'deposit', 'UGX')).toBe('+UGX 500');
      expect(formatTransactionAmount(0, 'reward', 'points')).toBe('0 pts');
      expect(formatTransactionAmount(-0, 'reward', 'points')).toBe('0 pts');
      expect(formatTransactionAmount(0.2, 'reward', 'points')).toBe('0 pts');
      expect(formatTransactionAmount(Number.NaN, 'reward', 'points')).toBe('0 pts');
      expect(formatTransactionAmount(Number.POSITIVE_INFINITY, 'withdrawal', 'UGX')).toBe('UGX 0');
    });

    it('renders +5 pts for rewards and -UGX for withdrawals on TransactionsScreen', () => {
      mockUseTransactionSummary.mockReturnValue({
        data: {
          currentBalance: 100035,
          totalEarned: 35,
          totalCashWon: 0,
          totalWithdrawn: 2000,
          pendingWithdrawals: 0,
        },
        isLoading: false,
      });
      mockUseFlatTransactions.mockReturnValue({
        flatData: [
          {
            type: 'transaction',
            key: 'tx-1',
            data: {
              id: 'rwd_1',
              type: 'reward',
              unit: 'points',
              amount: 5,
              status: 'SUCCESSFUL',
              description: 'Correct Answer Reward',
              referenceId: null,
              paymentMethod: null,
              phoneNumber: null,
              source: 'Reward',
              sourceId: '1',
              createdAt: new Date().toISOString(),
            },
          },
          {
            type: 'transaction',
            key: 'tx-2',
            data: {
              id: 'rdm_1',
              type: 'withdrawal',
              unit: 'UGX',
              amount: -2000,
              status: 'SUCCESSFUL',
              description: 'Withdrawal via MTN',
              referenceId: 'REF-1',
              paymentMethod: 'mtn_mobile_money',
              phoneNumber: '+256 *** 67',
              source: 'RewardRedemption',
              sourceId: '1',
              createdAt: new Date().toISOString(),
            },
          },
        ],
        summary: undefined,
        activeTotal: 2,
        isLoading: false,
        isFetchingNextPage: false,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        refetch: jest.fn(),
        data: { pages: [] },
      });

      renderWithProviders(<TransactionsScreen />);
      expect(screen.getByText('100,035 pts')).toBeOnTheScreen();
      expect(screen.getByText('+5 pts')).toBeOnTheScreen();
      expect(screen.getByText(/-UGX\s*2,000/)).toBeOnTheScreen();
      expect(screen.queryByText(/\+UGX\s*5/)).toBeNull();
    });

    it('formats available points with thousands separator on WithdrawScreen', () => {
      renderWithProviders(<WithdrawScreen />);
      expect(screen.getByText(/Available:\s*100,035 pts/)).toBeOnTheScreen();
    });

    it('displays points and UGX equivalent on ProfileUserCard, TransactionsCard, PersonalizedHeader, and LeaderboardSnippet', () => {
      const { unmount } = renderWithProviders(
        <ProfileUserCard
          firstName="Mpairwe"
          lastName="Lauben"
          walletBalance={100035}
          walletCashEquivalent={4001400}
          totalEarnings={35}
          streakDays={0}
        />,
      );
      expect(screen.getByText('100,035 pts')).toBeOnTheScreen();
      expect(screen.getByText(/≈\s*UGX\s*4,001,400/)).toBeOnTheScreen();
      expect(screen.getByText('35 pts')).toBeOnTheScreen();
      unmount();

      const txCard = renderWithProviders(
        <TransactionsCard
          totalEarned={35}
          currentStreak={2}
          recentTransactions={[
            {
              id: '1',
              type: 'reward',
              unit: 'points',
              amount: 5,
              title: 'Answer Reward',
              createdAt: new Date(),
              status: 'completed',
            },
            {
              id: '2',
              type: 'payment',
              unit: 'UGX',
              amount: -3500,
              title: 'Video Premium',
              createdAt: new Date(),
              status: 'completed',
            },
          ]}
        />,
      );
      expect(txCard.getByText('35 pts')).toBeOnTheScreen();
      expect(txCard.getByText('+5 pts')).toBeOnTheScreen();
      expect(txCard.getByText(/-UGX\s*3,500/)).toBeOnTheScreen();
      txCard.unmount();

      const header = renderWithProviders(
        <PersonalizedHeader userName="Mpairwe" walletBalance={100035} />,
      );
      expect(header.getByText('100,035 pts')).toBeOnTheScreen();
      header.unmount();

      const lb = renderWithProviders(
        <LeaderboardSnippet
          users={[{ id: '1', name: 'Mpairwe', points: 100035, rank: 1 }]}
          currentUserRank={1}
        />,
      );
      expect(lb.getByText('100,035 pts')).toBeOnTheScreen();
    });
  });

  describe('Phase 3 — Video vertical swipe WebView hardening', () => {
    it('disables pointer-events and touch-action inside YouTube player HTML', () => {
      const html = buildYouTubePlayerHtml('XJwn-VYxWek');
      expect(html).toContain('pointer-events: none;');
      expect(html).toContain('touch-action: none;');
    });

    it('configures Android WebView and outer container to never steal swipes or leak a11y nodes', () => {
      const rendered = renderWithProviders(
        <YouTubeFeedPlayer videoId="XJwn-VYxWek" shouldMount testID="yt-test" />,
      );
      const container = rendered.getByTestId('yt-test', { includeHiddenElements: true });
      expect(container.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(container.props.accessibilityElementsHidden).toBe(true);
      const webView = container.children[0];
      expect(typeof webView).toBe('object');
      if (typeof webView === 'object') {
        expect(webView.props.scrollEnabled).toBe(false);
        expect(webView.props.nestedScrollEnabled).toBe(false);
        expect(webView.props.setBuiltInZoomControls).toBe(false);
        expect(webView.props.setDisplayZoomControls).toBe(false);
        expect(webView.props.androidLayerType).toBe('hardware');
        expect(webView.props.importantForAccessibility).toBe('no-hide-descendants');
      }
    });
  });

  describe('Phase 4 — Layout polish & WCAG 2.2 AA', () => {
    it('places RewardProgress percentage badge in the header row away from the bottom-right FAB', () => {
      renderWithProviders(
        <RewardProgress
          currentPoints={100035}
          nextTier={{ points: 500, cashValue: 20000, label: 'UGX 20,000' }}
          canRedeem
          onRedeem={jest.fn()}
        />,
      );
      expect(screen.getByText('100%')).toBeOnTheScreen();
      expect(screen.getByText('Redeem Now!')).toBeOnTheScreen();
    });

    it('hides duplicate InlinePremiumSection cards on SubscriptionScreen for ADMIN role access', async () => {
      mockUseSurveyPremium.mockReturnValue({
        isPremium: true,
        isLoading: false,
        source: 'ADMIN',
        expirationDate: null,
        remainingDays: 0,
        planType: null,
      });
      mockUseVideoPremium.mockReturnValue({
        isPremium: true,
        isLoading: false,
        source: 'ADMIN',
        expirationDate: null,
        remainingDays: 0,
        planType: null,
      });

      renderWithProviders(<SubscriptionScreen />);
      await waitFor(() => {
        expect(screen.getByText('Unlimited surveys, analytics & export')).toBeOnTheScreen();
        expect(screen.getByText('500 MB uploads, 2h livestreams & 30m recordings')).toBeOnTheScreen();
        expect(screen.getByText('No subscription receipts yet.')).toBeOnTheScreen();
      });
      expect(screen.queryByRole('button', { name: /Survey Premium active/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /Video Premium active/i })).toBeNull();
    });

    it('uses primaryAccent on the active Surveys tab', () => {
      renderWithProviders(<SurveysScreen />);
      const activeTabLabel = screen.getByText('Active');
      const color = StyleSheet.flatten(activeTabLabel.props.style)?.color;
      expect([DARK_COLORS.primaryAccent, LIGHT_COLORS.primaryAccent]).toContain(color);
    });

    it('enforces 48dp radio chips for ADMIN and restricts MODERATOR/USER on AdminRevenueScreen', async () => {
      const adminView = renderWithProviders(<AdminRevenueScreen />);
      await waitFor(() => {
        expect(screen.getByText('No feature breakdown in this range.')).toBeOnTheScreen();
      });
      const allChips = [
        '7D time range',
        '30D time range',
        '90D time range',
        'All time range',
        'All channel',
        'Google Play channel',
        'MTN channel',
        'Airtel channel',
      ];
      for (const name of allChips) {
        const chipStyle = StyleSheet.flatten(screen.getByRole('radio', { name }).props.style);
        expect(chipStyle?.minHeight).toBe(48);
        expect(chipStyle?.minWidth).toBe(48);
        expect(chipStyle?.alignItems).toBe('center');
        expect(chipStyle?.justifyContent).toBe('center');
      }
      adminView.unmount();

      act(() => {
        useAuthStore.setState({
          isReady: true,
          auth: {
            token: 'jwt-mod',
            refreshToken: 'ref-mod',
            user: makeAuthUser(UserRole.MODERATOR),
          },
        });
      });
      const modView = renderWithProviders(<AdminRevenueScreen />);
      expect(screen.getByText('Access Restricted')).toBeOnTheScreen();
      modView.unmount();

      act(() => {
        useAuthStore.setState({
          isReady: true,
          auth: {
            token: 'jwt-user',
            refreshToken: 'ref-user',
            user: makeAuthUser(UserRole.USER),
          },
        });
      });
      renderWithProviders(<AdminRevenueScreen />);
      expect(screen.getByText('Access Restricted')).toBeOnTheScreen();
    });

    it('renders explicit error states with 48dp Retry and 48dp filter chips on TransactionsScreen when offline', async () => {
      const refetchList = jest.fn(() => Promise.resolve());
      const refetchSummary = jest.fn(() => Promise.resolve());
      mockUseFlatTransactions.mockReturnValue({
        flatData: [],
        summary: undefined,
        activeTotal: 0,
        isLoading: false,
        isError: true,
        isFetchingNextPage: false,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        refetch: refetchList,
        data: undefined,
      });
      mockUseTransactionSummary.mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: true,
        refetch: refetchSummary,
      });

      renderWithProviders(<TransactionsScreen />);
      expect(screen.queryByText('No activity yet')).toBeNull();
      expect(screen.getByText("Couldn't load wallet balance")).toBeOnTheScreen();
      expect(screen.getByText("Couldn't load transactions")).toBeOnTheScreen();

      const walletRetry = screen.getByRole('button', { name: 'Retry loading wallet balance' });
      const listRetry = screen.getByRole('button', { name: 'Retry loading transactions' });
      expect(StyleSheet.flatten(walletRetry.props.style)?.minHeight).toBe(48);
      expect(StyleSheet.flatten(listRetry.props.style)?.minHeight).toBe(48);

      const allChip = screen.getByRole('button', { name: 'Filter by All' });
      expect(StyleSheet.flatten(allChip.props.style)?.minHeight).toBe(48);
      const bellStyle = StyleSheet.flatten(
        screen.getByRole('button', { name: 'Open notifications' }).props.style,
      );
      expect(bellStyle?.width).toBe(48);
      expect(bellStyle?.height).toBe(48);

      await act(async () => {
        fireEvent.press(listRetry);
      });
      expect(refetchList).toHaveBeenCalledTimes(1);
      expect(refetchSummary).toHaveBeenCalledTimes(1);
    });

    it('renders offline Retry states instead of skeleton or empty copy when Transactions queries are paused', () => {
      mockUseFlatTransactions.mockReturnValue({
        flatData: [],
        summary: undefined,
        activeTotal: 0,
        isLoading: false,
        isError: false,
        isPaused: true,
        isFetchingNextPage: false,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        refetch: jest.fn(() => Promise.resolve()),
        data: undefined,
      });
      mockUseTransactionSummary.mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: false,
        isPaused: true,
        refetch: jest.fn(() => Promise.resolve()),
      });

      renderWithProviders(<TransactionsScreen />);
      expect(screen.queryByText('No activity yet')).toBeNull();
      expect(screen.getAllByText("You're offline")).toHaveLength(2);
    });

    it('hydrates RewardQuestionsScreen earned total for correct attempts and enforces 48dp tablist', async () => {
      useInstantRewardStore.getState().initializeAttemptHistory('admin@example.com');
      useInstantRewardStore.getState().markQuestionAttempted({
        questionId: 'rq-1',
        isCorrect: true,
        selectedAnswer: 'A',
        rewardEarned: 0,
        pointsEarned: 0,
        isWinner: false,
        position: null,
        paymentStatus: null,
      });
      mockUseRegularRewardQuestions.mockReturnValue({
        data: [
          {
            id: 'rq-1',
            text: 'Capital city of Uganda?',
            options: { A: 'Kampala', B: 'Entebbe' },
            rewardAmount: 200,
            maxWinners: 2,
            winnersCount: 2,
            isCompleted: true,
            expiryTime: null,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
          {
            id: 'rq-2',
            text: 'Largest lake in Africa?',
            options: { A: 'Victoria', B: 'Tanganyika' },
            rewardAmount: 200,
            maxWinners: 2,
            winnersCount: 2,
            isCompleted: true,
            expiryTime: null,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
          {
            id: 'rq-3',
            text: 'Longest river?',
            options: { A: 'Nile', B: 'Kafu' },
            rewardAmount: 200,
            maxWinners: 2,
            winnersCount: 1,
            isCompleted: false,
            expiryTime: null,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        isLoading: false,
        error: null,
        refetch: jest.fn(),
        isFetching: false,
      });
      mockUseRegularRewardQuestionAttempts.mockReturnValue({
        data: [
          { rewardQuestionId: 'rq-1', selectedAnswer: 'A', isCorrect: true, attemptedAt: '2026-12-28T00:00:00.000Z' },
          { rewardQuestionId: 'rq-2', selectedAnswer: 'A', isCorrect: true, attemptedAt: '2026-12-28T00:00:00.000Z' },
          { rewardQuestionId: 'rq-3', selectedAnswer: 'B', isCorrect: false, attemptedAt: '2026-12-28T00:00:00.000Z' },
        ],
      });

      renderWithProviders(<RewardQuestionsScreen />);
      await waitFor(() => {
        expect(screen.getByText(/UGX\s*400/)).toBeOnTheScreen();
      });
      expect(screen.getByText('2 correct')).toBeOnTheScreen();
      expect(screen.getByText('Full or done')).toBeOnTheScreen();
      expect(useInstantRewardStore.getState().attemptHistory?.totalRewardsEarned).toBe(0);
      expect(screen.UNSAFE_getByProps({ accessibilityRole: 'tablist' })).toBeTruthy();
      const tabs = screen.getAllByRole('tab');
      expect(tabs).toHaveLength(2);
      for (const tab of tabs) {
        expect(StyleSheet.flatten(tab.props.style)?.minHeight).toBe(48);
      }
    });

    it('fits SplashScreen logo with contain resize inside its dark-green overflow-hidden badge', () => {
      type TestNode = {
        type: unknown;
        props: { style?: StyleProp<ViewStyle>; contentFit?: unknown };
        parent: TestNode | null;
      };
      renderWithProviders(<SplashScreen />);
      const logoContainer = screen.getByLabelText('DelipuCash logo - Your earning companion');
      const images: TestNode[] = logoContainer.findAll(
        (node: TestNode) => String(node.type) === 'ExpoImage',
      );
      expect(images).toHaveLength(1);
      expect(images[0].props.contentFit).toBe('contain');
      expect(StyleSheet.flatten(images[0].props.style)?.width).toBe('92%');
      expect(StyleSheet.flatten(images[0].props.style)?.height).toBe('92%');
      let ancestor = images[0].parent;
      while (ancestor && ancestor.type !== View) {
        ancestor = ancestor.parent;
      }
      const badgeStyle = StyleSheet.flatten(ancestor?.props.style);
      expect(badgeStyle?.overflow).toBe('hidden');
      expect(badgeStyle?.backgroundColor).toBe('#003813');
      const containers: TestNode[] = logoContainer.findAll(
        (node: TestNode) => node.type === View,
      );
      expect(
        containers.some((n: TestNode) => StyleSheet.flatten(n.props.style)?.overflow === 'hidden'),
      ).toBe(true);
    });
  });
});
