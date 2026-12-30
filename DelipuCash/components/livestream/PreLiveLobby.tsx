import React, { memo, useState, useCallback } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  ScrollView,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Radio, Crown } from 'lucide-react-native';
import { DARK_COLORS, SPACING, TYPOGRAPHY, RADIUS, withAlpha } from '@/utils/theme';
import { FONT_SCALE } from '@/hooks/useResponsiveLayout';
import { formatDuration } from '@/utils/video-utils';

export interface PreLiveLobbyProps {
  onGoLive: (title: string) => void;
  onCancel: () => void;
  maxDuration: number;
  hasVideoPremium: boolean;
  isCameraReady?: boolean;
}

export const PreLiveLobby = memo<PreLiveLobbyProps>(({
  onGoLive,
  onCancel,
  maxDuration,
  hasVideoPremium,
  isCameraReady = true,
}) => {
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState('');

  const handleGoLive = useCallback(() => {
    if (!isCameraReady) return;
    onGoLive(title.trim() || 'Live Stream');
  }, [isCameraReady, title, onGoLive]);

  return (
    <KeyboardAvoidingView style={styles.container} behavior="padding">
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: Math.max(SPACING.xl, insets.top + SPACING.lg),
            paddingBottom: Math.max(SPACING.xl, insets.bottom + SPACING.lg),
            paddingLeft: Math.max(SPACING.xl, insets.left + SPACING.md),
            paddingRight: Math.max(SPACING.xl, insets.right + SPACING.md),
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.content}>
          <Text
            allowFontScaling
            maxFontSizeMultiplier={FONT_SCALE.heading}
            accessibilityRole="header"
            style={styles.heading}
          >
            Go Live
          </Text>
          <Text
            allowFontScaling
            maxFontSizeMultiplier={FONT_SCALE.body}
            style={styles.subtitle}
          >
            Set a title for your livestream
          </Text>

          <TextInput
            style={[styles.input, { borderColor: withAlpha('#FFFFFF', 0.35), color: '#FFFFFF' }]}
            placeholder="Enter a title..."
            placeholderTextColor="rgba(255,255,255,0.55)"
            value={title}
            onChangeText={setTitle}
            maxLength={100}
            returnKeyType="done"
            onSubmitEditing={handleGoLive}
            accessibilityLabel="Livestream title"
          />

          <View style={styles.infoRow}>
            {hasVideoPremium && (
              <View style={[styles.premiumBadge, { backgroundColor: withAlpha(DARK_COLORS.warning, 0.22) }]}>
                <Crown size={14} color={DARK_COLORS.warning} />
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={FONT_SCALE.label}
                  style={[styles.premiumText, { color: DARK_COLORS.warning }]}
                >
                  Premium
                </Text>
              </View>
            )}
            <Text
              allowFontScaling
              maxFontSizeMultiplier={FONT_SCALE.body}
              style={styles.durationText}
            >
              Max duration: {formatDuration(maxDuration)}
            </Text>
          </View>

          <TouchableOpacity
            style={[
              styles.goLiveButton,
              { backgroundColor: DARK_COLORS.error, opacity: isCameraReady ? 1 : 0.7 },
            ]}
            onPress={handleGoLive}
            disabled={!isCameraReady}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={isCameraReady ? 'Go Live' : 'Preparing camera'}
            accessibilityState={{ disabled: !isCameraReady, busy: !isCameraReady }}
          >
            {isCameraReady ? (
              <>
                <Radio size={20} color={DARK_COLORS.onError} />
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={FONT_SCALE.label}
                  style={[styles.goLiveText, { color: DARK_COLORS.onError }]}
                >
                  Go Live
                </Text>
              </>
            ) : (
              <>
                <ActivityIndicator size="small" color={DARK_COLORS.onError} />
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={FONT_SCALE.label}
                  style={[styles.goLiveText, { color: DARK_COLORS.onError }]}
                >
                  Preparing camera...
                </Text>
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.cancelButton}
            onPress={onCancel}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Cancel livestream"
          >
            <Text
              allowFontScaling
              maxFontSizeMultiplier={FONT_SCALE.label}
              style={styles.cancelText}
            >
              Cancel
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
});

PreLiveLobby.displayName = 'PreLiveLobby';

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.85)',
    zIndex: 200,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  content: {
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
  },
  heading: {
    color: '#FFFFFF',
    fontSize: TYPOGRAPHY.fontSize['2xl'],
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    marginBottom: SPACING.xs,
  },
  subtitle: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    marginBottom: SPACING.lg,
    textAlign: 'center',
  },
  input: {
    width: '100%',
    minHeight: 48,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    fontSize: TYPOGRAPHY.fontSize.md,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    marginBottom: SPACING.md,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: SPACING.sm,
    marginBottom: SPACING.xl,
  },
  premiumBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 2,
    borderRadius: RADIUS.sm,
  },
  premiumText: {
    fontSize: TYPOGRAPHY.fontSize.xs,
    fontFamily: TYPOGRAPHY.fontFamily.bold,
  },
  durationText: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: TYPOGRAPHY.fontSize.sm,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
  },
  goLiveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    width: '100%',
    minHeight: 48,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.lg,
    marginBottom: SPACING.sm,
  },
  goLiveText: {
    fontSize: TYPOGRAPHY.fontSize.lg,
    fontFamily: TYPOGRAPHY.fontFamily.bold,
  },
  cancelButton: {
    minHeight: 48,
    minWidth: 120,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: SPACING.sm,
  },
  cancelText: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: TYPOGRAPHY.fontSize.md,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
  },
});

export default PreLiveLobby;
