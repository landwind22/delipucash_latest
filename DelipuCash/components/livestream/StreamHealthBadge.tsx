import React, { memo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { AlertTriangle, Loader, Pause, Radio, WifiOff } from 'lucide-react-native';
import { DARK_COLORS, RADIUS, SPACING, TYPOGRAPHY } from '@/utils/theme';
import { FONT_SCALE } from '@/hooks/useResponsiveLayout';
import type { LivestreamStatus } from '@/store/VideoStore';

export type UploadHealth = 'good' | 'slow' | 'error';

export interface StreamHealthBadgeProps {
  status: LivestreamStatus;
  uploadHealth?: UploadHealth;
}

const STATUS_LABELS: Partial<Record<LivestreamStatus, string>> = {
  connecting: 'Connecting...',
  live: 'LIVE',
  paused: 'Paused',
  ending: 'Ending...',
};

export const StreamHealthBadge = memo<StreamHealthBadgeProps>(({
  status,
  uploadHealth = 'good',
}) => {
  if (status === 'idle' || status === 'ended' || status === 'error') return null;

  const isDegraded = status === 'live' && uploadHealth !== 'good';
  const indicatorColor =
    status === 'connecting' || uploadHealth === 'slow'
      ? DARK_COLORS.warning
      : uploadHealth === 'error'
        ? DARK_COLORS.error
        : DARK_COLORS.success;

  const label = STATUS_LABELS[status] || status;
  const healthSuffix =
    isDegraded ? (uploadHealth === 'error' ? ' — poor connection' : ' — slow connection') : '';

  const renderIcon = () => {
    if (status === 'connecting') {
      return <Loader size={12} color={indicatorColor} strokeWidth={2.2} />;
    }
    if (status === 'paused') {
      return <Pause size={12} color={indicatorColor} strokeWidth={2.2} />;
    }
    if (uploadHealth === 'error') {
      return <WifiOff size={12} color={indicatorColor} strokeWidth={2.2} />;
    }
    if (uploadHealth === 'slow') {
      return <AlertTriangle size={12} color={indicatorColor} strokeWidth={2.2} />;
    }
    return <Radio size={12} color={indicatorColor} strokeWidth={2.2} />;
  };

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      accessibilityLabel={`Stream status: ${label}${healthSuffix}`}
      style={styles.container}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {renderIcon()}
      </View>
      <Text
        allowFontScaling
        maxFontSizeMultiplier={FONT_SCALE.label}
        style={styles.label}
      >
        {label}
      </Text>
    </View>
  );
});

StreamHealthBadge.displayName = 'StreamHealthBadge';

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.72)',
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.full,
  },
  label: {
    color: '#FFFFFF',
    fontSize: TYPOGRAPHY.fontSize.xs,
    fontFamily: TYPOGRAPHY.fontFamily.medium,
  },
});

export default StreamHealthBadge;
