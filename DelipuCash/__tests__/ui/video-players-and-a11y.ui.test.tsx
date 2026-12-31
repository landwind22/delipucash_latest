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
import { VideoFeedSkeleton } from '@/components/video/VideoFeedSkeleton';
import { FloatingActionButton } from '@/components/ui/FloatingActionButton';
import VideoSubscriptionScreen from '@/app/video-subscription';
import { useVideoFeedStore } from '@/store/VideoFeedStore';
import {
  DEFAULT_ACTION_COUNT,
  SEEK_HIT_AREA_HEIGHT,
  computeSideActionsLayout,
} from '@/components/video/sideActionsLayout';
import { DARK_COLORS, LIGHT_COLORS, SPACING } from '@/utils/theme';
import fs from 'fs';
import path from 'path';
import type { Video } from '@/types';
import withFontScaleRelayout from '../../plugins/withFontScaleRelayout';

const { applyFontScaleRelayout } = withFontScaleRelayout;

const mockUseVideoPlayer = jest.fn();
const mockUseFollowStatus = jest.fn((_id?: string) => ({ data: { isFollowing: false } }));
const mockLockAsync = jest.fn(async (_lock?: unknown) => undefined);
const mockUnlockAsync = jest.fn(async () => undefined);
const mockUseVideoPremium = jest.fn<
  { isPremium: boolean; isLoading: boolean; source: string | null; remainingDays: number },
  []
>(() => ({
  isPremium: false,
  isLoading: false,
  source: null,
  remainingDays: 0,
}));
const mockExpandPremium = jest.fn();
let youtubeMountCount = 0;

let latestYouTubeProps: {
  shouldMount?: boolean;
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
  const permanentCodes = new Set([2, 100, 101, 150, 153]);
  return {
    PERMANENT_YOUTUBE_ERROR_CODES: permanentCodes,
    isPermanentYouTubeError: (code?: number) =>
      typeof code === 'number' && permanentCodes.has(code),
    YouTubeFeedPlayer: ReactActual.forwardRef(
      (
        props: {
          shouldMount?: boolean;
          onReady?: (d: number) => void;
          onProgress?: (t: number, d: number) => void;
          onEnded?: () => void;
          onError?: (c: number) => void;
        },
        ref: React.ForwardedRef<unknown>,
      ) => {
        latestYouTubeProps = props;
        ReactActual.useImperativeHandle(ref, () => mockYouTubeHandle, []);
        ReactActual.useEffect(() => {
          if (props.shouldMount) youtubeMountCount += 1;
        }, [props.shouldMount]);
        if (!props.shouldMount) return null;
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
  youtubeMountCount = 0;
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
    expect(screen.getByRole('button', { name: 'Follow Alice' }).props.hitSlop).toEqual({
      top: 0,
      bottom: 0,
      left: 8,
      right: 8,
    });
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

function hexToRelativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const channels = [0, 2, 4].map((idx) => {
    const srgb = parseInt(clean.slice(idx, idx + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = hexToRelativeLuminance(fg);
  const l2 = hexToRelativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('Phase 6 gap-closure regressions', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('defaults sideActionsLayout to 6 actions and keeps 360x640 compact rail spaced >= 4dp', () => {
    expect(DEFAULT_ACTION_COUNT).toBe(6);
    const compact360 = computeSideActionsLayout(522, 116, true);
    expect(compact360.compact).toBe(true);
    expect(compact360.gap).toBeGreaterThanOrEqual(4);
    expect(compact360.bottom).toBeGreaterThanOrEqual(116 + SEEK_HIT_AREA_HEIGHT);

    const tall = computeSideActionsLayout(740, 68, true);
    expect(tall.compact).toBe(false);
    expect(tall.bottom).toBe(164);
    expect(tall.gap).toBe(12);
  });

  it('renders 6 skeleton action slots in VideoFeedSkeleton', () => {
    renderWithProviders(<VideoFeedSkeleton count={1} itemHeight={740} bottomInset={68} />);
    for (let i = 1; i <= 6; i += 1) {
      expect(screen.getByTestId(`video-skeleton-action-${i}`)).toBeTruthy();
    }
  });

  it('bounds CreatorAvatarButton touch targets with opaque-alpha backgrounds and wires onProfilePress', () => {
    const onProfilePress = jest.fn();
    const compactView = renderWithProviders(
      <CreatorAvatarButton
        creatorId="creator-1"
        creatorName="Lauben"
        onFollow={jest.fn()}
        onUnfollow={jest.fn()}
        onProfilePress={onProfilePress}
        compact
        testID="avatar-btn"
      />,
    );
    expect(RN.StyleSheet.flatten(screen.getByTestId('avatar-btn').props.style)?.height).toBe(58);
    const profileBtn = screen.getByRole('button', { name: 'View videos by @Lauben' });
    expect(RN.StyleSheet.flatten(profileBtn.props.style)?.backgroundColor).toBe('rgba(0, 0, 0, 0.01)');
    fireEvent.press(profileBtn);
    expect(onProfilePress).toHaveBeenCalledWith('creator-1');

    const followBtn = screen.getByRole('button', { name: 'Follow Lauben' });
    const followStyle = RN.StyleSheet.flatten(followBtn.props.style);
    expect(followBtn.props.hitSlop).toEqual({ top: 0, bottom: 0, left: 8, right: 8 });
    expect(followStyle?.minWidth).toBe(32);
    expect(followStyle?.minHeight).toBe(24);
    expect(followStyle?.backgroundColor).toBe('rgba(0, 0, 0, 0.01)');
    compactView.unmount();

    renderWithProviders(
      <CreatorAvatarButton
        creatorId="creator-1"
        creatorName="Lauben"
        onFollow={jest.fn()}
        onUnfollow={jest.fn()}
        testID="avatar-btn-standard"
      />,
    );
    expect(RN.StyleSheet.flatten(screen.getByTestId('avatar-btn-standard').props.style)?.height).toBe(66);
    expect(RN.StyleSheet.flatten(screen.getByRole('button', { name: 'Follow Lauben' }).props.style)?.minHeight).toBe(28);
  });

  it('auto-retries transient YouTube errors twice, fails fast on permanent errors, and recovers on reactivation', () => {
    jest.useFakeTimers();
    const onCreatorPress = jest.fn();
    const view = renderWithProviders(
      <VideoFeedItem
        video={sampleVideo}
        index={0}
        itemWidth={390}
        itemHeight={740}
        isActive
        isMuted
        onLike={jest.fn()}
        onComment={jest.fn()}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onCreatorPress={onCreatorPress}
        onExpand={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByRole('button', { name: 'View videos by @Lauben' }));
    expect(onCreatorPress).toHaveBeenCalledWith('creator-1', 'Lauben');

    act(() => {
      latestYouTubeProps?.onError?.(-3);
    });
    expect(screen.queryByText('Failed to load video')).toBeNull();
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(mockYouTubeHandle.reload).toHaveBeenCalledTimes(1);

    act(() => {
      latestYouTubeProps?.onError?.(-101);
    });
    expect(screen.queryByText('Failed to load video')).toBeNull();
    act(() => {
      jest.advanceTimersByTime(2500);
    });
    expect(mockYouTubeHandle.reload).toHaveBeenCalledTimes(2);

    act(() => {
      latestYouTubeProps?.onError?.(-3);
    });
    expect(screen.getByText('Failed to load video')).toBeTruthy();

    act(() => {
      latestYouTubeProps?.onReady?.(60);
    });
    expect(screen.queryByText('Failed to load video')).toBeNull();

    act(() => {
      latestYouTubeProps?.onError?.(150);
    });
    expect(screen.getByText('Failed to load video')).toBeTruthy();
    expect(mockYouTubeHandle.reload).toHaveBeenCalledTimes(2);

    act(() => {
      latestYouTubeProps?.onReady?.(60);
    });
    expect(screen.queryByText('Failed to load video')).toBeNull();

    mockYouTubeHandle.reload.mockClear();
    const mountsBeforeDeactivate = youtubeMountCount;
    view.rerender(
      <VideoFeedItem
        video={sampleVideo}
        index={0}
        itemWidth={390}
        itemHeight={740}
        isActive={false}
        isMuted
        onLike={jest.fn()}
        onComment={jest.fn()}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onCreatorPress={onCreatorPress}
        onExpand={jest.fn()}
      />,
    );
    act(() => {
      latestYouTubeProps?.onError?.(-101);
    });
    expect(screen.queryByText('Failed to load video')).toBeNull();
    view.rerender(
      <VideoFeedItem
        video={sampleVideo}
        index={0}
        itemWidth={390}
        itemHeight={740}
        isActive
        isMuted
        onLike={jest.fn()}
        onComment={jest.fn()}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onCreatorPress={onCreatorPress}
        onExpand={jest.fn()}
      />,
    );
    expect(youtubeMountCount).toBe(mountsBeforeDeactivate + 1);
    expect(mockYouTubeHandle.reload).not.toHaveBeenCalled();
    expect(screen.queryByText('Failed to load video')).toBeNull();

    view.rerender(
      <VideoFeedItem
        video={sampleVideo}
        index={0}
        itemWidth={390}
        itemHeight={740}
        isActive
        isDataSaver
        isMuted
        onLike={jest.fn()}
        onComment={jest.fn()}
        onShare={jest.fn()}
        onBookmark={jest.fn()}
        onCreatorPress={onCreatorPress}
        onExpand={jest.fn()}
      />,
    );
    act(() => {
      latestYouTubeProps?.onError?.(-3);
    });
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(mockYouTubeHandle.reload).not.toHaveBeenCalled();
    expect(screen.getByText('Failed to load video')).toBeTruthy();
  });

  it('does not duplicate admin status copy in VideoSubscriptionScreen hero', () => {
    mockUseVideoPremium.mockReturnValue({
      isPremium: true,
      isLoading: false,
      source: 'ADMIN',
      remainingDays: 0,
    });
    renderWithProviders(<VideoSubscriptionScreen />);
    expect(screen.queryByText(/included with your admin role/i)).toBeNull();
    expect(screen.getByText(/Full creator limits unlocked/i)).toBeTruthy();
  });

  it('patches Kotlin and Java MainActivity onCreate templates idempotently via withFontScaleRelayout', () => {
    const ktInput = [
      'package com.arolainc.DelipuCash',
      '',
      'import android.os.Bundle',
      'import com.facebook.react.ReactActivity',
      '',
      'class MainActivity : ReactActivity() {',
      '  override fun onCreate(savedInstanceState: Bundle?) {',
      '    super.onCreate(null)',
      '  }',
      '}',
    ].join('\n');
    const ktOnce = applyFontScaleRelayout(ktInput, 'kt');
    expect(ktOnce).toContain('import com.facebook.react.uimanager.DisplayMetricsHolder');
    expect(ktOnce.indexOf('DisplayMetricsHolder.initDisplayMetrics(this)')).toBeLessThan(
      ktOnce.indexOf('super.onCreate(null)'),
    );
    expect(applyFontScaleRelayout(ktOnce, 'kt')).toBe(ktOnce);

    const javaInput = [
      'package com.arolainc.DelipuCash;',
      '',
      'import android.os.Bundle;',
      'import com.facebook.react.ReactActivity;',
      '',
      'public class MainActivity extends ReactActivity {',
      '  @Override',
      '  protected void onCreate(Bundle savedInstanceState) {',
      '    super.onCreate(savedInstanceState);',
      '  }',
      '}',
    ].join('\n');
    const javaOnce = applyFontScaleRelayout(javaInput, 'java');
    expect(javaOnce).toContain('import com.facebook.react.uimanager.DisplayMetricsHolder;');
    expect(javaOnce.indexOf('DisplayMetricsHolder.initDisplayMetrics(this);')).toBeLessThan(
      javaOnce.indexOf('super.onCreate(savedInstanceState);'),
    );
    expect(applyFontScaleRelayout(javaOnce, 'java')).toBe(javaOnce);
    const crlfOnce = applyFontScaleRelayout(ktInput.replace(/\n/g, '\r\n'), 'kt');
    expect(applyFontScaleRelayout(crlfOnce, 'kt')).toBe(crlfOnce);
  });

  it('meets WCAG 2.2 AA contrast for videos-new notification badge using colors.onError', () => {
    expect(contrastRatio(DARK_COLORS.onError, DARK_COLORS.error)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(LIGHT_COLORS.onError, LIGHT_COLORS.error)).toBeGreaterThanOrEqual(4.5);
    const source = fs.readFileSync(
      path.resolve(__dirname, '../../app/(tabs)/videos-new.tsx'),
      'utf8',
    );
    expect(source).toContain('styles.notificationCount, { color: colors.onError }');
    expect(source).not.toContain('styles.notificationCount, { color: colors.primaryText }');
  });
});
