import React from 'react';
import * as RN from 'react-native';
import { act, fireEvent } from '@testing-library/react-native';
import { useSharedValue } from 'react-native-reanimated';
import * as ScreenOrientation from 'expo-screen-orientation';
import { renderWithProviders, screen } from '@/test-utils';
import { CollapsibleSearchBar } from '@/components/video/CollapsibleSearchBar';
import { EnhancedMiniPlayer } from '@/components/video/EnhancedMiniPlayer';
import { CreatorAvatarButton } from '@/components/video/CreatorAvatarButton';
import { VideoFeedItem } from '@/components/video/VideoFeedItem';
import { VideoPlayer } from '@/components/video/VideoPlayer';
import { FloatingActionButton } from '@/components/ui/FloatingActionButton';
import VideoSubscriptionScreen from '@/app/video-subscription';
import { useVideoFeedStore } from '@/store/VideoFeedStore';
import {
  SEEK_HIT_AREA_HEIGHT,
  computeSideActionsLayout,
} from '@/components/video/sideActionsLayout';
import { SPACING } from '@/utils/theme';
import type { Video } from '@/types';

const mockUseVideoPlayer = jest.fn();
const mockUseFollowStatus = jest.fn((_id?: string) => ({ data: { isFollowing: false } }));
const mockLockAsync = jest.fn(async (_lock?: unknown) => undefined);
const mockUnlockAsync = jest.fn(async () => undefined);
const mockUseVideoPremium = jest.fn(() => ({
  isPremium: false,
  isLoading: false,
  source: null,
  remainingDays: 0,
}));
const mockExpandPremium = jest.fn();

let latestYouTubeProps: {
  onReady?: (duration: number) => void;
  onProgress?: (current: number, duration: number) => void;
  onEnded?: () => void;
  onError?: (code: number) => void;
} | null = null;

const mockYouTubeHandle = {
  play: jest.fn(),
  pause: jest.fn(),
  seekTo: jest.fn(),
  setMuted: jest.fn(),
  setVolume: jest.fn(),
  setPlaybackRate: jest.fn(),
  reload: jest.fn(),
};

jest.mock('expo-video', () => ({
  useVideoPlayer: (...args: unknown[]) => {
    mockUseVideoPlayer(...args);
    return {
      loop: false,
      muted: true,
      volume: 1,
      duration: 30,
      currentTime: 0,
      playbackRate: 1,
      play: jest.fn(),
      pause: jest.fn(),
      replaceAsync: jest.fn(async () => undefined),
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    };
  },
  VideoView: 'VideoView',
}));

jest.mock('@/components/video/YouTubeFeedPlayer', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    YouTubeFeedPlayer: ReactActual.forwardRef(
      (
        props: {
          onReady?: (d: number) => void;
          onProgress?: (t: number, d: number) => void;
          onEnded?: () => void;
          onError?: (c: number) => void;
        },
        ref: React.ForwardedRef<unknown>,
      ) => {
        latestYouTubeProps = props;
        ReactActual.useImperativeHandle(ref, () => mockYouTubeHandle, []);
        return ReactActual.createElement(View, { testID: 'stub-yt-player' });
      },
    ),
  };
});

jest.mock('expo-screen-orientation', () => ({
  lockAsync: (lock: unknown) => mockLockAsync(lock),
  unlockAsync: () => mockUnlockAsync(),
  OrientationLock: { DEFAULT: 0, LANDSCAPE: 1, PORTRAIT_UP: 2 },
}));

jest.mock('expo-router', () => ({
  __esModule: true,
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
}));

jest.mock('@/services/purchasesHooks', () => ({
  useVideoPremium: () => mockUseVideoPremium(),
}));

jest.mock('@/components/payment', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    InlinePremiumSection: ReactActual.forwardRef(
      (_props: unknown, ref: React.ForwardedRef<unknown>) => {
        ReactActual.useImperativeHandle(ref, () => ({
          expand: mockExpandPremium,
          collapse: jest.fn(),
        }));
        return ReactActual.createElement(View, { testID: 'stub-inline-premium' });
      },
    ),
  };
});

jest.mock('expo-image', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Image: (props: Record<string, unknown>) =>
      ReactActual.createElement(View, { testID: 'expo-image', ...props }),
  };
});

jest.mock('react-native-gesture-handler', () => {
  const makeChain = () => {
    const chain: Record<string, unknown> = {};
    for (const method of [
      'enabled',
      'minDistance',
      'maxDuration',
      'maxDistance',
      'minDuration',
      'activeOffsetX',
      'failOffsetY',
      'onBegin',
      'onStart',
      'onUpdate',
      'onEnd',
      'onFinalize',
    ]) {
      chain[method] = () => chain;
    }
    return chain;
  };
  return {
    Gesture: {
      Pan: makeChain,
      Tap: makeChain,
      LongPress: makeChain,
      Native: makeChain,
      Simultaneous: makeChain,
      Exclusive: makeChain,
    },
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  };
});

jest.mock('@/services/videoHooks', () => ({
  useFollowStatus: (id?: string) => mockUseFollowStatus(id),
  useFollowCreator: () => ({ mutate: jest.fn(), isPending: false }),
  useUnfollowCreator: () => ({ mutate: jest.fn(), isPending: false }),
}));

jest.mock('@/components/ui/Toast', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));

jest.mock('@/utils/auth/store', () => ({
  useAuthStore: (selector: (s: { auth: { token: string } }) => unknown) =>
    selector({ auth: { token: 'token-1' } }),
}));

const sampleVideo: Video = {
  id: 'yt-1',
  title: 'Farm Update',
  description: 'Short clip',
  videoUrl: 'https://www.youtube.com/watch?v=XJwn-VYxWek',
  thumbnail: 'https://i.ytimg.com/vi/XJwn-VYxWek/hqdefault.jpg',
  userId: 'creator-1',
  likes: 12,
  views: 340,
  commentsCount: 3,
  duration: 60,
  createdAt: new Date().toISOString(),
  isLiked: false,
  isBookmarked: false,
  user: {
    id: 'creator-1',
    firstName: 'Lauben',
    lastName: 'Farm',
    avatar: 'https://example.com/a.jpg',
  } as Video['user'],
};

function SearchBarHarness({ query = 'dogs', onClear = jest.fn() }: { query?: string; onClear?: () => void }) {
  const scrollProgress = useSharedValue(0);
  return (
    <CollapsibleSearchBar
      query={query}
      onChangeQuery={jest.fn()}
      onFocus={jest.fn()}
      onClear={onClear}
      scrollProgress={scrollProgress}
    />
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  latestYouTubeProps = null;
  useVideoFeedStore.getState().reset();
  mockUseVideoPremium.mockReturnValue({
    isPremium: false,
    isLoading: false,
    source: null,
    remainingDays: 0,
  });
});

describe('sideActionsLayout invariants', () => {
  it('reserves 48dp seek hit area and handles sponsored single-action layout safely', () => {
    expect(SEEK_HIT_AREA_HEIGHT).toBe(48);
    const sponsored = computeSideActionsLayout(740, 68, false, 1);
    expect(Number.isFinite(sponsored.bottom)).toBe(true);
    expect(Number.isFinite(sponsored.gap)).toBe(true);
    expect(sponsored.gap).toBe(0);
  });
});

describe('CollapsibleSearchBar accessibility', () => {
  it('exposes search button, input, and clear button independently without an outer trap', () => {
    const onClear = jest.fn();
    renderWithProviders(<SearchBarHarness query="farm" onClear={onClear} />);
    const clearBtn = screen.getByRole('button', { name: 'Clear search' });
    fireEvent.press(clearBtn);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('search', { name: 'Search field with query: farm' })).toBeOnTheScreen();
  });
});

describe('EnhancedMiniPlayer structure and insets', () => {
  it('keeps controls as siblings of the expand button and applies bottomOffset directly', () => {
    const onExpand = jest.fn();
    const onPlayPause = jest.fn();
    const onClose = jest.fn();
    const onSkipNext = jest.fn();
    renderWithProviders(
      <EnhancedMiniPlayer
        video={sampleVideo}
        isPlaying
        progress={0.4}
        bottomOffset={76}
        onExpand={onExpand}
        onPlayPause={onPlayPause}
        onClose={onClose}
        onSkipNext={onSkipNext}
        testID="mini"
      />,
    );

    const mini = screen.getByTestId('mini');
    const styleList = Array.isArray(mini.props.style) ? mini.props.style : [mini.props.style];
    expect(styleList.some((s: Record<string, unknown> | null) => s?.bottom === 76)).toBe(true);

    fireEvent.press(screen.getByRole('button', { name: 'Pause' }));
    expect(onPlayPause).toHaveBeenCalledTimes(1);
    expect(onExpand).not.toHaveBeenCalled();

    fireEvent.press(screen.getByRole('button', { name: 'Skip to next video' }));
    expect(onSkipNext).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByRole('button', { name: 'Close mini player' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('CreatorAvatarButton recycling & hit target', () => {
  it('resets image error state when avatarUrl changes', () => {
    const { rerender } = renderWithProviders(
      <CreatorAvatarButton
        creatorId="c-1"
        creatorName="Alice"
        avatarUrl="https://example.com/bad.jpg"
        onFollow={jest.fn()}
        onUnfollow={jest.fn()}
      />,
    );

    fireEvent(screen.getByTestId('expo-image'), 'error');
    expect(screen.getByText('A')).toBeOnTheScreen();

    rerender(
      <CreatorAvatarButton
        creatorId="c-1"
        creatorName="Alice"
        avatarUrl="https://example.com/good.jpg"
        onFollow={jest.fn()}
        onUnfollow={jest.fn()}
      />,
    );
    expect(screen.getByTestId('expo-image')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Follow Alice' }).props.hitSlop).toBe(14);
  });
});

describe('VideoFeedItem player isolation and a11y', () => {
  it('does not allocate expo-video for YouTube items and exposes adjustable progress slider', () => {
    renderWithProviders(
      <VideoFeedItem
        video={sampleVideo}
        index={0}
        itemWidth={390}
        itemHeight={700}
        isActive
        isMuted
        onLike={jest.fn()}
        onComment={jest.fn()}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onExpand={jest.fn()}
        testID="feed-item"
      />,
    );

    expect(mockUseVideoPlayer).not.toHaveBeenCalled();
    expect(screen.getByTestId('feed-item').props.accessible).toBeUndefined();
    expect(screen.getByRole('adjustable', { name: 'Video progress' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Unmute video' })).toBeOnTheScreen();
  });

  it('invokes onComment and onExpand from sideActions Pressables and hides More options on ads', () => {
    const onComment = jest.fn();
    const onExpand = jest.fn();
    const { rerender } = renderWithProviders(
      <VideoFeedItem
        video={sampleVideo}
        index={0}
        itemWidth={390}
        itemHeight={700}
        isActive
        isMuted
        onLike={jest.fn()}
        onComment={onComment}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onExpand={onExpand}
      />,
    );

    fireEvent.press(screen.getByRole('button', { name: /Comment on video/i }));
    expect(onComment).toHaveBeenCalledWith(expect.objectContaining({ id: sampleVideo.id }));

    fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    expect(onExpand).toHaveBeenCalledWith(expect.objectContaining({ id: sampleVideo.id }));

    rerender(
      <VideoFeedItem
        video={{ ...sampleVideo, id: 'ad-1', isSponsored: true, sponsorName: 'Acme' }}
        index={0}
        itemWidth={390}
        itemHeight={700}
        isActive
        isMuted
        onLike={jest.fn()}
        onComment={onComment}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onExpand={onExpand}
      />,
    );
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
  });

  it('skips follow-status query on sponsored videos', () => {
    renderWithProviders(
      <VideoFeedItem
        video={{ ...sampleVideo, id: 'ad-1', isSponsored: true, sponsorName: 'Acme' }}
        index={0}
        itemWidth={390}
        itemHeight={700}
        isActive
        isMuted
        onLike={jest.fn()}
        onComment={jest.fn()}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onExpand={jest.fn()}
      />,
    );
    expect(mockUseFollowStatus).toHaveBeenCalledWith(undefined);
  });

  it('keeps active state across metadata updates and does not mark native player playing before readyToPlay', () => {
    const nativeVideo: Video = {
      ...sampleVideo,
      id: 'mp4-1',
      videoUrl: 'https://cdn.example.com/clip.mp4',
    };
    const { rerender } = renderWithProviders(
      <VideoFeedItem
        video={nativeVideo}
        index={0}
        itemWidth={390}
        itemHeight={700}
        isActive
        isMuted
        onLike={jest.fn()}
        onComment={jest.fn()}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onExpand={jest.fn()}
      />,
    );
    expect(useVideoFeedStore.getState().activeVideo.status).not.toBe('playing');

    const ytActive = renderWithProviders(
      <VideoFeedItem
        video={sampleVideo}
        index={0}
        itemWidth={390}
        itemHeight={700}
        isActive
        isMuted
        onLike={jest.fn()}
        onComment={jest.fn()}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onExpand={jest.fn()}
      />,
    );
    act(() => {
      latestYouTubeProps?.onProgress?.(22, 60);
    });
    ytActive.rerender(
      <VideoFeedItem
        video={{ ...sampleVideo, duration: 61, thumbnail: 'https://example.com/new.jpg' }}
        index={0}
        itemWidth={390}
        itemHeight={700}
        isActive
        isMuted
        onLike={jest.fn()}
        onComment={jest.fn()}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onExpand={jest.fn()}
      />,
    );
    expect(screen.getAllByText(/0:22/i).length).toBeGreaterThan(0);
    rerender(
      <VideoFeedItem
        video={{ ...nativeVideo, duration: 35 }}
        index={0}
        itemWidth={390}
        itemHeight={700}
        isActive
        isMuted
        onLike={jest.fn()}
        onComment={jest.fn()}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onExpand={jest.fn()}
      />,
    );
  });
});

describe('VideoPlayer player isolation, end dedupe, orientation, and settings a11y', () => {
  it('does not allocate expo-video or force portrait lock on unmount when fullscreen was never entered', () => {
    const onVideoEnd = jest.fn();
    const { unmount } = renderWithProviders(
      <VideoPlayer
        videoSource={sampleVideo.videoUrl}
        videoDetails={sampleVideo}
        onClose={jest.fn()}
        onVideoEnd={onVideoEnd}
        autoPlay={false}
      />,
    );

    expect(mockUseVideoPlayer).not.toHaveBeenCalled();

    act(() => {
      latestYouTubeProps?.onProgress?.(59.8, 60);
      latestYouTubeProps?.onProgress?.(59.9, 60);
      latestYouTubeProps?.onEnded?.();
    });
    expect(onVideoEnd).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByRole('button', { name: 'Replay video' }));
    act(() => {
      latestYouTubeProps?.onProgress?.(59.9, 60);
    });
    expect(onVideoEnd).toHaveBeenCalledTimes(1);

    act(() => {
      latestYouTubeProps?.onProgress?.(1, 60);
      latestYouTubeProps?.onProgress?.(59.9, 60);
    });
    expect(onVideoEnd).toHaveBeenCalledTimes(2);

    fireEvent.press(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.press(screen.getByRole('button', { name: /Playback speed/i }));
    expect(screen.getByRole('radio', { name: 'Normal' })).toHaveProp('accessibilityState', {
      checked: true,
    });

    unmount();
    expect(mockLockAsync).not.toHaveBeenCalled();
    expect(mockUnlockAsync).not.toHaveBeenCalled();
  });

  it('restores PORTRAIT_UP on phones and unlocks orientation on tablets after entering fullscreen', () => {
    const origWindow = RN.Dimensions.get('window');
    try {
      RN.Dimensions.set({ window: { ...origWindow, width: 390, height: 844 } });
      const phone = renderWithProviders(
        <VideoPlayer
          videoSource={sampleVideo.videoUrl}
          videoDetails={sampleVideo}
          onClose={jest.fn()}
          autoPlay={false}
        />,
      );
      fireEvent.press(screen.getByRole('button', { name: 'Enter fullscreen' }));
      mockLockAsync.mockClear();
      phone.unmount();
      expect(mockLockAsync).toHaveBeenCalledWith(ScreenOrientation.OrientationLock.PORTRAIT_UP);
      expect(mockUnlockAsync).not.toHaveBeenCalled();

      RN.Dimensions.set({ window: { ...origWindow, width: 1024, height: 768 } });
      const tablet = renderWithProviders(
        <VideoPlayer
          videoSource={sampleVideo.videoUrl}
          videoDetails={sampleVideo}
          onClose={jest.fn()}
          autoPlay={false}
        />,
      );
      fireEvent.press(screen.getByRole('button', { name: 'Enter fullscreen' }));
      mockUnlockAsync.mockClear();
      tablet.unmount();
      expect(mockUnlockAsync).toHaveBeenCalledTimes(1);
    } finally {
      RN.Dimensions.set({ window: origWindow });
    }
  });
});

describe('VideoSubscriptionScreen auto-expand gating', () => {
  it('waits for useVideoPremium loading to finish before auto-expanding', () => {
    mockUseVideoPremium.mockReturnValue({
      isPremium: false,
      isLoading: true,
      source: null,
      remainingDays: 0,
    });
    const { rerender } = renderWithProviders(<VideoSubscriptionScreen />);
    expect(mockExpandPremium).not.toHaveBeenCalled();

    mockUseVideoPremium.mockReturnValue({
      isPremium: false,
      isLoading: false,
      source: null,
      remainingDays: 0,
    });
    rerender(<VideoSubscriptionScreen />);
    expect(mockExpandPremium).toHaveBeenCalledTimes(1);
  });
});

describe('VideoPlayer portrait YouTube insets and FloatingActionButton contrast', () => {
  it('insets modal YouTube container in portrait only and fills bounds in landscape', () => {
    const origWindow = RN.Dimensions.get('window');
    try {
      RN.Dimensions.set({ window: { ...origWindow, width: 390, height: 844 } });
      const portrait = renderWithProviders(
        <VideoPlayer
          videoSource={sampleVideo.videoUrl}
          videoDetails={sampleVideo}
          onClose={jest.fn()}
          autoPlay={false}
        />,
      );
      const portraitStyle = screen.getByTestId('modal-youtube-container').props.style;
      expect(portraitStyle.position).toBe('absolute');
      expect(portraitStyle.top).toBeGreaterThanOrEqual(60);
      expect(portraitStyle.bottom).toBeGreaterThanOrEqual(210);
      portrait.unmount();

      RN.Dimensions.set({ window: { ...origWindow, width: 1024, height: 768 } });
      renderWithProviders(
        <VideoPlayer
          videoSource={sampleVideo.videoUrl}
          videoDetails={sampleVideo}
          onClose={jest.fn()}
          autoPlay={false}
        />,
      );
      expect(screen.getByTestId('modal-youtube-container').props.style).toEqual({
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
      });
    } finally {
      act(() => {
        RN.Dimensions.set({ window: origWindow });
      });
    }
  });

  it('applies labelColor on colored FloatingActionButton pills and sets box-none pointerEvents', () => {
    const expanded = renderWithProviders(
      <FloatingActionButton
        testID="test-fab"
        defaultExpanded
        actions={[
          {
            icon: <RN.View />,
            label: 'Record',
            onPress: jest.fn(),
            color: '#FBBF24',
            labelColor: '#111827',
          },
        ]}
      />,
    );
    const wrapper = screen.getByTestId('test-fab');
    expect(wrapper.props.pointerEvents).toBe('box-none');
    const expandedActions = wrapper.findAll(
      (node: { type: unknown; props?: { style?: RN.StyleProp<RN.ViewStyle>; pointerEvents?: string } }) =>
        typeof node.type === 'string' &&
        RN.StyleSheet.flatten(node.props?.style)?.marginBottom === SPACING.md &&
        node.props?.pointerEvents !== undefined,
    );
    expect(expandedActions[0]?.props.pointerEvents).toBe('box-none');
    const label = screen.getByText('Record');
    expect(RN.StyleSheet.flatten(label.props.style)?.color).toBe('#111827');
    expanded.unmount();

    renderWithProviders(
      <FloatingActionButton
        testID="test-fab-collapsed"
        actions={[{ icon: <RN.View />, label: 'Record', onPress: jest.fn() }]}
      />,
    );
    const collapsedWrapper = screen.getByTestId('test-fab-collapsed');
    expect(collapsedWrapper.props.pointerEvents).toBe('box-none');
    const collapsedActions = collapsedWrapper.findAll(
      (node: { type: unknown; props?: { style?: RN.StyleProp<RN.ViewStyle>; pointerEvents?: string } }) =>
        typeof node.type === 'string' &&
        RN.StyleSheet.flatten(node.props?.style)?.marginBottom === SPACING.md &&
        node.props?.pointerEvents !== undefined,
    );
    expect(collapsedActions[0]?.props.pointerEvents).toBe('none');
  });
});
