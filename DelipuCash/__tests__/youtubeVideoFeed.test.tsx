import React, { createRef } from 'react';
import { FlatList, Platform } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { renderWithProviders } from '@/test-utils';
import {
  extractYouTubeVideoId,
  isYouTubeUrl,
  getYouTubeThumbnailUrl,
  getYouTubeWatchUrl,
  buildYouTubePlayerHtml,
  parseYouTubeBridgeMessage,
  YOUTUBE_EMBED_ORIGIN,
} from '@/utils/youtube-utils';
import { getYouTubeThumbnail } from '@/utils/thumbnail-utils';
import { extractVideoId } from '@/utils/video-utils';
import { blendFeed } from '@/utils/feedBlender';
import {
  BOTTOM_INFO_CLEARANCE,
  computeSideActionsLayout,
} from '@/components/video/sideActionsLayout';
import {
  YouTubeFeedPlayer,
  isAllowedYouTubeNavigation,
  type YouTubeFeedPlayerHandle,
} from '@/components/video/YouTubeFeedPlayer';
import { VerticalVideoFeed } from '@/components/video/VerticalVideoFeed';
import { VideoGridFeed } from '@/components/video/VideoGridFeed';
import { useVideoFeedStore } from '@/store/VideoFeedStore';
import type { Video } from '@/types';

jest.mock('react-native-webview', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    WebView: ReactActual.forwardRef((props: Record<string, unknown>, _ref: unknown) =>
      ReactActual.createElement(View, { testID: 'mock-webview', ...props }),
    ),
  };
});

jest.mock('expo-video', () => ({
  useVideoPlayer: () => ({
    loop: false,
    muted: true,
    volume: 0,
    duration: 42,
    currentTime: 0,
    play: jest.fn(),
    pause: jest.fn(),
    replaceAsync: jest.fn(async () => undefined),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  }),
  VideoView: 'VideoView',
}));

jest.mock('expo-image', () => ({
  Image: 'ExpoImage',
}));

jest.mock('@/services/videoHooks', () => ({
  useFollowStatus: () => ({ data: { isFollowing: false } }),
  useFollowCreator: () => ({ mutate: jest.fn(), isPending: false }),
  useUnfollowCreator: () => ({ mutate: jest.fn(), isPending: false }),
}));

jest.mock('@/components/ui/Toast', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));

const makeVideo = (id: string, overrides: Partial<Video> = {}): Video => ({
  id,
  title: `Video ${id}`,
  description: 'Sample description',
  videoUrl: 'https://www.youtube.com/watch?v=XJwn-VYxWek',
  thumbnail: 'https://i.ytimg.com/vi/XJwn-VYxWek/hqdefault.jpg',
  userId: 'creator-1',
  likes: 10,
  views: 200,
  commentsCount: 2,
  duration: 42,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  isLiked: false,
  isBookmarked: false,
  comments: [],
  user: {
    id: 'creator-1',
    firstName: 'Nimukama',
    lastName: 'Mixed Farm',
    avatar: null,
  } as Video['user'],
  ...overrides,
});

const renderWithTheme = (ui: React.ReactElement) =>
  renderWithProviders(ui);

describe('youtube-utils', () => {
  it('extracts 11-character IDs across watch, shorts, youtu.be, embed, nocookie, and mobile URLs', () => {
    expect(extractYouTubeVideoId('https://www.youtube.com/watch?v=XJwn-VYxWek')).toBe('XJwn-VYxWek');
    expect(extractYouTubeVideoId('https://www.youtube.com/watch?feature=share&v=mueXKoRQszE&t=5')).toBe('mueXKoRQszE');
    expect(extractYouTubeVideoId('https://www.youtube.com/shorts/v0eVk90kwWg')).toBe('v0eVk90kwWg');
    expect(extractYouTubeVideoId('https://www.youtube.com/shorts/tpOqkE5lQ3s?si=abc')).toBe('tpOqkE5lQ3s');
    expect(extractYouTubeVideoId('https://youtu.be/9N1fetvMKDM?t=10')).toBe('9N1fetvMKDM');
    expect(extractYouTubeVideoId('https://www.youtube.com/embed/SDyGM7eMAEg')).toBe('SDyGM7eMAEg');
    expect(extractYouTubeVideoId('https://www.youtube-nocookie.com/embed/RrNUBgK3j6I')).toBe('RrNUBgK3j6I');
    expect(extractYouTubeVideoId('https://m.youtube.com/watch?v=cdQv6aW1pck')).toBe('cdQv6aW1pck');
  });

  it('rejects non-YouTube URLs, spoofed hosts, and malformed IDs', () => {
    expect(extractYouTubeVideoId('https://example.com/video.mp4')).toBeNull();
    expect(extractYouTubeVideoId('https://notyoutube.com/shorts/v0eVk90kwWg')).toBeNull();
    expect(extractYouTubeVideoId('https://evil.example/?next=https://youtube.com/shorts/v0eVk90kwWg')).toBeNull();
    expect(extractYouTubeVideoId('https://www.youtube.com/watch?v=short')).toBeNull();
    expect(extractYouTubeVideoId('https://www.youtube.com/shorts/bad')).toBeNull();
    expect(extractYouTubeVideoId('')).toBeNull();
    expect(extractYouTubeVideoId(null)).toBeNull();
    expect(isYouTubeUrl('https://www.youtube.com/shorts/v0eVk90kwWg')).toBe(true);
    expect(isYouTubeUrl('https://cdn.example.com/a.mp4')).toBe(false);
  });

  it('reuses shorts-aware extraction in thumbnail-utils and video-utils', () => {
    expect(getYouTubeThumbnail('https://www.youtube.com/shorts/v0eVk90kwWg')).toBe(
      getYouTubeThumbnailUrl('v0eVk90kwWg', 'hq'),
    );
    expect(extractVideoId('https://www.youtube.com/shorts/tpOqkE5lQ3s')).toEqual({
      platform: 'youtube',
      id: 'tpOqkE5lQ3s',
    });
    expect(getYouTubeWatchUrl('XJwn-VYxWek')).toBe('https://www.youtube.com/watch?v=XJwn-VYxWek');
  });

  it('builds safe iframe HTML, escapes unsafe origin strings, and parses bridge messages', () => {
    const html = buildYouTubePlayerHtml('XJwn-VYxWek', {
      autoplay: true,
      muted: true,
      loop: false,
      origin: YOUTUBE_EMBED_ORIGIN,
    });
    expect(html).toContain('enablejsapi: 1');
    expect(html).toContain('player.setVolume(0);');
    expect(html).toContain('playsinline: 1');
    expect(html).toContain(YOUTUBE_EMBED_ORIGIN);
    expect(html).toContain('"XJwn-VYxWek"');
    expect(html).toContain('<body aria-hidden="true" inert>');
    expect(html).toContain('id="player-shell" aria-hidden="true" inert');
    expect(html).toContain("el.setAttribute('aria-hidden', 'true')");
    expect(html).toContain("el.setAttribute('inert', '')");
    expect(html).toContain("el.setAttribute('tabindex', '-1')");
    expect(html).toContain('MutationObserver');
    expect(html).toContain('player.getIframe');

    const unsafeOriginHtml = buildYouTubePlayerHtml('XJwn-VYxWek', {
      origin: 'https://evil.example/</script><script>alert(1)</script>',
    });
    expect(unsafeOriginHtml).not.toContain('</script><script>alert(1)');
    expect(unsafeOriginHtml).toContain('https://evil.example');

    expect(parseYouTubeBridgeMessage('{"type":"ready","duration":42}')).toEqual({
      type: 'ready',
      duration: 42,
    });
    expect(
      parseYouTubeBridgeMessage('{"type":"state","state":1,"currentTime":5,"duration":42}'),
    ).toEqual({
      type: 'state',
      state: 1,
      currentTime: 5,
      duration: 42,
    });
    expect(parseYouTubeBridgeMessage('{"type":"error","code":153}')).toEqual({
      type: 'error',
      code: 153,
    });
    expect(parseYouTubeBridgeMessage('not-json')).toBeNull();
  });
});

describe('feedBlender small-catalog fallback', () => {
  it('prioritizes unseen videos first and never returns empty when all videos are seen', () => {
    const videos = [makeVideo('a'), makeVideo('b'), makeVideo('c')];
    const seen = new Set(['a', 'b', 'c']);
    const allSeenResult = blendFeed(videos, [], [], seen, 5, undefined, 'cold');
    expect(allSeenResult.map((v) => v.id)).toEqual(['a', 'b', 'c']);

    const partialSeen = new Set(['a']);
    const mixedResult = blendFeed(videos, [], [], partialSeen, 5, undefined, 'cold');
    expect(mixedResult[mixedResult.length - 1].id).toBe('a');
    expect(mixedResult.map((v) => v.id).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('YouTubeFeedPlayer', () => {
  it('mounts zero WebViews when shouldMount is false and mounts with fresh autoplay/mute on activation', () => {
    const { queryByTestId, getByTestId, rerender } = render(
      <YouTubeFeedPlayer
        videoId="XJwn-VYxWek"
        shouldMount={false}
        autoplay={false}
        isMuted={true}
      />,
    );
    expect(queryByTestId('mock-webview')).toBeNull();

    rerender(
      <YouTubeFeedPlayer
        videoId="XJwn-VYxWek"
        shouldMount={true}
        autoplay={true}
        isMuted={false}
      />,
    );
    const webView = getByTestId('mock-webview', { includeHiddenElements: true });
    expect(webView.props.source.html).toContain('autoplay: 1');
    expect(webView.props.source.html).toContain('mute: 0');
    expect(webView.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(webView.props.accessibilityElementsHidden).toBe(true);
    const wrapper = getByTestId('youtube-feed-player', { includeHiddenElements: true });
    expect(wrapper.props.collapsable).toBe(false);
    expect(wrapper.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(wrapper.props.accessibilityElementsHidden).toBe(true);
  });

  it('connects web iframe to the playback command queue and trusted YouTube message events', () => {
    const originalOS = Platform.OS;
    const originalWindow = (globalThis as { window?: unknown }).window;
    const listeners = new Map<string, Set<(e: MessageEvent) => void>>();
    const mockWindow = {
      location: { origin: 'https://delipucash-latest.vercel.app' },
      addEventListener: jest.fn((type: string, cb: (e: MessageEvent) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)?.add(cb);
      }),
      removeEventListener: jest.fn((type: string, cb: (e: MessageEvent) => void) => {
        listeners.get(type)?.delete(cb);
      }),
    };
    const postMessage = jest.fn();
    const fakeContentWindow = { postMessage };

    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true });

    try {
      const ref = createRef<YouTubeFeedPlayerHandle>();
      const onReady = jest.fn();
      const onPlayingChange = jest.fn();
      const onBufferingChange = jest.fn();
      const onProgress = jest.fn();
      const onEnded = jest.fn();
      const onError = jest.fn();

      const { UNSAFE_getByType, rerender, unmount } = render(
        <YouTubeFeedPlayer
          ref={ref}
          videoId="XJwn-VYxWek"
          shouldMount
          autoplay={false}
          isMuted
          onReady={onReady}
          onPlayingChange={onPlayingChange}
          onBufferingChange={onBufferingChange}
          onProgress={onProgress}
          onEnded={onEnded}
          onError={onError}
        />,
        {
          createNodeMock: (element) =>
            element.type === 'iframe' ? { contentWindow: fakeContentWindow } : null,
        },
      );

      const iframe = UNSAFE_getByType('iframe' as never);
      expect(iframe.props.src).toContain('enablejsapi=1');
      expect(iframe.props.src).toContain(encodeURIComponent('https://delipucash-latest.vercel.app'));

      const dispatch = (origin: string, source: unknown, data: unknown) => {
        const handlers = listeners.get('message');
        handlers?.forEach((cb) => cb({ origin, source, data } as MessageEvent));
      };

      act(() => {
        iframe.props.onLoad?.();
        ref.current?.play();
        ref.current?.seekTo(12);
        ref.current?.setVolume(0);
        ref.current?.setVolume(0.4);
        ref.current?.setPlaybackRate(1.5);
        ref.current?.pause();
      });

      const beforeReadyFuncs = postMessage.mock.calls.map((c) => JSON.parse(c[0]).func).filter(Boolean);
      expect(beforeReadyFuncs).not.toContain('playVideo');

      act(() => {
        dispatch('https://evil.example', fakeContentWindow, JSON.stringify({ event: 'onReady' }));
        dispatch('https://www.youtube.com', {}, JSON.stringify({ event: 'onReady' }));
      });
      expect(onReady).not.toHaveBeenCalled();

      act(() => {
        dispatch('https://www.youtube.com', fakeContentWindow, JSON.stringify({ event: 'infoDelivery', info: { duration: 64, currentTime: 2 } }));
        dispatch('https://www.youtube.com', fakeContentWindow, JSON.stringify({ event: 'onReady' }));
        dispatch('https://www.youtube.com', fakeContentWindow, JSON.stringify({ event: 'onStateChange', info: 1 }));
        dispatch('https://www.youtube.com', fakeContentWindow, JSON.stringify({ event: 'onStateChange', info: 3 }));
        dispatch('https://www.youtube.com', fakeContentWindow, JSON.stringify({ event: 'onStateChange', info: 2 }));
        dispatch('https://www.youtube.com', fakeContentWindow, JSON.stringify({ event: 'infoDelivery', info: { playerState: 0, currentTime: 64, duration: 64 } }));
        dispatch('https://www.youtube.com', fakeContentWindow, JSON.stringify({ event: 'onStateChange', info: 0 }));
        dispatch('https://www.youtube.com', fakeContentWindow, JSON.stringify({ event: 'onError', info: 150 }));
      });

      const sent = postMessage.mock.calls.map((c) => JSON.parse(c[0]));
      expect(sent[0].event).toBe('listening');
      expect(sent.map((m) => m.func).filter(Boolean)).toEqual(
        expect.arrayContaining(['addEventListener', 'playVideo', 'seekTo', 'unMute', 'setVolume', 'mute', 'setPlaybackRate', 'pauseVideo']),
      );
      expect(sent.some((m) => m.func === 'setVolume' && m.args?.[0] === 0)).toBe(true);
      expect(onReady).toHaveBeenCalledWith(64);
      expect(onPlayingChange).toHaveBeenCalledWith(true);
      expect(onBufferingChange).toHaveBeenCalledWith(true);
      expect(onPlayingChange).toHaveBeenCalledWith(false);
      expect(onEnded).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(150);

      const prevKey = iframe.props.id;
      act(() => {
        ref.current?.reload();
      });
      const reloadedIframe = UNSAFE_getByType('iframe' as never);
      expect(reloadedIframe.props.id).not.toBe(prevKey);

      onReady.mockClear();
      rerender(
        <YouTubeFeedPlayer
          ref={ref}
          videoId="mueXKoRQszE"
          shouldMount
          autoplay={false}
          isMuted
          onReady={onReady}
          onPlayingChange={onPlayingChange}
          onBufferingChange={onBufferingChange}
          onProgress={onProgress}
          onEnded={onEnded}
          onError={onError}
        />,
      );
      act(() => {
        dispatch('https://www.youtube.com', fakeContentWindow, JSON.stringify({ event: 'onReady' }));
      });
      expect(onReady).toHaveBeenCalledWith(0);

      unmount();
    } finally {
      Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
      Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true });
    }
  });

  it('fires timeout error -101 after 12s when bridge never responds, and updates config on reload', () => {
    jest.useFakeTimers();
    try {
      const ref = createRef<YouTubeFeedPlayerHandle>();
      const onError = jest.fn();
      const { getByTestId, rerender } = render(
        <YouTubeFeedPlayer
          ref={ref}
          videoId="XJwn-VYxWek"
          shouldMount
          autoplay={false}
          isMuted
          onError={onError}
        />,
      );

      act(() => {
        jest.advanceTimersByTime(12000);
      });
      expect(onError).toHaveBeenCalledWith(-101);

      rerender(
        <YouTubeFeedPlayer
          ref={ref}
          videoId="XJwn-VYxWek"
          shouldMount
          autoplay
          isMuted={false}
          onError={onError}
        />,
      );
      act(() => {
        ref.current?.reload();
      });
      const reloadedWebView = getByTestId('mock-webview', { includeHiddenElements: true });
      expect(reloadedWebView.props.source.html).toContain('autoplay: 1');
      expect(reloadedWebView.props.source.html).toContain('mute: 0');
    } finally {
      jest.useRealTimers();
    }
  });

  it('allows only YouTube/embed HTTPS navigations, about:blank, and about:srcdoc', () => {
    expect(isAllowedYouTubeNavigation('about:blank')).toBe(true);
    expect(isAllowedYouTubeNavigation('about:srcdoc')).toBe(true);
    expect(isAllowedYouTubeNavigation('https://www.youtube.com/embed/XJwn-VYxWek')).toBe(true);
    expect(isAllowedYouTubeNavigation('https://delipucash-latest.vercel.app/')).toBe(true);
    expect(isAllowedYouTubeNavigation('https://evil.example/phish')).toBe(false);
    expect(isAllowedYouTubeNavigation('http://www.youtube.com/embed/XJwn-VYxWek')).toBe(false);
    expect(isAllowedYouTubeNavigation('javascript:alert(1)')).toBe(false);
  });

  it('uses wildcard originWhitelist so onShouldStartLoadWithRequest handles non-HTTPS blocks without Linking', () => {
    const { getByTestId } = render(
      <YouTubeFeedPlayer
        videoId="XJwn-VYxWek"
        shouldMount
        autoplay={false}
        isMuted
      />,
    );
    const webView = getByTestId('mock-webview', { includeHiddenElements: true });
    expect(webView.props.originWhitelist).toEqual(['*']);
    expect(webView.props.onShouldStartLoadWithRequest({ url: 'http://evil.example/' })).toBe(false);
    expect(webView.props.onShouldStartLoadWithRequest({ url: 'about:srcdoc' })).toBe(true);
  });
});

describe('VerticalVideoFeed & VideoGridFeed channel hardening', () => {
  beforeEach(() => {
    useVideoFeedStore.getState().reset();
  });

  it('resets active video on feedKey channel switch', () => {
    const firstFeed = [makeVideo('fy-1'), makeVideo('fy-2')];
    const secondFeed = [makeVideo('tr-1'), makeVideo('tr-2')];

    const { rerender } = renderWithTheme(
      <VerticalVideoFeed videos={firstFeed} feedKey="for-you" />,
    );
    expect(useVideoFeedStore.getState().activeVideo.videoId).toBe('fy-1');

    rerender(
      <VerticalVideoFeed videos={secondFeed} feedKey="trending" />,
    );
    expect(useVideoFeedStore.getState().activeVideo.videoId).toBe('tr-1');
  });

  it('renders error state with Retry button when feed query fails with no items', () => {
    const onRetry = jest.fn();
    const { getByText, getByRole } = renderWithTheme(
      <VerticalVideoFeed
        videos={[]}
        isError
        errorMessage="Network offline"
        onRetry={onRetry}
      />,
    );
    expect(getByText('Unable to load videos')).toBeTruthy();
    expect(getByText('Network offline')).toBeTruthy();
    expect(getByText('Unable to load videos').props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ color: '#FFFFFF' })]),
    );
    fireEvent.press(getByRole('button', { name: 'Retry loading videos' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('computes getItemLayout offset as itemHeight * index and omits it when ListHeaderComponent is provided', () => {
    const { View } = jest.requireActual<typeof import('react-native')>('react-native');
    const feed = renderWithTheme(
      <VerticalVideoFeed
        videos={[makeVideo('l-1'), makeVideo('l-2'), makeVideo('l-3')]}
        headerHeight={120}
      />,
    );
    const list = feed.UNSAFE_getByType(FlatList);
    const layout0 = list.props.getItemLayout(null, 0);
    const layout2 = list.props.getItemLayout(null, 2);
    expect(layout0.offset).toBe(0);
    expect(layout2.offset).toBe(layout0.length * 2);

    feed.rerender(
      <VerticalVideoFeed
        videos={[makeVideo('l-1'), makeVideo('l-2')]}
        headerHeight={120}
        ListHeaderComponent={React.createElement(View)}
      />,
    );
    expect(feed.UNSAFE_getByType(FlatList).props.getItemLayout).toBeUndefined();
  });

  it('defaults bottomInset to safe-area bottom and respects explicit bottomInset={0}', () => {
    const feed = renderWithTheme(
      <VerticalVideoFeed
        videos={[makeVideo('b-1')]}
        bottomInset={0}
      />,
    );
    const list = feed.UNSAFE_getByType(FlatList);
    expect(list.props.data).toHaveLength(1);
    const item = list.props.renderItem({ item: makeVideo('b-1'), index: 0 });
    expect(item.props.bottomInset).toBe(0);

    feed.rerender(<VerticalVideoFeed videos={[makeVideo('b-1')]} />);
    const defaultItem = feed.UNSAFE_getByType(FlatList).props.renderItem({ item: makeVideo('b-1'), index: 0 });
    expect(defaultItem.props.bottomInset).toBe(34);
  });

  it('renders grid cards with compact counts, handles selection, and shows error retry in VideoGridFeed', () => {
    const onSelect = jest.fn();
    const onRetry = jest.fn();
    const video = makeVideo('g-1', {
      title: 'Delta Stops Aggressor',
      videoUrl: 'https://www.youtube.com/shorts/v0eVk90kwWg',
      views: 1420,
      likes: 118,
    });

    const grid = renderWithTheme(
      <VideoGridFeed videos={[video]} onSelectVideo={onSelect} />,
    );
    expect(grid.getByText('Delta Stops Aggressor')).toBeTruthy();
    expect(grid.getByText('YT')).toBeTruthy();
    expect(grid.getByText('1.4K')).toBeTruthy();
    expect(grid.getByText('118')).toBeTruthy();
    expect(grid.queryByText('118 views')).toBeNull();
    expect(
      grid.getByRole('button', { name: 'Delta Stops Aggressor. 1.4K views.' }),
    ).toBeTruthy();
    fireEvent.press(grid.getByText('Delta Stops Aggressor'));
    expect(onSelect).toHaveBeenCalledWith(video);

    const errGrid = renderWithTheme(
      <VideoGridFeed
        videos={[]}
        isError
        errorMessage="Server unavailable"
        onRetry={onRetry}
        onSelectVideo={onSelect}
      />,
    );
    expect(errGrid.getByText('Server unavailable')).toBeTruthy();
    fireEvent.press(errGrid.getByRole('button', { name: 'Retry loading videos' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('sets snapToInterval, snapToAlignment, and disableIntervalMomentum only on iOS', () => {
    const originalOS = Platform.OS;
    try {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
      const iosFeed = renderWithTheme(
        <VerticalVideoFeed videos={[makeVideo('s-1'), makeVideo('s-2')]} />,
      );
      const iosList = iosFeed.UNSAFE_getByType(FlatList);
      expect(iosList.props.snapToInterval).toBeGreaterThan(0);
      expect(iosList.props.snapToAlignment).toBe('start');
      expect(iosList.props.disableIntervalMomentum).toBe(true);
      iosFeed.unmount();

      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      const androidFeed = renderWithTheme(
        <VerticalVideoFeed videos={[makeVideo('s-1'), makeVideo('s-2')]} />,
      );
      const androidList = androidFeed.UNSAFE_getByType(FlatList);
      expect(androidList.props.snapToInterval).toBeUndefined();
      expect(androidList.props.snapToAlignment).toBeUndefined();
      expect(androidList.props.disableIntervalMomentum).toBe(false);
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
    }
  });

  describe('Android drag-snapping', () => {
    const originalOS = Platform.OS;
    let scrollToOffsetSpy: jest.SpyInstance;

    const getItemHeight = (list: { props: { getItemLayout: (_: unknown, idx: number) => { length: number } } }) =>
      list.props.getItemLayout(null, 0).length;

    const simulateDrag = (
      list: { props: { onScrollBeginDrag: (e: unknown) => void; onScrollEndDrag: (e: unknown) => void } },
      startY: number,
      endY: number,
      velocityY: number,
    ) => {
      list.props.onScrollBeginDrag({ nativeEvent: { contentOffset: { y: startY } } });
      list.props.onScrollEndDrag({
        nativeEvent: { contentOffset: { y: endY }, velocity: { y: velocityY } },
      });
    };

    beforeEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      scrollToOffsetSpy = jest
        .spyOn(FlatList.prototype, 'scrollToOffset')
        .mockImplementation(() => {});
    });

    afterEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
      scrollToOffsetSpy.mockRestore();
    });

    it('snaps sub-threshold jiggle drags back to the starting item synchronously', () => {
      const feed = renderWithTheme(
        <VerticalVideoFeed videos={[makeVideo('s-1'), makeVideo('s-2'), makeVideo('s-3')]} />,
      );
      const list = feed.UNSAFE_getByType(FlatList);
      const itemHeight = getItemHeight(list);

      simulateDrag(list, 0, itemHeight * 0.05, -0.1);
      expect(scrollToOffsetSpy).toHaveBeenCalledWith({
        offset: 0,
        animated: true,
      });
    });

    it('does not call scrollToOffset on zero-displacement touch or downward pull-to-refresh at index 0', () => {
      const feed = renderWithTheme(
        <VerticalVideoFeed videos={[makeVideo('s-1'), makeVideo('s-2'), makeVideo('s-3')]} />,
      );
      const list = feed.UNSAFE_getByType(FlatList);

      simulateDrag(list, 0, 0, 0);
      simulateDrag(list, 0, 0, 0.8);
      expect(scrollToOffsetSpy).not.toHaveBeenCalled();
    });

    it('advances on short fast upward flick using Android negative velocity sign', () => {
      const feed = renderWithTheme(
        <VerticalVideoFeed videos={[makeVideo('s-1'), makeVideo('s-2'), makeVideo('s-3')]} />,
      );
      const list = feed.UNSAFE_getByType(FlatList);
      const itemHeight = getItemHeight(list);

      simulateDrag(list, itemHeight, itemHeight + itemHeight * 0.08, -0.8);
      expect(scrollToOffsetSpy).toHaveBeenCalledWith({
        offset: itemHeight * 2,
        animated: true,
      });
    });

    it('advances one video on moderate >=15% upward drag (38% drag case)', () => {
      const feed = renderWithTheme(
        <VerticalVideoFeed videos={[makeVideo('s-1'), makeVideo('s-2'), makeVideo('s-3')]} />,
      );
      const list = feed.UNSAFE_getByType(FlatList);
      const itemHeight = getItemHeight(list);

      simulateDrag(list, 0, itemHeight * 0.38, -0.05);
      expect(scrollToOffsetSpy).toHaveBeenCalledWith({
        offset: itemHeight,
        animated: true,
      });
    });

    it('snaps multi-page drag to nearest rounded item offset clamped to bounds', () => {
      const feed = renderWithTheme(
        <VerticalVideoFeed videos={[makeVideo('s-1'), makeVideo('s-2'), makeVideo('s-3')]} />,
      );
      const list = feed.UNSAFE_getByType(FlatList);
      const itemHeight = getItemHeight(list);

      simulateDrag(list, 0, itemHeight * 2.4, -0.5);
      expect(scrollToOffsetSpy).toHaveBeenLastCalledWith({
        offset: itemHeight * 2,
        animated: true,
      });

      simulateDrag(list, 0, itemHeight * 5, -0.5);
      expect(scrollToOffsetSpy).toHaveBeenLastCalledWith({
        offset: itemHeight * 2,
        animated: true,
      });
    });

    it('self-heals off-grid momentum landing once and ignores aligned or dragging events', () => {
      const feed = renderWithTheme(
        <VerticalVideoFeed videos={[makeVideo('s-1'), makeVideo('s-2'), makeVideo('s-3')]} />,
      );
      const list = feed.UNSAFE_getByType(FlatList);
      const itemHeight = getItemHeight(list);

      simulateDrag(list, 0, itemHeight * 0.38, -0.05);
      scrollToOffsetSpy.mockClear();

      list.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: itemHeight * 0.45 } } });
      expect(scrollToOffsetSpy).toHaveBeenCalledTimes(1);
      expect(scrollToOffsetSpy).toHaveBeenCalledWith({
        offset: itemHeight,
        animated: true,
      });

      scrollToOffsetSpy.mockClear();
      list.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: itemHeight * 0.45 } } });
      expect(scrollToOffsetSpy).not.toHaveBeenCalled();

      list.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: itemHeight + 1 } } });
      expect(scrollToOffsetSpy).not.toHaveBeenCalled();

      list.props.onScrollBeginDrag({ nativeEvent: { contentOffset: { y: itemHeight } } });
      list.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: itemHeight + 50 } } });
      expect(scrollToOffsetSpy).not.toHaveBeenCalled();

      list.props.onScrollEndDrag({
        nativeEvent: { contentOffset: { y: itemHeight }, velocity: { y: 0 } },
      });
      scrollToOffsetSpy.mockClear();
      list.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: itemHeight + 50 } } });
      expect(scrollToOffsetSpy).toHaveBeenCalledWith({
        offset: itemHeight,
        animated: true,
      });
    });

    it('snaps mid-transition downward release with endY > 0 to index 0 and no-ops for single-video feed', () => {
      const feed = renderWithTheme(
        <VerticalVideoFeed videos={[makeVideo('s-1'), makeVideo('s-2'), makeVideo('s-3')]} />,
      );
      const list = feed.UNSAFE_getByType(FlatList);
      const itemHeight = getItemHeight(list);

      simulateDrag(list, itemHeight * 0.4, itemHeight * 0.4, 0.5);
      expect(scrollToOffsetSpy).toHaveBeenCalledWith({
        offset: 0,
        animated: true,
      });

      scrollToOffsetSpy.mockClear();
      feed.rerender(<VerticalVideoFeed videos={[makeVideo('only-1')]} />);
      simulateDrag(list, 0, itemHeight * 0.3, -0.5);
      list.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: itemHeight * 0.3 } } });
      expect(scrollToOffsetSpy).not.toHaveBeenCalled();
    });

    it('re-aligns video 0 to offset 0 (not headerHeight) when headerHeight changes on mount', () => {
      const rafCallbacks: FrameRequestCallback[] = [];
      const rafSpy = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
        rafCallbacks.push(cb);
        return rafCallbacks.length;
      });
      try {
        const feed = renderWithTheme(
          <VerticalVideoFeed videos={[makeVideo('s-1'), makeVideo('s-2')]} />,
        );
        scrollToOffsetSpy.mockClear();
        feed.rerender(
          <VerticalVideoFeed videos={[makeVideo('s-1'), makeVideo('s-2')]} headerHeight={120} />,
        );
        for (const cb of rafCallbacks) cb(0);
        expect(scrollToOffsetSpy).toHaveBeenCalledWith({ offset: 0, animated: false });
      } finally {
        rafSpy.mockRestore();
      }
    });

    it('resets pending snap state on feedKey change without re-snapping afterward', () => {
      const feed = renderWithTheme(
        <VerticalVideoFeed
          feedKey="for-you"
          videos={[makeVideo('s-1'), makeVideo('s-2'), makeVideo('s-3')]}
        />,
      );
      const list = feed.UNSAFE_getByType(FlatList);
      const itemHeight = getItemHeight(list);

      simulateDrag(list, 0, itemHeight * 0.38, -0.05);
      scrollToOffsetSpy.mockClear();

      feed.rerender(
        <VerticalVideoFeed
          feedKey="trending"
          videos={[makeVideo('t-1'), makeVideo('t-2'), makeVideo('t-3')]}
        />,
      );
      expect(scrollToOffsetSpy).toHaveBeenCalledWith({ offset: 0, animated: false });
      scrollToOffsetSpy.mockClear();

      list.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: 0 } } });
      expect(scrollToOffsetSpy).not.toHaveBeenCalled();
    });
  });
});

describe('Video overlay clearance invariants', () => {
  it('clears the 56dp progress bar+duration row and keeps FAB below Share', () => {
    expect(BOTTOM_INFO_CLEARANCE).toBeGreaterThan(56);
    const tallLayout = computeSideActionsLayout(740, 68, true);
    const shareOffsetAboveTabBar = tallLayout.bottom - 68;
    const fabTopAboveTabBar = 16 + 56;
    expect(shareOffsetAboveTabBar - fabTopAboveTabBar).toBeGreaterThanOrEqual(16);
  });
});
