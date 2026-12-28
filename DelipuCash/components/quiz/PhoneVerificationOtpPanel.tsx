import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  AccessibilityInfo,
} from 'react-native';
import { AlertCircle, ShieldCheck, RotateCw } from 'lucide-react-native';
import {
  useTheme,
  SPACING,
  TYPOGRAPHY,
  RADIUS,
  BORDER_WIDTH,
  withAlpha,
  ICON_SIZE,
  COMPONENT_SIZE,
} from '@/utils/theme';
import { PrimaryButton } from '@/components/PrimaryButton';
import {
  useSendPhoneVerificationCode,
  useVerifyPhoneCode,
  extractErrorMessage,
} from '@/services/redemptionHooks';
import { maskUgandaPhone } from '@/utils/ugandaPhone';
import { triggerHaptic } from '@/utils/quiz-utils';

const RESEND_COOLDOWN_SECONDS = 60;

export interface PhoneVerificationOtpPanelProps {
  phoneNumber: string;
  maskedPhone?: string;
  onVerified: () => void;
  onBack?: () => void;
  autoSendOnMount?: boolean;
}

export const PhoneVerificationOtpPanel: React.FC<PhoneVerificationOtpPanelProps> = ({
  phoneNumber,
  maskedPhone,
  onVerified,
  onBack,
  autoSendOnMount = true,
}) => {
  const { colors } = useTheme();
  const sendCode = useSendPhoneVerificationCode();
  const verifyCode = useVerifyPhoneCode();

  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const hasAutoSentRef = useRef(false);

  const displayPhone = maskedPhone || maskUgandaPhone(phoneNumber);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleSend = useCallback(async () => {
    setError(null);
    setStatusMessage(null);
    try {
      await sendCode.mutateAsync(phoneNumber);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      const msg = 'Verification code sent to your account email.';
      setStatusMessage(msg);
      AccessibilityInfo.announceForAccessibility(msg);
    } catch (err) {
      const msg = extractErrorMessage(err);
      setError(msg);
      AccessibilityInfo.announceForAccessibility(msg);
    }
  }, [phoneNumber, sendCode]);

  useEffect(() => {
    if (!autoSendOnMount || hasAutoSentRef.current || !phoneNumber) return;
    hasAutoSentRef.current = true;
    void handleSend();
  }, [autoSendOnMount, phoneNumber, handleSend]);

  const handleVerify = useCallback(async () => {
    const cleaned = code.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Enter the 6-digit verification code from your email.');
      return;
    }

    setError(null);
    triggerHaptic('medium');
    try {
      await verifyCode.mutateAsync({ phoneNumber, code: cleaned });
      triggerHaptic('success');
      AccessibilityInfo.announceForAccessibility('Phone number verified. Continuing withdrawal.');
      onVerified();
    } catch (err) {
      triggerHaptic('error');
      const msg = extractErrorMessage(err);
      setError(msg);
      AccessibilityInfo.announceForAccessibility(msg);
    }
  }, [code, phoneNumber, verifyCode, onVerified]);

  const cleanedCode = code.replace(/\D/g, '');

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.iconWrap,
          { backgroundColor: withAlpha(colors.primary, 0.12) },
        ]}
      >
        <ShieldCheck size={ICON_SIZE['2xl']} color={colors.primary} strokeWidth={1.75} />
      </View>

      <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">
        Verify Mobile Money Number
      </Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>
        For payout security, enter the 6-digit code sent to your account email to verify{' '}
        <Text style={[styles.phoneHighlight, { color: colors.text }]}>{displayPhone}</Text>{' '}
        before your first withdrawal.
      </Text>

      <View
        style={[
          styles.inputWrap,
          {
            backgroundColor: colors.card,
            borderColor: error
              ? colors.error
              : cleanedCode.length === 6
                ? colors.success
                : colors.border,
          },
        ]}
      >
        <TextInput
          style={[styles.otpInput, { color: colors.text }]}
          value={code}
          onChangeText={(text) => {
            setCode(text.replace(/\D/g, '').slice(0, 6));
            if (error) setError(null);
          }}
          placeholder="000000"
          placeholderTextColor={colors.textMuted}
          keyboardType="number-pad"
          maxLength={6}
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          accessibilityLabel="6-digit verification code"
          accessibilityHint="Enter the 6-digit code sent to your account email"
        />
      </View>

      {statusMessage && !error && (
        <Text
          style={[styles.statusText, { color: colors.success }]}
          accessibilityLiveRegion="polite"
        >
          {statusMessage}
        </Text>
      )}

      {error && (
        <View
          style={[styles.errorBanner, { backgroundColor: withAlpha(colors.error, 0.1) }]}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          <AlertCircle size={ICON_SIZE.sm} color={colors.error} strokeWidth={1.5} />
          <Text style={[styles.errorText, { color: colors.error }]}>{error}</Text>
        </View>
      )}

      <PrimaryButton
        title="Verify & Continue"
        onPress={handleVerify}
        loading={verifyCode.isPending}
        disabled={cleanedCode.length !== 6 || verifyCode.isPending}
      />

      <TouchableOpacity
        style={styles.resendRow}
        onPress={() => {
          triggerHaptic('light');
          void handleSend();
        }}
        disabled={cooldown > 0 || sendCode.isPending}
        accessibilityRole="button"
        accessibilityLabel={
          cooldown > 0 ? `Resend code available in ${cooldown} seconds` : 'Resend verification code'
        }
        accessibilityState={{ disabled: cooldown > 0 || sendCode.isPending }}
      >
        <RotateCw
          size={ICON_SIZE.sm}
          color={cooldown > 0 ? colors.textMuted : colors.primary}
          strokeWidth={1.8}
        />
        <Text
          style={[
            styles.resendText,
            { color: cooldown > 0 ? colors.textMuted : colors.primary },
          ]}
        >
          {sendCode.isPending
            ? 'Sending code...'
            : cooldown > 0
              ? `Resend code in ${cooldown}s`
              : 'Resend code'}
        </Text>
      </TouchableOpacity>

      {onBack && (
        <PrimaryButton
          title="Back"
          onPress={onBack}
          variant="secondary"
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: SPACING.md,
  },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  title: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.xl,
    textAlign: 'center',
  },
  subtitle: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
    lineHeight: TYPOGRAPHY.fontSize.sm * TYPOGRAPHY.lineHeight.relaxed,
    textAlign: 'center',
  },
  phoneHighlight: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
  },
  inputWrap: {
    borderWidth: BORDER_WIDTH.base,
    borderRadius: RADIUS.base,
    paddingHorizontal: SPACING.md,
    minHeight: COMPONENT_SIZE.input.large,
    justifyContent: 'center',
  },
  otpInput: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize['3xl'],
    letterSpacing: 10,
    textAlign: 'center',
    paddingVertical: SPACING.sm,
  },
  statusText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
    textAlign: 'center',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
  },
  errorText: {
    flex: 1,
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  resendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
    minHeight: COMPONENT_SIZE.touchTarget,
  },
  resendText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
});

export default PhoneVerificationOtpPanel;
