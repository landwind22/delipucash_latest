import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import {
  Gesture,
  GestureDetector,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  EyeOff,
  UserX,
  Shield,
  Flag,
  X,
} from 'lucide-react-native';
import * as Haptics from '@/utils/haptics';
import { useReducedMotion } from '@/utils/accessibility';
import { useResponsiveLayout } from '@/hooks/useResponsiveLayout';
import {
  useTheme,
  SPACING,
  TYPOGRAPHY,
  RADIUS,
  Z_INDEX,
  COMPONENT_SIZE,
} from '@/utils/theme';
import type { Video } from '@/types';

export type VideoOptionsAction = 'not_interested' | 'hide_creator' | 'block_creator' | 'report';

const REPORT_REASONS = [
  'Spam or misleading',
  'Inappropriate content',
  'Harassment or hate',
] as const;

export interface VideoOptionsSheetProps {
  visible: boolean;
  video: Video | null;
  currentUserId?: string;
  onClose: () => void;
  onAction: (action: VideoOptionsAction, video: Video, reason?: string) => void;
  testID?: string;
}

const SHEET_HEIGHT = 340;

function VideoOptionsSheetComponent({
  visible,
  video,
  currentUserId,
  onClose,
  onAction,
  testID,
}: VideoOptionsSheetProps): React.ReactElement | null {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { sheetMaxWidth } = useResponsiveLayout();

  const effectiveVisible = Boolean(visible && video);
  const [displayVideo, setDisplayVideo] = useState<Video | null>(video);
  const [isRendered, setIsRendered] = useState(effectiveVisible);
  const [step, setStep] = useState<'options' | 'report'>('options');
  const visibleRef = useRef(effectiveVisible);
  const isRenderedRef = useRef(effectiveVisible);

  const translateY = useSharedValue(SHEET_HEIGHT);
  const backdropOpacity = useSharedValue(0);
  const startY = useSharedValue(0);

  const finishClose = useCallback(() => {
    if (!visibleRef.current) {
      isRenderedRef.current = false;
      setIsRendered(false);
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelAnimation(translateY);
      cancelAnimation(backdropOpacity);
    };
  }, [translateY, backdropOpacity]);

  useEffect(() => {
    visibleRef.current = effectiveVisible;
    if (effectiveVisible && video) {
      setDisplayVideo(video);
      setStep('options');
      isRenderedRef.current = true;
      setIsRendered(true);
      if (reducedMotion) {
        translateY.value = 0;
        backdropOpacity.value = 0.5;
      } else {
        translateY.value = withTiming(0, { duration: 250 });
        backdropOpacity.value = withTiming(0.5, { duration: 200 });
      }
      return;
    }

    if (!isRenderedRef.current) return;

    if (reducedMotion) {
      translateY.value = SHEET_HEIGHT;
      backdropOpacity.value = 0;
      isRenderedRef.current = false;
      setIsRendered(false);
      return;
    }

    backdropOpacity.value = withTiming(0, { duration: 200 });
    translateY.value = withTiming(SHEET_HEIGHT, { duration: 200 }, (finished) => {
      if (finished) runOnJS(finishClose)();
    });
  }, [effectiveVisible, video, reducedMotion, translateY, backdropOpacity, finishClose]);

  useEffect(() => {
    if (!effectiveVisible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 'report') {
        setStep('options');
      } else {
        onClose();
      }
      return true;
    });
    return () => sub.remove();
  }, [effectiveVisible, step, onClose]);

  const effectiveVideo = video ?? displayVideo;

  const handleAction = useCallback(
    (action: VideoOptionsAction) => {
      if (!effectiveVideo) return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      if (action === 'report') {
        setStep('report');
        return;
      }
      onAction(action, effectiveVideo);
      onClose();
    },
    [effectiveVideo, onAction, onClose],
  );

  const handleReportReason = useCallback(
    (reason: string) => {
      if (!effectiveVideo) return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onAction('report', effectiveVideo, reason);
      onClose();
    },
    [effectiveVideo, onAction, onClose],
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .onStart(() => {
          startY.value = translateY.value;
        })
        .onUpdate((e) => {
          translateY.value = Math.max(0, startY.value + e.translationY);
        })
        .onEnd((e) => {
          if (e.translationY > 50 || e.velocityY > 500) {
            runOnJS(onClose)();
          } else {
            translateY.value = reducedMotion ? 0 : withSpring(0, { damping: 25 });
          }
        }),
    [startY, translateY, onClose, reducedMotion],
  );

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  if (!isRendered || !effectiveVideo) return null;

  const isOwnVideo = Boolean(currentUserId && effectiveVideo.userId === currentUserId);
  const canModerateCreator = Boolean(effectiveVideo.userId) && !isOwnVideo;

  const options: { action: VideoOptionsAction; icon: typeof EyeOff; label: string; color?: string }[] = [
    { action: 'not_interested', icon: EyeOff, label: 'Not Interested' },
    ...(canModerateCreator
      ? [
          { action: 'hide_creator' as const, icon: UserX, label: 'Hide content from this creator' },
          { action: 'block_creator' as const, icon: Shield, label: 'Block this creator', color: colors.warning },
        ]
      : []),
    { action: 'report', icon: Flag, label: 'Report', color: colors.error },
  ];

  return (
    <View
      style={[StyleSheet.absoluteFill, styles.overlay]}
      pointerEvents={effectiveVisible ? 'auto' : 'none'}
      accessibilityViewIsModal={effectiveVisible}
      importantForAccessibility={effectiveVisible ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!effectiveVisible}
      testID={testID ? `${testID}-overlay` : undefined}
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close video options"
      >
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000000' }, backdropStyle]} />
      </Pressable>

      <GestureDetector gesture={panGesture}>
        <Animated.View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.card,
              maxWidth: sheetMaxWidth,
              width: '100%',
              alignSelf: 'center',
              paddingBottom: Math.max(SPACING.xl, insets.bottom + SPACING.md),
              paddingLeft: insets.left,
              paddingRight: insets.right,
            },
            sheetStyle,
          ]}
          testID={testID}
        >
          <View style={styles.handleContainer}>
            <View style={[styles.handle, { backgroundColor: colors.border }]} />
          </View>

          {step === 'report' ? (
            <>
              <View style={styles.reportHeader}>
                <Text
                  style={[styles.reportTitle, { color: colors.text }]}
                  accessibilityRole="header"
                >
                  Report Video
                </Text>
                <Text style={[styles.reportSubtitle, { color: colors.textMuted }]}>
                  Why are you reporting this video?
                </Text>
              </View>

              {REPORT_REASONS.map((reason) => (
                <Pressable
                  key={reason}
                  style={({ pressed }) => [
                    styles.option,
                    pressed && { opacity: 0.6 },
                  ]}
                  onPress={() => handleReportReason(reason)}
                  accessibilityRole="button"
                  accessibilityLabel={reason}
                >
                  <Flag size={20} color={colors.error} strokeWidth={1.5} />
                  <Text style={[styles.optionLabel, { color: colors.text }]}>
                    {reason}
                  </Text>
                </Pressable>
              ))}

              <Pressable
                style={({ pressed }) => [
                  styles.option,
                  styles.cancelOption,
                  { borderTopColor: colors.border },
                  pressed && { opacity: 0.6 },
                ]}
                onPress={() => setStep('options')}
                accessibilityRole="button"
                accessibilityLabel="Back to options"
              >
                <X size={22} color={colors.textMuted} strokeWidth={1.5} />
                <Text style={[styles.optionLabel, { color: colors.textMuted }]}>
                  Cancel
                </Text>
              </Pressable>
            </>
          ) : (
            <>
              {options.map(({ action, icon: Icon, label, color }) => (
                <Pressable
                  key={action}
                  style={({ pressed }) => [
                    styles.option,
                    pressed && { opacity: 0.6 },
                  ]}
                  onPress={() => handleAction(action)}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                >
                  <Icon
                    size={22}
                    color={color || colors.text}
                    strokeWidth={1.5}
                  />
                  <Text style={[styles.optionLabel, { color: color || colors.text }]}>
                    {label}
                  </Text>
                </Pressable>
              ))}

              <Pressable
                style={({ pressed }) => [
                  styles.option,
                  styles.cancelOption,
                  { borderTopColor: colors.border },
                  pressed && { opacity: 0.6 },
                ]}
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
              >
                <X size={22} color={colors.textMuted} strokeWidth={1.5} />
                <Text style={[styles.optionLabel, { color: colors.textMuted }]}>
                  Cancel
                </Text>
              </Pressable>
            </>
          )}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    zIndex: Z_INDEX.modal,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    minHeight: SHEET_HEIGHT,
  },
  handleContainer: {
    alignItems: 'center',
    paddingVertical: SPACING.sm,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  reportHeader: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
    gap: 2,
  },
  reportTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.lg,
  },
  reportSubtitle: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.lg,
    gap: SPACING.md,
    minHeight: COMPONENT_SIZE.touchTarget,
  },
  optionLabel: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
  cancelOption: {
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: SPACING.xs,
  },
});

export const VideoOptionsSheet = memo(VideoOptionsSheetComponent);
export default VideoOptionsSheet;
