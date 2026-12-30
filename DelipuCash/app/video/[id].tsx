/**
 * Video Deep Link Screen
 *
 * Handles `delipucash://video/{id}` deep links and
 * `https://delipucash-latest.vercel.app/video/{id}` universal links.
 *
 * Fetches the video by ID and renders it in the full-screen VideoPlayer.
 * Shows a loading indicator while fetching and an error state if not found.
 */

import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  Pressable,
  Share,
} from 'react-native';
import { useLocalSearchParams, router, Href, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Play, RotateCcw } from 'lucide-react-native';
import {
  useTheme,
  SPACING,
  TYPOGRAPHY,
  RADIUS,
  COMPONENT_SIZE,
} from '@/utils/theme';
import { VideoPlayer } from '@/components/video';
import { useVideoDetails, useLikeVideo, useShareVideo } from '@/services/videoHooks';
import { useVideoFeedStore } from '@/store/VideoFeedStore';
import { generateVideoShareUrl } from '@/utils/share';

export default function VideoDeepLinkScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [isFocused, setIsFocused] = useState(true);

  useFocusEffect(
    useCallback(() => {
      setIsFocused(true);
      return () => setIsFocused(false);
    }, []),
  );

  const { data: video, isLoading, isError, refetch } = useVideoDetails(id || '');
  const { mutate: likeVideoMutate } = useLikeVideo();
  const { mutate: shareVideoMutate } = useShareVideo();
  const isLiked = useVideoFeedStore((s) => (video ? s.likedVideoIds.has(video.id) : false));
  const setVideoLiked = useVideoFeedStore((s) => s.setVideoLiked);

  const safeInsetsStyle = {
    paddingTop: insets.top + SPACING.md,
    paddingBottom: insets.bottom + SPACING.md,
    paddingLeft: insets.left + SPACING.xl,
    paddingRight: insets.right + SPACING.xl,
  };

  const handleClose = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/videos-new' as Href);
    }
  }, []);

  const handleLike = useCallback(() => {
    if (!video) return;
    const isCurrentlyLiked = useVideoFeedStore.getState().likedVideoIds.has(video.id);
    setVideoLiked(video.id, !isCurrentlyLiked);
    likeVideoMutate(
      { videoId: video.id, isLiked: isCurrentlyLiked },
      { onError: () => setVideoLiked(video.id, isCurrentlyLiked) },
    );
  }, [video, setVideoLiked, likeVideoMutate]);

  const handleShare = useCallback(async () => {
    if (!video) return;
    try {
      const shareUrl = generateVideoShareUrl(video.id);
      const title = (video.title || 'Check out this video').slice(0, 200);
      const result = await Share.share({
        message: `${title}\n${shareUrl}`,
        title,
      });
      if (result.action === Share.sharedAction) {
        shareVideoMutate({ videoId: video.id, platform: 'other' });
      }
    } catch (error) {
      if (__DEV__ && (error as Error)?.message !== 'User did not share') {
        console.warn('[VideoDeepLinkScreen] Share error:', error);
      }
    }
  }, [video, shareVideoMutate]);

  // Loading state
  if (isLoading) {
    return (
      <View style={[styles.center, safeInsetsStyle, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={[styles.loadingText, { color: colors.textMuted }]}>
          Loading video...
        </Text>
      </View>
    );
  }

  if (isError || !video || !video.videoUrl?.trim()) {
    const isUnavailable = Boolean(video && !video.videoUrl?.trim());
    return (
      <View style={[styles.center, safeInsetsStyle, { backgroundColor: colors.background }]}>
        <Play size={48} color={colors.textMuted} strokeWidth={1.5} />
        <Text style={[styles.errorTitle, { color: colors.text }]} accessibilityRole="header">
          {isUnavailable ? 'Video unavailable' : 'Video not found'}
        </Text>
        <Text style={[styles.errorSubtitle, { color: colors.textMuted }]}>
          This video may have been removed or is no longer available.
        </Text>
        <Pressable
          style={[styles.browseButton, { backgroundColor: colors.primary }]}
          onPress={() => refetch()}
          accessibilityRole="button"
          accessibilityLabel="Retry loading video"
        >
          <RotateCcw size={16} color={colors.primaryText} strokeWidth={2} />
          <Text style={[styles.browseButtonText, { color: colors.primaryText }]}>
            Retry
          </Text>
        </Pressable>
        <Pressable
          style={[styles.backButton, { borderColor: colors.border }]}
          onPress={() => router.replace('/(tabs)/videos-new' as Href)}
          accessibilityRole="button"
          accessibilityLabel="Browse Videos"
        >
          <Text style={[styles.backButtonText, { color: colors.text }]}>Browse Videos</Text>
        </Pressable>
        <Pressable
          style={[styles.backButton, { borderColor: colors.border }]}
          onPress={handleClose}
          accessibilityRole="button"
          accessibilityLabel="Go Back"
        >
          <ArrowLeft size={16} color={colors.text} strokeWidth={2} />
          <Text style={[styles.backButtonText, { color: colors.text }]}>Go Back</Text>
        </Pressable>
      </View>
    );
  }

  // Render full-screen player with the fetched video
  return (
    <VideoPlayer
      videoSource={video.videoUrl}
      videoDetails={video}
      onClose={handleClose}
      onLike={handleLike}
      onShare={handleShare}
      isLiked={isLiked}
      isFocused={isFocused}
      autoPlay
      loop={false}
      testID="deep-link-video-player"
    />
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACING.xl,
    gap: SPACING.md,
  },
  loadingText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.base,
    marginTop: SPACING.sm,
  },
  errorTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.xl,
    textAlign: 'center',
    marginTop: SPACING.sm,
  },
  errorSubtitle: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.base,
    textAlign: 'center',
    lineHeight: 22,
    maxWidth: 280,
  },
  browseButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.lg,
    marginTop: SPACING.md,
    minHeight: COMPONENT_SIZE.touchTarget,
  },
  browseButtonText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    minHeight: COMPONENT_SIZE.touchTarget,
  },
  backButtonText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
});
