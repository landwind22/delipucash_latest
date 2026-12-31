/**
 * Unit tests for the optimistic cache updaters used by useLikeVideo /
 * useBookmarkVideo / useAddVideoComment / useDeleteVideoComment.
 *
 * These pure helpers are the core of the optimistic-update fix. Before the fix,
 * the like/bookmark updater only handled the infinite-feed shape ({pages}) and
 * silently skipped bare-array list caches (trending/recommended/search), while
 * the comment updater assumed only the flat {comments,pagination} shape and
 * corrupted the infinite-comments cache. These tests lock in that EVERY shape is
 * handled correctly and that unrelated shapes pass through untouched.
 */
import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  makeVideoCacheUpdater,
  makeCommentCacheUpdater,
  useAddVideoComment,
  useBookmarkVideo,
  useFollowCreator,
  useLikeVideo,
  useVideoFeedback,
  videoQueryKeys,
} from '@/services/videoHooks';
import { videoApi } from '@/services/videoApi';
import { useVideoFeedStore } from '@/store/VideoFeedStore';

const v = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, likes: 10, isLiked: false, isBookmarked: false, ...extra } as any);

describe('makeVideoCacheUpdater', () => {
  const likeTransform = (isLiked: boolean) => (vid: any) => ({
    ...vid,
    likes: Math.max(0, (vid.likes ?? 0) + (isLiked ? -1 : 1)),
    isLiked: !isLiked,
  });

  it('updates the matching video inside an infinite-feed shape', () => {
    const cache = { pages: [{ videos: [v('a'), v('b')] }, { videos: [v('c')] }], pageParams: [1, 2] };
    const next = makeVideoCacheUpdater('b', likeTransform(false))(cache);
    expect(next.pages[0].videos[1]).toMatchObject({ id: 'b', likes: 11, isLiked: true });
    expect(next.pages[0].videos[0]).toMatchObject({ id: 'a', likes: 10 }); // untouched
  });

  it('updates the matching video inside a flat array cache (trending/recommended/search)', () => {
    const cache = [v('a'), v('b', { likes: 5 })];
    const next = makeVideoCacheUpdater('b', likeTransform(false))(cache);
    expect(next[1]).toMatchObject({ id: 'b', likes: 6, isLiked: true });
    expect(next[0]).toMatchObject({ id: 'a', likes: 10 });
  });

  it('updates the matching video inside a paginated { videos, pagination } cache', () => {
    const cache = {
      videos: [v('a'), v('b', { likes: 4 })],
      pagination: { page: 1, limit: 10, total: 2, totalPages: 1 },
    };
    const next = makeVideoCacheUpdater('b', likeTransform(false))(cache);
    expect(next.videos[1]).toMatchObject({ id: 'b', likes: 5, isLiked: true });
    expect(next.videos[0]).toMatchObject({ id: 'a', likes: 10 });
    expect(next.pagination).toEqual({ page: 1, limit: 10, total: 2, totalPages: 1 });
  });

  it('updates a single detail object matched by id', () => {
    const next = makeVideoCacheUpdater('x', likeTransform(false))(v('x'));
    expect(next).toMatchObject({ id: 'x', likes: 11, isLiked: true });
  });

  it('guards against negative like counts on unlike', () => {
    const next = makeVideoCacheUpdater('x', likeTransform(true))(v('x', { likes: 0 }));
    expect(next.likes).toBe(0);
  });

  it('leaves unrelated shapes (comments/status) untouched', () => {
    const comments = { comments: [{ id: 'c1' }], pagination: { total: 1 } };
    const status = { isLiked: true, isBookmarked: false };
    expect(makeVideoCacheUpdater('x', likeTransform(false))(comments)).toBe(comments);
    expect(makeVideoCacheUpdater('x', likeTransform(false))(status)).toBe(status);
    expect(makeVideoCacheUpdater('x', likeTransform(false))(null)).toBeNull();
  });
});

describe('makeCommentCacheUpdater', () => {
  const c = (id: string) => ({ id, text: id } as any);

  it('adds a comment to the first page of an infinite cache only', () => {
    const cache = { pages: [{ comments: [c('c1')] }, { comments: [c('c2')] }], pageParams: [1, 2] };
    const next = makeCommentCacheUpdater({ add: c('new') })(cache);
    expect(next.pages[0].comments.map((x: any) => x.id)).toEqual(['new', 'c1']);
    expect(next.pages[1].comments.map((x: any) => x.id)).toEqual(['c2']); // other pages untouched
  });

  it('removes a comment from every page of an infinite cache', () => {
    const cache = { pages: [{ comments: [c('c1'), c('c2')] }, { comments: [c('c2')] }] };
    const next = makeCommentCacheUpdater({ removeId: 'c2' })(cache);
    expect(next.pages[0].comments.map((x: any) => x.id)).toEqual(['c1']);
    expect(next.pages[1].comments).toEqual([]);
  });

  it('adds to and bumps the total on a flat cache', () => {
    const cache = { comments: [c('c1')], pagination: { total: 1 } };
    const next = makeCommentCacheUpdater({ add: c('new') })(cache);
    expect(next.comments.map((x: any) => x.id)).toEqual(['new', 'c1']);
    expect(next.pagination.total).toBe(2);
  });

  it('removes from and decrements the total on a flat cache (never below 0)', () => {
    const cache = { comments: [c('c1')], pagination: { total: 0 } };
    const next = makeCommentCacheUpdater({ removeId: 'c1' })(cache);
    expect(next.comments).toEqual([]);
    expect(next.pagination.total).toBe(0);

    const unchanged = makeCommentCacheUpdater({ removeId: 'missing' })({
      comments: [c('c1')],
      pagination: { total: 3 },
    });
    expect(unchanged.comments).toHaveLength(1);
    expect(unchanged.pagination.total).toBe(3);
  });

  it('does NOT corrupt an infinite cache (preserves the pages shape)', () => {
    const cache = { pages: [{ comments: [c('c1')] }], pageParams: [1] };
    const next = makeCommentCacheUpdater({ add: c('new') })(cache);
    expect(next.pages).toBeDefined();
    expect(next.comments).toBeUndefined();
  });

  it('syncs pagination.total across infinite pages on add and removeId', () => {
    const cache = {
      pages: [
        { comments: [c('c1')], pagination: { total: 2 } },
        { comments: [c('c2')], pagination: { total: 2 } },
      ],
      pageParams: [1, 2],
    };
    const afterAdd = makeCommentCacheUpdater({ add: c('new') })(cache);
    expect(afterAdd.pages[0].pagination.total).toBe(3);
    expect(afterAdd.pages[1].pagination.total).toBe(3);

    const afterRemoveMissing = makeCommentCacheUpdater({ removeId: 'missing' })(afterAdd);
    expect(afterRemoveMissing.pages[0].pagination.total).toBe(3);
    expect(afterRemoveMissing.pages[1].pagination.total).toBe(3);

    const afterRemove = makeCommentCacheUpdater({ removeId: 'c2' })(afterAdd);
    expect(afterRemove.pages[0].pagination.total).toBe(2);
    expect(afterRemove.pages[1].pagination.total).toBe(2);

    const clamped = makeCommentCacheUpdater({ removeId: 'c1' })({
      pages: [{ comments: [c('c1')], pagination: { total: 0 } }],
    });
    expect(clamped.pages[0].pagination.total).toBe(0);
  });
});

describe('videoHooks concurrent optimistic rollback & scoped invalidations', () => {
  const createWrapper = (client: QueryClient) =>
    function Wrapper({ children }: { children: React.ReactNode }) {
      return React.createElement(QueryClientProvider, { client }, children);
    };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('rolls back only the failed video when two likes run concurrently', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const feedKey = videoQueryKeys.personalized({ limit: 15 });
    client.setQueryData(feedKey, {
      pages: [{ videos: [v('a', { likes: 10, isLiked: false }), v('b', { likes: 20, isLiked: false })] }],
      pageParams: [1],
    });

    let rejectA!: (err: Error) => void;
    let resolveB!: (res: any) => void;
    jest.spyOn(videoApi, 'like').mockImplementation((videoId) => {
      if (videoId === 'a') {
        return new Promise((_res, rej) => { rejectA = rej; });
      }
      return new Promise((res) => { resolveB = res; });
    });

    const { result } = renderHook(() => useLikeVideo(), { wrapper: createWrapper(client) });

    act(() => {
      result.current.mutate({ videoId: 'a', isLiked: false });
      result.current.mutate({ videoId: 'b', isLiked: false });
    });

    await waitFor(() => {
      const state = client.getQueryData<any>(feedKey);
      expect(state.pages[0].videos[0]).toMatchObject({ id: 'a', likes: 11, isLiked: true });
      expect(state.pages[0].videos[1]).toMatchObject({ id: 'b', likes: 21, isLiked: true });
    });

    await act(async () => {
      rejectA(new Error('network error'));
      resolveB({ success: true, data: v('b', { likes: 21, isLiked: true }) });
    });

    await waitFor(() => {
      const state = client.getQueryData<any>(feedKey);
      expect(state.pages[0].videos[0]).toMatchObject({ id: 'a', likes: 10, isLiked: false });
      expect(state.pages[0].videos[1]).toMatchObject({ id: 'b', likes: 21, isLiked: true });
    });
  });

  it('useAddVideoComment bumps commentsCount optimistically and reverts on failure', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const feedKey = videoQueryKeys.personalized({ limit: 15 });
    client.setQueryData(feedKey, {
      pages: [{ videos: [v('v1', { commentsCount: 2 })] }],
      pageParams: [1],
    });
    client.setQueryData([...videoQueryKeys.comments('v1'), { page: 1, limit: 20 }], {
      comments: [],
      pagination: { page: 1, limit: 20, total: 2, totalPages: 1 },
    });

    jest.spyOn(videoApi, 'addComment').mockResolvedValueOnce({
      success: false,
      data: {} as any,
      error: 'server failed',
    });

    const { result } = renderHook(() => useAddVideoComment(), { wrapper: createWrapper(client) });

    await act(async () => {
      result.current.mutate({ videoId: 'v1', text: 'Hello' });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    const feedState = client.getQueryData<any>(feedKey);
    expect(feedState.pages[0].videos[0].commentsCount).toBe(2);
  });

  it('useFollowCreator does not invalidate active personalized or trending queries', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidateSpy = jest.spyOn(client, 'invalidateQueries');
    jest.spyOn(videoApi, 'followCreator').mockResolvedValueOnce({
      success: true,
      data: { isFollowing: true },
    });

    const { result } = renderHook(() => useFollowCreator(), { wrapper: createWrapper(client) });

    await act(async () => {
      await result.current.mutateAsync('creator-1');
    });

    const calls = invalidateSpy.mock.calls.map(([opts]) => opts);
    expect(calls.some((o) => JSON.stringify(o?.queryKey) === JSON.stringify(videoQueryKeys.all))).toBe(false);
    expect(
      calls.some(
        (o) =>
          JSON.stringify(o?.queryKey) === JSON.stringify([...videoQueryKeys.all, 'personalized']) &&
          o?.refetchType === 'inactive',
      ),
    ).toBe(true);
  });

  it('keeps likes at 0 when unliking a 0-like video fails', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const feedKey = videoQueryKeys.personalized({ limit: 15 });
    client.setQueryData(feedKey, {
      pages: [{ videos: [v('z', { likes: 0, isLiked: true })] }],
      pageParams: [1],
    });
    jest.spyOn(videoApi, 'unlike').mockResolvedValueOnce({
      success: false,
      data: {} as any,
      error: 'failed',
    });

    const { result } = renderHook(() => useLikeVideo(), { wrapper: createWrapper(client) });

    await act(async () => {
      result.current.mutate({ videoId: 'z', isLiked: true });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    const state = client.getQueryData<any>(feedKey);
    expect(state.pages[0].videos[0]).toMatchObject({ id: 'z', likes: 0, isLiked: true });
  });

  it('keeps likes at 0 in a detail-only cache when unliking a 0-like video fails', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const detailKey = videoQueryKeys.detail('d0');
    client.setQueryData(detailKey, v('d0', { likes: 0, isLiked: true }));
    jest.spyOn(videoApi, 'unlike').mockResolvedValueOnce({
      success: false,
      data: {} as any,
      error: 'failed',
    });

    const { result } = renderHook(() => useLikeVideo(), { wrapper: createWrapper(client) });

    await act(async () => {
      result.current.mutate({ videoId: 'd0', isLiked: true });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData<any>(detailKey)).toMatchObject({ id: 'd0', likes: 0, isLiked: true });
  });

  it('reverts overlapping like + unlike failures back to the exact original count', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const feedKey = videoQueryKeys.personalized({ limit: 15 });
    client.setQueryData(feedKey, {
      pages: [{ videos: [v('ov', { likes: 10, isLiked: false })] }],
      pageParams: [1],
    });
    let rejectLike!: (e: Error) => void;
    let rejectUnlike!: (e: Error) => void;
    jest.spyOn(videoApi, 'like').mockImplementationOnce(
      () => new Promise((_r, rej) => { rejectLike = rej; }),
    );
    jest.spyOn(videoApi, 'unlike').mockImplementationOnce(
      () => new Promise((_r, rej) => { rejectUnlike = rej; }),
    );

    const { result } = renderHook(() => useLikeVideo(), { wrapper: createWrapper(client) });

    act(() => {
      result.current.mutate({ videoId: 'ov', isLiked: false });
      result.current.mutate({ videoId: 'ov', isLiked: true });
    });

    await waitFor(() => {
      expect(client.getQueryData<any>(feedKey).pages[0].videos[0]).toMatchObject({
        likes: 10,
        isLiked: false,
      });
    });

    await act(async () => {
      rejectUnlike(new Error('unlike failed'));
    });
    await act(async () => {
      rejectLike(new Error('like failed'));
    });

    await waitFor(() => {
      expect(client.getQueryData<any>(feedKey).pages[0].videos[0]).toMatchObject({
        likes: 10,
        isLiked: false,
      });
    });
  });

  it('useVideoFeedback hide_creator removes creator videos from paginated { videos, pagination } cache', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const listKey = videoQueryKeys.list({ page: 1, limit: 10 });
    client.setQueryData(listKey, {
      videos: [v('v1', { userId: 'c-bad' }), v('v2', { userId: 'c-good' })],
      pagination: { page: 1, limit: 10, total: 2, totalPages: 1 },
    });
    jest.spyOn(videoApi, 'submitFeedback').mockResolvedValueOnce({
      success: true,
      data: { feedbackId: 'fb1', action: 'hide_creator', creatorId: 'c-bad' },
    });

    const { result } = renderHook(() => useVideoFeedback(), { wrapper: createWrapper(client) });

    await act(async () => {
      await result.current.mutateAsync({ videoId: 'v1', action: 'hide_creator' });
    });

    const next = client.getQueryData<any>(listKey);
    expect(next.videos.map((item: any) => item.id)).toEqual(['v2']);
    expect(next.pagination).toEqual({ page: 1, limit: 10, total: 2, totalPages: 1 });
  });

  it('defers inactive shared-list invalidation until overlapping like mutations settle', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidateSpy = jest.spyOn(client, 'invalidateQueries');
    const sharedListKey = videoQueryKeys.trending();
    client.setQueryData(sharedListKey, [v('a', { likes: 10 }), v('b', { likes: 20 })]);

    let resolveA!: (res: any) => void;
    let rejectB!: (err: Error) => void;
    jest.spyOn(videoApi, 'like').mockImplementation((videoId) => {
      if (videoId === 'a') return new Promise((res) => { resolveA = res; });
      return new Promise((_res, rej) => { rejectB = rej; });
    });

    const { result } = renderHook(() => useLikeVideo(), { wrapper: createWrapper(client) });

    act(() => {
      result.current.mutate({ videoId: 'a', isLiked: false });
      result.current.mutate({ videoId: 'b', isLiked: false });
    });

    await waitFor(() => {
      expect(client.getQueryData<any>(sharedListKey)[1].likes).toBe(21);
    });

    await act(async () => {
      resolveA({ success: true, data: v('a', { likes: 11, isLiked: true }) });
    });

    const sharedInvalidationsAfterA = invalidateSpy.mock.calls.filter(
      ([opts]) => opts?.refetchType === 'inactive' && typeof opts?.predicate === 'function',
    );
    expect(sharedInvalidationsAfterA).toHaveLength(0);

    await act(async () => {
      rejectB(new Error('network error'));
    });

    await waitFor(() => {
      const list = client.getQueryData<any>(sharedListKey);
      expect(list[0]).toMatchObject({ id: 'a', likes: 11, isLiked: true });
      expect(list[1]).toMatchObject({ id: 'b', likes: 20, isLiked: false });
    });

    const sharedInvalidationsAfterB = invalidateSpy.mock.calls.filter(
      ([opts]) => opts?.refetchType === 'inactive' && typeof opts?.predicate === 'function',
    );
    expect(sharedInvalidationsAfterB).toHaveLength(1);
  });

  it('defers bookmark shared-list invalidation until an overlapping like settles', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidateSpy = jest.spyOn(client, 'invalidateQueries');
    const sharedListKey = videoQueryKeys.trending();
    client.setQueryData(sharedListKey, [v('a', { likes: 10 }), v('b', { likes: 20 })]);

    let resolveLike!: (res: any) => void;
    let resolveBookmark!: (res: any) => void;
    jest.spyOn(videoApi, 'like').mockImplementationOnce(
      () => new Promise((res) => { resolveLike = res; }),
    );
    jest.spyOn(videoApi, 'toggleBookmark').mockImplementationOnce(
      () => new Promise((res) => { resolveBookmark = res; }),
    );

    const { result } = renderHook(
      () => ({ like: useLikeVideo(), bookmark: useBookmarkVideo() }),
      { wrapper: createWrapper(client) },
    );

    act(() => {
      result.current.like.mutate({ videoId: 'a', isLiked: false });
      result.current.bookmark.mutate({ videoId: 'b', isBookmarked: false });
    });

    await waitFor(() => {
      expect(resolveLike).toBeDefined();
      expect(resolveBookmark).toBeDefined();
    });

    await act(async () => {
      resolveBookmark({ success: true, data: v('b', { isBookmarked: true }) });
    });

    expect(
      invalidateSpy.mock.calls.filter(
        ([opts]) => opts?.refetchType === 'inactive' && typeof opts?.predicate === 'function',
      ),
    ).toHaveLength(0);
    expect(
      invalidateSpy.mock.calls.some(
        ([opts]) => JSON.stringify(opts?.queryKey) === JSON.stringify(videoQueryKeys.bookmarked()),
      ),
    ).toBe(false);

    await act(async () => {
      resolveLike({ success: true, data: v('a', { likes: 11, isLiked: true }) });
    });

    await waitFor(() => {
      expect(
        invalidateSpy.mock.calls.filter(
          ([opts]) => opts?.refetchType === 'inactive' && typeof opts?.predicate === 'function',
        ),
      ).toHaveLength(1);
      expect(
        invalidateSpy.mock.calls.some(
          ([opts]) => JSON.stringify(opts?.queryKey) === JSON.stringify(videoQueryKeys.bookmarked()),
        ),
      ).toBe(true);
    });
  });

  it('useAddVideoComment does not cancel an in-flight initial feed query with no cached data', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const feedKey = videoQueryKeys.personalized({ limit: 15 });
    client.setQueryData(feedKey, {
      pages: [{ videos: [v('v1', { commentsCount: 1 })] }],
      pageParams: [1],
    });

    let resolveTrending!: (value: any[]) => void;
    const trendingPromise = client.fetchQuery({
      queryKey: videoQueryKeys.trending(),
      queryFn: ({ signal }) =>
        new Promise<any[]>((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Aborted')));
          resolveTrending = resolve;
        }),
    });

    jest.spyOn(videoApi, 'addComment').mockResolvedValueOnce({
      success: true,
      data: { id: 'c1', text: 'hi', videoId: 'v1', userId: 'u1', mediaUrls: [], createdAt: '' } as any,
    });

    const { result } = renderHook(() => useAddVideoComment(), { wrapper: createWrapper(client) });

    await act(async () => {
      await result.current.mutateAsync({ videoId: 'v1', text: 'hi' });
    });

    resolveTrending([v('t1')]);
    await expect(trendingPromise).resolves.toEqual([v('t1')]);
  });

  it('preserves confirmed like and bookmark when a stale cached feed is re-ingested', async () => {
    useVideoFeedStore.getState().reset();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const feedKey = videoQueryKeys.personalized({ limit: 15 });
    client.setQueryData(feedKey, {
      pages: [{ videos: [v('v1', { likes: 5, isLiked: false, isBookmarked: false })] }],
      pageParams: [1],
    });

    let resolveLike!: (res: any) => void;
    let resolveBookmark!: (res: any) => void;
    jest.spyOn(videoApi, 'like').mockImplementationOnce(
      () => new Promise((res) => { resolveLike = res; }),
    );
    jest.spyOn(videoApi, 'toggleBookmark').mockImplementationOnce(
      () => new Promise((res) => { resolveBookmark = res; }),
    );

    const { result } = renderHook(
      () => ({ like: useLikeVideo(), bookmark: useBookmarkVideo() }),
      { wrapper: createWrapper(client) },
    );

    act(() => {
      result.current.like.mutate({ videoId: 'v1', isLiked: false });
      result.current.bookmark.mutate({ videoId: 'v1', isBookmarked: false });
    });

    await waitFor(() => {
      expect(resolveLike).toBeDefined();
      expect(resolveBookmark).toBeDefined();
    });

    client.setQueryData(feedKey, {
      pages: [{ videos: [v('v1', { likes: 5, isLiked: false, isBookmarked: false })] }],
      pageParams: [1],
    });

    await act(async () => {
      resolveLike({ success: true, data: v('v1', { likes: 6, isLiked: true }) });
      resolveBookmark({ success: true, data: v('v1', { isBookmarked: true }) });
    });

    await waitFor(() => {
      const updated = client.getQueryData<any>(feedKey).pages[0].videos[0];
      expect(updated).toMatchObject({ isLiked: true, likes: 6, isBookmarked: true });
    });

    act(() => {
      useVideoFeedStore.getState().setVideos([
        v('v1', { likes: 5, isLiked: false, isBookmarked: false }),
      ]);
    });

    expect(useVideoFeedStore.getState().likedVideoIds.has('v1')).toBe(true);
    expect(useVideoFeedStore.getState().bookmarkedVideoIds.has('v1')).toBe(true);
  });

  it('ignores a stale out-of-order like response after a newer unlike completes', async () => {
    useVideoFeedStore.getState().reset();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const feedKey = videoQueryKeys.personalized({ limit: 15 });
    client.setQueryData(feedKey, {
      pages: [{ videos: [v('ooo', { likes: 10, isLiked: false })] }],
      pageParams: [1],
    });

    let resolveLike!: (res: any) => void;
    let resolveUnlike!: (res: any) => void;
    jest.spyOn(videoApi, 'like').mockImplementationOnce(
      () => new Promise((res) => { resolveLike = res; }),
    );
    jest.spyOn(videoApi, 'unlike').mockImplementationOnce(
      () => new Promise((res) => { resolveUnlike = res; }),
    );

    const { result } = renderHook(() => useLikeVideo(), { wrapper: createWrapper(client) });

    act(() => {
      result.current.mutate({ videoId: 'ooo', isLiked: false });
      result.current.mutate({ videoId: 'ooo', isLiked: true });
    });

    await waitFor(() => {
      expect(resolveLike).toBeDefined();
      expect(resolveUnlike).toBeDefined();
    });

    await act(async () => {
      resolveUnlike({ success: true, data: v('ooo', { likes: 10, isLiked: false }) });
    });
    await act(async () => {
      resolveLike({ success: true, data: v('ooo', { likes: 11, isLiked: true }) });
    });

    await waitFor(() => {
      expect(client.getQueryData<any>(feedKey).pages[0].videos[0]).toMatchObject({
        likes: 10,
        isLiked: false,
      });
    });

    act(() => {
      useVideoFeedStore.getState().setVideos([v('ooo', { likes: 10, isLiked: false })]);
    });
    expect(useVideoFeedStore.getState().likedVideoIds.has('ooo')).toBe(false);
  });
});
