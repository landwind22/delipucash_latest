import React from 'react';
import { BackHandler, Keyboard, Linking, Platform, StyleSheet, View } from 'react-native';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { renderWithProviders, screen } from '@/test-utils';
import { VideoCommentsSheet } from '@/components/video/VideoCommentsSheet';
import { VideoOptionsSheet } from '@/components/video/VideoOptionsSheet';
import LiveChatScreen, {
  isAllowedLiveChatNavigation,
  isSafeExternalChatUrl,
} from '@/app/live-chat';
import { COMPONENT_SIZE, Z_INDEX } from '@/utils/theme';
import type { Comment, Video } from '@/types';

const mockGetTawkConfig = jest.fn((): { propertyId: string; widgetId: string } | null => ({
  propertyId: 'prop123',
  widgetId: 'wid456',
}));
const mockInjectJS = jest.fn();

jest.mock('@/utils/tawkConfig', () => ({
  ...jest.requireActual('@/utils/tawkConfig'),
  getTawkConfig: () => mockGetTawkConfig(),
}));

jest.mock('@/utils/useUser', () => ({
  __esModule: true,
  default: () => ({
    data: {
      id: 'u-1',
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com',
      phone: '+256700000000',
    },
    loading: false,
    error: null,
    refetch: jest.fn(),
  }),
}));

jest.mock('expo-router', () => ({
  __esModule: true,
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
}));

jest.mock('expo-image', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Image: (props: Record<string, unknown>) =>
      ReactActual.createElement(View, { testID: 'expo-image', ...props }),
  };
});

jest.mock('react-native-webview', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    WebView: ReactActual.forwardRef(
      (props: Record<string, unknown>, ref: React.ForwardedRef<unknown>) => {
        ReactActual.useImperativeHandle(ref, () => ({ injectJavaScript: mockInjectJS }), []);
        return ReactActual.createElement(View, { testID: 'live-chat-webview', ...props });
      },
    ),
  };
});

jest.mock('react-native-gesture-handler', () => {
  const makeChain = () => {
    const chain: Record<string, unknown> = {};
    for (const method of ['onStart', 'onUpdate', 'onEnd']) {
      chain[method] = () => chain;
    }
    return chain;
  };
  return {
    Gesture: { Pan: makeChain },
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  };
});

const makeComment = (id: string, overrides: Partial<Comment> = {}): Comment => ({
  id,
  text: `Comment ${id}`,
  userId: 'user-2',
  videoId: 'v-1',
  mediaUrls: [],
  likes: 3,
  createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  user: {
    id: 'user-2',
    firstName: 'Grace',
    lastName: 'Hopper',
    email: 'grace@example.com',
    avatar: null,
  } as Comment['user'],
  ...overrides,
});

const makeVideo = (overrides: Partial<Video> = {}): Video => ({
  id: 'v-1',
  title: 'Sample clip',
  description: 'Desc',
  videoUrl: 'https://cdn.example.com/v.mp4',
  thumbnail: 'https://cdn.example.com/t.jpg',
  userId: 'creator-1',
  likes: 1,
  views: 10,
  commentsCount: 2,
  createdAt: new Date().toISOString(),
  isLiked: false,
  isBookmarked: false,
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetTawkConfig.mockReturnValue({ propertyId: 'prop123', widgetId: 'wid456' });
});

describe('VideoCommentsSheet hardening', () => {
  it('resets draft and reply state when videoId changes, routes replies, and uses real creatorId', async () => {
    const onAddComment = jest.fn(async () => undefined);
    const onReplyComment = jest.fn(async () => undefined);
    const comments = [
      makeComment('c-1', { userId: 'creator-1', text: 'Owner comment' }),
      makeComment('c-2', { userId: 'viewer-2', text: 'Viewer comment' }),
    ];

    const { rerender } = renderWithProviders(
      <VideoCommentsSheet
        visible
        videoId="v-1"
        creatorId="creator-1"
        comments={comments}
        onClose={jest.fn()}
        onAddComment={onAddComment}
        onReplyComment={onReplyComment}
      />,
    );

    expect(screen.getAllByLabelText('Creator')).toHaveLength(1);
    const commentText = screen.getByText('Owner comment');
    expect(commentText.parent?.parent?.props.accessibilityRole).toBeUndefined();

    fireEvent.press(screen.getAllByRole('button', { name: 'Reply to comment' })[0]);
    expect(screen.getByText(/Replying to Grace Hopper/i)).toBeOnTheScreen();

    fireEvent.changeText(screen.getByLabelText('Comment input'), 'Nice work!');
    fireEvent.press(screen.getByRole('button', { name: 'Send comment' }));
    await waitFor(() => expect(onReplyComment).toHaveBeenCalledWith('c-1', 'Nice work!'));

    fireEvent.press(screen.getAllByRole('button', { name: 'Reply to comment' })[1]);
    fireEvent.changeText(screen.getByLabelText('Comment input'), 'Draft text');
    rerender(
      <VideoCommentsSheet
        visible
        videoId="v-2"
        creatorId="other-creator"
        comments={comments}
        onClose={jest.fn()}
        onAddComment={onAddComment}
      />,
    );
    expect(screen.queryByText(/Replying to/i)).toBeNull();
    expect(screen.getByLabelText('Comment input').props.value).toBe('');
    expect(screen.queryAllByLabelText('Creator')).toHaveLength(0);

    fireEvent.press(screen.getAllByRole('button', { name: 'Reply to comment' })[0]);
    fireEvent.changeText(screen.getByLabelText('Comment input'), 'Fallback reply');
    fireEvent.press(screen.getByRole('button', { name: 'Send comment' }));
    await waitFor(() =>
      expect(onAddComment).toHaveBeenCalledWith('@Grace Hopper Fallback reply'),
    );
  });

  it('guards invalid timestamps, renders error with Retry, and handles Android BackHandler', () => {
    const onRetry = jest.fn();
    const onClose = jest.fn();
    let backCallback: (() => boolean) | null = null;
    const addSpy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_evt, cb) => {
      backCallback = cb as () => boolean;
      return { remove: jest.fn() };
    });

    try {
      const { rerender } = renderWithProviders(
        <VideoCommentsSheet
          visible
          videoId="v-1"
          comments={[makeComment('bad-date', { createdAt: 'not-a-date' })]}
          onClose={onClose}
        />,
      );
      expect(screen.getByText('Comment bad-date')).toBeOnTheScreen();
      expect(screen.queryByText(/Invalid Date/i)).toBeNull();

      rerender(
        <VideoCommentsSheet
          visible
          videoId="v-1"
          comments={[]}
          isError
          errorMessage="Comments offline"
          onRetry={onRetry}
          onClose={onClose}
        />,
      );
      expect(screen.getByText('Comments offline')).toBeOnTheScreen();
      fireEvent.press(screen.getByRole('button', { name: 'Retry loading comments' }));
      expect(onRetry).toHaveBeenCalledTimes(1);

      expect(backCallback).not.toBeNull();
      act(() => {
        expect(backCallback?.()).toBe(true);
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      addSpy.mockRestore();
    }
  });

  it('tracks Android keyboardDidShow/Hide with insets.top-corrected overlap, race guard, and fallback', () => {
    const origOSDesc = Object.getOwnPropertyDescriptor(Platform, 'OS');
    const listeners: Record<string, (e: { endCoordinates?: { height?: number; screenY?: number } }) => void> = {};
    const removeFns: jest.Mock[] = [];
    const kbSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation((eventName, cb) => {
      const remove = jest.fn();
      removeFns.push(remove);
      listeners[eventName] = cb as unknown as (e: {
        endCoordinates?: { height?: number; screenY?: number };
      }) => void;
      return { remove } as unknown as ReturnType<typeof Keyboard.addListener>;
    });
    let deferredMeasure: ((x: number, y: number, w: number, h: number) => void) | undefined;
    const captureMeasure = (cb: (x: number, y: number, w: number, h: number) => void) => {
      deferredMeasure = cb;
    };
    const measureSpy = jest
      .spyOn(View.prototype, 'measureInWindow')
      .mockImplementation(captureMeasure);

    try {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      const { unmount } = renderWithProviders(
        <VideoCommentsSheet
          visible
          videoId="v-1"
          comments={[]}
          onClose={jest.fn()}
          testID="comments-sheet"
        />,
      );

      act(() => {
        listeners.keyboardDidShow?.({ endCoordinates: { height: 0, screenY: 500 } });
      });
      expect(deferredMeasure).toBeUndefined();

      act(() => {
        listeners.keyboardDidShow?.({ endCoordinates: { height: 340, screenY: 500 } });
      });
      act(() => {
        deferredMeasure?.(0, -47, 390, 756);
      });
      const kavOpen = StyleSheet.flatten(screen.getByTestId('comments-sheet-kav').props.style);
      expect(kavOpen?.paddingBottom).toBe(256);
      expect(kavOpen?.paddingTop).toBe(47);
      const sheetOpen = screen.getByTestId('comments-sheet-kav').children[0] as {
        props: { style: React.ComponentProps<typeof View>['style'] };
      };
      expect(StyleSheet.flatten(sheetOpen.props.style)?.paddingBottom).toBe(0);

      act(() => {
        listeners.keyboardDidShow?.({ endCoordinates: { height: 300, screenY: 500 } });
      });
      const staleMeasure = deferredMeasure as ((x: number, y: number, w: number, h: number) => void) | undefined;
      act(() => {
        listeners.keyboardDidHide?.({});
      });
      act(() => {
        staleMeasure?.(0, -47, 390, 756);
      });
      const kavClosed = StyleSheet.flatten(screen.getByTestId('comments-sheet-kav').props.style);
      expect(kavClosed?.paddingBottom).toBeUndefined();
      expect(kavClosed?.paddingTop).toBeUndefined();
      const sheetClosed = screen.getByTestId('comments-sheet-kav').children[0] as {
        props: { style: React.ComponentProps<typeof View>['style'] };
      };
      expect(StyleSheet.flatten(sheetClosed.props.style)?.paddingBottom).toBe(34);

      act(() => {
        listeners.keyboardDidShow?.({ endCoordinates: { height: 320 } });
      });
      expect(StyleSheet.flatten(screen.getByTestId('comments-sheet-kav').props.style)?.paddingBottom).toBe(320);

      unmount();
      expect(removeFns.length).toBeGreaterThanOrEqual(2);
      for (const remove of removeFns) {
        expect(remove).toHaveBeenCalledTimes(1);
      }
    } finally {
      if (origOSDesc) Object.defineProperty(Platform, 'OS', origOSDesc);
      kbSpy.mockRestore();
      measureSpy.mockRestore();
    }
  });
});

describe('VideoOptionsSheet hardening', () => {
  it('hides self-hide and self-block options on own videos, supports in-sheet report reasons, retains content while closing, and handles BackHandler', () => {
    const onClose = jest.fn();
    const onAction = jest.fn();
    let backCallback: (() => boolean) | null = null;
    const addSpy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_evt, cb) => {
      backCallback = cb as () => boolean;
      return { remove: jest.fn() };
    });

    try {
      const { rerender } = renderWithProviders(
        <VideoOptionsSheet
          visible
          video={makeVideo({ userId: 'self-1' })}
          currentUserId="self-1"
          onClose={onClose}
          onAction={onAction}
          testID="options-sheet"
        />,
      );
      expect(screen.getByRole('button', { name: 'Not Interested' })).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Hide content from this creator' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Block this creator' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Report' })).toBeOnTheScreen();

      const overlay = screen.getByTestId('options-sheet-overlay');
      const overlayStyles = Array.isArray(overlay.props.style)
        ? overlay.props.style
        : [overlay.props.style];
      expect(overlayStyles.some((s: Record<string, unknown> | null) => s?.zIndex === Z_INDEX.modal)).toBe(true);

      rerender(
        <VideoOptionsSheet
          visible
          video={makeVideo({ userId: 'other-2' })}
          currentUserId="self-1"
          onClose={onClose}
          onAction={onAction}
          testID="options-sheet"
        />,
      );
      expect(screen.getByRole('button', { name: 'Hide content from this creator' })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Block this creator' })).toBeOnTheScreen();

      fireEvent.press(screen.getByRole('button', { name: 'Report' }));
      expect(screen.getByText('Report Video')).toBeOnTheScreen();
      act(() => {
        expect(backCallback?.()).toBe(true);
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Not Interested' })).toBeOnTheScreen();

      act(() => {
        expect(backCallback?.()).toBe(true);
      });
      expect(onClose).toHaveBeenCalledTimes(1);

      fireEvent.press(screen.getByRole('button', { name: 'Report' }));
      fireEvent.press(screen.getByRole('button', { name: 'Spam or misleading' }));
      expect(onAction).toHaveBeenCalledWith(
        'report',
        expect.objectContaining({ userId: 'other-2' }),
        'Spam or misleading',
      );
      expect(onClose).toHaveBeenCalledTimes(2);

      const reanimated = jest.requireMock('react-native-reanimated') as {
        withTiming: (toValue: number, config?: unknown, cb?: (finished?: boolean) => void) => number;
      };
      let deferredClose: ((finished?: boolean) => void) | undefined;
      const timingSpy = jest
        .spyOn(reanimated, 'withTiming')
        .mockImplementation((toValue, _config, cb) => {
          if (cb) deferredClose = cb;
          return toValue;
        });

      try {
        rerender(
          <VideoOptionsSheet
            visible={false}
            video={null}
            currentUserId="self-1"
            onClose={onClose}
            onAction={onAction}
            testID="options-sheet"
          />,
        );
        expect(
          screen.getByTestId('options-sheet-overlay', { includeHiddenElements: true }).props
            .pointerEvents,
        ).toBe('none');
        expect(
          screen.getByText('Report Video', { includeHiddenElements: true }),
        ).toBeTruthy();

        act(() => {
          deferredClose?.(true);
        });
        expect(screen.queryByTestId('options-sheet-overlay')).toBeNull();
      } finally {
        timingSpy.mockRestore();
      }
    } finally {
      addSpy.mockRestore();
    }
  });
});

describe('LiveChatScreen URL security and reliability', () => {
  it('validates allowed chat navigations and safe external URLs strictly', () => {
    expect(isAllowedLiveChatNavigation('about:blank')).toBe(true);
    expect(isAllowedLiveChatNavigation('about:srcdoc')).toBe(true);
    expect(isAllowedLiveChatNavigation('https://tawk.to/chat/abc/def')).toBe(true);
    expect(isAllowedLiveChatNavigation('HTTPS://tawk.to/chat/abc/def')).toBe(true);
    expect(isAllowedLiveChatNavigation('https://embed.tawk.to/abc/def')).toBe(true);
    expect(isAllowedLiveChatNavigation('blob:https://tawk.to/1234')).toBe(true);
    expect(isAllowedLiveChatNavigation('blob:https://cdn.tawk.to/1234')).toBe(true);
    expect(isAllowedLiveChatNavigation('https://evil.com\\.tawk.to/')).toBe(false);
    expect(isAllowedLiveChatNavigation('https://user@tawk.to/chat')).toBe(false);
    expect(isAllowedLiveChatNavigation('https://tawk.to:8443/chat')).toBe(false);
    expect(isAllowedLiveChatNavigation('https://evil.com/?q=tawk.to')).toBe(false);
    expect(isAllowedLiveChatNavigation('https://tawk.to.evil.com/')).toBe(false);
    expect(isAllowedLiveChatNavigation('http://tawk.to/chat/abc/def')).toBe(false);
    expect(isAllowedLiveChatNavigation('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isAllowedLiveChatNavigation('content://provider/secret')).toBe(false);
    expect(isAllowedLiveChatNavigation('javascript:alert(1)')).toBe(false);

    expect(isSafeExternalChatUrl('https://example.com/help')).toBe(true);
    expect(isSafeExternalChatUrl('HTTPS://example.com/help')).toBe(true);
    expect(isSafeExternalChatUrl('http://example.com/help')).toBe(true);
    expect(isSafeExternalChatUrl('mailto:support@delipucash.com')).toBe(true);
    expect(isSafeExternalChatUrl('MAILTO:support@delipucash.com')).toBe(true);
    expect(isSafeExternalChatUrl('mailto:support@delipucash.com#top')).toBe(true);
    expect(isSafeExternalChatUrl('https://user@example.com/help')).toBe(false);
    expect(isSafeExternalChatUrl('https://evil.com\\path')).toBe(false);
    expect(isSafeExternalChatUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalChatUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeExternalChatUrl('intent://scan')).toBe(false);
  });

  it('hardens WebView props, ignores late TAWK_LOADED after timeout, validates errorKind, and handles CONFIG_ERROR', () => {
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const origOS = Platform.OS;
    jest.useFakeTimers();

    try {
      Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
      const ios = renderWithProviders(<LiveChatScreen />);
      const iosWebView = screen.getByTestId('live-chat-webview');
      expect(iosWebView.props.mixedContentMode).toBe('never');
      expect(iosWebView.props.originWhitelist).toEqual(['*']);
      expect(iosWebView.props.userAgent).toBeUndefined();

      expect(iosWebView.props.onShouldStartLoadWithRequest({ url: 'javascript:alert(1)' })).toBe(false);
      expect(openUrlSpy).not.toHaveBeenCalled();

      expect(
        iosWebView.props.onShouldStartLoadWithRequest({ url: 'https://example.com/iframe', isTopFrame: false }),
      ).toBe(false);
      expect(openUrlSpy).not.toHaveBeenCalled();

      expect(
        iosWebView.props.onShouldStartLoadWithRequest({ url: 'https://example.com/docs', isTopFrame: true }),
      ).toBe(false);
      expect(openUrlSpy).toHaveBeenCalledWith('https://example.com/docs');

      const backStyle = screen.getByRole('button', { name: 'Go back' }).props.style;
      const backFlat = Array.isArray(backStyle) ? Object.assign({}, ...backStyle) : backStyle;
      expect(backFlat.width).toBeGreaterThanOrEqual(COMPONENT_SIZE.touchTarget);
      expect(backFlat.height).toBeGreaterThanOrEqual(COMPONENT_SIZE.touchTarget);

      const onMessage = iosWebView.props.onMessage;

      act(() => {
        jest.advanceTimersByTime(25_000);
      });
      expect(screen.getByText('Unable to connect')).toBeOnTheScreen();

      act(() => {
        onMessage({ nativeEvent: { data: JSON.stringify({ type: 'TAWK_LOADED' }) } });
      });
      expect(screen.getByText('Unable to connect')).toBeOnTheScreen();

      act(() => {
        onMessage({
          nativeEvent: { data: JSON.stringify({ type: 'TAWK_ERROR', errorKind: '__proto__' }) },
        });
      });
      expect(screen.getByText('Unable to connect')).toBeOnTheScreen();
      ios.unmount();

      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      const android = renderWithProviders(<LiveChatScreen />);
      expect(screen.getByTestId('live-chat-webview').props.userAgent).toContain('Chrome/');
      android.unmount();

      mockGetTawkConfig.mockReturnValue(null);
      renderWithProviders(<LiveChatScreen />);
      expect(screen.getByText('Chat unavailable')).toBeOnTheScreen();
    } finally {
      Object.defineProperty(Platform, 'OS', { value: origOS, configurable: true });
      jest.useRealTimers();
      openUrlSpy.mockRestore();
    }
  });
});
