import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import {
  YOUTUBE_EMBED_ORIGIN,
  buildYouTubePlayerHtml,
  parseYouTubeBridgeMessage,
} from '@/utils/youtube-utils';

export interface YouTubeFeedPlayerHandle {
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  setMuted: (muted: boolean) => void;
  setVolume: (volume: number) => void;
  setPlaybackRate: (rate: number) => void;
  reload: () => void;
}

export interface YouTubeFeedPlayerProps {
  videoId: string;
  shouldMount: boolean;
  autoplay?: boolean;
  isMuted?: boolean;
  loop?: boolean;
  onReady?: (duration: number) => void;
  onPlayingChange?: (isPlaying: boolean) => void;
  onBufferingChange?: (isBuffering: boolean) => void;
  onProgress?: (currentTime: number, duration: number) => void;
  onEnded?: () => void;
  onError?: (code: number) => void;
  testID?: string;
}

const YT_STATE_ENDED = 0;
const YT_STATE_PLAYING = 1;
const YT_STATE_PAUSED = 2;
const YT_STATE_BUFFERING = 3;

const YOUTUBE_IFRAME_ORIGIN = 'https://www.youtube.com';
const YOUTUBE_LOAD_TIMEOUT_MS = 12000;

export const PERMANENT_YOUTUBE_ERROR_CODES = new Set([2, 100, 101, 150, 153]);

export function isPermanentYouTubeError(code?: number): boolean {
  return typeof code === 'number' && PERMANENT_YOUTUBE_ERROR_CODES.has(code);
}

const ALLOWED_EMBED_HOSTS = [
  'delipucash-latest.vercel.app',
  'youtube.com',
  'youtube-nocookie.com',
  'googlevideo.com',
  'ytimg.com',
  'google.com',
  'gstatic.com',
] as const;

export function isAllowedYouTubeNavigation(url: string): boolean {
  if (!url || url === 'about:blank' || url === 'about:srcdoc') return true;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_EMBED_HOSTS.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`),
    );
  } catch {
    return false;
  }
}

type YouTubeCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seekTo'; seconds: number }
  | { type: 'setMuted'; muted: boolean }
  | { type: 'setVolume'; volume: number }
  | { type: 'setPlaybackRate'; rate: number };

function toNativeBridgeStatement(command: YouTubeCommand): string {
  switch (command.type) {
    case 'play':
      return 'window.__ytBridge.play();';
    case 'pause':
      return 'window.__ytBridge.pause();';
    case 'seekTo':
      return `window.__ytBridge.seekTo(${command.seconds});`;
    case 'setMuted':
      return `window.__ytBridge.setMuted(${command.muted ? 'true' : 'false'});`;
    case 'setVolume':
      return `window.__ytBridge.setVolume(${command.volume});`;
    case 'setPlaybackRate':
      return `window.__ytBridge.setPlaybackRate(${command.rate});`;
  }
}

function toWebPostMessages(command: YouTubeCommand, iframeId: string): string[] {
  const send = (func: string, args: unknown[] = []) =>
    JSON.stringify({ event: 'command', func, args, id: iframeId, channel: 'widget' });

  switch (command.type) {
    case 'play':
      return [send('playVideo')];
    case 'pause':
      return [send('pauseVideo')];
    case 'seekTo':
      return [send('seekTo', [command.seconds, true])];
    case 'setMuted':
      return [send(command.muted ? 'mute' : 'unMute')];
    case 'setVolume': {
      const clamped = Math.max(0, Math.min(100, Math.round(command.volume * 100)));
      return clamped === 0
        ? [send('setVolume', [0]), send('mute')]
        : [send('unMute'), send('setVolume', [clamped])];
    }
    case 'setPlaybackRate':
      return [send('setPlaybackRate', [command.rate])];
  }
}

interface MountedYouTubeWebViewProps {
  videoId: string;
  autoplay: boolean;
  isMuted: boolean;
  loop: boolean;
  onReady?: (duration: number) => void;
  onPlayingChange?: (isPlaying: boolean) => void;
  onBufferingChange?: (isBuffering: boolean) => void;
  onProgress?: (currentTime: number, duration: number) => void;
  onEnded?: () => void;
  onError?: (code: number) => void;
  testID: string;
}

const MountedYouTubeWebView = forwardRef<YouTubeFeedPlayerHandle, MountedYouTubeWebViewProps>(
  function MountedYouTubeWebView(
    {
      videoId,
      autoplay,
      isMuted,
      loop,
      onReady,
      onPlayingChange,
      onBufferingChange,
      onProgress,
      onEnded,
      onError,
      testID,
    },
    ref,
  ) {
    const webViewRef = useRef<WebView | null>(null);
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const [reloadKey, setReloadKey] = useState(0);
    const [initialConfig, setInitialConfig] = useState(() => ({ autoplay, isMuted }));
    const latestConfigRef = useRef({ autoplay, isMuted });
    const isBridgeReadyRef = useRef(false);
    const loadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingCommandsRef = useRef<YouTubeCommand[]>([]);
    const webDurationRef = useRef(0);
    const webCurrentTimeRef = useRef(0);
    const lastWebStateRef = useRef<number | null>(null);
    const prevMutedRef = useRef(isMuted);
    const iframeId = `${testID}-${videoId}-${reloadKey}`;

    const clearLoadTimeout = useCallback(() => {
      if (loadTimeoutRef.current) {
        clearTimeout(loadTimeoutRef.current);
        loadTimeoutRef.current = null;
      }
    }, []);

    const callbacksRef = useRef({
      onReady,
      onPlayingChange,
      onBufferingChange,
      onProgress,
      onEnded,
      onError,
    });
    useEffect(() => {
      callbacksRef.current = {
        onReady,
        onPlayingChange,
        onBufferingChange,
        onProgress,
        onEnded,
        onError,
      };
    }, [onReady, onPlayingChange, onBufferingChange, onProgress, onEnded, onError]);

    useLayoutEffect(() => {
      latestConfigRef.current = { autoplay, isMuted };
    }, [autoplay, isMuted]);

    useEffect(() => {
      clearLoadTimeout();
      loadTimeoutRef.current = setTimeout(() => {
        loadTimeoutRef.current = null;
        if (isBridgeReadyRef.current) return;
        const cbs = callbacksRef.current;
        cbs.onBufferingChange?.(false);
        cbs.onPlayingChange?.(false);
        cbs.onError?.(-101);
      }, YOUTUBE_LOAD_TIMEOUT_MS);
      return clearLoadTimeout;
    }, [videoId, reloadKey, clearLoadTimeout]);

    const postWebMessages = useCallback((messages: string[]) => {
      const target = iframeRef.current?.contentWindow;
      if (!target) return;
      for (const message of messages) {
        target.postMessage(message, YOUTUBE_IFRAME_ORIGIN);
      }
    }, []);

    const dispatchCommand = useCallback(
      (command: YouTubeCommand) => {
        if (!isBridgeReadyRef.current) {
          pendingCommandsRef.current.push(command);
          return;
        }
        if (Platform.OS === 'web') {
          postWebMessages(toWebPostMessages(command, iframeId));
          return;
        }
        const statement = toNativeBridgeStatement(command);
        webViewRef.current?.injectJavaScript(`(function(){if(window.__ytBridge){${statement}}})();true;`);
      },
      [iframeId, postWebMessages],
    );

    const flushPendingCommands = useCallback(() => {
      isBridgeReadyRef.current = true;
      const queued = pendingCommandsRef.current;
      pendingCommandsRef.current = [];
      if (queued.length === 0) return;
      if (Platform.OS === 'web') {
        const messages = queued.flatMap((cmd) => toWebPostMessages(cmd, iframeId));
        postWebMessages(messages);
        return;
      }
      const joined = queued.map(toNativeBridgeStatement).join('');
      webViewRef.current?.injectJavaScript(`(function(){if(window.__ytBridge){${joined}}})();true;`);
    }, [iframeId, postWebMessages]);

    const dispatchCommandRef = useRef(dispatchCommand);
    const flushPendingCommandsRef = useRef(flushPendingCommands);
    useEffect(() => {
      dispatchCommandRef.current = dispatchCommand;
      flushPendingCommandsRef.current = flushPendingCommands;
    }, [dispatchCommand, flushPendingCommands]);

    useImperativeHandle(
      ref,
      () => ({
        play: () => dispatchCommand({ type: 'play' }),
        pause: () => dispatchCommand({ type: 'pause' }),
        seekTo: (seconds: number) => {
          const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
          dispatchCommand({ type: 'seekTo', seconds: safe });
        },
        setMuted: (muted: boolean) => dispatchCommand({ type: 'setMuted', muted }),
        setVolume: (volume: number) => {
          const safe = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
          dispatchCommand({ type: 'setVolume', volume: safe });
        },
        setPlaybackRate: (rate: number) => {
          const safe = Number.isFinite(rate) ? Math.min(2, Math.max(0.25, rate)) : 1;
          dispatchCommand({ type: 'setPlaybackRate', rate: safe });
        },
        reload: () => {
          clearLoadTimeout();
          isBridgeReadyRef.current = false;
          pendingCommandsRef.current = [];
          webDurationRef.current = 0;
          webCurrentTimeRef.current = 0;
          lastWebStateRef.current = null;
          prevMutedRef.current = latestConfigRef.current.isMuted;
          setInitialConfig({ ...latestConfigRef.current });
          setReloadKey((k) => k + 1);
        },
      }),
      [dispatchCommand, clearLoadTimeout],
    );

    const html = useMemo(
      () =>
        buildYouTubePlayerHtml(videoId, {
          autoplay: initialConfig.autoplay,
          muted: initialConfig.isMuted,
          loop,
          origin: YOUTUBE_EMBED_ORIGIN,
        }),
      [videoId, loop, initialConfig.autoplay, initialConfig.isMuted],
    );

    useEffect(() => {
      if (prevMutedRef.current === isMuted) return;
      prevMutedRef.current = isMuted;
      dispatchCommandRef.current({ type: 'setMuted', muted: isMuted });
    }, [isMuted]);

    const applyPlayerState = useCallback(
      (state: number, currentTime: number, duration: number, deduplicate = false) => {
        const cbs = callbacksRef.current;
        if (!deduplicate || lastWebStateRef.current !== state) {
          lastWebStateRef.current = state;
          if (state === YT_STATE_PLAYING) {
            cbs.onBufferingChange?.(false);
            cbs.onPlayingChange?.(true);
          } else if (state === YT_STATE_BUFFERING) {
            cbs.onBufferingChange?.(true);
          } else if (state === YT_STATE_PAUSED) {
            cbs.onBufferingChange?.(false);
            cbs.onPlayingChange?.(false);
          } else if (state === YT_STATE_ENDED) {
            cbs.onBufferingChange?.(false);
            cbs.onPlayingChange?.(false);
            cbs.onEnded?.();
          }
        }
        if (duration > 0) {
          cbs.onProgress?.(currentTime, duration);
        }
      },
      [],
    );

    const handleMessage = useCallback(
      (event: WebViewMessageEvent) => {
        const msg = parseYouTubeBridgeMessage(event.nativeEvent.data);
        if (!msg) return;
        const cbs = callbacksRef.current;

        switch (msg.type) {
          case 'ready':
            clearLoadTimeout();
            flushPendingCommands();
            cbs.onBufferingChange?.(false);
            cbs.onReady?.(msg.duration);
            break;
          case 'state':
            applyPlayerState(msg.state, msg.currentTime, msg.duration);
            break;
          case 'progress':
            cbs.onProgress?.(msg.currentTime, msg.duration);
            break;
          case 'error':
            clearLoadTimeout();
            cbs.onBufferingChange?.(false);
            cbs.onPlayingChange?.(false);
            cbs.onError?.(msg.code);
            break;
        }
      },
      [clearLoadTimeout, flushPendingCommands, applyPlayerState],
    );

    useEffect(() => {
      if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.addEventListener) {
        return;
      }

      const handleWebMessage = (event: MessageEvent) => {
        const targetWindow = iframeRef.current?.contentWindow;
        if (event.origin !== YOUTUBE_IFRAME_ORIGIN || !targetWindow || event.source !== targetWindow) {
          return;
        }

        let payload: unknown = event.data;
        if (typeof payload === 'string') {
          try {
            payload = JSON.parse(payload);
          } catch {
            return;
          }
        }
        if (!payload || typeof payload !== 'object') return;
        const msg = payload as { event?: string; info?: unknown };
        const cbs = callbacksRef.current;

        if (msg.event === 'onReady') {
          clearLoadTimeout();
          flushPendingCommandsRef.current();
          cbs.onBufferingChange?.(false);
          cbs.onReady?.(webDurationRef.current);
          return;
        }

        if (msg.event === 'onError') {
          clearLoadTimeout();
          const code = Number.isFinite(msg.info) ? Number(msg.info) : -1;
          cbs.onBufferingChange?.(false);
          cbs.onPlayingChange?.(false);
          cbs.onError?.(code);
          return;
        }

        if (msg.event === 'onStateChange' && Number.isFinite(msg.info)) {
          applyPlayerState(Number(msg.info), webCurrentTimeRef.current, webDurationRef.current, true);
          return;
        }

        if (msg.event === 'infoDelivery' && msg.info && typeof msg.info === 'object') {
          const info = msg.info as { currentTime?: unknown; duration?: unknown; playerState?: unknown };
          if (typeof info.duration === 'number' && Number.isFinite(info.duration) && info.duration > 0) {
            webDurationRef.current = info.duration;
          }
          if (typeof info.currentTime === 'number' && Number.isFinite(info.currentTime) && info.currentTime >= 0) {
            webCurrentTimeRef.current = info.currentTime;
          }
          if (typeof info.playerState === 'number' && Number.isFinite(info.playerState)) {
            applyPlayerState(info.playerState, webCurrentTimeRef.current, webDurationRef.current, true);
          } else if (
            (typeof info.currentTime === 'number' || typeof info.duration === 'number') &&
            webDurationRef.current > 0
          ) {
            cbs.onProgress?.(webCurrentTimeRef.current, webDurationRef.current);
          }
        }
      };

      window.addEventListener('message', handleWebMessage);
      return () => {
        window.removeEventListener?.('message', handleWebMessage);
      };
    }, [applyPlayerState, clearLoadTimeout]);

    const handleWebIframeLoad = useCallback(() => {
      postWebMessages([
        JSON.stringify({ event: 'listening', id: iframeId, channel: 'widget' }),
        JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onReady'], id: iframeId, channel: 'widget' }),
        JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: iframeId, channel: 'widget' }),
        JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onError'], id: iframeId, channel: 'widget' }),
      ]);
    }, [iframeId, postWebMessages]);

    if (Platform.OS === 'web') {
      const rawOrigin = typeof window !== 'undefined' ? window.location?.origin : undefined;
      const webOrigin = rawOrigin && rawOrigin !== 'null' ? rawOrigin : YOUTUBE_EMBED_ORIGIN;
      const embedUrl =
        `${YOUTUBE_IFRAME_ORIGIN}/embed/${encodeURIComponent(videoId)}` +
        `?enablejsapi=1&origin=${encodeURIComponent(webOrigin)}` +
        `&playsinline=1&rel=0&controls=0&autoplay=${initialConfig.autoplay ? 1 : 0}&mute=${initialConfig.isMuted ? 1 : 0}` +
        `${loop ? `&loop=1&playlist=${encodeURIComponent(videoId)}` : ''}`;
      return (
        <View style={styles.container} pointerEvents="none" testID={testID}>
          {React.createElement('iframe', {
            key: `${videoId}-${reloadKey}`,
            ref: iframeRef,
            id: iframeId,
            src: embedUrl,
            title: `YouTube video ${videoId}`,
            onLoad: handleWebIframeLoad,
            style: { width: '100%', height: '100%', border: '0' },
            allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture',
            allowFullScreen: true,
          })}
        </View>
      );
    }

    return (
      <View
        style={styles.container}
        collapsable={false}
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        testID={testID}
      >
        <WebView
          key={`${videoId}-${reloadKey}`}
          ref={webViewRef}
          source={{ html, baseUrl: YOUTUBE_EMBED_ORIGIN }}
          originWhitelist={['*']}
          onShouldStartLoadWithRequest={(req) => isAllowedYouTubeNavigation(req.url)}
          javaScriptEnabled
          domStorageEnabled
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          allowsFullscreenVideo={false}
          scrollEnabled={false}
          nestedScrollEnabled={false}
          setBuiltInZoomControls={false}
          setDisplayZoomControls={false}
          androidLayerType="hardware"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          bounces={false}
          overScrollMode="never"
          setSupportMultipleWindows={false}
          onMessage={handleMessage}
          onError={() => {
            clearLoadTimeout();
            callbacksRef.current.onError?.(-1);
          }}
          onHttpError={() => {
            clearLoadTimeout();
            callbacksRef.current.onError?.(-2);
          }}
          onRenderProcessGone={() => {
            clearLoadTimeout();
            callbacksRef.current.onError?.(-3);
          }}
          onContentProcessDidTerminate={() => {
            clearLoadTimeout();
            callbacksRef.current.onError?.(-3);
          }}
          style={styles.webView}
        />
      </View>
    );
  },
);

const YouTubeFeedPlayerInner = forwardRef<YouTubeFeedPlayerHandle, YouTubeFeedPlayerProps>(
  function YouTubeFeedPlayerInner(
    {
      videoId,
      shouldMount,
      autoplay = true,
      isMuted = true,
      loop = false,
      onReady,
      onPlayingChange,
      onBufferingChange,
      onProgress,
      onEnded,
      onError,
      testID = 'youtube-feed-player',
    },
    ref,
  ) {
    if (!shouldMount || !videoId) return null;

    return (
      <MountedYouTubeWebView
        key={videoId}
        ref={ref}
        videoId={videoId}
        autoplay={autoplay}
        isMuted={isMuted}
        loop={loop}
        onReady={onReady}
        onPlayingChange={onPlayingChange}
        onBufferingChange={onBufferingChange}
        onProgress={onProgress}
        onEnded={onEnded}
        onError={onError}
        testID={testID}
      />
    );
  },
);

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
  },
  webView: {
    flex: 1,
    backgroundColor: '#000000',
  },
});

export const YouTubeFeedPlayer = memo(YouTubeFeedPlayerInner);
export default YouTubeFeedPlayer;
