import React from 'react';
import { Alert, Modal, ScrollView, Text } from 'react-native';
import { renderHook } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderWithProviders, screen, fireEvent, waitFor, act } from '@/test-utils';
import {
  normalizeUgandaPhone,
  stripUgandaPrefixForInput,
  detectUgandaProvider,
  validateUgandaPhoneForProvider,
  getPayoutDisclosureCopy,
} from '@/utils/ugandaPhone';
import { RewardSessionSummary } from '@/components/quiz/RewardSessionSummary';
import { RedemptionModal } from '@/components/quiz/RedemptionModal';
import { SessionClosedModal } from '@/components/quiz/SessionClosedModal';
import WithdrawScreen from '@/app/(tabs)/withdraw';
import * as configHooks from '@/services/configHooks';
import * as redemptionHooks from '@/services/redemptionHooks';
import { rewardsApi } from '@/services/api';
import { pointsToCash as quizPointsToCash, getRedemptionOptions as getQuizRedemptionOptions } from '@/services/quizApi';
import useUser from '@/utils/useUser';

jest.mock('expo-router', () => ({
  __esModule: true,
  router: {
    back: jest.fn(),
    push: jest.fn(),
    replace: jest.fn(),
    canGoBack: jest.fn(() => false),
  },
}));

jest.mock('@/utils/useUser', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('@/services/notificationHooks', () => ({
  useUnreadNotificationCount: () => ({ data: 0 }),
}));

jest.mock('@/services/api', () => {
  const actual = jest.requireActual('@/services/api');
  return {
    ...actual,
    rewardsApi: {
      ...actual.rewardsApi,
      sendPhoneVerificationCode: jest.fn(),
      verifyPhoneCode: jest.fn(),
      redeem: jest.fn(),
    },
  };
});

const DEFAULT_MOCK_CONFIG: configHooks.RewardConfig = {
  surveyCompletionPoints: 10,
  pointsToCashNumerator: 2000,
  pointsToCashDenominator: 50,
  minWithdrawalPoints: 50,
  defaultRegularRewardAmount: 200,
  defaultInstantRewardAmount: 500,
  referralBonusPoints: 60,
};

describe('utils/ugandaPhone', () => {
  it('normalizes +256, 0-prefixed, and 9-digit Uganda numbers consistently', () => {
    const a = normalizeUgandaPhone('+256 771 234 567');
    const b = normalizeUgandaPhone('0771234567');
    const c = normalizeUgandaPhone('771234567');

    expect(a).toEqual(b);
    expect(b).toEqual(c);
    expect(a?.canonical).toBe('256771234567');
    expect(a?.local).toBe('0771234567');
    expect(a?.national).toBe('771234567');
    expect(a?.display).toBe('+256 771 234 567');
  });

  it('strips +256, 256, and leading 0 for prefix-safe input without duplication', () => {
    expect(stripUgandaPrefixForInput('+256771234567')).toBe('771234567');
    expect(stripUgandaPrefixForInput('256 701 234 567')).toBe('701234567');
    expect(stripUgandaPrefixForInput('0781234567')).toBe('781234567');
    expect(stripUgandaPrefixForInput('00771234567899')).toBe('771234567');
  });

  it('detects MTN vs Airtel prefixes and rejects carrier mismatches', () => {
    expect(detectUgandaProvider('0771234567')).toBe('MTN');
    expect(detectUgandaProvider('0391234567')).toBe('MTN');
    expect(detectUgandaProvider('0701234567')).toBe('AIRTEL');
    expect(detectUgandaProvider('0751234567')).toBe('AIRTEL');

    const mismatch = validateUgandaPhoneForProvider('0771234567', 'AIRTEL');
    expect(mismatch.valid).toBe(false);
    expect(mismatch.detectedProvider).toBe('MTN');
    expect(mismatch.error).toMatch(/MTN/i);

    const valid = validateUgandaPhoneForProvider('+256701234567', 'AIRTEL');
    expect(valid.valid).toBe(true);
    expect(valid.normalized?.canonical).toBe('256701234567');
  });

  it('returns honest Mobile Money disclosure copy for AIRTIME via Flutterwave', () => {
    const copy = getPayoutDisclosureCopy('AIRTIME', 'MTN');
    expect(copy.shortDesc).toMatch(/MTN MoMo wallet/i);
    expect(copy.shortDesc).toMatch(/Flutterwave/i);
    expect(copy.confirmNotice).toMatch(/\*165#/);
    expect(copy.pendingSubtitle).toMatch(/Flutterwave/i);
  });
});

describe('RewardSessionSummary visibility, contrast, and math', () => {
  beforeEach(() => {
    jest.spyOn(configHooks, 'useRewardConfig').mockReturnValue({
      data: DEFAULT_MOCK_CONFIG,
    } as ReturnType<typeof configHooks.useRewardConfig>);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders Redeem Rewards (Mobile Money & Airtime) before adSlot with honest Airtime copy', () => {
    const onRedeemCash = jest.fn();
    const onRedeemAirtime = jest.fn();

    renderWithProviders(
      <RewardSessionSummary
        visible
        totalQuestions={5}
        correctAnswers={4}
        incorrectAnswers={1}
        totalEarned={2000}
        sessionEarnings={2000}
        sessionPoints={50}
        totalBalance={4000}
        canRedeemRewards
        onRedeemCash={onRedeemCash}
        onRedeemAirtime={onRedeemAirtime}
        lastRedemption={{ provider: 'MTN', phoneNumber: '0771234567' }}
        onQuickRedeem={jest.fn()}
        adSlot={<Text testID="summary-ad-slot">Sponsored Ad</Text>}
      />,
    );

    const json = JSON.stringify(screen.toJSON());
    const redeemPos = json.indexOf('Redeem Rewards');
    const adPos = json.indexOf('Sponsored Ad');
    expect(redeemPos).toBeGreaterThan(-1);
    expect(adPos).toBeGreaterThan(redeemPos);

    expect(screen.getByText(/wallet for instant airtime purchase/i)).toBeTruthy();

    expect(json).not.toContain('"color":"#FFCC00"');
    expect(json).toContain('"backgroundColor":"#FFCC00"');
    expect(json).toContain('"color":"#18181D"');

    fireEvent.press(screen.getByLabelText(/Redeem as cash via mobile money/i));
    fireEvent.press(screen.getByLabelText(/Redeem as airtime via mobile money/i));
    expect(onRedeemCash).toHaveBeenCalledTimes(1);
    expect(onRedeemAirtime).toHaveBeenCalledTimes(1);
  });

  it('uses DEFAULT_CONFIG fallback and clamps remaining UGX >= 0 when rewardConfig is undefined', () => {
    jest.spyOn(configHooks, 'useRewardConfig').mockReturnValue({
      data: undefined,
    } as ReturnType<typeof configHooks.useRewardConfig>);

    renderWithProviders(
      <RewardSessionSummary
        visible
        totalQuestions={5}
        correctAnswers={2}
        incorrectAnswers={3}
        totalEarned={1000}
        sessionEarnings={1000}
        totalBalance={5000}
        canRedeemRewards={false}
      />,
    );

    expect(screen.getByText('You have enough to unlock redemption!')).toBeTruthy();
    expect(screen.queryByText(/-\d/)).toBeNull();
  });

  it('does not mount hidden adSlot or modal contents while keeping Modal mounted for onDismiss', () => {
    const rendered = renderWithProviders(
      <RewardSessionSummary
        visible={false}
        totalQuestions={5}
        correctAnswers={4}
        incorrectAnswers={1}
        totalEarned={2000}
        sessionEarnings={2000}
        totalBalance={4000}
        canRedeemRewards
        adSlot={<Text>Hidden Ad</Text>}
      />,
    );

    expect(rendered.UNSAFE_queryByType(Modal)).toBeTruthy();
    expect(screen.queryByText('Hidden Ad')).toBeNull();
  });
});

describe('RedemptionModal pre-selection, phone normalization, and 412 OTP flow', () => {
  beforeEach(() => {
    jest.spyOn(configHooks, 'useRewardConfig').mockReturnValue({
      data: DEFAULT_MOCK_CONFIG,
    } as ReturnType<typeof configHooks.useRewardConfig>);
    (rewardsApi.sendPhoneVerificationCode as jest.Mock).mockResolvedValue({
      success: true,
      data: { success: true, expiresIn: 180 },
    });
    (rewardsApi.verifyPhoneCode as jest.Mock).mockResolvedValue({
      success: true,
      data: { success: true, verifiedNumber: '***4567' },
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('skips SELECT_TYPE when only initialType is passed and strips duplicate +256 prefix', () => {
    renderWithProviders(
      <RedemptionModal
        visible
        availableAmount={200}
        initialType="AIRTIME"
        userPhone="+256771234567"
        onClose={jest.fn()}
        onRedeem={jest.fn()}
      />,
    );

    expect(screen.getByText('Select Amount')).toBeTruthy();
    fireEvent.press(screen.getByLabelText(/50 points/));
    expect(screen.getByLabelText('Phone number').props.value).toBe('771234567');
  });

  it('opens VERIFY_PHONE OTP step on 412 PHONE_NOT_VERIFIED, verifies code, and retries redemption', async () => {
    const onRedeem = jest
      .fn()
      .mockResolvedValueOnce({
        success: false,
        errorCode: 'PHONE_NOT_VERIFIED',
        requiresVerification: true,
        maskedPhone: '***4567',
        status: 412,
        message: 'Verify this MoMo number first.',
      })
      .mockResolvedValueOnce({
        success: true,
        redemptionStatus: 'SUCCESSFUL',
        transactionRef: 'tx-after-otp',
      });

    renderWithProviders(
      <RedemptionModal
        visible
        availableAmount={200}
        initialType="CASH"
        initialProvider="MTN"
        initialPhone="+256771234567"
        onClose={jest.fn()}
        onRedeem={onRedeem}
      />,
    );

    fireEvent.press(screen.getByLabelText(/50 points/));
    await waitFor(() => expect(screen.getByText('Confirm & Redeem')).toBeTruthy());

    fireEvent.press(screen.getByText('Confirm & Redeem'));
    await waitFor(() => expect(screen.getByText('Verify Mobile Money Number')).toBeTruthy());
    expect(rewardsApi.sendPhoneVerificationCode).toHaveBeenCalledWith('256771234567');

    fireEvent.changeText(screen.getByLabelText('6-digit verification code'), '123456');
    fireEvent.press(screen.getByText('Verify & Continue'));

    await waitFor(() => expect(rewardsApi.verifyPhoneCode).toHaveBeenCalledWith('256771234567', '123456'));
    await waitFor(() => expect(screen.getByText('Redemption Successful!')).toBeTruthy());
    expect(onRedeem).toHaveBeenCalledTimes(2);
  });

  it('renders Payout Initiated (not Redemption Successful!) when Flutterwave status is PENDING', async () => {
    const onRedeem = jest.fn().mockResolvedValue({
      success: true,
      redemptionStatus: 'PENDING',
      transactionRef: 'tx-flw-pending',
    });

    renderWithProviders(
      <RedemptionModal
        visible
        availableAmount={200}
        initialType="CASH"
        initialProvider="MTN"
        initialPhone="0771234567"
        onClose={jest.fn()}
        onRedeem={onRedeem}
      />,
    );

    fireEvent.press(screen.getByLabelText(/50 points/));
    await waitFor(() => expect(screen.getByText('Review & Confirm')).toBeTruthy());
    fireEvent.press(screen.getByText('Review & Confirm'));
    fireEvent.press(screen.getByText('Confirm & Redeem'));

    await waitFor(() => expect(screen.getByText('Payout Initiated')).toBeTruthy());
    expect(screen.queryByText('Redemption Successful!')).toBeNull();
    expect(screen.getByText(/Verifying via Flutterwave/i)).toBeTruthy();
  });

  it('shows verified-app guidance on 403 INTEGRITY_FAILED and allows back from quick-redeem CONFIRM to ENTER_DETAILS', async () => {
    const onRedeem = jest.fn().mockResolvedValue({
      success: false,
      errorCode: 'INTEGRITY_FAILED',
      status: 403,
      message: 'Official store install required.',
    });

    renderWithProviders(
      <RedemptionModal
        visible
        availableAmount={200}
        initialType="CASH"
        initialProvider="MTN"
        initialPhone="0771234567"
        onClose={jest.fn()}
        onRedeem={onRedeem}
      />,
    );

    fireEvent.press(screen.getByLabelText(/50 points/));
    await waitFor(() => expect(screen.getByText('Review & Confirm')).toBeTruthy());

    fireEvent.press(screen.getByLabelText('Go back'));
    expect(screen.getByText('Payment Details')).toBeTruthy();

    fireEvent.press(screen.getByText('Review & Confirm'));
    fireEvent.press(screen.getByText('Confirm & Redeem'));

    await waitFor(() => expect(screen.getByText('Verified App Required')).toBeTruthy());
    expect(screen.queryByText('Try Again')).toBeNull();
    expect(screen.queryByLabelText('Go back')).toBeNull();
  });

  it('preserves modal step and selected amount when userPhone updates mid-flow', () => {
    const rendered = renderWithProviders(
      <RedemptionModal
        visible
        availableAmount={200}
        initialType="CASH"
        userPhone="0771234567"
        onClose={jest.fn()}
        onRedeem={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByLabelText(/50 points/));
    expect(screen.getByText('Payment Details')).toBeTruthy();

    rendered.rerender(
      <RedemptionModal
        visible
        availableAmount={200}
        initialType="CASH"
        userPhone="+256771234567"
        onClose={jest.fn()}
        onRedeem={jest.fn()}
      />,
    );

    expect(screen.getByText('Payment Details')).toBeTruthy();
  });
});

describe('SessionClosedModal accessibility and split redeem buttons', () => {
  it('enables scrolling, handles Android back button, and fires split redeem callbacks', () => {
    const onExit = jest.fn();
    const onRedeemCash = jest.fn();
    const onRedeemAirtime = jest.fn();

    const rendered = renderWithProviders(
      <SessionClosedModal
        visible
        reason="SLOTS_FULL"
        questionsAnswered={3}
        correctAnswers={2}
        totalEarned={1000}
        totalBalance={4000}
        canRedeem
        onExit={onExit}
        onRedeemCash={onRedeemCash}
        onRedeemAirtime={onRedeemAirtime}
      />,
    );

    const scrollView = rendered.UNSAFE_getByType(ScrollView);
    expect(scrollView.props.scrollEnabled).not.toBe(false);

    const modal = rendered.UNSAFE_getByType(Modal);
    act(() => {
      modal.props.onRequestClose?.();
    });
    expect(onExit).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByText('Mobile Money'));
    fireEvent.press(screen.getByText('Airtime'));
    expect(onRedeemCash).toHaveBeenCalledTimes(1);
    expect(onRedeemAirtime).toHaveBeenCalledTimes(1);
  });
});

describe('WithdrawScreen UGX unit math, Airtime option, and 412 OTP retry', () => {
  beforeEach(() => {
    jest.spyOn(configHooks, 'useRewardConfig').mockReturnValue({
      data: DEFAULT_MOCK_CONFIG,
    } as ReturnType<typeof configHooks.useRewardConfig>);
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (useUser as jest.Mock).mockReturnValue({
      data: {
        id: 'u-1',
        email: 'u@example.com',
        points: 100,
        walletBalance: 100,
        phone: '+256771234567',
      },
      loading: false,
      error: null,
      refetch: jest.fn(),
    });
    (rewardsApi.sendPhoneVerificationCode as jest.Mock).mockResolvedValue({
      success: true,
      data: { success: true, expiresIn: 180 },
    });
    (rewardsApi.verifyPhoneCode as jest.Mock).mockResolvedValue({
      success: true,
      data: { success: true, verifiedNumber: '***4567' },
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('converts points to UGX for max/new-balance, submits AIRTIME, and retries after 412 OTP verification', async () => {
    const mutateMock = jest
      .fn()
      .mockImplementationOnce((_vars, opts) => {
        opts?.onError?.(
          new redemptionHooks.RedemptionApiError('Verify phone first', {
            status: 412,
            code: 'PHONE_NOT_VERIFIED',
            requiresVerification: true,
            maskedPhone: '***4567',
          }),
        );
      })
      .mockImplementationOnce((_vars, opts) => {
        opts?.onSuccess?.({
          success: true,
          transactionRef: 'tx-withdraw-1',
          cashValue: 2000,
          pointsDeducted: 50,
        });
      });

    jest.spyOn(redemptionHooks, 'useRedeem').mockReturnValue({
      mutate: mutateMock,
      resetIdempotencyKey: jest.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof redemptionHooks.useRedeem>);

    renderWithProviders(<WithdrawScreen />);

    expect(screen.getByText(/100 pts/)).toBeTruthy();
    expect(screen.getByText(/UGX\s*4,000/)).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Airtime payout via Mobile Money'));
    fireEvent.press(screen.getByLabelText('Select MTN Mobile Money'));

    expect(screen.getByText(/Max:\s*UGX\s*4,000/)).toBeTruthy();
    expect(screen.getByLabelText('Phone number').props.value).toBe('771234567');

    fireEvent.changeText(screen.getByLabelText('Withdrawal amount'), '2000');
    fireEvent.press(screen.getByLabelText('Continue to confirmation'));

    expect(screen.getAllByText('Confirm Withdrawal').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('50 pts')).toBeTruthy();
    expect(screen.getAllByText(/UGX\s*2,000/).length).toBeGreaterThanOrEqual(2);

    fireEvent.press(screen.getByLabelText('Confirm withdrawal'));
    await waitFor(() => expect(screen.getByText('Verify Mobile Money Number')).toBeTruthy());

    fireEvent.changeText(screen.getByLabelText('6-digit verification code'), '654321');
    fireEvent.press(screen.getByText('Verify & Continue'));

    await waitFor(() => expect(screen.getByText('Withdrawal Initiated')).toBeTruthy());
    expect(screen.getByText(/Verifying via Flutterwave/i)).toBeTruthy();
    expect(mutateMock).toHaveBeenCalledTimes(2);
    expect(mutateMock.mock.calls[0][0]).toMatchObject({
      type: 'AIRTIME',
      provider: 'MTN',
      phoneNumber: '0771234567',
      cashValue: 2000,
      pointsToRedeem: 50,
    });
  });

  it('rounds non-multiple UGX amounts to points increments and resets idempotency key on edit', () => {
    const resetIdempotencyKey = jest.fn();
    jest.spyOn(redemptionHooks, 'useRedeem').mockReturnValue({
      mutate: jest.fn(),
      resetIdempotencyKey,
      isPending: false,
    } as unknown as ReturnType<typeof redemptionHooks.useRedeem>);

    renderWithProviders(<WithdrawScreen />);
    fireEvent.press(screen.getByLabelText('Select MTN Mobile Money'));
    fireEvent.changeText(screen.getByLabelText('Withdrawal amount'), '2010');
    fireEvent.press(screen.getByLabelText('Continue to confirmation'));

    expect(screen.getByText(/Rounded to 51 pts/)).toBeTruthy();
    expect(screen.getAllByText(/UGX\s*2,040/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('49 pts')).toBeTruthy();
    expect(screen.getByText(/UGX\s*1,960/)).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Back to enter details'));
    expect(resetIdempotencyKey).toHaveBeenCalled();
  });

  it('clears idempotencyKey in useRedeem after 502 PAYMENT_FAILED so retry generates a new key', async () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    (rewardsApi.redeem as jest.Mock)
      .mockResolvedValueOnce({
        success: false,
        status: 502,
        data: { error: 'PAYMENT_FAILED', message: 'Transfer rejected' },
      })
      .mockResolvedValueOnce({
        success: true,
        status: 202,
        data: { success: true, status: 'PENDING', transactionRef: 'tx-2', cashValue: 2000, pointsDeducted: 50 },
      });

    const { result } = renderHook(() => redemptionHooks.useRedeem(), { wrapper });
    await act(async () => {
      await result.current
        .mutateAsync({
          pointsToRedeem: 50,
          cashValue: 2000,
          provider: 'MTN',
          phoneNumber: '0771234567',
          type: 'CASH',
        })
        .catch(() => {});
    });
    const firstKey = (rewardsApi.redeem as jest.Mock).mock.calls[0][0].idempotencyKey;
    expect(result.current.idempotencyKeyRef.current).toBeNull();

    await act(async () => {
      await result.current.mutateAsync({
        pointsToRedeem: 50,
        cashValue: 2000,
        provider: 'MTN',
        phoneNumber: '0771234567',
        type: 'CASH',
      });
    });
    const secondKey = (rewardsApi.redeem as jest.Mock).mock.calls[1][0].idempotencyKey;
    expect(secondKey).not.toBe(firstKey);
    client.clear();
  });
});

describe('quizApi pointsToCash DEFAULT_CONFIG alignment', () => {
  it('uses DEFAULT_CONFIG (40 UGX/pt) instead of legacy 100 UGX/pt when config is omitted', () => {
    expect(quizPointsToCash(50)).toBe(2000);
    expect(getQuizRedemptionOptions(200)).toEqual([
      { points: 50, cashValue: 2000, label: '50 points = UGX 2,000' },
      { points: 100, cashValue: 4000, label: '100 points = UGX 4,000' },
    ]);
  });
});
