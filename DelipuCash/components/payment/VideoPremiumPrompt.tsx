import React, { useCallback } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from '@/utils/haptics';
import { Crown, Upload, Wifi, Video, X } from 'lucide-react-native';
import {
  useTheme,
  SPACING,
  TYPOGRAPHY,
  RADIUS,
  BORDER_WIDTH,
  SHADOWS,
  withAlpha,
} from '@/utils/theme';
import { FONT_SCALE } from '@/hooks/useResponsiveLayout';

interface VideoPremiumPromptProps {
  action?: string;
  onDismiss?: () => void;
  onUpgrade?: () => void;
}

export const VideoPremiumPrompt: React.FC<VideoPremiumPromptProps> = ({
  action,
  onDismiss,
  onUpgrade,
}) => {
  const { colors } = useTheme();
  const router = useRouter();

  const features = [
    { icon: Upload, text: 'Upload videos up to 500 MB' },
    { icon: Wifi, text: 'Livestream up to 2 hours' },
    { icon: Video, text: 'Record videos up to 30 minutes' },
  ];

  const handleUpgrade = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (onUpgrade) {
      onUpgrade();
    } else {
      router.push('/video-subscription');
    }
  }, [onUpgrade, router]);

  const handleDismiss = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onDismiss?.();
  }, [onDismiss]);

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.card,
          borderColor: withAlpha(colors.warning, 0.3),
        },
      ]}
      accessibilityLiveRegion="polite"
    >
      {onDismiss && (
        <Pressable
          onPress={handleDismiss}
          style={styles.dismissButton}
          accessibilityRole="button"
          accessibilityLabel="Dismiss upgrade prompt"
        >
          <X size={20} color={colors.textMuted} />
        </Pressable>
      )}

      <View
        style={[styles.iconContainer, { backgroundColor: withAlpha(colors.warning, 0.15) }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Crown size={28} color={colors.warning} />
      </View>

      <Text
        allowFontScaling
        maxFontSizeMultiplier={FONT_SCALE.heading}
        accessibilityRole="header"
        style={[styles.title, { color: colors.text }]}
      >
        Upgrade to Video Premium
      </Text>

      {action && (
        <Text
          allowFontScaling
          maxFontSizeMultiplier={FONT_SCALE.body}
          style={[styles.subtitle, { color: colors.textSecondary }]}
        >
          To {action}, you need a premium subscription.
        </Text>
      )}

      <View style={styles.features} accessibilityRole="list">
        {features.map(({ icon: Icon, text }) => (
          <View key={text} style={styles.featureRow}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Icon size={16} color={colors.success} />
            </View>
            <Text
              allowFontScaling
              maxFontSizeMultiplier={FONT_SCALE.body}
              style={[styles.featureText, { color: colors.text }]}
            >
              {text}
            </Text>
          </View>
        ))}
      </View>

      <Pressable
        onPress={handleUpgrade}
        style={({ pressed }) => [
          styles.cta,
          { backgroundColor: colors.warning, opacity: pressed ? 0.85 : 1 },
        ]}
        accessibilityRole="button"
        accessibilityLabel="Upgrade to Video Premium"
        accessibilityHint="Opens the subscription purchase screen"
      >
        <Text
          allowFontScaling
          maxFontSizeMultiplier={FONT_SCALE.label}
          style={[styles.ctaText, { color: colors.onWarning }]}
        >
          Upgrade Now
        </Text>
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    borderRadius: RADIUS.lg,
    borderWidth: BORDER_WIDTH.thin,
    padding: SPACING.xl,
    alignItems: 'center',
    ...SHADOWS.md,
  },
  dismissButton: {
    position: 'absolute',
    top: SPACING.xs,
    right: SPACING.xs,
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  iconContainer: {
    width: 56,
    height: 56,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.base,
  },
  title: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.lg,
    textAlign: 'center',
    marginBottom: SPACING.xs,
  },
  subtitle: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
    textAlign: 'center',
    marginBottom: SPACING.lg,
  },
  features: {
    alignSelf: 'stretch',
    gap: SPACING.sm,
    marginBottom: SPACING.lg,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  featureText: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
    flex: 1,
  },
  cta: {
    alignSelf: 'stretch',
    minHeight: 48,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.base,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
});

export default VideoPremiumPrompt;
