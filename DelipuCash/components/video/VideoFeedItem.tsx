/**
 * Individual vertical video feed item with gesture controls, adaptive preloading, and playback recovery.
 */

import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useMemo,
} from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ActivityIndicator,
  useWindowDimensions,
  Linking,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import Animated, {
  cancelAnimation,
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  withSequence,
  withDelay,
  runOnJS,
  FadeIn,
  FadeOut,
} from 'react-native-reanimated';
import {
  Gesture,
  GestureDetector,
} from 'react-native-gesture-handler';
import { useVideoPlayer, VideoView } from 'expo-video';
import {
  computeSideActionsLayout,
  BOTTOM_INFO_CLEARANCE,
  SEEK_HIT_AREA_HEIGHT,
} from './sideActionsLayout';
import { YouTubeFeedPlayer, isPermanentYouTubeError, type YouTubeFeedPlayerHandle } from './YouTubeFeedPlayer';
import { extractYouTubeVideoId, getYouTubeWatchUrl } from '@/utils/youtube-utils';
import { useReducedMotion } from '@/utils/accessibility';
import { LinearGradient } from 'expo-linear-gradient';
import {
  Heart,
  MessageCircle,
  Share2,
  Bookmark,
  Music2,
  Play,
  Pause,
  Volume2,
  VolumeX,
  RotateCcw,
  Shield,
  Clock,
  ExternalLink,
  Info,
  MoreVertical,
} from 'lucide-react-native';
import * as Haptics from '@/utils/haptics';
import {
  useTheme,
  SPACING,
  TYPOGRAPHY,
  RADIUS,
  SHADOWS,
  COMPONENT_SIZE,
  withAlpha,
} from '@/utils/theme';
import { Video } from '@/types';
import { useVideoFeedStore } from '@/store/VideoFeedStore';
import { CreatorAvatarButton } from './CreatorAvatarButton';
import { useFollowStatus, useFollowCreator, useUnfollowCreator } from '@/services/videoHooks';
import { useToast } from '@/components/ui/Toast';
import { getBestThumbnailUrl, getPlaceholderImage } from '@/utils/thumbnail-utils';
import NetInfo from '@react-native-community/netinfo';
import { telemetry } from '@/services/telemetryApi';
import { videoApi } from '@/services/videoApi';
import { recordView } from '@/services/viewTracker';

// ============================================================================
// CONSTANTS
// ============================================================================

const DOUBLE_TAP_DELAY = 300;
const LONG_PRESS_DURATION = 500;
const SEEK_AMOUNT = 10;
const CONTROLS_HIDE_DELAY = 3000;
const YOUTUBE_RETRY_DELAYS_MS = [1000, 2500] as const;
// Neutral near-black placeholder while a thumbnail streams in (matches the
// feed's black letterbox). Per-video blurhashes need an upload-pipeline field.
const THUMBNAIL_BLURHASH = 'L00000fQfQfQfQfQfQfQfQfQfQfQ';

// ============================================================================
// TYPES
// ============================================================================

export interface VideoFeedItemProps {
  /** Video data */
  video: Video;
  /** Index in the feed */
  index: number;
  /** Width of this item (measured from container to support tablet rails) */
  itemWidth?: number;
  /** Height of this item */
  itemHeight: number;
  /** Whether this video is currently active (should play) */
  isActive: boolean;
  /** Whether this item may attach its video source (load window — see
   *  utils/videoPreload). Outside the window the player stays sourceless so a
   *  mounted-but-distant item costs no buffering. Defaults to true. */
  shouldLoad?: boolean;
  /** Whether video is muted */
  isMuted: boolean;
  /** Like handler - receives video object */
  onLike: (video: Video) => void;
  /** Comment handler - receives video object */
  onComment: (video: Video) => void;
  /** Share handler - receives video object */
  onShare: (video: Video) => void;
  /** Bookmark handler - receives video object */
  onBookmark: (video: Video) => void;
  onFollow?: (creatorId: string) => void;
  onCreatorPress?: (creatorId: string, creatorName?: string) => void;
  onExpand: (video: Video) => void;
  /** Video end handler - receives video object */
  onVideoEnd?: (video: Video) => void;
  /** Screen reader enabled */
  screenReaderEnabled?: boolean;
  /** 2026: Ad CTA click handler (for sponsored videos) */
  onAdCtaPress?: (video: Video) => void;
  /** 2026: Ad feedback handler ("Why this ad?") */
  onAdFeedback?: (video: Video) => void;
  /** 2026: Data saver — skip neighbor preloading when true */
  isDataSaver?: boolean;
  /** Bottom inset (tab bar height) — offsets interactive content above the tab bar */
  bottomInset?: number;
  /** Test ID */
  testID?: string;
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

const formatViews = (views: number): string => {
  if (views >= 1000000) return `${(views / 1000000).toFixed(1)}M`;
  if (views >= 1000) return `${(views / 1000).toFixed(1)}K`;
  return views.toString();
};

// Duration formatting (exported for use elsewhere)
export const formatDuration = (seconds: number = 0): string => {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

// ============================================================================
// SUB-COMPONENTS
// ============================================================================

/** Heart burst animation for double-tap like */
const HeartBurst = memo(({ visible, x, y, reducedMotion }: { visible: boolean; x: number; y: number; reducedMotion: boolean }) => {
  const scale = useSharedValue(0);
  const opacity = useSharedValue(0);
  const translateY = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      if (reducedMotion) {
        scale.value = 1;
        opacity.value = 1;
        translateY.value = 0;
        return;
      }
      scale.value = withSequence(
        withSpring(1.2, { damping: 8, stiffness: 300 }),
        withDelay(200, withSpring(0.9, { damping: 15 })),
        withDelay(300, withTiming(0, { duration: 200 }))
      );
      opacity.value = withSequence(
        withTiming(1, { duration: 100 }),
        withDelay(600, withTiming(0, { duration: 200 }))
      );
      translateY.value = withSequence(
        withTiming(0, { duration: 0 }),
        withDelay(400, withTiming(-30, { duration: 400 }))
      );
    }
    return () => {
      cancelAnimation(scale);
      cancelAnimation(opacity);
      cancelAnimation(translateY);
    };
  }, [visible, reducedMotion, scale, opacity, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }, { translateY: translateY.value }],
  }));

  if (!visible) return null;

  return (
    <Animated.View
      style={[
        styles.heartBurst,
        { left: x - 40, top: y - 40 },
        animatedStyle,
      ]}
      pointerEvents="none"
    >
      <Heart size={80} color="#FF2D55" fill="#FF2D55" />
    </Animated.View>
  );
});

HeartBurst.displayName = 'HeartBurst';

/** Seek indicator for double-tap seek */
const SeekIndicator = memo(({
  visible,
  side,
  amount,
  containerWidth,
  reducedMotion,
}: {
  visible: boolean;
  side: 'left' | 'right';
  amount: number;
  containerWidth: number;
  reducedMotion: boolean;
}) => {
  if (!visible) return null;

  return (
    <Animated.View
      style={[
        styles.seekIndicator,
        side === 'left'
          ? { left: containerWidth * 0.15 }
          : { right: containerWidth * 0.15 },
      ]}
      entering={reducedMotion ? undefined : FadeIn.duration(150)}
      exiting={reducedMotion ? undefined : FadeOut.duration(200)}
    >
      <View style={[styles.seekBubble, { backgroundColor: withAlpha('#000000', 0.7) }]}>
        <View style={side === 'right' ? { transform: [{ scaleX: -1 }] } : undefined}>
          <RotateCcw size={24} color="#FFFFFF" />
        </View>
        <Text style={styles.seekText}>{amount}s</Text>
      </View>
    </Animated.View>
  );
});

SeekIndicator.displayName = 'SeekIndicator';

/** Interactive progress bar with scrub gesture, duration display, and time tooltip.
 *  2026 Industry Standard — TikTok / YouTube Shorts / Instagram Reels pattern:
 *  - Thin 3px bar during normal playback, expands to 10px on touch
 *  - Tap-to-seek: tap anywhere on the bar to instantly jump to that position
 *  - Pan gesture for frame-accurate scrubbing (4px activation threshold)
 *  - Fine scrub: pull finger away from bar to reduce sensitivity (0.5x / 0.25x)
 *  - Rebase on sensitivity change prevents position jumps
 *  - Scrub thumb (14px circle) with overshoot spring on appearance
 *  - Time tooltip above thumb during scrub (with speed indicator)
 *  - Progress glow effect during interaction
 *  - Elapsed / total duration text always visible
 *  - Haptic feedback on scrub start, sensitivity changes, and release
 */
const VideoProgressBar = memo(({
  progress,
  bufferProgress,
  duration,
  currentTime,
  isVisible,
  containerWidth,
  reducedMotion,
  bottomInset = 0,
  onSeek,
  onScrubStart,
  onScrubEnd,
}: {
  progress: number;
  bufferProgress: number;
  duration: number;
  currentTime: number;
  isVisible: boolean;
  containerWidth: number;
  reducedMotion: boolean;
  bottomInset?: number;
  onSeek?: (time: number) => void;
  onScrubStart?: () => void;
  onScrubEnd?: () => void;
}) => {
  const { colors } = useTheme();
  const screenWidthSV = useSharedValue(Math.max(1, containerWidth));

  useEffect(() => {
    screenWidthSV.value = Math.max(1, containerWidth);
  }, [containerWidth, screenWidthSV]);

  // Shared values for smooth UI-thread animations
  const scrubProgress = useSharedValue(0);
  const bufferAnim = useSharedValue(0);
  const isScrubbing = useSharedValue(false);
  const barHeight = useSharedValue(3);
  const thumbScale = useSharedValue(0);
  const tooltipOpacity = useSharedValue(0);

  // 2026: Fine scrub mode — pull finger away from bar to reduce sensitivity
  const fineScrubLevel = useSharedValue(0); // 0=normal, 1=half, 2=quarter
  const glowOpacity = useSharedValue(0);
  const wasActivated = useSharedValue(false);
  const beginPct = useSharedValue(0);
  const beginTranslationX = useSharedValue(0);
  const initialTouchY = useSharedValue(0);

  // Display time during scrub (updated via runOnJS from UI thread)
  const [displayTime, setDisplayTime] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubSpeed, setScrubSpeed] = useState<string | null>(null);

  useEffect(() => {
    if (!isScrubbing.value) {
      scrubProgress.value = reducedMotion
        ? progress * 100
        : withTiming(progress * 100, { duration: 200 });
    }
  }, [progress, reducedMotion, isScrubbing, scrubProgress]);

  useEffect(() => {
    bufferAnim.value = reducedMotion
      ? bufferProgress * 100
      : withTiming(bufferProgress * 100, { duration: 200 });
  }, [bufferProgress, reducedMotion, bufferAnim]);

  // Callbacks bridged to JS thread from gesture worklets
  const updateDisplayTime = useCallback((pct: number) => {
    setDisplayTime(Math.max(0, Math.min(duration, (pct / 100) * duration)));
  }, [duration]);

  const updateScrubSpeed = useCallback((level: number) => {
    setScrubSpeed(level === 2 ? '0.25x' : level === 1 ? '0.5x' : null);
  }, []);

  const beginScrub = useCallback(() => {
    setScrubbing(true);
    onScrubStart?.();
  }, [onScrubStart]);

  const completeScrub = useCallback((seekTime: number) => {
    onSeek?.(seekTime);
    Haptics.selectionAsync();
  }, [onSeek]);

  const cleanupScrub = useCallback(() => {
    setScrubbing(false);
    setScrubSpeed(null);
    onScrubEnd?.();
  }, [onScrubEnd]);

  // Pan gesture — handles both tap-to-seek and drag-to-scrub with fine scrub mode.
  // 2026 pattern: Tap seeks instantly. Horizontal drag scrubs. Vertical pull reduces
  // sensitivity (0.5x at 30px, 0.25x at 60px). Rebases on sensitivity change to
  // prevent position jumps. Vertical scroll passes through via failOffsetY.
  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(duration > 0)
        .minDistance(0)
        // 2026: Gesture disambiguation — 4px horizontal activates scrub,
        // 15px vertical passes through to FlatList scroll
        .activeOffsetX([-4, 4])
        .failOffsetY([-15, 15])
        .onBegin((e) => {
          isScrubbing.value = true;
          wasActivated.value = false;
          initialTouchY.value = e.absoluteY;
          fineScrubLevel.value = 0;
          beginTranslationX.value = 0;

          const pct = Math.max(0, Math.min(100, (e.x / screenWidthSV.value) * 100));
          beginPct.value = pct;
          scrubProgress.value = pct;

          // Expand bar + overshoot thumb + glow
          barHeight.value = withSpring(10, { damping: 15, stiffness: 200 });
          thumbScale.value = withSpring(1.15, { damping: 10, stiffness: 250 });
          tooltipOpacity.value = withTiming(1, { duration: 100 });
          glowOpacity.value = withTiming(0.4, { duration: 150 });

          runOnJS(beginScrub)();
          runOnJS(updateDisplayTime)(pct);
          runOnJS(Haptics.impactAsync)(Haptics.ImpactFeedbackStyle.Light);
        })
        .onUpdate((e) => {
          wasActivated.value = true;

          // 2026: Fine scrub — pulling finger away vertically reduces sensitivity
          // Inspired by YouTube, Instagram Reels, Spotify
          const vertPull = Math.abs(e.translationY);
          let sensitivity = 1;
          let level = 0;
          if (vertPull > 60) {
            sensitivity = 0.25;
            level = 2;
          } else if (vertPull > 30) {
            sensitivity = 0.5;
            level = 1;
          }

          // Rebase on sensitivity change to prevent position jumps
          if (fineScrubLevel.value !== level) {
            beginPct.value = scrubProgress.value;
            beginTranslationX.value = e.translationX;
            fineScrubLevel.value = level;
            runOnJS(updateScrubSpeed)(level);
            if (level > 0) {
              runOnJS(Haptics.selectionAsync)();
            }
          }

          // Apply sensitivity-scaled delta from last rebase point
          const delta = e.translationX - beginTranslationX.value;
          const scaledDelta = (delta / screenWidthSV.value) * 100 * sensitivity;
          const pct = Math.max(0, Math.min(100, beginPct.value + scaledDelta));
          scrubProgress.value = pct;
          runOnJS(updateDisplayTime)(pct);
        })
        .onEnd(() => {
          // Fires when gesture was activated (horizontal drag completed)
          const seekTime = (scrubProgress.value / 100) * duration;
          runOnJS(completeScrub)(seekTime);
        })
        .onFinalize((e, success) => {
          // Tap-to-seek: gesture wasn't activated (no horizontal drag) and
          // finger didn't move vertically (not a scroll attempt)
          if (!success && !wasActivated.value) {
            const verticalDelta = Math.abs(e.absoluteY - initialTouchY.value);
            if (verticalDelta < 10) {
              const seekTime = (scrubProgress.value / 100) * duration;
              runOnJS(completeScrub)(seekTime);
            }
          }

          // Always collapse regardless of success/failure
          isScrubbing.value = false;
          wasActivated.value = false;
          fineScrubLevel.value = 0;
          barHeight.value = withTiming(3, { duration: 200 });
          thumbScale.value = withTiming(0, { duration: 150 });
          tooltipOpacity.value = withTiming(0, { duration: 150 });
          glowOpacity.value = withTiming(0, { duration: 200 });
          runOnJS(cleanupScrub)();
        }),
    [duration, beginScrub, completeScrub, cleanupScrub, updateDisplayTime, updateScrubSpeed,
     isScrubbing, scrubProgress, barHeight, thumbScale, tooltipOpacity, glowOpacity,
     wasActivated, beginPct, beginTranslationX, initialTouchY, fineScrubLevel, screenWidthSV]
  );

  // Animated styles
  const barTrackStyle = useAnimatedStyle(() => ({
    height: barHeight.value,
  }));

  const progressFillStyle = useAnimatedStyle(() => ({
    width: `${scrubProgress.value}%`,
  }));

  const bufferFillStyle = useAnimatedStyle(() => ({
    width: `${bufferAnim.value}%`,
  }));

  const thumbAnimStyle = useAnimatedStyle(() => ({
    left: `${scrubProgress.value}%`,
    transform: [{ scale: thumbScale.value }],
  }));

  const tooltipAnimStyle = useAnimatedStyle(() => ({
    opacity: tooltipOpacity.value,
    left: `${Math.max(8, Math.min(92, scrubProgress.value))}%`,
  }));

  const glowStyle = useAnimatedStyle(() => ({
    opacity: glowOpacity.value,
  }));

  if (!isVisible) return null;

  return (
    <View style={[styles.progressWrapper, { bottom: bottomInset }]} pointerEvents="box-none">
      {/* Duration + speed text — always visible */}
      <View style={styles.durationRow} pointerEvents="box-none">
        <Text style={styles.durationText}>
          {formatDuration(scrubbing ? displayTime : currentTime)}
          {' / '}
          {formatDuration(duration)}
        </Text>
        {scrubSpeed && (
          <Text style={[styles.durationText, styles.scrubSpeedBadge]}>
            {scrubSpeed}
          </Text>
        )}
      </View>

      {/* Scrub time tooltip — appears above thumb during interaction */}
      <Animated.View
        style={[styles.scrubTooltip, tooltipAnimStyle]}
        pointerEvents="none"
      >
        <View style={styles.scrubTooltipBg}>
          <Text style={styles.scrubTooltipText}>
            {formatDuration(displayTime)}
          </Text>
          {scrubSpeed && (
            <Text style={styles.scrubSpeedTooltip}>{scrubSpeed}</Text>
          )}
        </View>
      </Animated.View>

      {/* Interactive progress bar with gesture */}
      <GestureDetector gesture={panGesture}>
        <Animated.View
          style={styles.progressHitArea}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Video progress"
          accessibilityValue={{
            min: 0,
            max: Math.max(0, Math.round(duration)),
            now: Math.max(0, Math.round(scrubbing ? displayTime : currentTime)),
            text: `${formatDuration(scrubbing ? displayTime : currentTime)} of ${formatDuration(duration)}`,
          }}
          accessibilityActions={[
            { name: 'increment', label: `Seek forward ${SEEK_AMOUNT} seconds` },
            { name: 'decrement', label: `Seek backward ${SEEK_AMOUNT} seconds` },
          ]}
          onAccessibilityAction={(event) => {
            if (duration <= 0) return;
            const delta = event.nativeEvent.actionName === 'increment' ? SEEK_AMOUNT : -SEEK_AMOUNT;
            onScrubStart?.();
            onSeek?.(Math.max(0, Math.min(duration, currentTime + delta)));
            onScrubEnd?.();
          }}
        >
          <Animated.View style={[styles.progressBarTrack, barTrackStyle]}>
            <View style={[styles.progressTrackBg, { backgroundColor: withAlpha('#FFFFFF', 0.3) }]}>
              <Animated.View style={[styles.bufferFill, bufferFillStyle, { backgroundColor: withAlpha('#FFFFFF', 0.5) }]} />
              <Animated.View style={[styles.progressFill, progressFillStyle, { backgroundColor: colors.primary }]} />
              {/* 2026: Glow overlay on progress fill during interaction */}
              <Animated.View
                style={[styles.progressFill, progressFillStyle, styles.progressGlow, glowStyle]}
                pointerEvents="none"
              />
            </View>
          </Animated.View>

          {/* Scrub thumb — 14px circle with overshoot spring */}
          <Animated.View
            style={[styles.scrubThumb, thumbAnimStyle, { backgroundColor: colors.primary }]}
            pointerEvents="none"
          />
        </Animated.View>
      </GestureDetector>
    </View>
  );
});

VideoProgressBar.displayName = 'VideoProgressBar';

interface NativeFeedVideoHandle {
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  setMuted: (muted: boolean) => void;
  retry: () => Promise<boolean>;
}

interface NativeFeedVideoProps {
  videoId: string;
  videoSource: string;
  shouldLoad: boolean;
  isActive: boolean;
  isMuted: boolean;
  isDataSaver: boolean;
  onReady: (duration: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onBufferingChange: (buffering: boolean) => void;
  onProgress: (currentTime: number, duration: number) => void;
  onBeforeRecovery?: () => void;
  onError: () => void;
  isPlaying: boolean;
  isUserPaused: () => boolean;
}

const MAX_TIMEOUT_RETRIES = 2;
const MAX_URL_RETRIES = 1;

const NativeFeedVideo = forwardRef<NativeFeedVideoHandle, NativeFeedVideoProps>(
  function NativeFeedVideo(
    {
      videoId,
      videoSource,
      shouldLoad,
      isActive,
      isMuted,
      isDataSaver,
      onReady,
      onPlayingChange,
      onBufferingChange,
      onProgress,
      onBeforeRecovery,
      onError,
      isPlaying,
      isUserPaused,
    },
    ref,
  ) {
    const isMountedRef = useRef(true);
    const loadGenerationRef = useRef(0);
    const shouldLoadRef = useRef(shouldLoad);
    const isActiveRef = useRef(isActive);
    const isDataSaverRef = useRef(isDataSaver);
    const isPlayerReadyRef = useRef(false);
    const loadedSourceRef = useRef<string | null>(null);
    const timeoutRetryCountRef = useRef(0);
    const urlRetryCountRef = useRef(0);
    const isRecoveryInFlightRef = useRef(false);
    const callbacksRef = useRef({
      onReady,
      onPlayingChange,
      onBufferingChange,
      onProgress,
      onBeforeRecovery,
      onError,
      isUserPaused,
    });

    useEffect(() => {
      callbacksRef.current = {
        onReady,
        onPlayingChange,
        onBufferingChange,
        onProgress,
        onBeforeRecovery,
        onError,
        isUserPaused,
      };
      shouldLoadRef.current = shouldLoad;
      isActiveRef.current = isActive;
      isDataSaverRef.current = isDataSaver;
    }, [onReady, onPlayingChange, onBufferingChange, onProgress, onBeforeRecovery, onError, isUserPaused, shouldLoad, isActive, isDataSaver]);

    const player = useVideoPlayer(null, (playerInstance) => {
      try {
        playerInstance.loop = false;
        playerInstance.muted = isMuted;
        playerInstance.volume = isMuted ? 0 : 1;
      } catch (error) {
        if (__DEV__) console.warn('[VideoFeedItem] Error configuring player:', error);
      }
    });

    const safePlayerCall = useCallback(
      <T,>(fn: () => T, fallback?: T): T | undefined => {
        if (!player || !isMountedRef.current) return fallback;
        try {
          return fn();
        } catch (error) {
          if (__DEV__) console.warn('[VideoFeedItem] Player call failed:', error);
          return fallback;
        }
      },
      [player],
    );

    useEffect(() => {
      isMountedRef.current = true;
      return () => {
        isMountedRef.current = false;
      };
    }, []);

    useEffect(() => {
      timeoutRetryCountRef.current = 0;
      urlRetryCountRef.current = 0;
      isRecoveryInFlightRef.current = false;
    }, [videoId, videoSource]);

    useEffect(() => {
      if (!player) return;
      const desired = shouldLoad ? videoSource : null;
      if (loadedSourceRef.current === desired) return;
      loadedSourceRef.current = desired;
      loadGenerationRef.current += 1;
      const gen = loadGenerationRef.current;
      isPlayerReadyRef.current = false;
      (async () => {
        try {
          await player.replaceAsync(desired);
        } catch (error) {
          if (gen === loadGenerationRef.current) {
            loadedSourceRef.current = null;
          }
          if (__DEV__) console.warn('[VideoFeedItem] Source load failed:', error);
        }
      })();
    }, [player, shouldLoad, videoSource, videoId]);

    useEffect(() => {
      safePlayerCall(() => {
        if (player) {
          player.muted = isMuted;
          player.volume = isMuted ? 0 : 1;
        }
      });
    }, [isMuted, player, safePlayerCall]);

    useEffect(() => {
      if (!player) return;

      let statusSub: { remove: () => void } | null = null;
      let playingSub: { remove: () => void } | null = null;

      try {
        statusSub = player.addListener('statusChange', (event) => {
          if (!isMountedRef.current) return;
          const cbs = callbacksRef.current;

          if (event.status === 'readyToPlay') {
            isPlayerReadyRef.current = true;
            timeoutRetryCountRef.current = 0;
            urlRetryCountRef.current = 0;
            isRecoveryInFlightRef.current = false;
            const dur = (() => {
              try { return player.duration || 0; } catch { return 0; }
            })();
            cbs.onReady(dur);
            if (isActiveRef.current && !isDataSaverRef.current && !cbs.isUserPaused()) {
              safePlayerCall(() => player.play());
              cbs.onPlayingChange(true);
            }
          } else if (event.status === 'loading') {
            cbs.onBufferingChange(true);
          } else if (event.status === 'idle') {
            isPlayerReadyRef.current = false;
          } else if (event.status === 'error') {
            isPlayerReadyRef.current = false;
            cbs.onBufferingChange(false);
            const rawError = (event as { error?: { message?: string } | string }).error;
            const errorMessage = typeof rawError === 'object' && rawError?.message
              ? rawError.message
              : typeof rawError === 'string'
                ? rawError
                : 'Unknown error';
            if (__DEV__) console.warn(`[VideoFeedItem] Player error for ${videoId}:`, errorMessage);
            if (!shouldLoadRef.current || isRecoveryInFlightRef.current) return;
            isRecoveryInFlightRef.current = true;
            const gen = loadGenerationRef.current;
            cbs.onBeforeRecovery?.();

            (async () => {
              try {
                const net = await NetInfo.fetch();
                if (!isMountedRef.current || gen !== loadGenerationRef.current) return;
                if (net.isConnected === false) {
                  cbs.onError();
                  return;
                }

                const normalized = errorMessage.toLowerCase();
                const isTimeoutError =
                  normalized.includes('sockettimeoutexception') ||
                  normalized.includes('timed out') ||
                  normalized.includes('timeout') ||
                  normalized.includes('etimedout') ||
                  normalized.includes('econnreset');

                if (isTimeoutError && timeoutRetryCountRef.current < MAX_TIMEOUT_RETRIES) {
                  timeoutRetryCountRef.current += 1;
                  const backoffMs = timeoutRetryCountRef.current === 1 ? 300 : 900;
                  await new Promise((resolve) => setTimeout(resolve, backoffMs));
                  if (!isMountedRef.current || gen !== loadGenerationRef.current) return;
                  if (player && shouldLoadRef.current) {
                    cbs.onBufferingChange(true);
                    await player.replaceAsync(videoSource);
                    return;
                  }
                }

                if (urlRetryCountRef.current < MAX_URL_RETRIES) {
                  urlRetryCountRef.current += 1;
                  const fresh = await videoApi.refreshVideoUrl(videoId);
                  if (!isMountedRef.current || gen !== loadGenerationRef.current) return;
                  if (fresh?.videoUrl && player && shouldLoadRef.current) {
                    cbs.onBufferingChange(true);
                    await player.replaceAsync(fresh.videoUrl);
                    return;
                  }
                }

                if (isMountedRef.current && gen === loadGenerationRef.current) cbs.onError();
              } catch (recoveryError) {
                if (__DEV__) console.warn(`[VideoFeedItem] Recovery failed for ${videoId}:`, recoveryError);
                if (isMountedRef.current && gen === loadGenerationRef.current) cbs.onError();
              } finally {
                if (gen === loadGenerationRef.current) {
                  isRecoveryInFlightRef.current = false;
                }
              }
            })();
          }
        });

        playingSub = player.addListener('playingChange', (event) => {
          if (isMountedRef.current) {
            callbacksRef.current.onPlayingChange(event.isPlaying);
          }
        });
      } catch (error) {
        if (__DEV__) console.warn('[VideoFeedItem] Failed to add listeners:', error);
      }

      return () => {
        try {
          statusSub?.remove();
          playingSub?.remove();
        } catch (cleanupError) {
          if (__DEV__) console.warn('[VideoFeedItem] Listener cleanup failed:', cleanupError);
        }
      };
    }, [player, videoId, videoSource, safePlayerCall]);

    useEffect(() => {
      if (!player || !isActive || !isPlaying) return;
      const interval = setInterval(() => {
        if (!isMountedRef.current) {
          clearInterval(interval);
          return;
        }
        try {
          const nextTime = player.currentTime;
          const nextDuration = player.duration;
          if (nextTime !== undefined && nextDuration) {
            callbacksRef.current.onProgress(nextTime, nextDuration);
          }
        } catch {
          clearInterval(interval);
        }
      }, 250);
      return () => clearInterval(interval);
    }, [player, isActive, isPlaying]);

    useImperativeHandle(
      ref,
      () => ({
        play: () => {
          if (isPlayerReadyRef.current) {
            safePlayerCall(() => player?.play());
          }
        },
        pause: () => safePlayerCall(() => player?.pause()),
        seekTo: (seconds: number) => {
          safePlayerCall(() => {
            if (player) player.currentTime = seconds;
          });
        },
        setMuted: (muted: boolean) => {
          safePlayerCall(() => {
            if (player) {
              player.muted = muted;
              player.volume = muted ? 0 : 1;
            }
          });
        },
        retry: async () => {
          isPlayerReadyRef.current = false;
          timeoutRetryCountRef.current = 0;
          urlRetryCountRef.current = 0;
          isRecoveryInFlightRef.current = false;
          if (!player) return false;
          const gen = loadGenerationRef.current;
          try {
            const fresh = await videoApi.refreshVideoUrl(videoId);
            if (!isMountedRef.current || gen !== loadGenerationRef.current) return false;
            const freshUrl = fresh?.videoUrl || videoSource;
            if (!freshUrl) return false;
            await player.replaceAsync(freshUrl);
            return isMountedRef.current && gen === loadGenerationRef.current;
          } catch (retryError) {
            if (__DEV__) console.warn(`[VideoFeedItem] Manual retry failed for ${videoId}:`, retryError);
            return false;
          }
        },
      }),
      [player, videoId, videoSource, safePlayerCall],
    );

    return (
      <VideoView
        player={player}
        style={styles.video}
        contentFit="cover"
        nativeControls={false}
      />
    );
  },
);

// ============================================================================
// MAIN COMPONENT
// ============================================================================

function VideoFeedItemComponent({
  video,
  index,
  itemWidth,
  itemHeight,
  isActive,
  shouldLoad = true,
  isMuted,
  onLike,
  onComment,
  onShare,
  onBookmark,
  onFollow,
  onCreatorPress,
  onExpand,
  onVideoEnd,
  screenReaderEnabled = false,
  onAdCtaPress,
  onAdFeedback,
  isDataSaver = false,
  bottomInset = 0,
  testID,
}: VideoFeedItemProps): React.ReactElement {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const { width: screenWidth } = useWindowDimensions();
  const resolvedWidth = itemWidth && itemWidth > 0 ? itemWidth : screenWidth;

  const toggleMute = useVideoFeedStore((s) => s.toggleMute);
  const setPlayerStatus = useVideoFeedStore((s) => s.setPlayerStatus);
  const setProgress = useVideoFeedStore((s) => s.setProgress);
  const markPreloaded = useVideoFeedStore((s) => s.markPreloaded);
  const markPreloadFailed = useVideoFeedStore((s) => s.markPreloadFailed);

  const isLiked = useVideoFeedStore(state => state.likedVideoIds.has(video.id));
  const isBookmarked = useVideoFeedStore(state => state.bookmarkedVideoIds.has(video.id));

  const { data: followStatus } = useFollowStatus(video.isSponsored ? undefined : video.userId);
  const creatorIsFollowing = followStatus?.isFollowing ?? false;
  const followMutation = useFollowCreator();
  const unfollowMutation = useUnfollowCreator();
  const isFollowLoading = followMutation.isPending || unfollowMutation.isPending;
  const { showToast } = useToast();

  // ============================================================================
  // STATE
  // ============================================================================

  const [isPlaying, setIsPlaying] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [duration, setDuration] = useState(video.duration || 0);
  const [currentTime, setCurrentTime] = useState(0);
  const [thumbnailUrl, setThumbnailUrl] = useState(video.thumbnail);
  const [youtubeUserRequestedPlay, setYoutubeUserRequestedPlay] = useState(false);
  const youtubePlayerRef = useRef<YouTubeFeedPlayerHandle | null>(null);
  const nativePlayerRef = useRef<NativeFeedVideoHandle | null>(null);
  const durationRef = useRef(duration);
  const currentTimeRef = useRef(currentTime);
  const resumeTimeRef = useRef(0);
  useEffect(() => { durationRef.current = duration; }, [duration]);
  useEffect(() => { currentTimeRef.current = currentTime; }, [currentTime]);

  const [showHeartBurst, setShowHeartBurst] = useState(false);
  const [heartPosition, setHeartPosition] = useState({ x: 0, y: 0 });

  const [showSeekIndicator, setShowSeekIndicator] = useState(false);
  const [seekSide, setSeekSide] = useState<'left' | 'right'>('left');
  const [seekAmount, setSeekAmount] = useState(0);

  const lastTapRef = useRef<number>(0);
  const wasDoubleTapRef = useRef(false);
  const controlsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const thumbnailFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const youtubeRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const youtubeAutoRetryCountRef = useRef(0);
  const needsYouTubeRecoveryRef = useRef(false);
  const accumulatedSeekRef = useRef(0);
  const isMountedRef = useRef(true);
  const isScrubbingRef = useRef(false);

  const clearYouTubeRetryTimer = useCallback(() => {
    if (youtubeRetryTimerRef.current) {
      clearTimeout(youtubeRetryTimerRef.current);
      youtubeRetryTimerRef.current = null;
    }
  }, []);

  const telemetryRef = useRef({
    impressionSent: false,
    milestones: { '3s': false, '25pct': false, '50pct': false, '75pct': false, '100pct': false },
    viewportEnterTime: 0,
    playStartTime: 0,
    totalPlayTime: 0,
    lastProgressPct: 0,
  });

  const scale = useSharedValue(1);
  const thumbnailOpacity = useSharedValue(1);
  const likeScale = useSharedValue(1);
  const bookmarkScale = useSharedValue(1);
  const playButtonScale = useSharedValue(1);

  const hasEndedRef = useRef(false);
  const userPausedRef = useRef(false);

  const videoSource = useMemo(() => {
    const url = (video.videoUrl || '').trim();
    return url.length > 0 ? url : null;
  }, [video.videoUrl]);

  const youtubeVideoId = useMemo(
    () => extractYouTubeVideoId(videoSource),
    [videoSource],
  );
  const isYouTube = Boolean(youtubeVideoId);
  const shouldMountYouTube = isYouTube && isActive && (!isDataSaver || youtubeUserRequestedPlay);

  const isActiveRef = useRef(isActive);
  const indexRef = useRef(index);
  const activeVideoIdRef = useRef<string | null>(null);
  const activeVideoIndexRef = useRef<number>(index);
  useEffect(() => { isActiveRef.current = isActive; }, [isActive]);
  useEffect(() => { indexRef.current = index; }, [index]);

  const pendingTimeoutsRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const scheduleTimeout = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      pendingTimeoutsRef.current.delete(id);
      if (isMountedRef.current) fn();
    }, ms);
    pendingTimeoutsRef.current.add(id);
    return id;
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    const timeouts = pendingTimeoutsRef.current;
    return () => {
      isMountedRef.current = false;
      if (thumbnailFadeTimerRef.current) {
        clearTimeout(thumbnailFadeTimerRef.current);
        thumbnailFadeTimerRef.current = null;
      }
      if (seekHideTimerRef.current) {
        clearTimeout(seekHideTimerRef.current);
        seekHideTimerRef.current = null;
      }
      clearYouTubeRetryTimer();
      timeouts.forEach((id) => clearTimeout(id));
      timeouts.clear();
      cancelAnimation(scale);
      cancelAnimation(thumbnailOpacity);
      cancelAnimation(likeScale);
      cancelAnimation(bookmarkScale);
      cancelAnimation(playButtonScale);
    };
  }, [scale, thumbnailOpacity, likeScale, bookmarkScale, playButtonScale, clearYouTubeRetryTimer]);

  const prevVideoKeyRef = useRef(`${video.id}|${videoSource ?? ''}`);
  useEffect(() => {
    const nextKey = `${video.id}|${videoSource ?? ''}`;
    if (prevVideoKeyRef.current === nextKey) return;
    prevVideoKeyRef.current = nextKey;
    hasEndedRef.current = false;
    userPausedRef.current = false;
    resumeTimeRef.current = 0;
    accumulatedSeekRef.current = 0;
    clearYouTubeRetryTimer();
    youtubeAutoRetryCountRef.current = 0;
    needsYouTubeRecoveryRef.current = false;
    if (seekHideTimerRef.current) {
      clearTimeout(seekHideTimerRef.current);
      seekHideTimerRef.current = null;
    }
    setDuration(video.duration || 0);
    setCurrentTime(0);
    setThumbnailUrl(video.thumbnail);
    setIsPlaying(false);
    setShowControls(false);
    setShowHeartBurst(false);
    setShowSeekIndicator(false);
    setYoutubeUserRequestedPlay(false);
    setHasError(false);
    setIsBuffering(false);
    thumbnailOpacity.value = 1;
  }, [video.id, videoSource, video.duration, video.thumbnail, thumbnailOpacity, clearYouTubeRetryTimer]);

  useEffect(() => {
    let cancelled = false;
    const loadThumbnail = async () => {
      if (video.thumbnail) {
        if (!cancelled) setThumbnailUrl(video.thumbnail);
        return;
      }
      if (video.videoUrl) {
        const generated = await getBestThumbnailUrl({
          thumbnailUrl: video.thumbnail,
          videoUrl: video.videoUrl,
        });
        if (!cancelled && isMountedRef.current) {
          setThumbnailUrl(generated || getPlaceholderImage('video'));
        }
      }
    };
    loadThumbnail();
    return () => {
      cancelled = true;
    };
  }, [video.thumbnail, video.videoUrl]);

  useEffect(() => {
    if (!isMountedRef.current || !videoSource) return;

    if (isActive) {
      const t = telemetryRef.current;
      const prevVideoId = activeVideoIdRef.current;
      if (prevVideoId !== video.id) {
        if (prevVideoId && t.viewportEnterTime > 0) {
          const dwellMs = Date.now() - t.viewportEnterTime;
          telemetry.track({ videoId: prevVideoId, eventType: 'dwell', videoIndex: activeVideoIndexRef.current, payload: { dwellMs } });
          if (!t.milestones['3s']) {
            telemetry.track({ videoId: prevVideoId, eventType: 'skip', videoIndex: activeVideoIndexRef.current, payload: { dwellMs } });
          }
        }
        hasEndedRef.current = false;
        userPausedRef.current = false;
        activeVideoIdRef.current = video.id;
        activeVideoIndexRef.current = indexRef.current;
        t.impressionSent = false;
      }

      if (!t.impressionSent) {
        t.impressionSent = true;
        telemetry.track({ videoId: video.id, eventType: 'impression', videoIndex: indexRef.current });
      }
      t.viewportEnterTime = Date.now();
      t.playStartTime = Date.now();
      t.milestones = { '3s': false, '25pct': false, '50pct': false, '75pct': false, '100pct': false };
      t.totalPlayTime = 0;
      t.lastProgressPct = 0;

      if (isYouTube) {
        if (needsYouTubeRecoveryRef.current) {
          needsYouTubeRecoveryRef.current = false;
          youtubeAutoRetryCountRef.current = 0;
          clearYouTubeRetryTimer();
          setHasError(false);
          if (!isDataSaver && !userPausedRef.current) {
            setIsBuffering(true);
          }
          return;
        }
        if (!isDataSaver && !userPausedRef.current) {
          setIsBuffering(true);
          youtubePlayerRef.current?.play();
        }
        return;
      }

      if (!isDataSaver && !userPausedRef.current) {
        nativePlayerRef.current?.play();

        if (thumbnailFadeTimerRef.current) {
          clearTimeout(thumbnailFadeTimerRef.current);
        }
        thumbnailFadeTimerRef.current = setTimeout(() => {
          thumbnailFadeTimerRef.current = null;
          if (isMountedRef.current && isActiveRef.current) {
            thumbnailOpacity.value = reducedMotion ? 0 : withTiming(0, { duration: 300 });
          }
        }, 200);
      }
    } else {
      activeVideoIdRef.current = null;
      if (thumbnailFadeTimerRef.current) {
        clearTimeout(thumbnailFadeTimerRef.current);
        thumbnailFadeTimerRef.current = null;
      }
      const t = telemetryRef.current;
      if (t.viewportEnterTime > 0) {
        const dwellMs = Date.now() - t.viewportEnterTime;
        telemetry.track({ videoId: video.id, eventType: 'dwell', videoIndex: indexRef.current, payload: { dwellMs } });
        if (!t.milestones['3s']) {
          telemetry.track({ videoId: video.id, eventType: 'skip', videoIndex: indexRef.current, payload: { dwellMs } });
        }
        t.viewportEnterTime = 0;
        t.impressionSent = false;
      }

      if (isYouTube) {
        clearYouTubeRetryTimer();
        youtubePlayerRef.current?.pause();
        setIsBuffering(false);
        setYoutubeUserRequestedPlay(false);
      } else {
        nativePlayerRef.current?.pause();
      }
      setIsPlaying(false);
      thumbnailOpacity.value = reducedMotion ? 1 : withTiming(1, { duration: 200 });
    }
  }, [isActive, videoSource, isYouTube, video.id, reducedMotion, thumbnailOpacity, setPlayerStatus, isDataSaver, clearYouTubeRetryTimer]);

  useEffect(() => {
    if (isYouTube) {
      youtubePlayerRef.current?.setMuted(isMuted);
    } else {
      nativePlayerRef.current?.setMuted(isMuted);
    }
  }, [isMuted, isYouTube]);

  const recordPlaybackProgress = useCallback((nextTime: number, nextDuration: number) => {
    if (isScrubbingRef.current || !nextDuration || nextDuration <= 0) return;
    setCurrentTime(nextTime);
    setDuration(nextDuration);
    const prog = nextTime / nextDuration;
    setProgress(prog, nextDuration);

    const t = telemetryRef.current;
    const pct = prog * 100;
    t.lastProgressPct = pct;

    if (nextTime >= 3 && !t.milestones['3s']) {
      t.milestones['3s'] = true;
      telemetry.track({ videoId: video.id, eventType: 'play_3s', videoIndex: indexRef.current, payload: { duration: nextDuration } });
      if (!video.isSponsored) recordView(video.id);
    }
    if (pct >= 25 && !t.milestones['25pct']) {
      t.milestones['25pct'] = true;
      telemetry.track({ videoId: video.id, eventType: 'play_25pct', videoIndex: indexRef.current, payload: { duration: nextDuration } });
    }
    if (pct >= 50 && !t.milestones['50pct']) {
      t.milestones['50pct'] = true;
      telemetry.track({ videoId: video.id, eventType: 'play_50pct', videoIndex: indexRef.current, payload: { duration: nextDuration } });
    }
    if (pct >= 75 && !t.milestones['75pct']) {
      t.milestones['75pct'] = true;
      telemetry.track({ videoId: video.id, eventType: 'play_75pct', videoIndex: indexRef.current, payload: { duration: nextDuration } });
    }
    if (pct >= 98 && !t.milestones['100pct']) {
      t.milestones['100pct'] = true;
      telemetry.track({ videoId: video.id, eventType: 'play_100pct', videoIndex: indexRef.current, payload: { duration: nextDuration } });
    }

    if (nextTime > 0 && nextTime >= nextDuration - 0.5 && !hasEndedRef.current) {
      hasEndedRef.current = true;
      onVideoEnd?.(video);
    }
  }, [onVideoEnd, setProgress, video]);

  const isUserPaused = useCallback(() => userPausedRef.current, []);

  const handleNativeReady = useCallback((dur: number) => {
    if (!isMountedRef.current) return;
    setIsBuffering(false);
    setHasError(false);
    if (dur > 0) setDuration(dur);
    markPreloaded(video.id);
    if (resumeTimeRef.current > 0.5 && dur > 1 && resumeTimeRef.current < dur - 1) {
      nativePlayerRef.current?.seekTo(resumeTimeRef.current);
      setCurrentTime(resumeTimeRef.current);
      resumeTimeRef.current = 0;
    }
    if (isActiveRef.current && !isDataSaver && !userPausedRef.current) {
      setPlayerStatus('playing');
      thumbnailOpacity.value = reducedMotion ? 0 : withTiming(0, { duration: 250 });
    }
  }, [isDataSaver, markPreloaded, reducedMotion, setPlayerStatus, thumbnailOpacity, video.id]);

  const handleNativePlayingChange = useCallback((playing: boolean) => {
    if (!isMountedRef.current) return;
    setIsPlaying(playing);
    if (playing) {
      setIsBuffering(false);
      setHasError(false);
      thumbnailOpacity.value = reducedMotion ? 0 : withTiming(0, { duration: 250 });
    }
  }, [reducedMotion, thumbnailOpacity]);

  const handleNativeBufferingChange = useCallback((buffering: boolean) => {
    if (!isMountedRef.current) return;
    setIsBuffering(buffering);
  }, []);

  const handleNativeError = useCallback(() => {
    if (!isMountedRef.current) return;
    resumeTimeRef.current = currentTimeRef.current;
    setIsBuffering(false);
    setIsPlaying(false);
    setHasError(true);
    markPreloadFailed(video.id);
  }, [markPreloadFailed, video.id]);

  // Auto-hide controls
  useEffect(() => {
    if (showControls && isPlaying) {
      controlsTimeoutRef.current = setTimeout(() => {
        setShowControls(false);
      }, CONTROLS_HIDE_DELAY);
    }
    return () => {
      if (controlsTimeoutRef.current) {
        clearTimeout(controlsTimeoutRef.current);
      }
    };
  }, [showControls, isPlaying]);

  const handleSeek = useCallback((time: number) => {
    if (!isMountedRef.current || duration <= 0) return;
    const clampedTime = Math.max(0, Math.min(time, duration));
    if (clampedTime < duration - 0.5) hasEndedRef.current = false;
    if (isYouTube) {
      youtubePlayerRef.current?.seekTo(clampedTime);
    } else {
      nativePlayerRef.current?.seekTo(clampedTime);
    }
    setCurrentTime(clampedTime);
  }, [isYouTube, duration]);

  const handleScrubStart = useCallback(() => {
    isScrubbingRef.current = true;
  }, []);

  const handleScrubEnd = useCallback(() => {
    isScrubbingRef.current = false;
  }, []);

  const handleAdCtaPress = useCallback(() => {
    if (!video.isSponsored) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (onAdCtaPress) {
      onAdCtaPress(video);
    } else if (video.ctaUrl) {
      Linking.openURL(video.ctaUrl).catch(() => {});
    }
  }, [video, onAdCtaPress]);

  const handleAdFeedback = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
    onAdFeedback?.(video);
  }, [video, onAdFeedback]);

  const handlePlayPause = useCallback(() => {
    if (!isMountedRef.current) return;

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    if (isYouTube) {
      if (isPlaying) {
        userPausedRef.current = true;
        youtubePlayerRef.current?.pause();
        setIsPlaying(false);
        if (!reducedMotion) {
          playButtonScale.value = withSpring(1.1, { damping: 10 }, (finished) => {
            if (finished) playButtonScale.value = withSpring(1);
          });
        }
      } else {
        userPausedRef.current = false;
        setYoutubeUserRequestedPlay(true);
        setIsBuffering(!shouldMountYouTube);
        youtubePlayerRef.current?.play();
        if (shouldMountYouTube) setIsPlaying(true);
      }
      setShowControls(true);
      return;
    }

    if (isPlaying) {
      userPausedRef.current = true;
      nativePlayerRef.current?.pause();
      setIsPlaying(false);
      if (!reducedMotion) {
        playButtonScale.value = withSpring(1.1, { damping: 10 }, (finished) => {
          if (finished) playButtonScale.value = withSpring(1);
        });
      }
    } else {
      userPausedRef.current = false;
      nativePlayerRef.current?.play();
      setIsPlaying(true);
    }

    setShowControls(true);
  }, [isYouTube, shouldMountYouTube, isPlaying, reducedMotion, playButtonScale]);

  const handleDoubleTapLike = useCallback((x: number, y: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    setHeartPosition({ x, y });
    setShowHeartBurst(true);
    scheduleTimeout(() => setShowHeartBurst(false), 1000);

    onLike(video);

    if (!reducedMotion) {
      likeScale.value = withSequence(
        withSpring(1.4, { damping: 8 }),
        withSpring(1, { damping: 12 })
      );
    }
  }, [onLike, reducedMotion, likeScale, video, scheduleTimeout]);

  const handleDoubleTapSeek = useCallback((side: 'left' | 'right') => {
    if (!duration || !isMountedRef.current) return;

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    const seekDirection = side === 'right' ? 1 : -1;
    const newTime = Math.max(0, Math.min(currentTime + SEEK_AMOUNT * seekDirection, duration));
    if (newTime < duration - 0.5) hasEndedRef.current = false;

    if (isYouTube) {
      youtubePlayerRef.current?.seekTo(newTime);
    } else {
      nativePlayerRef.current?.seekTo(newTime);
    }
    setCurrentTime(newTime);

    accumulatedSeekRef.current += SEEK_AMOUNT;
    setSeekAmount(accumulatedSeekRef.current);
    setSeekSide(side);
    setShowSeekIndicator(true);

    if (seekHideTimerRef.current) {
      clearTimeout(seekHideTimerRef.current);
    }
    seekHideTimerRef.current = setTimeout(() => {
      seekHideTimerRef.current = null;
      if (!isMountedRef.current) return;
      accumulatedSeekRef.current = 0;
      setShowSeekIndicator(false);
    }, 600);
  }, [isYouTube, duration, currentTime]);

  const handleYouTubeReady = useCallback((ytDuration: number) => {
    if (!isMountedRef.current) return;
    clearYouTubeRetryTimer();
    youtubeAutoRetryCountRef.current = 0;
    needsYouTubeRecoveryRef.current = false;
    setIsBuffering(false);
    setHasError(false);
    if (ytDuration > 0) setDuration(ytDuration);
    markPreloaded(video.id);
    youtubePlayerRef.current?.setMuted(isMuted);
    if (resumeTimeRef.current > 0.5 && ytDuration > 1 && resumeTimeRef.current < ytDuration - 1) {
      youtubePlayerRef.current?.seekTo(resumeTimeRef.current);
      setCurrentTime(resumeTimeRef.current);
      resumeTimeRef.current = 0;
    }
    if (isActiveRef.current && (!isDataSaver || youtubeUserRequestedPlay) && !userPausedRef.current) {
      youtubePlayerRef.current?.play();
      thumbnailOpacity.value = reducedMotion ? 0 : withTiming(0, { duration: 250 });
    } else {
      youtubePlayerRef.current?.pause();
    }
  }, [isDataSaver, isMuted, markPreloaded, reducedMotion, thumbnailOpacity, video.id, youtubeUserRequestedPlay, clearYouTubeRetryTimer]);

  const handleYouTubePlayingChange = useCallback((playing: boolean) => {
    if (!isMountedRef.current) return;
    setIsPlaying(playing);
    if (playing) {
      clearYouTubeRetryTimer();
      youtubeAutoRetryCountRef.current = 0;
      needsYouTubeRecoveryRef.current = false;
      setIsBuffering(false);
      setHasError(false);
      setPlayerStatus('playing');
      thumbnailOpacity.value = reducedMotion ? 0 : withTiming(0, { duration: 250 });
    }
  }, [reducedMotion, setPlayerStatus, thumbnailOpacity, clearYouTubeRetryTimer]);

  const handleYouTubeBufferingChange = useCallback((buffering: boolean) => {
    if (!isMountedRef.current) return;
    setIsBuffering(buffering);
  }, []);

  const handleYouTubeEnded = useCallback(() => {
    if (!isMountedRef.current || hasEndedRef.current) return;
    hasEndedRef.current = true;
    const total = durationRef.current;
    if (total > 0) {
      recordPlaybackProgress(total, total);
    }
    onVideoEnd?.(video);
  }, [onVideoEnd, recordPlaybackProgress, video]);

  const handleYouTubeError = useCallback((code?: number) => {
    if (!isMountedRef.current) return;
    resumeTimeRef.current = currentTimeRef.current;
    const isPermanent = isPermanentYouTubeError(code);
    if (!isPermanent && !isActiveRef.current) {
      needsYouTubeRecoveryRef.current = true;
      setIsBuffering(false);
      setIsPlaying(false);
      return;
    }
    if (!isPermanent && youtubeAutoRetryCountRef.current < YOUTUBE_RETRY_DELAYS_MS.length) {
      const delay = YOUTUBE_RETRY_DELAYS_MS[youtubeAutoRetryCountRef.current];
      youtubeAutoRetryCountRef.current += 1;
      setHasError(false);
      setIsPlaying(false);
      setIsBuffering(true);
      clearYouTubeRetryTimer();
      youtubeRetryTimerRef.current = setTimeout(() => {
        youtubeRetryTimerRef.current = null;
        if (!isMountedRef.current) return;
        if (!isActiveRef.current || userPausedRef.current) {
          needsYouTubeRecoveryRef.current = true;
          setIsBuffering(false);
          return;
        }
        if (isDataSaver) {
          needsYouTubeRecoveryRef.current = true;
          setIsBuffering(false);
          setHasError(true);
          return;
        }
        youtubePlayerRef.current?.reload();
      }, delay);
      return;
    }
    clearYouTubeRetryTimer();
    setIsBuffering(false);
    setIsPlaying(false);
    setHasError(true);
    markPreloadFailed(video.id);
  }, [markPreloadFailed, video.id, clearYouTubeRetryTimer, isDataSaver]);

  const handleLongPress = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    onExpand(video);
  }, [onExpand, video]);

  const handleToggleMute = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    toggleMute();
  }, [toggleMute]);

  const handleCreatorProfile = useCallback((creatorId: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onCreatorPress?.(creatorId, video.user?.firstName || video.user?.lastName || undefined);
  }, [onCreatorPress, video.user?.firstName, video.user?.lastName]);

  const creatorDisplayName =
    video.user?.firstName || video.user?.lastName
      ? `@${(video.user?.firstName || video.user?.lastName || '').toLowerCase()}`
      : 'creator';

  const handleCreatorFollow = useCallback((cid: string) => {
    followMutation.mutate(cid);
  }, [followMutation]);

  const handleCreatorUnfollow = useCallback((cid: string) => {
    unfollowMutation.mutate(cid, {
      onSuccess: () => {
        showToast({
          message: `Unfollowed ${creatorDisplayName}`,
          type: 'info',
          duration: 5000,
          action: 'Undo',
          onAction: () => followMutation.mutate(cid),
        });
      },
    });
  }, [unfollowMutation, followMutation, showToast, creatorDisplayName]);

  const handleTapStart = useCallback((x: number, y: number, now: number) => {
    const timeSinceLastTap = now - lastTapRef.current;

    if (timeSinceLastTap < DOUBLE_TAP_DELAY) {
      wasDoubleTapRef.current = true;
      lastTapRef.current = 0;
      const screenThird = resolvedWidth / 3;

      if (x < screenThird) {
        handleDoubleTapSeek('left');
      } else if (x > screenThird * 2) {
        handleDoubleTapSeek('right');
      } else {
        handleDoubleTapLike(x, y);
      }
      return;
    }

    wasDoubleTapRef.current = false;
    lastTapRef.current = now;
  }, [handleDoubleTapSeek, handleDoubleTapLike, resolvedWidth]);

  const handleTapEnd = useCallback(() => {
    if (wasDoubleTapRef.current) {
      wasDoubleTapRef.current = false;
      return;
    }
    scheduleTimeout(() => {
      if (lastTapRef.current === 0 || Date.now() - lastTapRef.current < DOUBLE_TAP_DELAY) {
        return;
      }
      handlePlayPause();
    }, DOUBLE_TAP_DELAY);
  }, [handlePlayPause, scheduleTimeout]);

  // ============================================================================
  // GESTURES
  // ============================================================================

  const tapGesture = useMemo(
    () =>
      Gesture.Tap()
        .maxDuration(250)
        .maxDistance(16)
        .onStart((event) => {
          runOnJS(handleTapStart)(event.x, event.y, Date.now());
        })
        .onEnd(() => {
          runOnJS(handleTapEnd)();
        }),
    [handleTapStart, handleTapEnd]
  );

  const longPressGesture = useMemo(
    () =>
      Gesture.LongPress()
        .minDuration(LONG_PRESS_DURATION)
        .maxDistance(16)
        .onStart(() => {
          if (!reducedMotion) scale.value = withSpring(0.95, { damping: 15 });
          runOnJS(handleLongPress)();
        })
        .onEnd(() => {
          if (!reducedMotion) scale.value = withSpring(1, { damping: 15 });
        }),
    [handleLongPress, reducedMotion, scale]
  );

  const composedGesture = useMemo(
    () => Gesture.Exclusive(longPressGesture, tapGesture),
    [longPressGesture, tapGesture],
  );

  // ============================================================================
  // ANIMATED STYLES
  // ============================================================================

  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const thumbnailStyle = useAnimatedStyle(() => ({
    opacity: thumbnailOpacity.value,
  }));

  const likeButtonStyle = useAnimatedStyle(() => ({
    transform: [{ scale: likeScale.value }],
  }));

  const bookmarkButtonStyle = useAnimatedStyle(() => ({
    transform: [{ scale: bookmarkScale.value }],
  }));

  const playButtonStyle = useAnimatedStyle(() => ({
    transform: [{ scale: playButtonScale.value }],
  }));

  // ============================================================================
  // RENDER
  // ============================================================================

  const progress = duration > 0 ? currentTime / duration : 0;
  const isLive = video.isLive ?? false;
  const showCreatorAvatar = !video.isSponsored && Boolean(video.userId);
  const sideActionsLayout = computeSideActionsLayout(
    itemHeight,
    bottomInset,
    showCreatorAvatar,
    video.isSponsored ? 1 : 6,
  );

  return (
    <View style={{ width: resolvedWidth, height: itemHeight }}>
      <Animated.View
        testID={testID}
        style={[styles.container, { width: resolvedWidth, height: itemHeight }, containerStyle]}
      >
        <View style={styles.videoLayer} pointerEvents="none">
            {isYouTube && youtubeVideoId ? (
              <YouTubeFeedPlayer
                ref={youtubePlayerRef}
                videoId={youtubeVideoId}
                shouldMount={shouldMountYouTube}
                autoplay={!isDataSaver || youtubeUserRequestedPlay}
                isMuted={isMuted}
                onReady={handleYouTubeReady}
                onPlayingChange={handleYouTubePlayingChange}
                onBufferingChange={handleYouTubeBufferingChange}
                onProgress={recordPlaybackProgress}
                onEnded={handleYouTubeEnded}
                onError={handleYouTubeError}
                testID={`youtube-player-${index}`}
              />
            ) : (
              videoSource && (
                <NativeFeedVideo
                  ref={nativePlayerRef}
                  videoId={video.id}
                  videoSource={videoSource}
                  shouldLoad={shouldLoad}
                  isActive={isActive}
                  isMuted={isMuted}
                  isDataSaver={isDataSaver}
                  isPlaying={isPlaying}
                  isUserPaused={isUserPaused}
                  onReady={handleNativeReady}
                  onPlayingChange={handleNativePlayingChange}
                  onBufferingChange={handleNativeBufferingChange}
                  onProgress={recordPlaybackProgress}
                  onBeforeRecovery={() => {
                    resumeTimeRef.current = currentTimeRef.current;
                  }}
                  onError={handleNativeError}
                />
              )
            )}
          </View>

          {/* Thumbnail Layer (crossfade) — expo-image: disk/memory cache + a
              neutral blurhash placeholder while the thumbnail streams in, and
              recyclingKey so FlatList recycling never flashes a stale frame */}
          <Animated.View style={[styles.thumbnailLayer, thumbnailStyle]} pointerEvents="none">
            <ExpoImage
              source={{ uri: thumbnailUrl || getPlaceholderImage('video') }}
              style={styles.thumbnail}
              contentFit="cover"
              cachePolicy="memory-disk"
              recyclingKey={video.id}
              placeholder={{ blurhash: THUMBNAIL_BLURHASH }}
              transition={150}
            />
          </Animated.View>

          {/* Gradient Overlays */}
          <LinearGradient
            colors={['rgba(0,0,0,0.4)', 'transparent', 'transparent', 'rgba(0,0,0,0.6)']}
            locations={[0, 0.2, 0.7, 1]}
            style={styles.gradient}
            pointerEvents="none"
          />

          <GestureDetector gesture={composedGesture}>
            <View style={styles.gestureLayer} collapsable={false} />
          </GestureDetector>

          {isBuffering && isActive && (
            <View style={styles.bufferingContainer} pointerEvents="none">
              <ActivityIndicator size="large" color="#FFFFFF" />
            </View>
          )}

          {hasError && (
            <Animated.View
              style={styles.errorContainer}
              entering={reducedMotion ? undefined : FadeIn}
              accessibilityRole="alert"
            >
              <Text style={styles.errorText}>Failed to load video</Text>
              <View style={styles.errorActions}>
                <Pressable
                  style={styles.retryButton}
                  accessibilityRole="button"
                  accessibilityLabel="Retry loading video"
                  onPress={async () => {
                    clearYouTubeRetryTimer();
                    youtubeAutoRetryCountRef.current = 0;
                    needsYouTubeRecoveryRef.current = false;
                    userPausedRef.current = false;
                    setHasError(false);
                    setIsBuffering(true);
                    if (isYouTube) {
                      setYoutubeUserRequestedPlay(true);
                      youtubePlayerRef.current?.reload();
                      return;
                    }
                    const ok = await nativePlayerRef.current?.retry();
                    if (!ok && isMountedRef.current) {
                      setHasError(true);
                      setIsBuffering(false);
                    }
                  }}
                >
                  <RotateCcw size={20} color="#FFFFFF" />
                  <Text style={styles.retryText}>Retry</Text>
                </Pressable>
                {youtubeVideoId && (
                  <Pressable
                    style={styles.retryButton}
                    onPress={() => {
                      Linking.openURL(getYouTubeWatchUrl(youtubeVideoId)).catch(() => {});
                    }}
                    accessibilityRole="link"
                    accessibilityLabel="Open video on YouTube"
                  >
                    <ExternalLink size={18} color="#FFFFFF" />
                    <Text style={styles.retryText}>Open on YouTube</Text>
                  </Pressable>
                )}
              </View>
            </Animated.View>
          )}

          {(!isPlaying || showControls) && !isBuffering && !hasError && (
            <Animated.View
              style={styles.centerPlayButton}
              entering={reducedMotion ? undefined : FadeIn.duration(150)}
              exiting={reducedMotion ? undefined : FadeOut.duration(150)}
            >
              <Pressable
                onPress={handlePlayPause}
                accessibilityRole="button"
                accessibilityLabel={isPlaying ? 'Pause video' : 'Play video'}
                accessibilityHint="Double tap to toggle playback"
              >
                <Animated.View style={playButtonStyle}>
                  <View style={styles.playButtonBg}>
                    {isPlaying ? (
                      <Pause size={40} color="#FFFFFF" fill="#FFFFFF" />
                    ) : (
                      <Play size={40} color="#FFFFFF" fill="#FFFFFF" />
                    )}
                  </View>
                </Animated.View>
              </Pressable>
            </Animated.View>
          )}

          {screenReaderEnabled && isPlaying && !showControls && !isBuffering && !hasError && (
            <Pressable
              style={styles.centerPlayButton}
              onPress={handlePlayPause}
              accessibilityRole="button"
              accessibilityLabel="Pause video"
              accessibilityHint="Double tap to pause playback"
            >
              <View style={styles.srPlayButtonTarget} />
            </Pressable>
          )}

          {/* Live Badge */}
          {isLive && (
            <View style={styles.liveBadge}>
              <View style={styles.liveIndicator} />
              <Text style={styles.liveText}>LIVE</Text>
            </View>
          )}

          {/* 2026: Persistent top-corner Ad watermark for sponsored content (FTC/IAB compliant) */}
          {video.isSponsored && (
            <View style={styles.adWatermark}>
              <Text style={styles.adWatermarkText}>Ad</Text>
            </View>
          )}

          <View
            style={[
              styles.sideActions,
              { bottom: sideActionsLayout.bottom, gap: sideActionsLayout.gap },
            ]}
          >
            {!video.isSponsored && video.userId && (
              <CreatorAvatarButton
                creatorId={video.userId}
                creatorName={video.user?.firstName || video.user?.lastName || undefined}
                avatarUrl={video.user?.avatar || undefined}
                isFollowing={creatorIsFollowing}
                isFollowLoading={isFollowLoading}
                onFollow={handleCreatorFollow}
                onUnfollow={handleCreatorUnfollow}
                onProfilePress={handleCreatorProfile}
                compact={sideActionsLayout.compact}
              />
            )}

            <Pressable
              onPress={handleToggleMute}
              style={[styles.actionButton, sideActionsLayout.compact && styles.actionButtonCompact]}
              accessibilityRole="button"
              accessibilityLabel={isMuted ? 'Unmute video' : 'Mute video'}
              accessibilityState={{ selected: isMuted }}
            >
              {isMuted ? (
                <VolumeX size={24} color="#FFFFFF" strokeWidth={2} />
              ) : (
                <Volume2 size={24} color="#FFFFFF" strokeWidth={2} />
              )}
            </Pressable>

            {!video.isSponsored && (
              <>
                <Pressable
                  onPress={() => {
                    Haptics.notificationAsync(
                      isLiked ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success
                    );
                    onLike(video);
                    if (!reducedMotion) {
                      likeScale.value = withSequence(
                        withSpring(1.4, { damping: 6, stiffness: 400 }),
                        withSpring(1, { damping: 12 })
                      );
                    }
                  }}
                  style={[styles.actionButton, sideActionsLayout.compact && styles.actionButtonCompact]}
                  accessibilityRole="button"
                  accessibilityLabel={`${isLiked ? 'Unlike' : 'Like'} video. ${formatViews(video.likes || 0)} likes`}
                  accessibilityState={{ selected: isLiked }}
                >
                  <Animated.View style={likeButtonStyle}>
                    <Heart
                      size={28}
                      color={isLiked ? '#FF2D55' : '#FFFFFF'}
                      fill={isLiked ? '#FF2D55' : 'transparent'}
                      strokeWidth={isLiked ? 0 : 2}
                    />
                  </Animated.View>
                  <Text style={styles.actionCount} maxFontSizeMultiplier={1.2}>
                    {formatViews(video.likes || 0)}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
                    onComment(video);
                  }}
                  style={[styles.actionButton, sideActionsLayout.compact && styles.actionButtonCompact]}
                  accessibilityRole="button"
                  accessibilityLabel={`Comment on video. ${formatViews(video.commentsCount || 0)} comments`}
                >
                  <MessageCircle size={28} color="#FFFFFF" strokeWidth={2} />
                  <Text style={styles.actionCount} maxFontSizeMultiplier={1.2}>
                    {formatViews(video.commentsCount || 0)}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
                    onBookmark(video);
                    if (!reducedMotion) {
                      bookmarkScale.value = withSequence(
                        withSpring(1.35, { damping: 6, stiffness: 400 }),
                        withSpring(1, { damping: 12 })
                      );
                    }
                  }}
                  style={[styles.actionButton, sideActionsLayout.compact && styles.actionButtonCompact]}
                  accessibilityRole="button"
                  accessibilityLabel={isBookmarked ? 'Remove bookmark' : 'Bookmark video'}
                  accessibilityState={{ selected: isBookmarked }}
                >
                  <Animated.View style={bookmarkButtonStyle}>
                    <Bookmark
                      size={26}
                      color={isBookmarked ? colors.warning : '#FFFFFF'}
                      fill={isBookmarked ? colors.warning : 'transparent'}
                      strokeWidth={2}
                    />
                  </Animated.View>
                </Pressable>

                <Pressable
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                    onShare(video);
                  }}
                  style={[styles.actionButton, sideActionsLayout.compact && styles.actionButtonCompact]}
                  accessibilityRole="button"
                  accessibilityLabel="Share video"
                >
                  <Share2 size={26} color="#FFFFFF" strokeWidth={2} />
                  <Text style={styles.actionCount} maxFontSizeMultiplier={1.2}>Share</Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    onExpand(video);
                  }}
                  style={[styles.actionButton, sideActionsLayout.compact && styles.actionButtonCompact]}
                  accessibilityRole="button"
                  accessibilityLabel="More options"
                >
                  <MoreVertical size={24} color="#FFFFFF" strokeWidth={2} />
                </Pressable>
              </>
            )}
          </View>

          <View style={[styles.bottomInfo, { bottom: bottomInset + BOTTOM_INFO_CLEARANCE }]}>
            {!video.isSponsored && (
              <View style={styles.creatorRow}>
                <View style={styles.creatorInfo}>
                  <View style={styles.creatorNameRow}>
                    <Text style={styles.creatorName} numberOfLines={1}>
                      @{video.user?.firstName?.toLowerCase() || video.user?.lastName?.toLowerCase() || 'creator'}
                    </Text>
                  </View>
                  <View style={styles.engagementRow}>
                    <Clock size={10} color={withAlpha('#FFFFFF', 0.78)} strokeWidth={2} />
                    <Text style={styles.engagementText}>
                      {formatViews(video.views || 0)} views
                    </Text>
                  </View>
                </View>
              </View>
            )}

            {/* Video Title/Description */}
            <Text style={styles.videoTitle} numberOfLines={2}>
              {video.title || 'Untitled Video'}
            </Text>

            {/* 2026: Content safety label (if sponsored) */}
            {video.isSponsored && (
              <View style={styles.adOverlaySection}>
                <View style={styles.sponsoredBadge}>
                  <Shield size={10} color="#FFA726" strokeWidth={2.5} />
                  <Text style={styles.sponsoredText}>Sponsored • {video.sponsorName || 'Ad'}</Text>
                </View>

                {/* 2026: CTA Button — Primary ad call-to-action */}
                {video.ctaUrl && (
                  <Pressable
                    style={styles.ctaButton}
                    onPress={handleAdCtaPress}
                    accessibilityRole="link"
                    accessibilityLabel={video.ctaText || 'Learn More'}
                    accessibilityHint="Opens advertiser website"
                  >
                    <Text style={styles.ctaButtonText}>{video.ctaText || 'Learn More'}</Text>
                    <ExternalLink size={14} color="#000000" strokeWidth={2.5} />
                  </Pressable>
                )}

                {/* 2026: "Why this ad?" — FTC/GDPR transparency affordance */}
                <Pressable
                  style={styles.whyThisAd}
                  onPress={handleAdFeedback}
                  accessibilityRole="button"
                  accessibilityLabel="Why am I seeing this ad? Report or provide feedback"
                >
                  <Info size={14} color={withAlpha('#FFFFFF', 0.88)} strokeWidth={2} />
                  <Text style={styles.whyThisAdText}>Why this ad?</Text>
                </Pressable>
              </View>
            )}

            {!video.isSponsored && (
              <View style={styles.musicRow}>
                <View style={styles.musicRowLeft}>
                  <Music2 size={12} color="#FFFFFF" strokeWidth={2} />
                  <Text style={styles.musicText} numberOfLines={1}>
                    {isYouTube
                      ? `YouTube • ${video.user?.firstName || 'creator'}`
                      : `Original audio • ${video.user?.firstName || 'creator'}`}
                  </Text>
                </View>
              </View>
            )}
          </View>

          {/* Interactive Progress Bar + Duration */}
          <VideoProgressBar
            progress={progress}
            bufferProgress={0}
            duration={duration}
            currentTime={currentTime}
            isVisible={isActive}
            containerWidth={resolvedWidth}
            reducedMotion={reducedMotion}
            bottomInset={bottomInset}
            onSeek={handleSeek}
            onScrubStart={handleScrubStart}
            onScrubEnd={handleScrubEnd}
          />

          {/* Heart Burst Animation */}
          <HeartBurst
            visible={showHeartBurst}
            x={heartPosition.x}
            y={heartPosition.y}
            reducedMotion={reducedMotion}
          />

          {/* Seek Indicator */}
          <SeekIndicator
            visible={showSeekIndicator}
            side={seekSide}
            amount={seekAmount}
            containerWidth={resolvedWidth}
            reducedMotion={reducedMotion}
          />
      </Animated.View>
    </View>
  );
}

// ============================================================================
// STYLES
// ============================================================================

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#000000',
    position: 'relative',
  },
  videoLayer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
  },
  video: {
    flex: 1,
  },
  thumbnailLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1,
  },
  thumbnail: {
    flex: 1,
  },
  gradient: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 2,
  },
  gestureLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 3,
    backgroundColor: 'transparent',
  },
  bufferingContainer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 10,
  },
  errorContainer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: withAlpha('#000000', 0.7),
    zIndex: 10,
  },
  errorText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.lg,
    color: '#FFFFFF',
    marginBottom: SPACING.md,
  },
  errorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: SPACING.sm,
  },
  retryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    backgroundColor: withAlpha('#FFFFFF', 0.2),
    borderRadius: RADIUS.full,
  },
  retryText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.base,
    color: '#FFFFFF',
  },
  centerPlayButton: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginLeft: -40,
    marginTop: -40,
    zIndex: 5,
  },
  playButtonBg: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: withAlpha('#000000', 0.5),
    justifyContent: 'center',
    alignItems: 'center',
  },
  srPlayButtonTarget: {
    width: 80,
    height: 80,
    backgroundColor: 'rgba(0, 0, 0, 0.01)',
  },
  liveBadge: {
    position: 'absolute',
    top: SPACING.lg,
    left: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DC2626',
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.sm,
    gap: 4,
    zIndex: 10,
  },
  liveIndicator: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
  },
  liveText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.xs,
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  iconButtonBg: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sideActions: {
    position: 'absolute',
    right: SPACING.sm,
    alignItems: 'center',
    gap: SPACING.md,
    zIndex: 10,
  },
  actionButton: {
    alignItems: 'center',
    gap: 3,
    minWidth: COMPONENT_SIZE.touchTarget,
    minHeight: COMPONENT_SIZE.touchTarget,
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.01)',
  },
  actionButtonCompact: {
    minWidth: 44,
    minHeight: 44,
    gap: 1,
  },
  actionCount: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.xs,
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  bottomInfo: {
    position: 'absolute',
    left: SPACING.md,
    right: 72,
    zIndex: 10,
  },
  creatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  creatorInfo: {
    gap: 2,
  },
  creatorNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  creatorName: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.base,
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  engagementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  engagementText: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: 10,
    color: withAlpha('#FFFFFF', 0.78),
  },
  sponsoredBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 3,
    borderRadius: RADIUS.full,
    backgroundColor: withAlpha('#FFA726', 0.15),
    borderWidth: 1,
    borderColor: withAlpha('#FFA726', 0.25),
    alignSelf: 'flex-start',
    marginBottom: SPACING.xs,
  },
  sponsoredText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: 11,
    color: '#FFA726',
    letterSpacing: 0.3,
  },
  // 2026: Ad overlay section (badge + CTA + why this ad)
  adOverlaySection: {
    gap: SPACING.xs,
    marginBottom: SPACING.xs,
  },
  // 2026: Persistent top-corner Ad watermark (FTC/IAB compliant)
  adWatermark: {
    position: 'absolute',
    top: SPACING.lg,
    left: SPACING.md,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 2,
    borderRadius: RADIUS.sm,
    backgroundColor: withAlpha('#000000', 0.6),
    zIndex: 15,
  },
  adWatermarkText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: 11,
    color: '#FFFFFF',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  // 2026: CTA Button — Primary ad call-to-action
  ctaButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.full,
    backgroundColor: '#FFFFFF',
    minHeight: COMPONENT_SIZE.touchTarget,
  },
  ctaButtonText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.sm,
    color: '#000000',
    letterSpacing: 0.2,
  },
  // 2026: "Why this ad?" — FTC/GDPR transparency affordance
  whyThisAd: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    justifyContent: 'center',
    gap: 4,
    minHeight: COMPONENT_SIZE.touchTarget,
    paddingHorizontal: SPACING.xs,
    backgroundColor: 'rgba(0, 0, 0, 0.01)',
  },
  whyThisAdText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: 12,
    color: withAlpha('#FFFFFF', 0.88),
    textDecorationLine: 'underline',
  },
  videoTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
    color: '#FFFFFF',
    lineHeight: 20,
    marginBottom: SPACING.sm,
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  musicRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    justifyContent: 'space-between',
  },
  musicRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    flex: 1,
  },
  musicText: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.xs,
    color: '#FFFFFF',
    flex: 1,
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  // Interactive progress bar + duration display
  progressWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 20,
  },
  durationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.xs,
  },
  durationText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: 11,
    color: withAlpha('#FFFFFF', 0.85),
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  scrubTooltip: {
    position: 'absolute',
    bottom: 44,
    marginLeft: -22,
    zIndex: 25,
  },
  scrubTooltipBg: {
    backgroundColor: withAlpha('#000000', 0.85),
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xxs,
    borderRadius: RADIUS.sm,
  },
  scrubTooltipText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.xs,
    color: '#FFFFFF',
  },
  progressHitArea: {
    height: SEEK_HIT_AREA_HEIGHT,
    justifyContent: 'flex-end',
  },
  progressBarTrack: {
    height: 3, // animated to 10 during scrub
    overflow: 'hidden',
    borderRadius: 1.5,
  },
  progressTrackBg: {
    flex: 1,
    borderRadius: 1.5,
  },
  bufferFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 1.5,
  },
  progressFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 1.5,
  },
  scrubThumb: {
    position: 'absolute',
    bottom: 0,
    width: 14,
    height: 14,
    borderRadius: 7,
    marginLeft: -7,
    marginBottom: -2,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    ...SHADOWS.sm,
  },
  // 2026: Glow overlay on progress fill during scrub interaction
  progressGlow: {
    backgroundColor: '#FFFFFF',
    opacity: 0, // Controlled by glowStyle animated value
  },
  // 2026: Speed badge in duration row during fine scrub
  scrubSpeedBadge: {
    fontSize: 10,
    color: withAlpha('#FFFFFF', 0.6),
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    backgroundColor: withAlpha('#FFFFFF', 0.15),
    paddingHorizontal: SPACING.xs,
    paddingVertical: 1,
    borderRadius: RADIUS.xs,
    overflow: 'hidden',
  },
  // 2026: Speed indicator in tooltip during fine scrub
  scrubSpeedTooltip: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: 9,
    color: withAlpha('#FFFFFF', 0.6),
    textAlign: 'center',
    marginTop: 1,
  },
  heartBurst: {
    position: 'absolute',
    zIndex: 100,
    ...SHADOWS.lg,
  },
  seekIndicator: {
    position: 'absolute',
    top: '50%',
    marginTop: -30,
    zIndex: 50,
  },
  seekBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.full,
  },
  seekText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.lg,
    color: '#FFFFFF',
  },
});

// ============================================================================
// MEMO COMPARISON - Prevent unnecessary re-renders for performance
// ============================================================================

/**
 * Custom comparison function for React.memo
 * Only re-render when these specific props change:
 * - video.id changes (different video)
 * - isActive changes (play/pause state)
 * - isMuted changes (audio state)
 * - itemHeight changes (layout)
 * - screenReaderEnabled changes (accessibility)
 *
 * isLiked/isBookmarked are resolved via per-item store subscriptions inside
 * the component, so they bypass React.memo and trigger targeted re-renders.
 * Callbacks are excluded since they should be stable references from parent.
 */
function arePropsEqual(
  prevProps: VideoFeedItemProps,
  nextProps: VideoFeedItemProps
): boolean {
  return (
    prevProps.video.id === nextProps.video.id &&
    prevProps.video.videoUrl === nextProps.video.videoUrl &&
    prevProps.video.thumbnail === nextProps.video.thumbnail &&
    prevProps.video.duration === nextProps.video.duration &&
    prevProps.video.views === nextProps.video.views &&
    prevProps.video.title === nextProps.video.title &&
    prevProps.video.isLive === nextProps.video.isLive &&
    prevProps.video.isSponsored === nextProps.video.isSponsored &&
    prevProps.video.likes === nextProps.video.likes &&
    prevProps.video.commentsCount === nextProps.video.commentsCount &&
    prevProps.video.userId === nextProps.video.userId &&
    prevProps.video.user?.avatar === nextProps.video.user?.avatar &&
    prevProps.video.user?.firstName === nextProps.video.user?.firstName &&
    prevProps.video.user?.lastName === nextProps.video.user?.lastName &&
    prevProps.video.ctaText === nextProps.video.ctaText &&
    prevProps.video.ctaUrl === nextProps.video.ctaUrl &&
    prevProps.video.sponsorName === nextProps.video.sponsorName &&
    prevProps.isActive === nextProps.isActive &&
    prevProps.shouldLoad === nextProps.shouldLoad &&
    prevProps.isMuted === nextProps.isMuted &&
    prevProps.itemWidth === nextProps.itemWidth &&
    prevProps.itemHeight === nextProps.itemHeight &&
    prevProps.screenReaderEnabled === nextProps.screenReaderEnabled &&
    prevProps.isDataSaver === nextProps.isDataSaver &&
    prevProps.bottomInset === nextProps.bottomInset &&
    prevProps.index === nextProps.index
  );
}

// ============================================================================
// EXPORTS
// ============================================================================

export { computeSideActionsLayout };

export const VideoFeedItem = memo(VideoFeedItemComponent, arePropsEqual);
export default VideoFeedItem;
