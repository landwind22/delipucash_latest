import React, { memo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Music, Sparkles, ImageIcon, Filter } from 'lucide-react-native';
import { SPACING, TYPOGRAPHY, Z_INDEX } from '@/utils/theme';
import { RecordButton } from './RecordButton';
import { formatDuration } from '@/utils/video-utils';
import { FONT_SCALE, useResponsiveLayout } from '@/hooks/useResponsiveLayout';

export interface BottomControlsProps {
  isRecording: boolean;
  isUploading: boolean;
  onRecordPress: () => void;
  onMusicPress?: () => void;
  onEffectsPress?: () => void;
  onGalleryPress?: () => void;
  onFiltersPress?: () => void;
  fadeAnim?: Animated.Value;
  visible?: boolean;
  uploadProgress?: number;
  maxDuration?: number;
  hasVideoPremium?: boolean;
  mode?: 'live' | 'record';
  isConnecting?: boolean;
}

interface SideButtonProps {
  icon: React.ReactNode;
  label: string;
  onPress?: () => void;
  disabled?: boolean;
}

const SideButton = memo<SideButtonProps>(({ icon, label, onPress, disabled }) => {
  const { responsiveValue } = useResponsiveLayout();
  const buttonSize = responsiveValue(60, 70, 80);
  const labelSize = responsiveValue(10, 12, 14);

  return (
    <TouchableOpacity
      style={[styles.sideButton, { minWidth: Math.max(48, buttonSize) }]}
      onPress={onPress}
      disabled={disabled || !onPress}
      activeOpacity={0.7}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled || !onPress) }}
    >
      {icon}
      <Text
        allowFontScaling
        maxFontSizeMultiplier={FONT_SCALE.label}
        style={[styles.sideButtonLabel, { fontSize: labelSize }]}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
});

SideButton.displayName = 'SideButton';

export const BottomControls = memo<BottomControlsProps>(({
  isRecording,
  isUploading,
  onRecordPress,
  onMusicPress,
  onEffectsPress,
  onGalleryPress,
  onFiltersPress,
  fadeAnim,
  visible = true,
  uploadProgress,
  maxDuration,
  mode = 'record',
  isConnecting = false,
}) => {
  const insets = useSafeAreaInsets();
  const { responsiveValue, contentPadding } = useResponsiveLayout();
  const iconSize = responsiveValue(20, 24, 28);

  if (!visible) return null;

  const isLiveMode = mode === 'live';
  const recordLabel = isConnecting
    ? 'Connecting livestream'
    : isLiveMode
      ? (isRecording ? 'Stop livestream' : 'Start livestream')
      : (isRecording ? 'Stop recording' : 'Start recording');

  const hintText = isConnecting
    ? 'Connecting…'
    : `Tap to ${isLiveMode ? 'go live' : 'start recording'} (max ${formatDuration(maxDuration || 300)})`;

  const bottomOffset = Math.max(SPACING.lg, insets.bottom + SPACING.md);

  const content = (
    <View
      pointerEvents="box-none"
      style={[
        styles.container,
        {
          paddingLeft: Math.max(contentPadding, insets.left),
          paddingRight: Math.max(contentPadding, insets.right),
        },
      ]}
    >
      {isUploading ? (
        <View style={styles.uploadingContainer} accessibilityLiveRegion="polite">
          <ActivityIndicator size="large" color="#FFFFFF" />
          <Text allowFontScaling maxFontSizeMultiplier={FONT_SCALE.body} style={styles.uploadingText}>
            {uploadProgress !== undefined
              ? `Uploading... ${Math.round(uploadProgress)}%`
              : 'Uploading your video...'}
          </Text>
          <Text allowFontScaling maxFontSizeMultiplier={FONT_SCALE.label} style={styles.uploadingSubtext}>
            Please wait, this may take a moment
          </Text>
        </View>
      ) : (
        <>
          <View style={styles.controlsRow} pointerEvents="box-none">
            <View style={styles.sideButtons}>
              {onMusicPress && (
                <SideButton
                  icon={<Music size={iconSize} color="#FFFFFF" />}
                  label="Music"
                  onPress={onMusicPress}
                  disabled={isRecording || isConnecting}
                />
              )}
            </View>

            <RecordButton
              isRecording={isRecording}
              disabled={isConnecting}
              onPress={onRecordPress}
              size="large"
              variant={isLiveMode ? 'live' : 'default'}
              accessibilityLabel={recordLabel}
            />

            <View style={styles.sideButtons}>
              {onEffectsPress && (
                <SideButton
                  icon={<Sparkles size={iconSize} color="#FFFFFF" />}
                  label="Effects"
                  onPress={onEffectsPress}
                  disabled={isRecording || isConnecting}
                />
              )}
            </View>
          </View>

          {!isRecording && (onGalleryPress || onFiltersPress) && (
            <View style={styles.secondaryRow}>
              {onGalleryPress && (
                <SideButton
                  icon={<ImageIcon size={iconSize - 4} color="#FFFFFF" />}
                  label="Gallery"
                  onPress={onGalleryPress}
                />
              )}
              {onFiltersPress && (
                <SideButton
                  icon={<Filter size={iconSize - 4} color="#FFFFFF" />}
                  label="Filters"
                  onPress={onFiltersPress}
                />
              )}
            </View>
          )}

          {!isRecording && (
            <Text allowFontScaling maxFontSizeMultiplier={FONT_SCALE.label} style={styles.hint}>
              {hintText}
            </Text>
          )}
        </>
      )}
    </View>
  );

  if (fadeAnim) {
    return (
      <Animated.View
        pointerEvents="box-none"
        style={[
          styles.animatedContainer,
          { bottom: bottomOffset, opacity: fadeAnim },
        ]}
      >
        {content}
      </Animated.View>
    );
  }

  return (
    <View
      pointerEvents="box-none"
      style={[styles.animatedContainer, { bottom: bottomOffset }]}
    >
      {content}
    </View>
  );
});

BottomControls.displayName = 'BottomControls';

const styles = StyleSheet.create({
  animatedContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: Z_INDEX.fixed,
  },
  container: {
    alignItems: 'center',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    maxWidth: 350,
  },
  sideButtons: {
    flex: 1,
    alignItems: 'center',
  },
  sideButton: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.sm,
  },
  sideButtonLabel: {
    color: '#FFFFFF',
    marginTop: SPACING.xs,
    fontFamily: TYPOGRAPHY.fontFamily.medium,
  },
  secondaryRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: SPACING.md,
    gap: SPACING.xl,
  },
  hint: {
    color: 'rgba(255, 255, 255, 0.8)',
    fontSize: TYPOGRAPHY.fontSize.xs,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    marginTop: SPACING.md,
    textAlign: 'center',
  },
  uploadingContainer: {
    alignItems: 'center',
    paddingVertical: SPACING.lg,
  },
  uploadingText: {
    color: '#FFFFFF',
    fontSize: TYPOGRAPHY.fontSize.base,
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    marginTop: SPACING.md,
  },
  uploadingSubtext: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: TYPOGRAPHY.fontSize.xs,
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    marginTop: SPACING.xs,
  },
});

export default BottomControls;
