/**
 * VerticalVideoFeed Component — 2026 Industry-Standard Vertical Video Feed
 * Immersive full-screen vertical video experience with adaptive performance
 *
 * 2026 Standards Applied:
 * 1. Adaptive Scroll Physics — Velocity-tuned snapping with reduced-motion fallback
 * 2. Intelligent Preloading — Predictive buffer of next N videos based on scroll direction
 * 3. WCAG 2.2 AAA — Screen reader detection, reduced motion, semantic list roles
 * 4. Contextual Haptics — Soft haptic on pull-to-refresh
 * 5. Visibility-Based Autoplay — 60%+ threshold with minimum dwell time
 * 6. Zero-Buffering Architecture — Preload targets + markPreloaded pattern
 * 7. Virtualized Rendering — Tuned windowSize/batchSize for 60fps scroll
 * 8. Screen Focus Awareness — Pauses playback on screen blur / app background
 * 9. Infinite Scroll — Threshold-triggered with loading footer
 * 10. Error Recovery — Graceful scroll-to-index failure handling
 *
 * @example
 * ```tsx
 * <VerticalVideoFeed
 *   videos={videos}
 *   onVideoEnd={handleVideoEnd}
 *   onRefresh={handleRefresh}
 * />
 * ```
 */

import React, {
  memo,
  useCallback,
  useRef,
  useMemo,
  useEffect,
  useState,
} from 'react';
import {
  View,
  FlatList,
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  ViewToken,
  RefreshControl,
  Text,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { useReducedMotion, useScreenReader } from '@/utils/accessibility';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from '@/utils/haptics';
import {
  useTheme,
  SPACING,
  TYPOGRAPHY,
  COMPONENT_SIZE,
  withAlpha,
} from '@/utils/theme';
import { Video } from '@/types';
import {
  useVideoFeedStore,
  selectIsPlaybackAllowed,
} from '@/store/VideoFeedStore';
import {
  computeShouldLoad,
  ANDROID_PRELOAD_AHEAD,
  ANDROID_PRELOAD_BEHIND,
} from '@/utils/videoPreload';
import { VideoFeedItem } from './VideoFeedItem';
import { VideoFeedSkeleton } from './VideoFeedSkeleton';

// ============================================================================
// CONSTANTS
// ============================================================================

/** Viewability config for determining which video should play */
const VIEWABILITY_CONFIG = {
  itemVisiblePercentThreshold: 60, // Video plays when 60%+ visible
  minimumViewTime: 100, // Minimum time (ms) before considering viewable
  waitForInteraction: false,
};

const ANDROID_DRAG_SNAP_DISTANCE_RATIO = 0.15;
const ANDROID_DRAG_SNAP_VELOCITY = 0.35;

export function resolveAndroidDragSnapTarget(
  startY: number,
  endY: number,
  velocityY: number,
  itemHeight: number,
  itemCount: number,
): number | null {
  if (itemCount <= 1 || itemHeight <= 0) return null;
  const dy = endY - startY;
  const scrollVelocityY = -velocityY;
  const baseIndex = Math.max(0, Math.min(itemCount - 1, Math.round(startY / itemHeight)));

  const distanceTriggered = Math.abs(dy) >= itemHeight * ANDROID_DRAG_SNAP_DISTANCE_RATIO;
  const velocityTriggered = Math.abs(scrollVelocityY) >= ANDROID_DRAG_SNAP_VELOCITY;

  if (!distanceTriggered && !velocityTriggered) {
    if (baseIndex === 0 && endY <= 0) return null;
    const alignedOffset = baseIndex * itemHeight;
    return Math.abs(endY - alignedOffset) > 1 ? baseIndex : null;
  }

  const direction = distanceTriggered ? (dy > 0 ? 1 : -1) : (scrollVelocityY > 0 ? 1 : -1);
  if (baseIndex === 0 && endY <= 0 && direction < 0) return null;

  const rawTarget =
    Math.abs(dy) >= itemHeight ? Math.round(endY / itemHeight) : baseIndex + direction;
  const targetIndex = Math.max(0, Math.min(itemCount - 1, rawTarget));
  const targetOffset = targetIndex * itemHeight;
  return Math.abs(endY - targetOffset) > 1 ? targetIndex : null;
}

/** FlatList optimization settings - tuned for TikTok-style vertical video feeds */
const LIST_OPTIMIZATION = {
  windowSize: 5, // Render 5 screens worth of content for smoother scrolling
  maxToRenderPerBatch: 2, // Render 2 items per batch
  updateCellsBatchingPeriod: 100, // Batch updates every 100ms
  initialNumToRender: 2, // Start with 2 items for faster initial render with less jank
  // removeClippedSubviews is disabled on Android: with live expo-video players it
  // detaches native views mid-playback there — producing black frames and audio
  // that continues without video. iOS handles clipping safely and benefits from
  // the memory savings. windowSize already bounds the number of mounted players.
  removeClippedSubviews: Platform.OS === 'ios',
};

// ============================================================================
// TYPES
// ============================================================================

export interface VerticalVideoFeedProps {
  /** Array of videos to display */
  videos: Video[];
  /** Loading state */
  isLoading?: boolean;
  /** Refreshing state for pull-to-refresh */
  isRefreshing?: boolean;
  /** Callback when pull-to-refresh is triggered */
  onRefresh?: () => void;
  /** Callback when end of list is reached (for infinite scroll) */
  onEndReached?: () => void;
  /** Loading more state */
  isLoadingMore?: boolean;
  /** Callback when a video ends playing */
  onVideoEnd?: (video: Video) => void;
  /** Callback when user likes a video */
  onLike?: (video: Video) => void;
  /** Callback when user wants to comment */
  onComment?: (video: Video) => void;
  /** Callback when user shares a video */
  onShare?: (video: Video) => void;
  /** Callback when user bookmarks a video */
  onBookmark?: (video: Video) => void;
  onFollow?: (creatorId: string) => void;
  onCreatorPress?: (creatorId: string, creatorName?: string) => void;
  onExpandPlayer?: (video: Video) => void;
  /** 2026: Callback when ad CTA is pressed (sponsored videos) */
  onAdCtaPress?: (video: Video) => void;
  /** 2026: Callback for ad feedback / "Why this ad?" */
  onAdFeedback?: (video: Video) => void;
  /** Initial video index to scroll to */
  initialIndex?: number;
  /** Header component to render above feed */
  ListHeaderComponent?: React.ReactElement;
  /** 2026: Called when a sponsored video becomes visible (for ad impression tracking) */
  onAdImpression?: (video: Video) => void;
  /** 2026: Data saver mode — skip neighbor preloading */
  isDataSaver?: boolean;
  /** Auto data-saver on cellular — narrows the source-load window (1 ahead /
   *  0 behind) without touching autoplay. Softer than isDataSaver. */
  cellularTrim?: boolean;
  /** Height of the absolute-positioned header overlay (search bar + tabs).
   *  When provided, the feed adjusts its top padding and item sizing so
   *  video content starts below the header instead of behind it. */
  headerHeight?: number;
  /** Bottom inset inside the feed viewport (defaults to safe-area bottom inset). */
  bottomInset?: number;
  /** Custom empty state title (per-tab differentiation) */
  emptyTitle?: string;
  /** Custom empty state subtitle (per-tab differentiation) */
  emptySubtitle?: string;
  /** Active feed key (resets scroll/active video on tab or search transitions) */
  feedKey?: string;
  isError?: boolean;
  /** Error message to show when the active feed failed with no items */
  errorMessage?: string;
  onRetry?: () => void;
  /** Test ID for testing */
  testID?: string;
  /** Callback when FlatList scrolls (for scroll-based animations) */
  onScroll?: (offsetY: number) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

function VerticalVideoFeedComponent({
  videos,
  isLoading = false,
  isRefreshing = false,
  onRefresh,
  onEndReached,
  isLoadingMore = false,
  onVideoEnd,
  onLike,
  onComment,
  onShare,
  onBookmark,
  onFollow,
  onCreatorPress,
  onExpandPlayer,
  onAdCtaPress,
  onAdFeedback,
  initialIndex = 0,
  ListHeaderComponent,
  onAdImpression,
  isDataSaver = false,
  cellularTrim = false,
  headerHeight,
  bottomInset: bottomInsetProp,
  emptyTitle,
  emptySubtitle,
  feedKey,
  isError = false,
  errorMessage,
  onRetry,
  testID,
  onScroll,
}: VerticalVideoFeedProps): React.ReactElement {
  const { colors } = useTheme();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const flatListRef = useRef<FlatList<Video>>(null);
  const [layoutSize, setLayoutSize] = useState({ width: 0, height: 0 });

  // Scroll speed tracking — classify as fast/normal/slow for telemetry context
  const scrollTrackRef = useRef({ prevY: 0, prevTime: 0, speed: 'normal' as 'fast' | 'normal' | 'slow' });

  // Store state — granular field selectors (primitives) to avoid re-render from setProgress every 250ms
  const activeVideoId = useVideoFeedStore(state => state.activeVideo.videoId);
  const activeVideoIndex = useVideoFeedStore(state => state.activeVideo.index);
  const isMuted = useVideoFeedStore(state => state.activeVideo.isMuted);
  const isPlaybackAllowed = useVideoFeedStore(selectIsPlaybackAllowed);
  // Note: feedMode and ui available via store if needed
  // Actions — individual selectors (stable references, no full-store subscription)
  const setVideos = useVideoFeedStore(s => s.setVideos);
  const setActiveVideo = useVideoFeedStore(s => s.setActiveVideo);
  const handleViewableItemsChanged = useVideoFeedStore(s => s.handleViewableItemsChanged);
  const setRefreshing = useVideoFeedStore(s => s.setRefreshing);
  const setLoadingMore = useVideoFeedStore(s => s.setLoadingMore);

  // Local state
  const [isInitialized, setIsInitialized] = useState(false);
  const screenReaderEnabled = useScreenReader();
  const reducedMotionEnabled = useReducedMotion();

  // Animation values
  const feedOpacity = useSharedValue(1);

  const effectiveTopOffset = headerHeight ?? insets.top;
  const itemWidth = layoutSize.width > 0 ? layoutSize.width : screenWidth;
  const itemHeight = useMemo(() => {
    const baseHeight = layoutSize.height > 0 ? layoutSize.height : screenHeight;
    return Math.max(1, baseHeight - effectiveTopOffset);
  }, [layoutSize.height, screenHeight, effectiveTopOffset]);

  const handleContainerLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    setLayoutSize((prev) =>
      Math.abs(prev.width - width) > 1 || Math.abs(prev.height - height) > 1
        ? { width, height }
        : prev,
    );
  }, []);

  const prevItemHeightRef = useRef(itemHeight);
  const activeVideoIndexRef = useRef(activeVideoIndex);
  const scrollRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragStartOffsetRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const pendingSnapRef = useRef<{ index: number; retried: boolean } | null>(null);
  useEffect(() => {
    activeVideoIndexRef.current = activeVideoIndex;
  }, [activeVideoIndex]);

  useEffect(() => {
    return () => {
      if (scrollRetryTimerRef.current) {
        clearTimeout(scrollRetryTimerRef.current);
        scrollRetryTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (prevItemHeightRef.current === itemHeight) return;
    prevItemHeightRef.current = itemHeight;
    if (videos.length === 0) return;
    const index = Math.max(0, Math.min(videos.length - 1, activeVideoIndexRef.current));
    const frame = requestAnimationFrame(() => {
      flatListRef.current?.scrollToOffset({ offset: index * itemHeight, animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [itemHeight, videos.length]);

  const bottomInset = bottomInsetProp ?? insets.bottom;

  // ============================================================================
  // EFFECTS
  // ============================================================================

  const prevFeedKeyRef = useRef(feedKey);
  const onAdImpressionRef = useRef(onAdImpression);
  const adDwellTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const impressedAdIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    onAdImpressionRef.current = onAdImpression;
  }, [onAdImpression]);

  useEffect(() => {
    const timers = adDwellTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (feedKey === undefined || prevFeedKeyRef.current === feedKey) return;
    prevFeedKeyRef.current = feedKey;
    isDraggingRef.current = false;
    dragStartOffsetRef.current = null;
    pendingSnapRef.current = null;
    adDwellTimersRef.current.forEach((timer) => clearTimeout(timer));
    adDwellTimersRef.current.clear();
    flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
    setActiveVideo(videos[0]?.id ?? null, videos.length > 0 ? 0 : -1);
  }, [feedKey, videos, setActiveVideo]);

  useEffect(() => {
    if (videos.length > 0) {
      setVideos(videos);
      const activePresent = activeVideoId
        ? videos.some((v) => v.id === activeVideoId)
        : false;
      if (!isInitialized || !activePresent) {
        const targetIndex = isInitialized ? 0 : Math.min(initialIndex, videos.length - 1);
        setActiveVideo(videos[targetIndex]?.id ?? null, targetIndex);
        setIsInitialized(true);
      }
    }
  }, [videos, setVideos, isInitialized, activeVideoId, initialIndex, setActiveVideo]);

  // Preloading is no longer "marked" here speculatively — each VideoFeedItem
  // attaches its source when computeShouldLoad puts it inside the load window,
  // and reports markPreloaded/markPreloadFailed from real player status events.

  // ============================================================================
  // CALLBACKS
  // ============================================================================

  // Handle scroll — header collapse animations + scroll speed classification
  const handleScroll = useCallback(
    (event: { nativeEvent: { contentOffset: { y: number } } }) => {
      const offsetY = event.nativeEvent.contentOffset.y;
      const now = Date.now();
      const track = scrollTrackRef.current;

      if (track.prevTime > 0) {
        const dt = now - track.prevTime;
        if (dt > 0) {
          const velocity = Math.abs(offsetY - track.prevY) / dt; // px/ms
          track.speed = velocity > 3 ? 'fast' : velocity > 0.5 ? 'normal' : 'slow';
        }
      }
      track.prevY = offsetY;
      track.prevTime = now;

      onScroll?.(offsetY);
    },
    [onScroll]
  );

  const handleScrollBeginDrag = useCallback(
    (event: { nativeEvent: { contentOffset: { y: number } } }) => {
      isDraggingRef.current = true;
      pendingSnapRef.current = null;
      dragStartOffsetRef.current = event.nativeEvent.contentOffset.y;
    },
    [],
  );

  const handleScrollEndDrag = useCallback(
    (event: { nativeEvent: { contentOffset: { y: number }; velocity?: { y: number } } }) => {
      isDraggingRef.current = false;
      if (Platform.OS !== 'android' || dragStartOffsetRef.current === null) {
        dragStartOffsetRef.current = null;
        return;
      }

      const startY = dragStartOffsetRef.current;
      dragStartOffsetRef.current = null;
      const targetIndex = resolveAndroidDragSnapTarget(
        startY,
        event.nativeEvent.contentOffset.y,
        event.nativeEvent.velocity?.y ?? 0,
        itemHeight,
        videos.length,
      );
      if (targetIndex === null) {
        pendingSnapRef.current = null;
        return;
      }

      pendingSnapRef.current = { index: targetIndex, retried: false };
      flatListRef.current?.scrollToOffset({
        offset: targetIndex * itemHeight,
        animated: !reducedMotionEnabled,
      });
    },
    [videos.length, itemHeight, reducedMotionEnabled],
  );

  const handleMomentumScrollEnd = useCallback(
    (event: { nativeEvent: { contentOffset: { y: number } } }) => {
      if (
        Platform.OS !== 'android' ||
        isDraggingRef.current ||
        videos.length <= 1 ||
        itemHeight <= 0
      ) {
        return;
      }
      const offsetY = event.nativeEvent.contentOffset.y;
      const pending = pendingSnapRef.current;
      if (pending !== null) {
        const clampedIndex = Math.max(0, Math.min(videos.length - 1, pending.index));
        const pendingOffset = clampedIndex * itemHeight;
        if (Math.abs(offsetY - pendingOffset) <= 2) {
          pendingSnapRef.current = null;
          return;
        }
        if (!pending.retried) {
          pendingSnapRef.current = { index: clampedIndex, retried: true };
          flatListRef.current?.scrollToOffset({
            offset: pendingOffset,
            animated: !reducedMotionEnabled,
          });
        }
        return;
      }
      const nearestIndex = Math.max(
        0,
        Math.min(videos.length - 1, Math.round(offsetY / itemHeight)),
      );
      const alignedOffset = nearestIndex * itemHeight;
      if (Math.abs(offsetY - alignedOffset) > 2) {
        flatListRef.current?.scrollToOffset({
          offset: alignedOffset,
          animated: !reducedMotionEnabled,
        });
      }
    },
    [videos.length, itemHeight, reducedMotionEnabled],
  );

  // Handle viewable items change (core auto-play logic)
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      const mappedItems = viewableItems.map((vt) => ({
        item: vt.item as Video,
        index: vt.index ?? 0,
        isViewable: vt.isViewable,
      }));
      handleViewableItemsChanged(mappedItems);

      const visibleSponsoredIds = new Set<string>();
      if (onAdImpressionRef.current) {
        for (const vt of viewableItems) {
          const video = vt.item as Video;
          if (!vt.isViewable || !video?.isSponsored) continue;
          visibleSponsoredIds.add(video.id);
          if (
            impressedAdIdsRef.current.has(video.id) ||
            adDwellTimersRef.current.has(video.id)
          ) {
            continue;
          }
          const timer = setTimeout(() => {
            adDwellTimersRef.current.delete(video.id);
            if (impressedAdIdsRef.current.has(video.id)) return;
            impressedAdIdsRef.current.add(video.id);
            onAdImpressionRef.current?.(video);
          }, 2000);
          adDwellTimersRef.current.set(video.id, timer);
        }
      }

      adDwellTimersRef.current.forEach((timer, adId) => {
        if (!visibleSponsoredIds.has(adId)) {
          clearTimeout(timer);
          adDwellTimersRef.current.delete(adId);
        }
      });
    },
    [handleViewableItemsChanged]
  );

  // Memoized viewability config ref
  const viewabilityConfigCallbackPairs = useRef([
    { viewabilityConfig: VIEWABILITY_CONFIG, onViewableItemsChanged },
  ]);

  // Handle refresh
  const handleRefresh = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
    setRefreshing(true);
    onRefresh?.();
  }, [onRefresh, setRefreshing]);

  // Handle end reached
  const handleEndReached = useCallback(() => {
    if (!isLoadingMore && !isLoading) {
      setLoadingMore(true);
      onEndReached?.();
    }
  }, [isLoadingMore, isLoading, onEndReached, setLoadingMore]);

  // Handle video like - stable reference passed to VideoFeedItem
  const handleLike = useCallback(
    (video: Video) => {
      onLike?.(video);
    },
    [onLike]
  );

  // Handle video comment - stable reference passed to VideoFeedItem
  const handleComment = useCallback(
    (video: Video) => {
      onComment?.(video);
    },
    [onComment]
  );

  // Handle video share - stable reference passed to VideoFeedItem
  const handleShare = useCallback(
    (video: Video) => {
      onShare?.(video);
    },
    [onShare]
  );

  // Handle video bookmark - stable reference passed to VideoFeedItem
  const handleBookmark = useCallback(
    (video: Video) => {
      onBookmark?.(video);
    },
    [onBookmark]
  );

  const handleFollow = useCallback(
    (creatorId: string) => {
      onFollow?.(creatorId);
    },
    [onFollow]
  );

  const handleCreatorPress = useCallback(
    (creatorId: string, creatorName?: string) => {
      onCreatorPress?.(creatorId, creatorName);
    },
    [onCreatorPress]
  );

  const handleExpandPlayer = useCallback(
    (video: Video) => {
      onExpandPlayer?.(video);
    },
    [onExpandPlayer]
  );

  // ============================================================================
  // RENDER FUNCTIONS
  // ============================================================================

  // Key extractor
  const keyExtractor = useCallback((item: Video) => item.id, []);

  const getItemLayout = useCallback(
    (_: ArrayLike<Video> | null | undefined, index: number) => ({
      length: itemHeight,
      offset: itemHeight * index,
      index,
    }),
    [itemHeight]
  );

  // Render video item - optimized with granular selectors
  // isActive computed from primitive activeVideoId (no object re-creation on setProgress)
  // isLiked/isBookmarked resolved per-item inside VideoFeedItem via store subscriptions
  const renderItem = useCallback(
    ({ item, index }: { item: Video; index: number }) => (
      <VideoFeedItem
        video={item}
        index={index}
        itemWidth={itemWidth}
        itemHeight={itemHeight}
        isActive={activeVideoId === item.id && isPlaybackAllowed}
        shouldLoad={computeShouldLoad(index, activeVideoIndex, {
          isActive: activeVideoId === item.id,
          dataSaver: isDataSaver,
          cellularTrim,
          ahead: Platform.OS === 'android' ? ANDROID_PRELOAD_AHEAD : undefined,
          behind: Platform.OS === 'android' ? ANDROID_PRELOAD_BEHIND : undefined,
        })}
        isMuted={isMuted}
        onLike={handleLike}
        onComment={handleComment}
        onShare={handleShare}
        onBookmark={handleBookmark}
        onFollow={handleFollow}
        onCreatorPress={handleCreatorPress}
        onExpand={handleExpandPlayer}
        onVideoEnd={onVideoEnd}
        onAdCtaPress={onAdCtaPress}
        onAdFeedback={onAdFeedback}
        screenReaderEnabled={screenReaderEnabled}
        isDataSaver={isDataSaver}
        bottomInset={bottomInset}
        testID={`video-feed-item-${index}`}
      />
    ),
    [
      itemWidth,
      itemHeight,
      activeVideoId,
      activeVideoIndex,
      isPlaybackAllowed,
      cellularTrim,
      isMuted,
      handleLike,
      handleComment,
      handleShare,
      handleBookmark,
      handleFollow,
      handleCreatorPress,
      handleExpandPlayer,
      onVideoEnd,
      onAdCtaPress,
      onAdFeedback,
      screenReaderEnabled,
      isDataSaver,
      bottomInset,
    ]
  );

  // Render footer (loading more indicator)
  const renderFooter = useCallback(() => {
    if (!isLoadingMore) return null;
    return (
      <View style={[styles.footer, { height: itemHeight * 0.3 }]}>
        <ActivityIndicator size="large" color="#FFFFFF" />
        <Text style={[styles.footerText, { color: withAlpha('#FFFFFF', 0.8) }]}>
          Loading more videos...
        </Text>
      </View>
    );
  }, [isLoadingMore, itemHeight]);

  const renderEmpty = useCallback(() => {
    if (isLoading) {
      return (
        <VideoFeedSkeleton
          count={3}
          itemWidth={itemWidth}
          itemHeight={itemHeight}
          bottomInset={bottomInset}
        />
      );
    }
    if (isError) {
      return (
        <View
          style={[styles.emptyContainer, { height: itemHeight }]}
          accessibilityRole="alert"
        >
          <Text style={[styles.emptyTitle, { color: '#FFFFFF' }]}>
            Unable to load videos
          </Text>
          <Text style={[styles.emptySubtitle, { color: withAlpha('#FFFFFF', 0.8) }]}>
            {errorMessage || 'Check your connection and try again.'}
          </Text>
          {onRetry && (
            <Pressable
              onPress={onRetry}
              accessibilityRole="button"
              accessibilityLabel="Retry loading videos"
              style={[styles.retryButton, { backgroundColor: colors.primary }]}
            >
              <Text style={[styles.retryText, { color: colors.primaryText }]}>
                Retry
              </Text>
            </Pressable>
          )}
        </View>
      );
    }
    return (
      <View style={[styles.emptyContainer, { height: itemHeight }]}>
        <Text style={[styles.emptyTitle, { color: '#FFFFFF' }]}>
          {emptyTitle || 'No videos yet'}
        </Text>
        <Text style={[styles.emptySubtitle, { color: withAlpha('#FFFFFF', 0.8) }]}>
          {emptySubtitle || 'Pull down to refresh or check back later'}
        </Text>
      </View>
    );
  }, [isLoading, isError, errorMessage, onRetry, itemWidth, itemHeight, bottomInset, colors.primary, colors.primaryText, emptyTitle, emptySubtitle]);

  // Stable scroll-to-index failure handler (extracted from inline closure)
  const handleScrollToIndexFailed = useCallback(
    (info: { index: number }) => {
      if (scrollRetryTimerRef.current) {
        clearTimeout(scrollRetryTimerRef.current);
      }
      scrollRetryTimerRef.current = setTimeout(() => {
        scrollRetryTimerRef.current = null;
        flatListRef.current?.scrollToOffset({
          offset: info.index * itemHeight,
          animated: false,
        });
      }, 100);
    },
    [itemHeight]
  );

  // Animated container style
  const animatedContainerStyle = useAnimatedStyle(() => ({
    opacity: feedOpacity.value,
  }));

  // ============================================================================
  // RENDER
  // ============================================================================

  if (isLoading && videos.length === 0) {
    return (
      <View style={styles.container} onLayout={handleContainerLayout}>
        <VideoFeedSkeleton
          count={3}
          itemWidth={itemWidth}
          itemHeight={itemHeight}
          topOffset={effectiveTopOffset}
          bottomInset={bottomInset}
        />
      </View>
    );
  }

  return (
    <Animated.View
      testID={testID}
      style={[styles.container, animatedContainerStyle]}
      onLayout={handleContainerLayout}
    >
      <FlatList
        ref={flatListRef}
        data={videos}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        getItemLayout={ListHeaderComponent ? undefined : getItemLayout}
        snapToInterval={Platform.OS === 'ios' ? itemHeight : undefined}
        snapToAlignment={Platform.OS === 'ios' ? 'start' : undefined}
        decelerationRate={reducedMotionEnabled ? 'normal' : 'fast'}
        disableIntervalMomentum={Platform.OS === 'ios'}
        // Viewability configuration
        viewabilityConfigCallbackPairs={viewabilityConfigCallbackPairs.current}
        // Performance optimization
        windowSize={LIST_OPTIMIZATION.windowSize}
        maxToRenderPerBatch={LIST_OPTIMIZATION.maxToRenderPerBatch}
        updateCellsBatchingPeriod={LIST_OPTIMIZATION.updateCellsBatchingPeriod}
        initialNumToRender={LIST_OPTIMIZATION.initialNumToRender}
        removeClippedSubviews={LIST_OPTIMIZATION.removeClippedSubviews}
        // Scroll configuration
        showsVerticalScrollIndicator={false}
        bounces={true}
        overScrollMode="never"
        // 2026: Prevent iOS status bar tap from scrolling feed to top
        scrollsToTop={false}
        // 2026: Edge-to-edge — prevent iOS auto content inset adjustment
        contentInsetAdjustmentBehavior="never"
        // Initial scroll
        initialScrollIndex={initialIndex}
        // Pull to refresh
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
              progressViewOffset={effectiveTopOffset}
            />
          ) : undefined
        }
        // Infinite scroll
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        // Footer
        ListFooterComponent={renderFooter}
        // Empty state
        ListEmptyComponent={renderEmpty}
        // Header (optional)
        ListHeaderComponent={ListHeaderComponent}
        // Accessibility
        accessibilityRole="list"
        accessibilityLabel="Video feed"
        // Error handling for initialScrollIndex
        onScrollToIndexFailed={handleScrollToIndexFailed}
        // Content styling
        contentContainerStyle={[
          styles.contentContainer,
          { paddingTop: effectiveTopOffset },
        ]}
        // Scroll events for header animations
        onScroll={handleScroll}
        onScrollBeginDrag={handleScrollBeginDrag}
        onScrollEndDrag={handleScrollEndDrag}
        onMomentumScrollEnd={handleMomentumScrollEnd}
        scrollEventThrottle={16}
      />
    </Animated.View>
  );
}

// ============================================================================
// STYLES
// ============================================================================

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  contentContainer: {
    flexGrow: 1,
  },
  footer: {
    justifyContent: 'center',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  footerText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
  },
  emptyTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize['2xl'],
    marginBottom: SPACING.sm,
  },
  emptySubtitle: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.base,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: SPACING.md,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.sm + 2,
    borderRadius: 999,
    minHeight: COMPONENT_SIZE.touchTarget,
    justifyContent: 'center',
    alignItems: 'center',
  },
  retryText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
});

// ============================================================================
// EXPORTS
// ============================================================================

export const VerticalVideoFeed = memo(VerticalVideoFeedComponent);
export default VerticalVideoFeed;
