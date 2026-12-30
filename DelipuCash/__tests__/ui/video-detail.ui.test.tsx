/**
 * UI-consistency + a11y regression tests for app/video/[id].tsx
 * (VideoDeepLinkScreen — the `delipucash://video/{id}` deep-link / universal-link target).
 *
 * The data layer is mocked: useVideoDetails drives loading / not-found / loaded. The heavy
 * full-screen VideoPlayer is stubbed to a marker so the loaded branch is assertable without
 * pulling expo-video. The real VideoFeedStore supplies liked state. Mirrors question-detail.
 */
import React from 'react';
import { Share, Text as MockText, View as MockView, Pressable as MockPressable } from 'react-native';
import { fireEvent, renderWithProviders, screen, waitFor } from '@/test-utils';
import { useVideoDetails, useLikeVideo, useShareVideo } from '@/services/videoHooks';
import { useVideoFeedStore } from '@/store/VideoFeedStore';
import { makeVideo, makeVideoDetailQuery } from '@/__tests__/fixtures/video.factory';
import VideoDeepLinkScreen from '@/app/video/[id]';

jest.mock('expo-router', () => ({
  __esModule: true,
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({ id: 'v-1' }),
  useFocusEffect: jest.fn(),
}));
jest.mock('@/services/videoHooks', () => ({
  ...jest.requireActual('@/services/videoHooks'),
  useVideoDetails: jest.fn(),
  useLikeVideo: jest.fn(),
  useShareVideo: jest.fn(),
}));
jest.mock('@/components/video', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    VideoPlayer: (props: {
      videoDetails?: { title?: string | null };
      onShare?: () => void;
      onLike?: () => void;
      isFocused?: boolean;
    }) =>
      React.createElement(
        MockView,
        { testID: 'video-player' },
        React.createElement(MockText, null, `Player: ${props.videoDetails?.title ?? ''}`),
        React.createElement(
          MockPressable,
          { testID: 'player-like-btn', onPress: props.onLike },
          React.createElement(MockText, null, 'Like'),
        ),
        React.createElement(
          MockPressable,
          { testID: 'player-share-btn', onPress: props.onShare },
          React.createElement(MockText, null, 'Share'),
        ),
      ),
  };
});

const mockUseDetails = useVideoDetails as jest.Mock;
const mockLikeMutate = jest.fn();
const mockShareMutate = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  useVideoFeedStore.getState().reset();
  (useLikeVideo as jest.Mock).mockReturnValue({ mutate: mockLikeMutate });
  (useShareVideo as jest.Mock).mockReturnValue({ mutate: mockShareMutate });
});

describe('VideoDeepLinkScreen — states', () => {
  it('shows the loading state while the video query is pending', () => {
    mockUseDetails.mockReturnValue(makeVideoDetailQuery(null, { isLoading: true }));
    renderWithProviders(<VideoDeepLinkScreen />);
    expect(screen.getByText('Loading video...')).toBeOnTheScreen();
  });

  it('shows a not-found state with Retry and recovery actions on error', () => {
    const refetch = jest.fn();
    mockUseDetails.mockReturnValue({
      ...makeVideoDetailQuery(null, { isError: true }),
      refetch,
    });
    renderWithProviders(<VideoDeepLinkScreen />);
    expect(screen.getByText('Video not found')).toBeOnTheScreen();
    expect(screen.getByText('Browse Videos')).toBeOnTheScreen();
    expect(screen.getByText('Go Back')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Retry loading video' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('shows Video unavailable when videoUrl is blank', () => {
    mockUseDetails.mockReturnValue(
      makeVideoDetailQuery(makeVideo({ title: 'Broken clip', videoUrl: '   ' })),
    );
    renderWithProviders(<VideoDeepLinkScreen />);
    expect(screen.getByText('Video unavailable')).toBeOnTheScreen();
    expect(screen.queryByTestId('video-player')).toBeNull();
  });

  it('renders player, shares video link, and rolls back likes deterministically', async () => {
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction, activityType: 'test' });
    mockUseDetails.mockReturnValue(makeVideoDetailQuery(makeVideo({ id: 'v-1', title: 'Deep linked clip' })));
    renderWithProviders(<VideoDeepLinkScreen />);
    expect(screen.getByTestId('video-player')).toBeOnTheScreen();
    expect(screen.getByText('Player: Deep linked clip')).toBeOnTheScreen();

    fireEvent.press(screen.getByTestId('player-share-btn'));
    await waitFor(() =>
      expect(mockShareMutate).toHaveBeenCalledWith({ videoId: 'v-1', platform: 'other' }),
    );
    expect(shareSpy).toHaveBeenCalled();
    shareSpy.mockRestore();

    fireEvent.press(screen.getByTestId('player-like-btn'));
    expect(useVideoFeedStore.getState().likedVideoIds.has('v-1')).toBe(true);
    const [, opts] = mockLikeMutate.mock.calls[0];
    opts.onError();
    expect(useVideoFeedStore.getState().likedVideoIds.has('v-1')).toBe(false);
  });
});
