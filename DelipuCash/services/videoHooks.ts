/**
 * Video Hooks Module
 * Centralized hooks for video functionality
 * 
 * Features:
 * - React Query integration for data fetching
 * - Optimistic updates for better UX
 * - Offline support via query caching
 * - Type-safe API contracts
 * 
 * @module services/videoHooks
 */

import { useCallback, useMemo } from 'react';
import {
  useQuery,
  useSuspenseQuery,
  useMutation,
  useQueryClient,
  useInfiniteQuery,
  type QueryClient,
  type UseQueryResult,
  type UseMutationResult,
  type UseInfiniteQueryResult,
} from '@tanstack/react-query';
import { Video, Comment } from '@/types';
import { videoApi, VideoWithDetails, VideoAnalytics, VideoStats, LivestreamListItem } from './videoApi';
import { useAuthStore } from '@/utils/auth/store';
import { useSSEStore, selectNeedsPolling } from '@/store/SSEStore';
import {
  beginEngagementMutation,
  confirmEngagementMutation,
  endEngagementMutation,
  getEngagementMutationCount,
  getEngagementResetGeneration,
  getLatestEngagementSeq,
  getTotalPendingEngagementCount,
  useVideoFeedStore,
} from '@/store/VideoFeedStore';

// ============================================================================
// ADAPTIVE POLLING — SSE fallback for cross-device sync
// ============================================================================

/** Feed polling interval when SSE is down (2 minutes — lighter than notifications/transactions) */
const VIDEO_FEED_POLL_INTERVAL_MS = 120_000;
/** Follow status polling interval when SSE is down (60s — follow state is user-critical) */
const FOLLOW_STATUS_POLL_INTERVAL_MS = 60_000;

/**
 * Returns polling interval when SSE is disconnected, `false` when SSE is live.
 * Same pattern as transactionHooks.ts and notificationHooks.ts.
 */
function useAdaptiveInterval(intervalMs: number): number | false {
  const needsPolling = useSSEStore(selectNeedsPolling);
  return needsPolling ? intervalMs : false;
}

// ============================================================================
// QUERY KEYS
// ============================================================================

/**
 * Centralized query keys for video-related queries
 * Enables proper cache invalidation and query management
 */
export const videoQueryKeys = {
  all: ['videos'] as const,
  lists: () => [...videoQueryKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...videoQueryKeys.lists(), filters] as const,
  details: () => [...videoQueryKeys.all, 'detail'] as const,
  detail: (id: string) => [...videoQueryKeys.details(), id] as const,
  comments: (videoId: string) => [...videoQueryKeys.all, 'comments', videoId] as const,
  trending: () => [...videoQueryKeys.all, 'trending'] as const,
  following: () => [...videoQueryKeys.all, 'following'] as const,
  live: () => [...videoQueryKeys.all, 'live'] as const,
  recommended: () => [...videoQueryKeys.all, 'recommended'] as const,
  search: (query: string) => [...videoQueryKeys.all, 'search', query] as const,
  bookmarked: () => [...videoQueryKeys.all, 'bookmarked'] as const,
  userVideos: (userId: string) => [...videoQueryKeys.all, 'user', userId] as const,
  status: (videoId: string) => [...videoQueryKeys.all, 'status', videoId] as const,
  analytics: (videoId: string) => [...videoQueryKeys.all, 'analytics', videoId] as const,
  stats: () => [...videoQueryKeys.all, 'stats'] as const,
  // Livestream keys
  livestreams: () => [...videoQueryKeys.all, 'livestreams'] as const,
  livestreamSession: (sessionId: string) => [...videoQueryKeys.all, 'livestream', sessionId] as const,
  // 2026 Feed enhancement keys
  personalized: (filters: Record<string, unknown>) => [...videoQueryKeys.all, 'personalized', filters] as const,
  trendingInfinite: (filters: Record<string, unknown>) => [...videoQueryKeys.all, 'trending-infinite', filters] as const,
  searchInfinite: (query: string) => [...videoQueryKeys.all, 'search-infinite', query] as const,
  explore: () => [...videoQueryKeys.all, 'explore'] as const,
  // Follow graph keys
  follows: () => ['follows'] as const,
  followStatus: (creatorId: string) => ['follows', 'status', creatorId] as const,
  followCounts: (userId: string) => ['follows', 'counts', userId] as const,
  blocked: () => ['follows', 'blocked'] as const,
} as const;

// ============================================================================
// OPTIMISTIC CACHE HELPERS
// ============================================================================

/** Snapshot type returned from getQueriesData — [queryKey, data] tuples. */
type QueriesSnapshot = [readonly unknown[], unknown][];

/**
 * Build an updater that applies a per-video transform to EVERY cached video
 * shape under the `['videos']` namespace:
 *  - infinite feeds:   `{ pages: [{ videos: Video[] }] }`
 *  - flat list caches: `Video[]` (trending, recommended, search, bookmarked, explore)
 *  - single detail:    `VideoWithDetails` (matched by id)
 *
 * Unrelated shapes (comments `{comments,pagination}`, status `{isLiked,isBookmarked}`)
 * carry no matching `id`/`pages`/array, so they pass through untouched. This closes
 * the gap where optimistic like/bookmark only updated infinite feeds and silently
 * skipped the bare-array lists.
 */
export function makeVideoCacheUpdater(videoId: string, transform: (v: Video) => Video) {
  return (old: any): any => {
    if (!old || typeof old !== 'object') return old;

    // Infinite feed shape
    if (Array.isArray(old.pages)) {
      return {
        ...old,
        pages: old.pages.map((page: any) => ({
          ...page,
          videos: Array.isArray(page?.videos)
            ? page.videos.map((v: Video) => (v?.id === videoId ? transform(v) : v))
            : page?.videos,
        })),
      };
    }

    // Paginated list shape ({ videos, pagination })
    if (Array.isArray(old.videos)) {
      return {
        ...old,
        videos: old.videos.map((v: Video) => (v?.id === videoId ? transform(v) : v)),
      };
    }

    // Flat list shape
    if (Array.isArray(old)) {
      return old.map((v: Video) => (v?.id === videoId ? transform(v) : v));
    }

    // Single detail object (matched by id)
    if ((old as Video).id === videoId) {
      return transform(old as Video);
    }

    return old;
  };
}

function makeRemoveFromFeedsUpdater(shouldRemove: (v: Video) => boolean) {
  return (old: any): any => {
    if (!old || typeof old !== 'object') return old;

    if (Array.isArray(old.pages)) {
      return {
        ...old,
        pages: old.pages.map((page: any) =>
          Array.isArray(page?.videos)
            ? { ...page, videos: page.videos.filter((v: Video) => !v || !shouldRemove(v)) }
            : page,
        ),
      };
    }

    if (Array.isArray(old.videos)) {
      return {
        ...old,
        videos: old.videos.filter((v: Video) => !v || !shouldRemove(v)),
      };
    }

    if (Array.isArray(old)) {
      return old.filter((v: Video) => !v || !shouldRemove(v));
    }

    return old;
  };
}

const isNonCommentVideoQuery = (query: { queryKey: readonly unknown[] }) =>
  query.queryKey[0] === 'videos' && query.queryKey[1] !== 'comments';

const isPopulatedNonCommentVideoQuery = (query: {
  queryKey: readonly unknown[];
  state: { data: unknown };
}) => isNonCommentVideoQuery(query) && query.state.data !== undefined;

let pendingBookmarkedInvalidationGen: number | null = null;

function flushEngagementInvalidations(
  queryClient: QueryClient,
  videoId: string,
  generation: number,
  markBookmarkedDirty: boolean,
) {
  if (generation !== getEngagementResetGeneration()) return;
  if (markBookmarkedDirty) {
    pendingBookmarkedInvalidationGen = generation;
  }
  if (
    getEngagementMutationCount('like', videoId) === 0 &&
    getEngagementMutationCount('bookmark', videoId) === 0
  ) {
    queryClient.invalidateQueries({ queryKey: videoQueryKeys.detail(videoId) });
    queryClient.invalidateQueries({ queryKey: videoQueryKeys.status(videoId) });
  }
  if (getTotalPendingEngagementCount() === 0) {
    if (pendingBookmarkedInvalidationGen === generation) {
      pendingBookmarkedInvalidationGen = null;
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.bookmarked() });
    }
    queryClient.invalidateQueries({
      predicate: isNonCommentVideoQuery,
      refetchType: 'inactive',
    });
  }
}

function restoreQueriesSnapshot(
  queryClient: ReturnType<typeof useQueryClient>,
  snapshot: QueriesSnapshot | undefined,
) {
  if (!snapshot) return;
  for (const [key, data] of snapshot) {
    queryClient.setQueryData(key, data);
  }
}

/**
 * Build an updater for comment caches sharing the `comments(videoId)` key prefix:
 *  - flat / suspense: `{ comments: Comment[], pagination }`
 *  - infinite:        `{ pages: [{ comments: Comment[], pagination?, nextPage }] }`
 */
export function makeCommentCacheUpdater(op: { add?: Comment; removeId?: string }) {
  return (old: any): any => {
    if (!old || typeof old !== 'object') return old;

    if (Array.isArray(old.pages)) {
      const didRemove = Boolean(
        op.removeId &&
          old.pages.some(
            (page: any) =>
              Array.isArray(page?.comments) &&
              page.comments.some((c: Comment) => c.id === op.removeId),
          ),
      );
      const delta = op.add ? 1 : didRemove ? -1 : 0;
      return {
        ...old,
        pages: old.pages.map((page: any, idx: number) => {
          if (!Array.isArray(page?.comments)) return page;
          const comments = op.add
            ? idx === 0
              ? [op.add, ...page.comments]
              : page.comments
            : op.removeId
              ? page.comments.filter((c: Comment) => c.id !== op.removeId)
              : page.comments;
          const pagination =
            delta !== 0 && page.pagination
              ? { ...page.pagination, total: Math.max(0, (page.pagination.total || 0) + delta) }
              : page.pagination;
          return { ...page, comments, pagination };
        }),
      };
    }

    if (Array.isArray(old.comments)) {
      const comments = op.add
        ? [op.add, ...old.comments]
        : op.removeId
          ? old.comments.filter((c: Comment) => c.id !== op.removeId)
          : old.comments;
      const didRemove = Boolean(op.removeId && comments.length !== old.comments.length);
      const delta = op.add ? 1 : didRemove ? -1 : 0;
      return {
        ...old,
        comments,
        pagination:
          delta !== 0 && old.pagination
            ? { ...old.pagination, total: Math.max(0, (old.pagination.total || 0) + delta) }
            : old.pagination,
      };
    }

    return old;
  };
}

// ============================================================================
// VIDEO LIST HOOKS
// ============================================================================

interface UseVideosParams {
  page?: number;
  limit?: number;
  category?: string;
  search?: string;
  sortBy?: 'newest' | 'oldest' | 'popular' | 'likes' | 'views';
  enabled?: boolean;
}

/**
 * Hook to fetch paginated video list
 * 
 * @example
 * ```tsx
 * const { data, isLoading, fetchNextPage } = useVideos({ limit: 10 });
 * ```
 */
export function useVideos(params: UseVideosParams = {}): UseQueryResult<{
  videos: Video[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const { page = 1, limit = 10, category, search, sortBy, enabled = true } = params;

  return useQuery({
    queryKey: videoQueryKeys.list({ page, limit, category, search, sortBy }),
    queryFn: async () => {
      const response = await videoApi.getAll({ page, limit, category, search, sortBy });
      if (!response.success) throw new Error(response.error || 'Failed to fetch videos');
      return {
        videos: response.data,
        pagination: response.pagination || { page, limit, total: response.data.length, totalPages: 1 },
      };
    },
    enabled,
    staleTime: 1000 * 60 * 2, // 2 minutes
    gcTime: 1000 * 60 * 10, // 10 minutes
  });
}

/**
 * Hook for infinite scroll video loading
 * 
 * @example
 * ```tsx
 * const { data, fetchNextPage, hasNextPage } = useInfiniteVideos({ limit: 10 });
 * ```
 */
export function useInfiniteVideos(params: Omit<UseVideosParams, 'page'> = {}): UseInfiniteQueryResult<{
  pages: { videos: Video[]; nextPage: number | null }[];
  pageParams: number[];
}> {
  const { limit = 10, category, search, sortBy, enabled = true } = params;

  return useInfiniteQuery({
    queryKey: videoQueryKeys.list({ limit, category, search, sortBy }),
    queryFn: async ({ pageParam = 1 }) => {
      const response = await videoApi.getAll({ page: pageParam, limit, category, search, sortBy });
      if (!response.success) throw new Error(response.error || 'Failed to fetch videos');
      
      const hasMore = response.pagination 
        ? pageParam < response.pagination.totalPages 
        : response.data.length === limit;
      
      return {
        videos: response.data,
        nextPage: hasMore ? pageParam + 1 : null,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextPage,
    initialPageParam: 1,
    enabled,
    staleTime: 1000 * 60 * 2,
  });
}

// ============================================================================
// VIDEO DETAIL HOOKS
// ============================================================================

/**
 * Hook to fetch single video with details
 * 
 * @example
 * ```tsx
 * const { data: video, isLoading } = useVideoDetails('video_001');
 * ```
 */
export function useVideoDetails(videoId: string): UseQueryResult<VideoWithDetails | null> {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: videoQueryKeys.detail(videoId),
    queryFn: async () => {
      const response = await videoApi.getById(videoId);
      if (!response.success) throw new Error(response.error || 'Failed to fetch video');
      return response.data;
    },
    enabled: !!videoId,
    staleTime: 1000 * 60, // 1 minute
    // Instant open from a feed: render the list-cached video immediately
    // (VideoWithDetails only adds optional fields) while the full details
    // (author, comments, related) fetch in the background.
    placeholderData: () => findCachedVideo(queryClient, videoId),
  });
}

/**
 * Find a video already present in any list-shaped cache under `['videos']`:
 * infinite feeds (`{ pages: [{ videos }] }`) and flat arrays (trending,
 * recommended, search, bookmarked). Detail/comments/status caches don't
 * match these shapes and are skipped. Used to seed the detail screen when
 * navigating from a feed so it never shows a spinner for data we hold.
 */
export function findCachedVideo(
  queryClient: QueryClient,
  videoId: string,
): Video | undefined {
  if (!videoId) return undefined;

  for (const [, data] of queryClient.getQueriesData({ queryKey: videoQueryKeys.all })) {
    if (!data || typeof data !== 'object') continue;

    if (Array.isArray(data)) {
      const hit = (data as Video[]).find((v) => v?.id === videoId);
      if (hit) return hit;
      continue;
    }

    const pages = (data as { pages?: { videos?: Video[] }[] }).pages;
    if (Array.isArray(pages)) {
      for (const page of pages) {
        if (!Array.isArray(page?.videos)) continue;
        const hit = page.videos.find((v) => v?.id === videoId);
        if (hit) return hit;
      }
    }
  }

  return undefined;
}

/**
 * Hook to get per-user like/bookmark status for a specific video
 */
export function useVideoStatus(videoId: string) {
  return useQuery({
    queryKey: videoQueryKeys.status(videoId),
    queryFn: async () => {
      const response = await videoApi.getVideoStatus(videoId);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    enabled: !!videoId,
    staleTime: 1000 * 60, // 1 minute
  });
}

// ============================================================================
// VIDEO INTERACTION HOOKS
// ============================================================================

/**
 * Hook to like/unlike a video with optimistic updates
 * 
 * @example
 * ```tsx
 * const { mutate: likeVideo, isPending } = useLikeVideo();
 * likeVideo({ videoId: 'video_001', isLiked: false });
 * ```
 */
export function useLikeVideo(): UseMutationResult<
  Video,
  Error,
  { videoId: string; isLiked: boolean },
  { appliedDeltas: Map<string, number>; generation: number; seq: number }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['videos', 'like'],
    mutationFn: async ({ videoId, isLiked }) => {
      const response = isLiked
        ? await videoApi.unlike(videoId)
        : await videoApi.like(videoId);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onMutate: async ({ videoId, isLiked }) => {
      const generation = beginEngagementMutation('like', videoId);
      const seq = getLatestEngagementSeq('like', videoId);
      await queryClient.cancelQueries({ predicate: isPopulatedNonCommentVideoQuery });

      const intendedDelta = isLiked ? -1 : 1;
      const appliedDeltas = new Map<string, number>();

      for (const [queryKey, old] of queryClient.getQueriesData({ predicate: isNonCommentVideoQuery })) {
        if (!old || typeof old !== 'object') continue;
        const keyId = JSON.stringify(queryKey);
        let occurrence = 0;
        const updater = makeVideoCacheUpdater(videoId, (v) => {
          const prevLikes = v.likes ?? 0;
          const nextLikes = Math.max(0, prevLikes + intendedDelta);
          appliedDeltas.set(`${keyId}#${occurrence}`, nextLikes - prevLikes);
          occurrence += 1;
          return { ...v, likes: nextLikes, isLiked: !isLiked };
        });
        const next = updater(old);
        if (next !== old) {
          queryClient.setQueryData(queryKey, next);
        }
      }

      queryClient.setQueryData(videoQueryKeys.status(videoId), (old: any) =>
        old ? { ...old, isLiked: !isLiked } : old,
      );

      return { appliedDeltas, generation, seq };
    },
    onError: (_, { videoId, isLiked }, context) => {
      const isCurrentGen =
        !context || context.generation === getEngagementResetGeneration();
      const shouldRevertLiked =
        isCurrentGen &&
        getEngagementMutationCount('like', videoId) <= 1 &&
        (!context || context.seq === getLatestEngagementSeq('like', videoId));
      const fallbackDelta = isLiked ? -1 : 1;

      for (const [queryKey, old] of queryClient.getQueriesData({ predicate: isNonCommentVideoQuery })) {
        if (!old || typeof old !== 'object') continue;
        const keyId = JSON.stringify(queryKey);
        let occurrence = 0;
        const updater = makeVideoCacheUpdater(videoId, (v) => {
          const delta = context?.appliedDeltas.get(`${keyId}#${occurrence}`);
          occurrence += 1;
          if (delta === undefined && !shouldRevertLiked) return v;
          const appliedDelta = delta ?? fallbackDelta;
          return {
            ...v,
            likes: delta !== undefined ? Math.max(0, (v.likes ?? 0) - appliedDelta) : (v.likes ?? 0),
            ...(shouldRevertLiked ? { isLiked } : {}),
          };
        });
        const next = updater(old);
        if (next !== old) {
          queryClient.setQueryData(queryKey, next);
        }
      }

      if (shouldRevertLiked) {
        queryClient.setQueryData(videoQueryKeys.status(videoId), (old: any) =>
          old ? { ...old, isLiked } : old,
        );
      }
    },
    onSuccess: (serverVideo, { videoId, isLiked }, context) => {
      if (context && context.generation !== getEngagementResetGeneration()) return;
      if (context && context.seq !== getLatestEngagementSeq('like', videoId)) return;
      const confirmedLiked =
        typeof serverVideo?.isLiked === 'boolean' ? serverVideo.isLiked : !isLiked;
      const serverLikes = typeof serverVideo?.likes === 'number' ? serverVideo.likes : undefined;
      confirmEngagementMutation('like', videoId, confirmedLiked, context?.generation);
      queryClient.setQueriesData(
        { predicate: isNonCommentVideoQuery },
        makeVideoCacheUpdater(videoId, (v) => ({
          ...v,
          isLiked: confirmedLiked,
          ...(serverLikes !== undefined ? { likes: serverLikes } : {}),
        })),
      );
      queryClient.setQueryData(videoQueryKeys.status(videoId), (old: any) =>
        old ? { ...old, isLiked: confirmedLiked } : old,
      );
      useVideoFeedStore.getState().setVideoLiked(videoId, confirmedLiked);
    },
    onSettled: (_, __, { videoId }, context) => {
      const generation = context?.generation ?? getEngagementResetGeneration();
      if (generation !== getEngagementResetGeneration()) return;
      endEngagementMutation('like', videoId, generation);
      flushEngagementInvalidations(queryClient, videoId, generation, false);
    },
  });
}

/**
 * Hook to bookmark/unbookmark a video
 * 
 * @example
 * ```tsx
 * const { mutate: toggleBookmark } = useBookmarkVideo();
 * toggleBookmark({ videoId: 'video_001', isBookmarked: false });
 * ```
 */
export function useBookmarkVideo(): UseMutationResult<
  Video,
  Error,
  { videoId: string; isBookmarked: boolean },
  { generation: number; seq: number }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['videos', 'bookmark'],
    mutationFn: async ({ videoId }) => {
      const response = await videoApi.toggleBookmark(videoId);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onMutate: async ({ videoId, isBookmarked }) => {
      const generation = beginEngagementMutation('bookmark', videoId);
      const seq = getLatestEngagementSeq('bookmark', videoId);
      await queryClient.cancelQueries({ predicate: isPopulatedNonCommentVideoQuery });

      const applyBookmark = makeVideoCacheUpdater(videoId, (v) => ({
        ...v,
        isBookmarked: !isBookmarked,
      }));
      queryClient.setQueriesData({ predicate: isNonCommentVideoQuery }, applyBookmark);
      queryClient.setQueryData(videoQueryKeys.status(videoId), (old: any) =>
        old ? { ...old, isBookmarked: !isBookmarked } : old,
      );

      return { generation, seq };
    },
    onError: (_, { videoId, isBookmarked }, context) => {
      const isCurrentGen =
        !context || context.generation === getEngagementResetGeneration();
      if (
        !isCurrentGen ||
        getEngagementMutationCount('bookmark', videoId) > 1 ||
        (context && context.seq !== getLatestEngagementSeq('bookmark', videoId))
      ) {
        return;
      }
      const revertBookmark = makeVideoCacheUpdater(videoId, (v) => ({
        ...v,
        isBookmarked,
      }));
      queryClient.setQueriesData({ predicate: isNonCommentVideoQuery }, revertBookmark);
      queryClient.setQueryData(videoQueryKeys.status(videoId), (old: any) =>
        old ? { ...old, isBookmarked } : old,
      );
    },
    onSuccess: (serverVideo, { videoId, isBookmarked }, context) => {
      if (context && context.generation !== getEngagementResetGeneration()) return;
      if (context && context.seq !== getLatestEngagementSeq('bookmark', videoId)) return;
      const confirmedBookmarked =
        typeof serverVideo?.isBookmarked === 'boolean' ? serverVideo.isBookmarked : !isBookmarked;
      confirmEngagementMutation('bookmark', videoId, confirmedBookmarked, context?.generation);
      queryClient.setQueriesData(
        { predicate: isNonCommentVideoQuery },
        makeVideoCacheUpdater(videoId, (v) => ({
          ...v,
          isBookmarked: confirmedBookmarked,
        })),
      );
      queryClient.setQueryData(videoQueryKeys.status(videoId), (old: any) =>
        old ? { ...old, isBookmarked: confirmedBookmarked } : old,
      );
      useVideoFeedStore.getState().setVideoBookmarked(videoId, confirmedBookmarked);
    },
    onSettled: (_, __, { videoId }, context) => {
      const generation = context?.generation ?? getEngagementResetGeneration();
      if (generation !== getEngagementResetGeneration()) return;
      endEngagementMutation('bookmark', videoId, generation);
      flushEngagementInvalidations(queryClient, videoId, generation, true);
    },
  });
}

/**
 * Hook to share a video (analytics tracking)
 */
export function useShareVideo(): UseMutationResult<
  { shared: boolean; platform: string },
  Error,
  { videoId: string; platform: 'copy' | 'twitter' | 'facebook' | 'whatsapp' | 'instagram' | 'telegram' | 'email' | 'sms' | 'other' }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['videos', 'share'],
    mutationFn: async ({ videoId, platform }) => {
      const response = await videoApi.share(videoId, platform);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onSettled: (_, __, { videoId }) => {
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.detail(videoId) });
    },
  });
}

/**
 * Hook to increment video view count
 *
 * The underlying `videoApi.incrementView` carries the telemetry sessionId +
 * auth token, and the server counts at most one view per viewer per video per
 * UTC day. Feed playback records views via `services/viewTracker.ts` (which
 * adds a per-app-session dedup); use this hook for imperative one-off paths
 * (e.g. a future deep-linked detail screen).
 *
 * @example
 * ```tsx
 * const { mutate: recordView } = useRecordVideoView();
 * recordView('video_001');
 * ```
 */
export function useRecordVideoView(): UseMutationResult<{ views: number }, Error, string> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['videos', 'recordView'],
    mutationFn: async (videoId: string) => {
      const response = await videoApi.incrementView(videoId);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onSuccess: (data, videoId) => {
      if (typeof data?.views !== 'number' || data.views <= 0) return;
      queryClient.setQueryData<VideoWithDetails>(
        videoQueryKeys.detail(videoId),
        (old) => old ? { ...old, views: Math.max(old.views ?? 0, data.views) } : old
      );
    },
  });
}

// ============================================================================
// VIDEO COMMENTS HOOKS
// ============================================================================

interface CommentsData {
  comments: Comment[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

/**
 * Hook to fetch video comments with pagination
 * 
 * @example
 * ```tsx
 * const { data, isLoading, refetch } = useVideoCommentsQuery('video_001');
 * ```
 */
export function useVideoCommentsQuery(
  videoId: string,
  page: number = 1,
  limit: number = 20
): UseQueryResult<CommentsData> {
  return useQuery({
    queryKey: [...videoQueryKeys.comments(videoId), { page, limit }],
    queryFn: async () => {
      const response = await videoApi.getComments(videoId, page, limit);
      if (!response.success) throw new Error(response.error || 'Failed to fetch comments');
      return {
        comments: response.data,
        pagination: response.pagination || { page, limit, total: response.data.length, totalPages: 1 },
      };
    },
    enabled: !!videoId,
    staleTime: 1000 * 30, // 30 seconds - comments change frequently
  });
}

/**
 * Infinite scroll comments — loads pages incrementally on scroll
 */
export function useInfiniteVideoComments(videoId: string, limit: number = 20) {
  return useInfiniteQuery({
    queryKey: [...videoQueryKeys.comments(videoId), 'infinite', { limit }],
    queryFn: async ({ pageParam = 1 }) => {
      const response = await videoApi.getComments(videoId, pageParam, limit);
      if (!response.success) throw new Error(response.error || 'Failed to fetch comments');
      const pagination = response.pagination;
      const hasMore = pagination
        ? pageParam < pagination.totalPages
        : response.data.length === limit;
      return {
        comments: response.data,
        pagination: pagination ?? { page: pageParam, limit, total: response.data.length, totalPages: hasMore ? pageParam + 1 : pageParam },
        nextPage: hasMore ? pageParam + 1 : null,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextPage,
    initialPageParam: 1,
    enabled: !!videoId,
    staleTime: 30_000,
  });
}

/**
 * Hook to add a comment with optimistic update
 * 
 * @example
 * ```tsx
 * const { mutate: addComment, isPending } = useAddVideoComment();
 * addComment({ videoId: 'video_001', text: 'Great video!' });
 * ```
 */
export function useAddVideoComment(): UseMutationResult<
  Comment,
  Error,
  { videoId: string; text: string; mediaUrls?: string[] }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['videos', 'addComment'],
    mutationFn: async ({ videoId, text }) => {
      const response = await videoApi.addComment(videoId, text);
      if (!response.success) throw new Error(response.error || 'Failed to post comment');
      return response.data;
    },
    // Optimistic update — use fuzzy key matching (getQueriesData/setQueriesData)
    // because useVideoCommentsQuery appends { page, limit } to the base key
    onMutate: async ({ videoId, text, mediaUrls }) => {
      const baseKey = videoQueryKeys.comments(videoId);
      await Promise.all([
        queryClient.cancelQueries({ queryKey: baseKey }),
        queryClient.cancelQueries({ predicate: isPopulatedNonCommentVideoQuery }),
      ]);

      // Snapshot ALL matching comment queries (fuzzy match)
      const previousQueries = queryClient.getQueriesData<CommentsData>({ queryKey: baseKey });

      // Build optimistic comment with real user data
      const authState = useAuthStore.getState().auth;
      const optimisticComment: Comment = {
        id: `temp_${Date.now()}`,
        text,
        mediaUrls: mediaUrls || [],
        userId: authState?.user?.id || 'current_user',
        videoId,
        createdAt: new Date().toISOString(),
        user: authState?.user ? {
          id: authState.user.id,
          firstName: authState.user.firstName,
          lastName: authState.user.lastName,
          email: authState.user.email,
          avatar: authState.user.avatar,
        } as any : undefined,
      };

      // Update ALL matching comment queries (fuzzy match), shape-safe for both
      // the flat `{comments,pagination}` and infinite `{pages}` caches.
      queryClient.setQueriesData(
        { queryKey: baseKey },
        makeCommentCacheUpdater({ add: optimisticComment }),
      );
      queryClient.setQueriesData(
        { queryKey: videoQueryKeys.all },
        makeVideoCacheUpdater(videoId, (v) => ({
          ...v,
          commentsCount: (v.commentsCount ?? 0) + 1,
        })),
      );

      return { previousQueries };
    },
    onError: (_, { videoId }, context) => {
      if (context?.previousQueries) {
        restoreQueriesSnapshot(queryClient, context.previousQueries);
      }
      queryClient.setQueriesData(
        { queryKey: videoQueryKeys.all },
        makeVideoCacheUpdater(videoId, (v) => ({
          ...v,
          commentsCount: Math.max(0, (v.commentsCount ?? 0) - 1),
        })),
      );
    },
    onSettled: (_, __, { videoId }) => {
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.comments(videoId) });
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.detail(videoId) });
    },
  });
}

/**
 * Hook to delete a comment
 * 
 * @example
 * ```tsx
 * const { mutate: deleteComment } = useDeleteVideoComment();
 * deleteComment({ videoId: 'video_001', commentId: 'comment_001' });
 * ```
 */
export function useDeleteVideoComment(): UseMutationResult<
  { deleted: boolean },
  Error,
  { videoId: string; commentId: string }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['videos', 'deleteComment'],
    retry: false,
    mutationFn: async ({ videoId, commentId }) => {
      const response = await videoApi.deleteComment(videoId, commentId);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onMutate: async ({ videoId, commentId }) => {
      const baseKey = videoQueryKeys.comments(videoId);
      await queryClient.cancelQueries({ queryKey: baseKey });

      // Snapshot ALL matching comment queries (fuzzy match)
      const previousQueries = queryClient.getQueriesData<CommentsData>({ queryKey: baseKey });

      // Optimistically remove comment from ALL matching queries, shape-safe for
      // both the flat `{comments,pagination}` and infinite `{pages}` caches.
      queryClient.setQueriesData(
        { queryKey: baseKey },
        makeCommentCacheUpdater({ removeId: commentId }),
      );

      return { previousQueries };
    },
    onError: (_, _vars, context) => {
      if (context?.previousQueries) {
        restoreQueriesSnapshot(queryClient, context.previousQueries);
      }
    },
    onSettled: (_, __, { videoId }) => {
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.comments(videoId) });
    },
  });
}

// ============================================================================
// SPECIALIZED LIST HOOKS
// ============================================================================

/**
 * Hook to fetch trending videos — uses dedicated /trending endpoint with
 * time-decay scoring (engagement velocity, not just total likes).
 */
export function useTrendingVideos(limit: number = 20): UseQueryResult<Video[]> {
  return useQuery({
    queryKey: [...videoQueryKeys.trending(), { limit }],
    queryFn: async () => {
      const response = await videoApi.getTrending({ limit });
      if (!response.success) throw new Error(response.error || 'Failed to fetch trending videos');
      return response.data;
    },
    staleTime: 1000 * 60 * 3,
  });
}

/**
 * Hook to fetch following videos — videos from creators the user has engaged with.
 * Uses infinite query for seamless infinite scroll within the Following tab.
 */
/**
 * Page sizes shared by the tab hooks and usePrefetchVideos, so a prefetched
 * page is byte-identical to what the tab would fetch (trending's limit is
 * even part of its query key).
 */
export const FOLLOWING_FEED_PAGE_LIMIT = 15;
export const TRENDING_FEED_PAGE_LIMIT = 20;

/** Page fetcher shared by useInfiniteFollowingVideos and usePrefetchVideos. */
async function fetchFollowingPage(pageParam: number, limit: number) {
  const response = await videoApi.getFollowing(pageParam, limit);
  if (!response.success) throw new Error(response.error || 'Failed to fetch following videos');

  const pagination = (response as any).pagination;
  const hasMore = pagination ? pageParam < pagination.totalPages : response.data.length === limit;

  return {
    videos: response.data,
    nextPage: hasMore ? pageParam + 1 : null,
  };
}

export function useInfiniteFollowingVideos(params: { limit?: number; enabled?: boolean } = {}): UseInfiniteQueryResult<{
  pages: { videos: Video[]; nextPage: number | null }[];
  pageParams: number[];
}> {
  const { limit = FOLLOWING_FEED_PAGE_LIMIT, enabled = true } = params;
  const refetchInterval = useAdaptiveInterval(VIDEO_FEED_POLL_INTERVAL_MS);
  const queryKey =
    limit === FOLLOWING_FEED_PAGE_LIMIT
      ? videoQueryKeys.following()
      : ([...videoQueryKeys.following(), { limit }] as const);

  return useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam = 1 }) => fetchFollowingPage(pageParam as number, limit),
    getNextPageParam: (lastPage) => lastPage.nextPage,
    initialPageParam: 1,
    enabled,
    staleTime: 1000 * 60 * 2,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}

/**
 * Hook to fetch live videos
 */
export function useLiveVideos(): UseQueryResult<LivestreamListItem[]> {
  return useQuery({
    queryKey: videoQueryKeys.livestreams(),
    queryFn: async () => {
      const response = await videoApi.getLive();
      if (!response.success) throw new Error(response.error || 'Failed to fetch live streams');
      return response.data;
    },
    staleTime: 1000 * 30,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
}

/**
 * Hook to join a livestream (mutation)
 */
export function useJoinLivestream() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) => videoApi.joinLivestream(sessionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.livestreams() });
    },
  });
}

/**
 * Hook to leave a livestream (mutation)
 */
export function useLeaveLivestream() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) => videoApi.leaveLivestream(sessionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.livestreams() });
    },
  });
}

/**
 * Hook to send a chat message to a livestream
 */
export function useSendLivestreamChat() {
  return useMutation({
    mutationFn: async ({ sessionId, text }: { sessionId: string; text: string }) => {
      const response = await videoApi.sendLivestreamChat(sessionId, text);
      if (!response.success) throw new Error(response.error || 'Failed to send message');
      return response.data;
    },
  });
}

/**
 * Hook to fetch recommended videos
 */
export function useRecommendedVideos(limit: number = 10): UseQueryResult<Video[]> {
  return useQuery({
    queryKey: [...videoQueryKeys.recommended(), { limit }],
    queryFn: async () => {
      const response = await videoApi.getRecommended(limit);
      if (!response.success) throw new Error(response.error || 'Failed to fetch recommended videos');
      return response.data;
    },
    staleTime: 1000 * 60 * 5,
  });
}

/**
 * Hook to fetch bookmarked videos
 */
export function useBookmarkedVideos(): UseQueryResult<Video[]> {
  return useQuery({
    queryKey: videoQueryKeys.bookmarked(),
    retry: false,
    queryFn: async () => {
      const response = await videoApi.getBookmarked();
      if (!response.success) throw new Error(response.error || 'Failed to fetch bookmarked videos');
      return response.data;
    },
    staleTime: 1000 * 60,
  });
}

/**
 * Hook to search videos
 */
export function useVideoSearch(query: string): UseQueryResult<Video[]> {
  return useQuery({
    queryKey: videoQueryKeys.search(query),
    queryFn: async () => {
      const response = await videoApi.search(query);
      if (!response.success) throw new Error(response.error || 'Search failed');
      return response.data;
    },
    enabled: (query ?? '').length >= 2,
    staleTime: 1000 * 60 * 2,
  });
}

// ============================================================================
// UPLOAD HOOKS
// ============================================================================

/**
 * Hook to upload a video
 * 
 * @example
 * ```tsx
 * const { mutate: uploadVideo, isPending, progress } = useUploadVideo();
 * uploadVideo({ title: 'My Video', videoUrl: 'https://...', thumbnail: '...' });
 * ```
 */
export function useUploadVideo(): UseMutationResult<
  Video,
  Error,
  {
    title: string;
    description?: string;
    videoUrl: string;
    thumbnail: string;
    duration?: number;
    category?: string;
    tags?: string[];
  }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['videos', 'upload'],
    mutationFn: async (data) => {
      const response = await videoApi.upload(data);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.all });
    },
  });
}

/**
 * Hook to delete a video
 */
export function useDeleteVideo(): UseMutationResult<{ deleted: boolean }, Error, string> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['videos', 'delete'],
    mutationFn: async (videoId: string) => {
      const response = await videoApi.delete(videoId);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.all });
    },
  });
}

// ============================================================================
// ANALYTICS HOOKS
// ============================================================================

/**
 * Hook to fetch video analytics
 */
export function useVideoAnalytics(videoId: string): UseQueryResult<VideoAnalytics> {
  return useQuery({
    queryKey: videoQueryKeys.analytics(videoId),
    retry: false,
    queryFn: async () => {
      const response = await videoApi.getAnalytics(videoId);
      if (!response.success) throw new Error(response.error || 'Failed to fetch analytics');
      return response.data;
    },
    enabled: !!videoId,
    staleTime: 1000 * 60 * 5,
  });
}

/**
 * Hook to fetch overall video stats
 */
export function useVideoStats(): UseQueryResult<VideoStats> {
  return useQuery({
    queryKey: videoQueryKeys.stats(),
    retry: false,
    queryFn: async () => {
      const response = await videoApi.getStats();
      if (!response.success) throw new Error(response.error || 'Failed to fetch stats');
      return response.data;
    },
    staleTime: 1000 * 60 * 5,
  });
}

// ============================================================================
// COMPUTED HOOKS
// ============================================================================

/**
 * Hook that provides computed video state
 * Combines multiple queries for a comprehensive video view
 */
export function useVideoState(videoId: string) {
  const videoQuery = useVideoDetails(videoId);
  const commentsQuery = useVideoCommentsQuery(videoId);
  const { mutate: likeMutate, isPending: isLiking } = useLikeVideo();
  const { mutate: bookmarkMutate, isPending: isBookmarking } = useBookmarkVideo();
  const { mutate: viewMutate } = useRecordVideoView();

  const { refetch: refetchVideo } = videoQuery;
  const { refetch: refetchComments } = commentsQuery;

  const isLoading = videoQuery.isLoading || commentsQuery.isLoading;
  const isError = videoQuery.isError || commentsQuery.isError;
  const error = videoQuery.error || commentsQuery.error;

  const video = videoQuery.data;
  const comments = commentsQuery.data?.comments || [];

  const actions = useMemo(() => ({
    like: () => {
      if (video && !video.isLiked) {
        likeMutate({ videoId, isLiked: false });
      }
    },
    unlike: () => {
      if (video && video.isLiked) {
        likeMutate({ videoId, isLiked: true });
      }
    },
    toggleLike: () => {
      if (video) {
        likeMutate({ videoId, isLiked: video.isLiked ?? false });
      }
    },
    bookmark: () => {
      if (video) {
        bookmarkMutate({ videoId, isBookmarked: video.isBookmarked ?? false });
      }
    },
    recordView: () => viewMutate(videoId),
    refetch: () => {
      refetchVideo();
      refetchComments();
    },
  }), [video, videoId, likeMutate, bookmarkMutate, viewMutate, refetchVideo, refetchComments]);

  return {
    video,
    comments,
    isLoading,
    isError,
    error,
    isLiking,
    isBookmarking,
    ...actions,
  };
}

// ============================================================================
// SUSPENSE HOOKS (2026 — use inside <Suspense> boundary)
// ============================================================================

/**
 * Suspense-enabled video detail.
 * Throws promise while loading — guaranteed non-null data on render.
 */
export function useSuspenseVideoDetails(videoId: string) {
  return useSuspenseQuery({
    queryKey: videoQueryKeys.detail(videoId),
    queryFn: async () => {
      const response = await videoApi.getById(videoId);
      if (!response.success) throw new Error(response.error || 'Failed to fetch video');
      return response.data;
    },
    staleTime: 1000 * 60,
  });
}

/**
 * Suspense-enabled video comments.
 * Throws promise while loading — guaranteed non-null data on render.
 */
export function useSuspenseVideoComments(videoId: string) {
  return useSuspenseQuery({
    queryKey: videoQueryKeys.comments(videoId),
    queryFn: async (): Promise<CommentsData> => {
      const response = await videoApi.getComments(videoId);
      if (!response.success) throw new Error(response.error || 'Failed to fetch comments');
      return {
        comments: response.data,
        pagination: response.pagination || { page: 1, limit: 20, total: response.data.length, totalPages: 1 },
      };
    },
    staleTime: 1000 * 30,
  });
}

/**
 * Suspense-enabled trending videos.
 * Throws promise while loading — guaranteed non-null data on render.
 */
export function useSuspenseTrendingVideos(limit: number = 10) {
  return useSuspenseQuery({
    queryKey: [...videoQueryKeys.trending(), { limit }],
    queryFn: async () => {
      const response = await videoApi.getTrending({ limit });
      if (!response.success) throw new Error(response.error || 'Failed to fetch trending videos');
      return response.data;
    },
    staleTime: 1000 * 60 * 5,
  });
}

// ============================================================================
// 2026 FEED ENHANCEMENT HOOKS
// ============================================================================

/**
 * Personalized feed with infinite scroll — replaces useInfiniteVideos for "For You" tab.
 * Uses server-side ML-lite scoring based on telemetry signals.
 * Falls back to recency-sorted for anonymous/cold-start users.
 */
export function usePersonalizedFeed(params: {
  limit?: number;
  excludeIds?: string[];
  enabled?: boolean;
} = {}): UseInfiniteQueryResult<{
  pages: { videos: Video[]; nextPage: number | null }[];
  pageParams: number[];
}> {
  const { limit = 15, excludeIds = [], enabled = true } = params;
  const refetchInterval = useAdaptiveInterval(VIDEO_FEED_POLL_INTERVAL_MS);
  const filters =
    excludeIds.length > 0
      ? { limit, excludeIds: excludeIds.slice(-50) }
      : { limit };

  return useInfiniteQuery({
    queryKey: videoQueryKeys.personalized(filters),
    queryFn: async ({ pageParam = 1 }) => {
      const response = await videoApi.getPersonalized({ page: pageParam, limit, excludeIds });
      if (!response.success) throw new Error(response.error || 'Failed to fetch personalized feed');

      const pagination = response.pagination;
      const hasMore = pagination
        ? pageParam < pagination.totalPages
        : response.data.length === limit;

      return {
        videos: response.data,
        nextPage: hasMore ? pageParam + 1 : null,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextPage,
    initialPageParam: 1,
    enabled,
    staleTime: 1000 * 60 * 2, // 2 minutes
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}

/**
 * Infinite scroll trending videos with pagination + localization.
 * Replaces the old single-page useTrendingVideos for the Trending tab.
 * Auto-refreshes hourly.
 */
/** Page fetcher shared by useInfiniteTrendingVideos and usePrefetchVideos. */
async function fetchTrendingPage(
  pageParam: number,
  opts: { limit: number; country?: string; language?: string },
) {
  const response = await videoApi.getTrending({ page: pageParam, ...opts });
  if (!response.success) throw new Error(response.error || 'Failed to fetch trending videos');

  const pagination = response.pagination;
  const hasMore = pagination
    ? pageParam < pagination.totalPages
    : response.data.length === opts.limit;

  return {
    videos: response.data,
    nextPage: hasMore ? pageParam + 1 : null,
  };
}

export function useInfiniteTrendingVideos(params: {
  limit?: number;
  country?: string;
  language?: string;
  enabled?: boolean;
} = {}): UseInfiniteQueryResult<{
  pages: { videos: Video[]; nextPage: number | null }[];
  pageParams: number[];
}> {
  const { limit = TRENDING_FEED_PAGE_LIMIT, country, language, enabled = true } = params;

  return useInfiniteQuery({
    queryKey: videoQueryKeys.trendingInfinite({ limit, country, language }),
    queryFn: ({ pageParam = 1 }) => fetchTrendingPage(pageParam as number, { limit, country, language }),
    getNextPageParam: (lastPage) => lastPage.nextPage,
    initialPageParam: 1,
    enabled,
    staleTime: 1000 * 60 * 60, // 1 hour — trending is hourly
    refetchInterval: 1000 * 60 * 60, // Auto-refresh hourly
  });
}

/**
 * Prefetch the Following + Trending tab feeds — the video counterpart of
 * usePrefetchQuestions. Call once the active feed has loaded so the other
 * tabs open instantly instead of cold-fetching on first tap.
 *
 * Keys/page sizes match the tab hooks exactly (via the shared fetchers and
 * *_FEED_PAGE_LIMIT constants); prefetchInfiniteQuery is a no-op when fresh
 * data is already cached. Following is skipped for signed-out users, matching
 * the tab's own `enabled` gate.
 */
export function usePrefetchVideos() {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.prefetchInfiniteQuery({
      queryKey: videoQueryKeys.trendingInfinite({
        limit: TRENDING_FEED_PAGE_LIMIT,
        country: undefined,
        language: undefined,
      }),
      queryFn: ({ pageParam }) =>
        fetchTrendingPage(pageParam as number, { limit: TRENDING_FEED_PAGE_LIMIT }),
      pages: 1,
      getNextPageParam: (lastPage: { videos: Video[]; nextPage: number | null }) => lastPage.nextPage,
      initialPageParam: 1,
      staleTime: 1000 * 60 * 60,
    });

    if (useAuthStore.getState().auth?.user?.id) {
      queryClient.prefetchInfiniteQuery({
        queryKey: videoQueryKeys.following(),
        queryFn: ({ pageParam }) =>
          fetchFollowingPage(pageParam as number, FOLLOWING_FEED_PAGE_LIMIT),
        pages: 1,
        getNextPageParam: (lastPage: { videos: Video[]; nextPage: number | null }) => lastPage.nextPage,
        initialPageParam: 1,
        staleTime: 1000 * 60 * 2,
      });
    }
  }, [queryClient]);
}

/**
 * Server-side search with infinite scroll and relevance scoring.
 * Replaces client-side filtering via useVideoSearch.
 * Enabled when query is >= 2 chars.
 */
export function useVideoSearchInfinite(query: string, limit: number = 15): UseInfiniteQueryResult<{
  pages: { videos: Video[]; nextPage: number | null }[];
  pageParams: number[];
}> {
  return useInfiniteQuery({
    queryKey: videoQueryKeys.searchInfinite(query),
    queryFn: async ({ pageParam = 1 }) => {
      const response = await videoApi.searchServerSide({ query, page: pageParam, limit });
      if (!response.success) throw new Error(response.error || 'Search failed');

      const pagination = response.pagination;
      const hasMore = pagination
        ? pageParam < pagination.totalPages
        : response.data.length === limit;

      return {
        videos: response.data,
        nextPage: hasMore ? pageParam + 1 : null,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextPage,
    initialPageParam: 1,
    enabled: (query ?? '').length >= 2,
    staleTime: 1000 * 60 * 2,
  });
}

/**
 * Video feedback mutation — not interested, hide creator, report.
 * Returns creatorId so frontend can hide all content from that creator.
 */
export function useVideoFeedback(): UseMutationResult<
  { feedbackId: string; action: string; creatorId?: string },
  Error,
  { videoId: string; action: 'not_interested' | 'hide_creator' | 'hide_sound' | 'report'; reason?: string }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['videos', 'feedback'],
    mutationFn: async (params) => {
      const response = await videoApi.submitFeedback(params);
      if (!response.success) throw new Error(response.error || 'Failed to submit feedback');
      return response.data;
    },
    onSuccess: (data, params) => {
      if (params.action === 'not_interested') {
        queryClient.setQueriesData(
          { queryKey: videoQueryKeys.all },
          makeRemoveFromFeedsUpdater((v) => v.id === params.videoId),
        );
      } else if (params.action === 'hide_creator' && data.creatorId) {
        const hiddenCreatorId = data.creatorId;
        queryClient.setQueriesData(
          { queryKey: videoQueryKeys.all },
          makeRemoveFromFeedsUpdater((v) => v.userId === hiddenCreatorId),
        );
      }
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.all, refetchType: 'inactive' });
    },
  });
}

/**
 * Record video completion — fire-and-forget mutation for completionsCount.
 */
export function useRecordVideoCompletion(): UseMutationResult<
  { completionsCount: number },
  Error,
  string
> {
  return useMutation({
    mutationKey: ['videos', 'completion'],
    mutationFn: async (videoId: string) => {
      const response = await videoApi.recordCompletion(videoId);
      if (!response.success) throw new Error(response.error || 'Failed to record completion');
      return response.data;
    },
  });
}

/**
 * Explore videos — random diverse videos for feed blending.
 * Used to inject diversity into the personalized "For You" feed.
 */
export function useExploreVideos(params: {
  limit?: number;
  enabled?: boolean;
} = {}): UseQueryResult<Video[]> {
  const { limit = 10, enabled = true } = params;

  return useQuery({
    queryKey: [...videoQueryKeys.explore(), { limit }],
    queryFn: async () => {
      const response = await videoApi.getExplore({ limit });
      if (!response.success) throw new Error(response.error || 'Failed to fetch explore videos');
      return response.data;
    },
    enabled,
    staleTime: 1000 * 60 * 5,
  });
}

// ============================================================================
// EXPORTS
// ============================================================================

export default {
  useVideos,
  useInfiniteVideos,
  useVideoDetails,
  useLikeVideo,
  useBookmarkVideo,
  useRecordVideoView,
  useVideoCommentsQuery,
  useAddVideoComment,
  useDeleteVideoComment,
  useTrendingVideos,
  useLiveVideos,
  useRecommendedVideos,
  useBookmarkedVideos,
  useVideoSearch,
  useUploadVideo,
  useDeleteVideo,
  useVideoAnalytics,
  useVideoStats,
  useVideoState,
  videoQueryKeys,
  // Livestream hooks
  useJoinLivestream,
  useLeaveLivestream,
  useSendLivestreamChat,
  // Suspense variants
  useSuspenseVideoDetails,
  useSuspenseVideoComments,
  useSuspenseTrendingVideos,
  // 2026 Feed enhancement hooks
  usePersonalizedFeed,
  useInfiniteTrendingVideos,
  useVideoSearchInfinite,
  useVideoFeedback,
  useRecordVideoCompletion,
  useExploreVideos,
  // Follow graph hooks
  useFollowCreator,
  useUnfollowCreator,
  useFollowStatus,
  useFollowCounts,
  useBlockUser,
};

// ============================================================================
// FOLLOW GRAPH HOOKS — Explicit follow/unfollow with optimistic updates
// ============================================================================

/** Follow a creator — optimistic UI with rollback */
export function useFollowCreator() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (creatorId: string) => {
      const response = await videoApi.followCreator(creatorId);
      if (!response.success) throw new Error(response.error || 'Failed to follow');
      return response.data;
    },
    onMutate: async (creatorId: string) => {
      await queryClient.cancelQueries({ queryKey: videoQueryKeys.followStatus(creatorId) });
      const prev = queryClient.getQueryData(videoQueryKeys.followStatus(creatorId));
      queryClient.setQueryData(videoQueryKeys.followStatus(creatorId), { isFollowing: true, notificationsEnabled: true });
      return { prev };
    },
    onError: (_err, creatorId, context) => {
      if (context && 'prev' in context) {
        queryClient.setQueryData(videoQueryKeys.followStatus(creatorId), context.prev);
      }
    },
    onSettled: (_data, _err, creatorId) => {
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.followStatus(creatorId) });
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.followCounts(creatorId) });
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.following() });
      queryClient.invalidateQueries({
        queryKey: [...videoQueryKeys.all, 'personalized'],
        refetchType: 'inactive',
      });
    },
  });
}

/** Unfollow a creator — optimistic UI with rollback */
export function useUnfollowCreator() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (creatorId: string) => {
      const response = await videoApi.unfollowCreator(creatorId);
      if (!response.success) throw new Error(response.error || 'Failed to unfollow');
      return response.data;
    },
    onMutate: async (creatorId: string) => {
      await queryClient.cancelQueries({ queryKey: videoQueryKeys.followStatus(creatorId) });
      const prev = queryClient.getQueryData(videoQueryKeys.followStatus(creatorId));
      queryClient.setQueryData(videoQueryKeys.followStatus(creatorId), { isFollowing: false, notificationsEnabled: false });
      return { prev };
    },
    onError: (_err, creatorId, context) => {
      if (context && 'prev' in context) {
        queryClient.setQueryData(videoQueryKeys.followStatus(creatorId), context.prev);
      }
    },
    onSettled: (_data, _err, creatorId) => {
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.followStatus(creatorId) });
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.followCounts(creatorId) });
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.following() });
      queryClient.invalidateQueries({
        queryKey: [...videoQueryKeys.all, 'personalized'],
        refetchType: 'inactive',
      });
    },
  });
}

/** Check follow status for a creator — adaptive polling when SSE is down */
export function useFollowStatus(creatorId: string | undefined) {
  const refetchInterval = useAdaptiveInterval(FOLLOW_STATUS_POLL_INTERVAL_MS);

  return useQuery({
    queryKey: videoQueryKeys.followStatus(creatorId || ''),
    queryFn: async () => {
      if (!creatorId) return { isFollowing: false, notificationsEnabled: false };
      const response = await videoApi.getFollowStatus(creatorId);
      if (!response.success) throw new Error(response.error || 'Failed to fetch follow status');
      return response.data;
    },
    enabled: !!creatorId,
    staleTime: 1000 * 60,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}

/** Get follower/following counts for a user — adaptive polling when SSE is down */
export function useFollowCounts(userId: string | undefined) {
  const refetchInterval = useAdaptiveInterval(FOLLOW_STATUS_POLL_INTERVAL_MS);

  return useQuery({
    queryKey: videoQueryKeys.followCounts(userId || ''),
    queryFn: async () => {
      if (!userId) return { followersCount: 0, followingCount: 0 };
      const response = await videoApi.getFollowCounts(userId);
      if (!response.success) throw new Error(response.error || 'Failed to fetch follow counts');
      return response.data;
    },
    enabled: !!userId,
    staleTime: 1000 * 60 * 2,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}

/** Block a user — removes cached videos immediately and marks inactive feeds stale */
export function useBlockUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) => {
      const response = await videoApi.blockUser(userId);
      if (!response.success) throw new Error(response.error || 'Failed to block user');
      return response.data;
    },
    onSuccess: (_data, userId) => {
      queryClient.setQueriesData(
        { queryKey: videoQueryKeys.all },
        makeRemoveFromFeedsUpdater((v) => v.userId === userId),
      );
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.all, refetchType: 'inactive' });
      queryClient.invalidateQueries({ queryKey: videoQueryKeys.follows() });
    },
  });
}
