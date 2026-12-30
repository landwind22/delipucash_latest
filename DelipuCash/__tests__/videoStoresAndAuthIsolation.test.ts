import {
  useVideoFeedStore,
  beginEngagementMutation,
  endEngagementMutation,
  getEngagementMutationCount,
} from '@/store/VideoFeedStore';
import {
  useVideoStore,
  selectRecordingProgress,
  selectLivestreamStatus,
  type VideoState,
} from '@/store/VideoStore';
import { useHiddenContentStore } from '@/store/HiddenContentStore';
import { useAuthStore } from '@/utils/auth/store';
import '@/services/queryClient';
import { makeVideo } from './fixtures/video.factory';

describe('VideoFeedStore integrity', () => {
  beforeEach(() => {
    useVideoFeedStore.getState().reset();
  });

  it('does not leak videos across reset() after appendVideos/prependVideos', () => {
    useVideoFeedStore.getState().appendVideos([makeVideo({ id: 'v1' })]);
    useVideoFeedStore.getState().prependVideos([makeVideo({ id: 'v0' })]);
    expect(useVideoFeedStore.getState().getVideoById('v1')).toBeDefined();

    useVideoFeedStore.getState().reset();
    expect(useVideoFeedStore.getState().videos).toHaveLength(0);
    expect(useVideoFeedStore.getState().getVideoById('v1')).toBeUndefined();
    expect(useVideoFeedStore.getState().getVideoById('v0')).toBeUndefined();
  });

  it('seeds likedVideoIds and bookmarkedVideoIds from incoming server videos', () => {
    useVideoFeedStore.getState().setVideos([
      makeVideo({ id: 'a', isLiked: true, isBookmarked: false }),
      makeVideo({ id: 'b', isLiked: false, isBookmarked: true }),
    ]);
    expect(useVideoFeedStore.getState().likedVideoIds.has('a')).toBe(true);
    expect(useVideoFeedStore.getState().likedVideoIds.has('b')).toBe(false);
    expect(useVideoFeedStore.getState().bookmarkedVideoIds.has('b')).toBe(true);

    useVideoFeedStore.getState().appendVideos([
      makeVideo({ id: 'c', isLiked: true, isBookmarked: true }),
    ]);
    expect(useVideoFeedStore.getState().likedVideoIds.has('c')).toBe(true);
    expect(useVideoFeedStore.getState().bookmarkedVideoIds.has('c')).toBe(true);
  });

  it('clamps likes >= 0 and clears stale activeVideo.error when status leaves error', () => {
    useVideoFeedStore.getState().setVideos([makeVideo({ id: 'v1', likes: 0, isLiked: true })]);
    useVideoFeedStore.getState().setVideoLiked('v1', false);
    expect(useVideoFeedStore.getState().getVideoById('v1')?.likes).toBe(0);

    useVideoFeedStore.getState().setActiveVideo('v1', 0);
    useVideoFeedStore.getState().setPlayerStatus('error', 'boom');
    expect(useVideoFeedStore.getState().activeVideo.error).toBe('boom');
    useVideoFeedStore.getState().setPlayerStatus('playing');
    expect(useVideoFeedStore.getState().activeVideo.error).toBeUndefined();
  });

  it('does not clobber an in-flight optimistic like when stale server data arrives', () => {
    useVideoFeedStore.getState().setVideos([makeVideo({ id: 'v1', isLiked: false })]);
    useVideoFeedStore.getState().setVideoLiked('v1', true);
    const gen = beginEngagementMutation('like', 'v1');

    useVideoFeedStore.getState().setVideos([makeVideo({ id: 'v1', isLiked: false })]);
    expect(useVideoFeedStore.getState().likedVideoIds.has('v1')).toBe(true);

    endEngagementMutation('like', 'v1', gen);
    useVideoFeedStore.getState().setVideos([makeVideo({ id: 'v1', isLiked: false })]);
    expect(useVideoFeedStore.getState().likedVideoIds.has('v1')).toBe(false);
  });

  it('ignores stale engagement completions from before reset()', () => {
    const oldGen = beginEngagementMutation('like', 'v1');
    useVideoFeedStore.getState().reset();
    const newGen = beginEngagementMutation('like', 'v1');
    expect(getEngagementMutationCount('like', 'v1')).toBe(1);

    endEngagementMutation('like', 'v1', oldGen);
    expect(getEngagementMutationCount('like', 'v1')).toBe(1);

    endEngagementMutation('like', 'v1', newGen);
    expect(getEngagementMutationCount('like', 'v1')).toBe(0);
  });
});

describe('VideoStore integrity', () => {
  beforeEach(() => {
    useVideoStore.getState().reset();
  });

  it('keeps the 50 newest watchHistory entries in partialize', () => {
    for (let i = 1; i <= 55; i += 1) {
      useVideoStore.getState().addToWatchHistory(`v${i}`, 10, 100);
    }
    const partialized = useVideoStore.persist.getOptions().partialize?.(useVideoStore.getState()) as
      | Partial<VideoState>
      | undefined;
    expect(partialized?.watchHistory).toHaveLength(50);
    expect(partialized?.watchHistory?.[0].videoId).toBe('v55');
    expect(partialized?.watchHistory?.[49].videoId).toBe('v6');
  });

  it('guards maxDuration <= 0 and clamps overtime remainingSeconds to 0', () => {
    useVideoStore.setState({
      currentRecording: {
        sessionId: 'r1',
        startedAt: '2026-12-30T00:00:00.000Z',
        duration: 400,
        maxDuration: 0,
        status: 'recording',
        isFrontCamera: false,
        isTorchOn: false,
        zoomLevel: 0,
      },
      currentLivestream: {
        sessionId: 'l1',
        startedAt: '2026-12-30T00:00:00.000Z',
        duration: 400,
        maxDuration: 300,
        status: 'live',
        viewerCount: 1,
        peakViewers: 1,
      },
    });

    const rec = selectRecordingProgress(useVideoStore.getState());
    expect(Number.isFinite(rec.progressPercent)).toBe(true);
    expect(rec.progressPercent).toBe(0);
    expect(rec.formattedRemaining).toBe('0:00');

    const live = selectLivestreamStatus(useVideoStore.getState());
    expect(live.progressPercent).toBe(100);
    expect(live.formattedRemaining).toBe('0:00');
  });
});

describe('passive logout store isolation', () => {
  it('resets VideoFeedStore, VideoStore, and HiddenContentStore when auth clears passively', () => {
    useAuthStore.setState({ auth: { token: 't1', user: { id: 'u1' } } as any });
    useVideoFeedStore.getState().setVideos([makeVideo({ id: 'v1' })]);
    useVideoStore.getState().setPremiumStatus({
      hasVideoPremium: true,
      maxUploadSize: 500_000_000,
      maxRecordingDuration: 1800,
      maxLivestreamDuration: 7200,
    });
    useHiddenContentStore.getState().hideVideo('v1');

    useAuthStore.setState({ auth: null });

    expect(useVideoFeedStore.getState().videos).toHaveLength(0);
    expect(useVideoStore.getState().premiumStatus.hasVideoPremium).toBe(false);
    expect(useHiddenContentStore.getState().isVideoHidden('v1')).toBe(false);
  });

  it('merge ignores stale persisted data once reset() has executed', () => {
    useVideoStore.getState().reset();
    const merge = useVideoStore.persist.getOptions().merge;
    const current = useVideoStore.getState();
    const merged = merge?.(
      { premiumStatus: { hasVideoPremium: true, maxUploadSize: 1, maxRecordingDuration: 1, maxLivestreamDuration: 1 } },
      current,
    );
    expect((merged as typeof current).premiumStatus.hasVideoPremium).toBe(false);

    useVideoFeedStore.getState().reset();
    const feedMerge = useVideoFeedStore.persist.getOptions().merge;
    const feedCurrent = useVideoFeedStore.getState();
    const feedMerged = feedMerge?.({ watchedVideoIds: ['stale-1'] }, feedCurrent);
    expect((feedMerged as typeof feedCurrent).watchedVideoIds).toEqual([]);

    useHiddenContentStore.getState().reset();
    const hiddenMerge = useHiddenContentStore.persist.getOptions().merge;
    const hiddenCurrent = useHiddenContentStore.getState();
    const hiddenMerged = hiddenMerge?.({ hiddenVideoIds: ['stale-h1'] }, hiddenCurrent);
    expect((hiddenMerged as typeof hiddenCurrent).hiddenVideoIds).toEqual([]);
  });

  it('migrates version 0 persisted pendingUploads without dropping recovery payloads', () => {
    const migrate = useVideoStore.persist.getOptions().migrate;
    const legacy = {
      pendingUploads: [
        {
          id: 'u-legacy',
          videoUri: 'file:///v.mp4',
          title: 'Legacy',
          description: '',
          duration: 5,
          userId: 'u1',
          createdAt: '2026-01-01T00:00:00.000Z',
          retryCount: 1,
          finalizePayload: { r2VideoKey: 'k-legacy' },
        },
      ],
    };
    expect(migrate?.(legacy, 0)).toEqual(legacy);
  });
});
