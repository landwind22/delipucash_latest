import React, { memo, useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  type LayoutChangeEvent,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { ExternalLink, Eye, Heart, Info, Play, RotateCcw } from 'lucide-react-native';
import { useReducedMotion } from '@/utils/accessibility';
import {
  COMPONENT_SIZE,
  RADIUS,
  SPACING,
  TYPOGRAPHY,
  useTheme,
  withAlpha,
} from '@/utils/theme';
import { formatCount, formatDuration, formatViews } from '@/utils/video-utils';
import { getPlaceholderImage } from '@/utils/thumbnail-utils';
import { isYouTubeUrl } from '@/utils/youtube-utils';
import type { Video } from '@/types';

export interface VideoGridFeedProps {
  videos: Video[];
  isLoading?: boolean;
  isRefreshing?: boolean;
  isLoadingMore?: boolean;
  isError?: boolean;
  errorMessage?: string;
  onRefresh?: () => void;
  onRetry?: () => void;
  onEndReached?: () => void;
  onSelectVideo: (video: Video) => void;
  onAdCtaPress?: (video: Video) => void;
  onAdFeedback?: (video: Video) => void;
  onScroll?: (offsetY: number) => void;
  headerHeight?: number;
  bottomInset?: number;
  emptyTitle?: string;
  emptySubtitle?: string;
  testID?: string;
}

const VideoGridCard = memo(
  ({
    video,
    cardWidth,
    onPress,
    onAdCtaPress,
    onAdFeedback,
    reducedMotion,
  }: {
    video: Video;
    cardWidth: number;
    onPress: (v: Video) => void;
    onAdCtaPress?: (v: Video) => void;
    onAdFeedback?: (v: Video) => void;
    reducedMotion: boolean;
  }) => {
    const { colors } = useTheme();
    const isSponsored = Boolean(video.isSponsored);
    const creatorName = isSponsored
      ? video.sponsorName || 'Sponsored'
      : video.user?.firstName
        ? `${video.user.firstName}${video.user.lastName ? ` ${video.user.lastName}` : ''}`
        : 'Creator';
    const showYouTubeBadge = !isSponsored && isYouTubeUrl(video.videoUrl);
    const ctaLabel = video.ctaText || 'Learn More';

    const handlePress = () => {
      if (isSponsored && onAdCtaPress) {
        onAdCtaPress(video);
        return;
      }
      onPress(video);
    };

    return (
      <View
        style={[
          styles.card,
          { width: cardWidth, backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <Pressable
          onPress={handlePress}
          style={styles.cardPressable}
          accessibilityRole={isSponsored ? 'link' : 'button'}
          accessibilityLabel={
            isSponsored
              ? `Sponsored: ${video.title || 'Advertisement'}. ${ctaLabel}`
              : `${video.title || 'Untitled video'}. ${formatViews(video.views || 0)}.`
          }
        >
          <View style={styles.thumbWrap}>
            <ExpoImage
              source={{ uri: video.thumbnail || getPlaceholderImage('video') }}
              style={styles.thumb}
              contentFit="cover"
              cachePolicy="memory-disk"
              recyclingKey={video.id}
              transition={reducedMotion ? 0 : 150}
            />
            {isSponsored ? (
              <View style={styles.sponsoredBadge}>
                <Text style={styles.sponsoredBadgeText}>Sponsored</Text>
              </View>
            ) : showYouTubeBadge ? (
              <View style={styles.ytBadge}>
                <Play size={10} color="#FFFFFF" fill="#FFFFFF" />
                <Text style={styles.ytBadgeText}>YT</Text>
              </View>
            ) : null}
            {!isSponsored && (video.duration ?? 0) > 0 && (
              <View style={styles.durationPill}>
                <Text style={styles.durationText}>{formatDuration(video.duration ?? 0)}</Text>
              </View>
            )}
          </View>

          <View style={styles.cardBody}>
            <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
              {video.title || (isSponsored ? 'Sponsored Ad' : 'Untitled Video')}
            </Text>
            <Text style={[styles.creator, { color: colors.textMuted }]} numberOfLines={1}>
              {creatorName}
            </Text>
            {isSponsored ? (
              <View style={[styles.ctaPill, { backgroundColor: colors.primary }]}>
                <Text style={[styles.ctaPillText, { color: colors.primaryText }]} numberOfLines={1}>
                  {ctaLabel}
                </Text>
                <ExternalLink size={11} color={colors.primaryText} strokeWidth={2.5} />
              </View>
            ) : (
              <View style={styles.statsRow}>
                <View style={styles.statItem}>
                  <Eye size={11} color={colors.textMuted} />
                  <Text style={[styles.statText, { color: colors.textMuted }]}>
                    {formatCount(video.views || 0)}
                  </Text>
                </View>
                <View style={styles.statItem}>
                  <Heart size={11} color={colors.textMuted} />
                  <Text style={[styles.statText, { color: colors.textMuted }]}>
                    {formatCount(video.likes || 0)}
                  </Text>
                </View>
              </View>
            )}
          </View>
        </Pressable>

        {isSponsored && onAdFeedback && (
          <Pressable
            onPress={() => onAdFeedback(video)}
            style={styles.adInfoButton}
            accessibilityRole="button"
            accessibilityLabel="Why am I seeing this ad?"
          >
            <View style={styles.adInfoBadge}>
              <Info size={14} color="#FFFFFF" />
            </View>
          </Pressable>
        )}
      </View>
    );
  },
);

VideoGridCard.displayName = 'VideoGridCard';

function VideoGridFeedComponent({
  videos,
  isLoading = false,
  isRefreshing = false,
  isLoadingMore = false,
  isError = false,
  errorMessage,
  onRefresh,
  onRetry,
  onEndReached,
  onSelectVideo,
  onAdCtaPress,
  onAdFeedback,
  onScroll,
  headerHeight = 0,
  bottomInset = 76,
  emptyTitle = 'No videos yet',
  emptySubtitle = 'Pull down to refresh or check back later',
  testID = 'video-grid-feed',
}: VideoGridFeedProps): React.ReactElement {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const { width: screenWidth } = useWindowDimensions();
  const [layoutWidth, setLayoutWidth] = useState(0);
  const resolvedWidth = layoutWidth > 0 ? layoutWidth : screenWidth;
  const numColumns = resolvedWidth >= 768 ? 3 : 2;
  const cardWidth = Math.max(
    120,
    Math.floor((resolvedWidth - SPACING.sm * (numColumns + 1)) / numColumns),
  );

  const handleLayout = useCallback((e: LayoutChangeEvent) => {
    const nextWidth = e.nativeEvent.layout.width;
    if (nextWidth > 0 && Math.abs(nextWidth - layoutWidth) > 1) {
      setLayoutWidth(nextWidth);
    }
  }, [layoutWidth]);

  const renderItem = useCallback(
    ({ item }: { item: Video }) => (
      <VideoGridCard
        video={item}
        cardWidth={cardWidth}
        onPress={onSelectVideo}
        onAdCtaPress={onAdCtaPress}
        onAdFeedback={onAdFeedback}
        reducedMotion={reducedMotion}
      />
    ),
    [cardWidth, onSelectVideo, onAdCtaPress, onAdFeedback, reducedMotion],
  );

  const keyExtractor = useCallback((item: Video) => item.id, []);

  const renderEmpty = useCallback(() => {
    if (isLoading) {
      return (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      );
    }

    if (isError) {
      return (
        <View style={styles.centered} accessibilityRole="alert">
          <Text style={[styles.emptyTitle, { color: colors.text }]}>
            Unable to load videos
          </Text>
          <Text style={[styles.emptySubtitle, { color: colors.textMuted }]}>
            {errorMessage || 'Check your connection and try again.'}
          </Text>
          {onRetry && (
            <Pressable
              onPress={onRetry}
              style={[styles.retryButton, { backgroundColor: colors.primary }]}
              accessibilityRole="button"
              accessibilityLabel="Retry loading videos"
            >
              <RotateCcw size={16} color={colors.primaryText} />
              <Text style={[styles.retryText, { color: colors.primaryText }]}>
                Retry
              </Text>
            </Pressable>
          )}
        </View>
      );
    }

    return (
      <View style={styles.centered}>
        <Text style={[styles.emptyTitle, { color: colors.text }]}>{emptyTitle}</Text>
        <Text style={[styles.emptySubtitle, { color: colors.textMuted }]}>
          {emptySubtitle}
        </Text>
      </View>
    );
  }, [isLoading, isError, errorMessage, onRetry, colors, emptyTitle, emptySubtitle]);

  const renderFooter = useCallback(() => {
    if (!isLoadingMore) return null;
    return (
      <View style={styles.footer}>
        <ActivityIndicator size="small" color={colors.primary} />
      </View>
    );
  }, [isLoadingMore, colors.primary]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]} onLayout={handleLayout}>
      <FlatList
        key={`video-grid-${numColumns}`}
        testID={testID}
        data={videos}
        numColumns={numColumns}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        columnWrapperStyle={styles.row}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: headerHeight + SPACING.sm,
            paddingBottom: bottomInset + SPACING.xl,
            backgroundColor: colors.background,
          },
        ]}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.4}
        onScroll={onScroll ? (e) => onScroll(e.nativeEvent.contentOffset.y) : undefined}
        scrollEventThrottle={16}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={onRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
              progressViewOffset={headerHeight}
            />
          ) : undefined
        }
        ListEmptyComponent={renderEmpty}
        ListFooterComponent={renderFooter}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: SPACING.sm,
  },
  row: {
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  cardPressable: {
    flex: 1,
  },
  thumbWrap: {
    aspectRatio: 16 / 10,
    backgroundColor: '#000000',
    position: 'relative',
  },
  thumb: {
    width: '100%',
    height: '100%',
  },
  ytBadge: {
    position: 'absolute',
    top: SPACING.xs,
    left: SPACING.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: withAlpha('#DC2626', 0.92),
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.sm,
  },
  ytBadgeText: {
    color: '#FFFFFF',
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: 9,
    letterSpacing: 0.4,
  },
  sponsoredBadge: {
    position: 'absolute',
    top: SPACING.xs,
    left: SPACING.xs,
    backgroundColor: withAlpha('#000000', 0.8),
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.sm,
  },
  sponsoredBadgeText: {
    color: '#FFFFFF',
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: 11,
    letterSpacing: 0.3,
  },
  adInfoButton: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 44,
    height: 44,
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
    paddingTop: SPACING.xs,
    paddingRight: SPACING.xs,
  },
  adInfoBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: withAlpha('#000000', 0.72),
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    marginTop: 2,
  },
  ctaPillText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: 11,
  },
  durationPill: {
    position: 'absolute',
    right: SPACING.xs,
    bottom: SPACING.xs,
    backgroundColor: withAlpha('#000000', 0.78),
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.sm,
  },
  durationText: {
    color: '#FFFFFF',
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: 10,
  },
  cardBody: {
    padding: SPACING.sm,
    gap: 4,
  },
  title: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.xs,
    lineHeight: 16,
  },
  creator: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: 11,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginTop: 2,
  },
  statItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  statText: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: 10,
  },
  centered: {
    flex: 1,
    minHeight: 320,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.lg,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
    textAlign: 'center',
  },
  retryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    marginTop: SPACING.sm,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.full,
    minHeight: COMPONENT_SIZE.touchTarget,
  },
  retryText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  footer: {
    paddingVertical: SPACING.lg,
    alignItems: 'center',
  },
});

export const VideoGridFeed = memo(VideoGridFeedComponent);
export default VideoGridFeed;
