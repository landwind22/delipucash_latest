/**
 * Full-screen modal video player with playback speed, swipe volume, and double-tap seek.
 *
 * @example
 * ```tsx
 * <VideoPlayer
 *   videoSource="https://example.com/video.mp4"
 *   videoDetails={videoData}
 *   onClose={() => setPlayerVisible(false)}
 * />
 * ```
 */

import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Modal,
  View,
  ScrollView,
  Text,
  TouchableOpacity,
  StyleSheet,
  useWindowDimensions,
  Animated,
  ActivityIndicator,
  PanResponder,
  GestureResponderEvent,
  Pressable,
  AppState,
  AppStateStatus,
  Linking,
} from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { YouTubeFeedPlayer, type YouTubeFeedPlayerHandle } from './YouTubeFeedPlayer';
import { extractYouTubeVideoId, getYouTubeWatchUrl } from '@/utils/youtube-utils';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as Haptics from '@/utils/haptics';
import {
  X,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  SkipBack,
  SkipForward,
  Share2,
  Heart,
  Eye,
  RotateCcw,
  Settings,
  ChevronRight,
  Check,
  Gauge,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from '@/utils/accessibility';
import { useStatusBar } from '@/hooks/useStatusBar';
import { BREAKPOINTS } from '@/hooks/useResponsiveLayout';
import { videoApi } from '@/services/videoApi';
import {
  useTheme,
  SPACING,
  TYPOGRAPHY,
  RADIUS,
  ICON_SIZE,
  ANIMATION,
  withAlpha,
  COMPONENT_SIZE,
} from '@/utils/theme';
import { Video } from '@/types';
import { ProgressBar } from '../ui/ProgressBar';

// ============================================================================
// CONSTANTS
// ============================================================================

// Control visibility timeout (ms)
const CONTROLS_HIDE_DELAY = 3000;
const YOUTUBE_PORTRAIT_MIN_HEIGHT = 420;
const YOUTUBE_TOP_CLEARANCE = 60;
const YOUTUBE_BOTTOM_CLEARANCE = 210;

// Skip duration in seconds
const SKIP_DURATION = 10;

// Double tap timeout (ms)
const DOUBLE_TAP_DELAY = 300;

// Seek amount for double tap (seconds)
const DOUBLE_TAP_SEEK = 10;

// Swipe gesture sensitivity
const SWIPE_THRESHOLD = 10;

const GESTURE_SENSITIVITY = 0.005;

function safeNativeCall(label: string, fn: () => void): void {
  try {
    fn();
  } catch (error) {
    if (__DEV__) console.warn(`[VideoPlayer] ${label}:`, error);
  }
}

interface NativeVideoSurfaceHandle {
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  replaceSource: (url: string) => Promise<void>;
}

interface NativeVideoSurfaceProps {
  source: string;
  width: number;
  height: number;
  autoPlay: boolean;
  loop: boolean;
  volume: number;
  isMuted: boolean;
  playbackSpeed: number;
  onStatusChange: (status: 'readyToPlay' | 'loading' | 'error' | 'idle', duration: number, error?: unknown) => void;
  onPlayingChange: (isPlaying: boolean) => void;
  onProgress: (currentTime: number, duration: number) => void;
}

const NativeVideoSurface = forwardRef<NativeVideoSurfaceHandle, NativeVideoSurfaceProps>(
  function NativeVideoSurface(
    {
      source,
      width,
      height,
      autoPlay,
      loop,
      volume,
      isMuted,
      playbackSpeed,
      onStatusChange,
      onPlayingChange,
      onProgress,
    },
    ref,
  ) {
    const callbacksRef = useRef({ onStatusChange, onPlayingChange, onProgress });
    useEffect(() => {
      callbacksRef.current = { onStatusChange, onPlayingChange, onProgress };
    }, [onStatusChange, onPlayingChange, onProgress]);

    const player = useVideoPlayer(source, (playerInstance) => {
      try {
        playerInstance.loop = loop;
        playerInstance.volume = volume;
        playerInstance.muted = isMuted;
        playerInstance.playbackRate = playbackSpeed;
        if (autoPlay) {
          playerInstance.play();
        }
      } catch (error) {
        if (__DEV__) console.warn('[VideoPlayer] Error configuring player:', error);
      }
    });

    useImperativeHandle(
      ref,
      () => ({
        play: () => {
          if (player) safeNativeCall('play failed', () => player.play());
        },
        pause: () => {
          if (player) safeNativeCall('pause failed', () => player.pause());
        },
        seekTo: (seconds: number) => {
          if (player) {
            safeNativeCall('seekTo failed', () => {
              player.currentTime = seconds;
            });
          }
        },
        setVolume: (nextVol: number) => {
          if (player) {
            safeNativeCall('setVolume failed', () => {
              player.volume = nextVol;
            });
          }
        },
        setMuted: (nextMuted: boolean) => {
          if (player) {
            safeNativeCall('setMuted failed', () => {
              player.muted = nextMuted;
            });
          }
        },
        setPlaybackRate: (rate: number) => {
          if (player) {
            safeNativeCall('setPlaybackRate failed', () => {
              player.playbackRate = rate;
            });
          }
        },
        replaceSource: async (url: string) => {
          if (player) {
            await player.replaceAsync(url);
          }
        },
      }),
      [player],
    );

    useEffect(() => {
      if (player) {
        safeNativeCall('set loop failed', () => {
          player.loop = loop;
        });
      }
    }, [player, loop]);

    useEffect(() => {
      if (player) {
        safeNativeCall('set playbackRate failed', () => {
          player.playbackRate = playbackSpeed;
        });
      }
    }, [player, playbackSpeed]);

    useEffect(() => {
      if (!player) return;

      const statusSub = player.addListener('statusChange', (event) => {
        let dur = 0;
        safeNativeCall('read duration failed', () => {
          dur = player.duration || 0;
        });
        callbacksRef.current.onStatusChange(
          event.status as 'readyToPlay' | 'loading' | 'error' | 'idle',
          dur,
          (event as { error?: unknown }).error,
        );
      });

      const playingSub = player.addListener('playingChange', (event) => {
        callbacksRef.current.onPlayingChange(event.isPlaying);
      });

      const interval = setInterval(() => {
        try {
          callbacksRef.current.onProgress(player.currentTime || 0, player.duration || 0);
        } catch (error) {
          if (__DEV__) console.warn('[VideoPlayer] progress poll stopped:', error);
          clearInterval(interval);
        }
      }, 250);

      return () => {
        clearInterval(interval);
        safeNativeCall('remove statusSub failed', () => statusSub.remove());
        safeNativeCall('remove playingSub failed', () => playingSub.remove());
      };
    }, [player]);

    useEffect(() => {
      return () => {
        if (player) safeNativeCall('unmount pause failed', () => player.pause());
      };
    }, [player]);

    return (
      <VideoView
        style={{ width, height }}
        player={player}
        fullscreenOptions={{ enable: true }}
        allowsPictureInPicture
        contentFit="contain"
        nativeControls={false}
      />
    );
  },
);

// ============================================================================
// ENUMS & TYPES
// ============================================================================

/**
 * Playback state enum for better state management
 */
enum PlaybackState {
  Loading = 'loading',
  Playing = 'playing',
  Paused = 'paused',
  Buffering = 'buffering',
  Ended = 'ended',
  Error = 'error',
}

/**
 * Settings menu types
 */
enum SettingsMenu {
  None = 'none',
  Main = 'main',
  Speed = 'speed',
}

/**
 * Playback speed options
 */
const PLAYBACK_SPEEDS = [
  { label: '0.25x', value: 0.25 },
  { label: '0.5x', value: 0.5 },
  { label: '0.75x', value: 0.75 },
  { label: 'Normal', value: 1 },
  { label: '1.25x', value: 1.25 },
  { label: '1.5x', value: 1.5 },
  { label: '1.75x', value: 1.75 },
  { label: '2x', value: 2 },
];

// NOTE: there is intentionally NO quality menu / captions / silence-skip UI.
// R2 stores a single MP4 per video (no renditions) and no captions pipeline
// exists — earlier versions shipped those controls as state-only toggles that
// did nothing. Honest UX: re-add them only when a transcoding/captions
// pipeline makes them real.

/**
 * Props for the VideoPlayer component
 */
export interface VideoPlayerProps {
  /** Video source URL */
  videoSource: string | null;
  /** Video metadata */
  videoDetails: Video | null;
  /** Callback when player is closed */
  onClose: () => void;
  /** Callback when video is liked */
  onLike?: () => void;
  /** Callback when video is shared */
  onShare?: () => void;
  /** Whether video is already liked */
  isLiked?: boolean;
  /** Auto-play video when opened */
  autoPlay?: boolean;
  /** Enable looping */
  loop?: boolean;
  /** Initial playback speed */
  initialSpeed?: number;
  /** Callback when playback speed changes */
  onSpeedChange?: (speed: number) => void;
  /** Callback when video ends */
  onVideoEnd?: () => void;
  /** Whether the screen containing the player is focused (for pausing on navigation) */
  isFocused?: boolean;
  /** Test ID for testing */
  testID?: string;
}

/**
 * Format seconds to MM:SS or HH:MM:SS display
 */
const formatDuration = (seconds: number): string => {
  if (!seconds || seconds <= 0 || !isFinite(seconds)) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remainingMins = mins % 60;
    return `${hrs}:${remainingMins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

/**
 * Format number to human-readable string (K, M, B)
 */
const formatCount = (count: number): string => {
  if (count >= 1000000000) return `${(count / 1000000000).toFixed(1)}B`;
  if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`;
  if (count >= 1000) return `${(count / 1000).toFixed(1)}K`;
  return count.toString();
};

/**
 * Get playback speed label
 */
const getSpeedLabel = (speed: number): string => {
  const option = PLAYBACK_SPEEDS.find(s => s.value === speed);
  return option?.label || `${speed}x`;
};

/**
 * VideoPlayer Component
 * Enhanced YouTube-like video player with gestures and advanced controls
 */
function VideoPlayerComponent({
  videoSource,
  videoDetails,
  onClose,
  onLike,
  onShare,
  isLiked = false,
  autoPlay = true,
  loop = false,
  initialSpeed = 1,
  onSpeedChange,
  onVideoEnd,
  isFocused = true,
  testID,
}: VideoPlayerProps): React.ReactElement | null {
  const { colors } = useTheme();
  useStatusBar({ hidden: true, enabled: Boolean(videoSource) });
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const screenWidthRef = useRef(screenWidth);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    screenWidthRef.current = screenWidth;
  }, [screenWidth]);

  // ============================================================================
  // STATE MANAGEMENT
  // ============================================================================

  // Playback state (enum-based for better state management)
  const [playbackState, setPlaybackState] = useState<PlaybackState>(PlaybackState.Loading);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [progress, setProgress] = useState(0);

  // Playback speed
  const [playbackSpeed, setPlaybackSpeed] = useState(initialSpeed);

  const [volume, setVolume] = useState(1);
  const [showVolumeIndicator, setShowVolumeIndicator] = useState(false);

  // Controls visibility
  const [controlsVisible, setControlsVisible] = useState(true);
  const controlsOpacity = useRef(new Animated.Value(1)).current;
  const hideControlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Settings menu
  const [settingsMenu, setSettingsMenu] = useState<SettingsMenu>(SettingsMenu.None);

  // Double-tap seek animation
  const [doubleTapSide, setDoubleTapSide] = useState<'left' | 'right' | null>(null);
  const [seekAmount, setSeekAmount] = useState(0);
  const seekAnimationOpacity = useRef(new Animated.Value(0)).current;
  const lastTapRef = useRef<number>(0);
  const tapTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekAccumulatedRef = useRef(0);
  const lastSeekSideRef = useRef<'left' | 'right' | null>(null);

  // Seek preview
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekPreviewTime, setSeekPreviewTime] = useState(0);

  const reducedMotionEnabled = useReducedMotion();
  const isTabletDevice = Math.min(screenWidth, screenHeight) >= BREAKPOINTS.tablet;
  const isTabletDeviceRef = useRef(isTabletDevice);
  const hasEnteredFullscreenRef = useRef(false);
  const hasEndedRef = useRef(false);
  const pendingReplayRef = useRef(false);

  // Gesture tracking
  const gestureStartVolumeRef = useRef(1);
  const isGestureActive = useRef(false);
  const volumeRef = useRef(volume);
  const isMutedRef = useRef(isMuted);
  const playbackSpeedRef = useRef(playbackSpeed);
  const autoPlayRef = useRef(autoPlay);
  const isFocusedRef = useRef(isFocused);
  const loopRef = useRef(loop);
  const onVideoEndRef = useRef(onVideoEnd);

  // ============================================================================
  // VIDEO PLAYER INITIALIZATION
  // ============================================================================

  const safeSource = useMemo(() => {
    const url = (videoSource || '').trim();
    return url.length > 0 ? url : null;
  }, [videoSource]);

  const youtubeVideoId = useMemo(
    () => extractYouTubeVideoId(safeSource),
    [safeSource],
  );
  const isYouTube = Boolean(youtubeVideoId);
  const isYouTubeRef = useRef(isYouTube);
  const youtubePlayerRef = useRef<YouTubeFeedPlayerHandle | null>(null);
  const nativePlayerRef = useRef<NativeVideoSurfaceHandle | null>(null);
  const userPausedRef = useRef(!autoPlay);

  useEffect(() => {
    volumeRef.current = volume;
    isMutedRef.current = isMuted;
    playbackSpeedRef.current = playbackSpeed;
    autoPlayRef.current = autoPlay;
    isFocusedRef.current = isFocused;
    loopRef.current = loop;
    onVideoEndRef.current = onVideoEnd;
    isYouTubeRef.current = isYouTube;
    isTabletDeviceRef.current = isTabletDevice;
  }, [volume, isMuted, playbackSpeed, autoPlay, isFocused, loop, onVideoEnd, isYouTube, isTabletDevice]);

  // Derived state
  const isPlaying = playbackState === PlaybackState.Playing;
  const isBuffering = playbackState === PlaybackState.Buffering;
  const isLoading = playbackState === PlaybackState.Loading;
  const hasEnded = playbackState === PlaybackState.Ended;
  const hasError = playbackState === PlaybackState.Error;

  // ============================================================================
  // EFFECTS
  // ============================================================================

  const playbackStateRef = useRef(playbackState);
  useEffect(() => {
    playbackStateRef.current = playbackState;
  }, [playbackState]);

  useEffect(() => {
    hasEndedRef.current = false;
    pendingReplayRef.current = false;
    userPausedRef.current = !autoPlayRef.current;
    seekAccumulatedRef.current = 0;
    lastSeekSideRef.current = null;
    setPlaybackState(safeSource ? PlaybackState.Loading : PlaybackState.Paused);
    setCurrentTime(0);
    setDuration(0);
    setProgress(0);
    setSettingsMenu(SettingsMenu.None);
    setIsSeeking(false);
    setSeekPreviewTime(0);
    setDoubleTapSide(null);
    setSeekAmount(0);
  }, [safeSource]);

  const handlePlaybackProgress = useCallback((current: number, total: number) => {
    setCurrentTime(current);
    if (total > 0) {
      setDuration(total);
      setProgress(current / total);
      if (current < total - 0.5) {
        hasEndedRef.current = false;
        pendingReplayRef.current = false;
      } else if (!loopRef.current && !hasEndedRef.current && !pendingReplayRef.current) {
        hasEndedRef.current = true;
        setPlaybackState(PlaybackState.Ended);
        onVideoEndRef.current?.();
      }
    }
  }, []);

  const handleNativeStatusChange = useCallback(
    (status: 'readyToPlay' | 'loading' | 'error' | 'idle', dur: number, rawError?: unknown) => {
      if (status === 'readyToPlay') {
        if (dur > 0) setDuration(dur);
        setPlaybackState(autoPlayRef.current && isFocusedRef.current && !userPausedRef.current ? PlaybackState.Playing : PlaybackState.Paused);
      } else if (status === 'loading') {
        setPlaybackState(PlaybackState.Loading);
      } else if (status === 'error') {
        setPlaybackState(PlaybackState.Error);
        if (__DEV__) console.warn('[VideoPlayer] Playback error:', rawError || 'Unknown');
      }
    },
    [],
  );

  const handleNativePlayingChange = useCallback((playing: boolean) => {
    if (playing) {
      setPlaybackState(PlaybackState.Playing);
    } else if (
      playbackStateRef.current !== PlaybackState.Ended &&
      playbackStateRef.current !== PlaybackState.Error
    ) {
      setPlaybackState(PlaybackState.Paused);
    }
  }, []);

  const handleYouTubeReady = useCallback((ytDuration: number) => {
    if (ytDuration > 0) setDuration(ytDuration);
    youtubePlayerRef.current?.setVolume(volumeRef.current);
    youtubePlayerRef.current?.setMuted(isMutedRef.current);
    youtubePlayerRef.current?.setPlaybackRate(playbackSpeedRef.current);
    if (autoPlayRef.current && isFocusedRef.current && !userPausedRef.current) {
      youtubePlayerRef.current?.play();
      setPlaybackState(PlaybackState.Playing);
    } else {
      youtubePlayerRef.current?.pause();
      setPlaybackState(PlaybackState.Paused);
    }
  }, []);

  const handleYouTubePlayingChange = useCallback((playing: boolean) => {
    if (playing) {
      setPlaybackState(PlaybackState.Playing);
    } else if (
      playbackStateRef.current !== PlaybackState.Ended &&
      playbackStateRef.current !== PlaybackState.Error
    ) {
      setPlaybackState(PlaybackState.Paused);
    }
  }, []);

  const handleYouTubeBufferingChange = useCallback((buffering: boolean) => {
    if (buffering) {
      setPlaybackState(PlaybackState.Buffering);
    } else if (playbackStateRef.current === PlaybackState.Buffering) {
      setPlaybackState(
        autoPlayRef.current && isFocusedRef.current && !userPausedRef.current
          ? PlaybackState.Playing
          : PlaybackState.Paused,
      );
    }
  }, []);

  const handleYouTubeEnded = useCallback(() => {
    if (loopRef.current || hasEndedRef.current) return;
    hasEndedRef.current = true;
    setPlaybackState(PlaybackState.Ended);
    onVideoEndRef.current?.();
  }, []);

  const handleYouTubeError = useCallback(() => {
    setPlaybackState(PlaybackState.Error);
  }, []);

  const prevSpeedRef = useRef(initialSpeed);
  useEffect(() => {
    if (prevSpeedRef.current === playbackSpeed) return;
    prevSpeedRef.current = playbackSpeed;
    if (isYouTube) {
      youtubePlayerRef.current?.setPlaybackRate(playbackSpeed);
    } else {
      nativePlayerRef.current?.setPlaybackRate(playbackSpeed);
    }
    onSpeedChange?.(playbackSpeed);
  }, [isYouTube, playbackSpeed, onSpeedChange]);

  const restoreOrientation = useCallback(() => {
    if (isTabletDeviceRef.current) {
      return ScreenOrientation.unlockAsync().catch((error) => {
        if (__DEV__) console.warn('[VideoPlayer] Failed to unlock orientation:', error);
      });
    }
    return ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch((error) => {
      if (__DEV__) console.warn('[VideoPlayer] Failed to restore portrait orientation:', error);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (hideControlsTimer.current) {
        clearTimeout(hideControlsTimer.current);
      }
      if (tapTimeoutRef.current) {
        clearTimeout(tapTimeoutRef.current);
      }
      if (hasEnteredFullscreenRef.current) {
        restoreOrientation();
      }
    };
  }, [restoreOrientation]);

  const safePause = useCallback(() => {
    if (isYouTubeRef.current) {
      youtubePlayerRef.current?.pause();
      return;
    }
    nativePlayerRef.current?.pause();
  }, []);

  useEffect(() => {
    const appStateRef = { current: AppState.currentState };

    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      const wasActive = appStateRef.current === 'active';
      const isActive = nextAppState === 'active';

      if (wasActive && !isActive) {
        safePause();
        setPlaybackState(PlaybackState.Paused);
      }

      appStateRef.current = nextAppState;
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);

    return () => {
      subscription.remove();
    };
  }, [safePause]);

  useEffect(() => {
    if (!isFocused && isPlaying) {
      safePause();
      setPlaybackState(PlaybackState.Paused);
    }
  }, [isFocused, isPlaying, safePause]);

  useEffect(() => {
    if (isFullscreen) {
      hasEnteredFullscreenRef.current = true;
    } else if (!hasEnteredFullscreenRef.current) {
      return;
    }

    const updateOrientation = async () => {
      try {
        if (isFullscreen) {
          await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
        } else {
          await restoreOrientation();
        }
      } catch (error) {
        if (__DEV__) console.warn('Failed to change orientation:', error);
      }
    };
    updateOrientation();
  }, [isFullscreen, restoreOrientation]);

  const scheduleHideControls = useCallback(() => {
    if (hideControlsTimer.current) {
      clearTimeout(hideControlsTimer.current);
    }
    if (isPlaying && settingsMenu === SettingsMenu.None) {
      hideControlsTimer.current = setTimeout(() => {
        if (reducedMotionEnabled) {
          controlsOpacity.setValue(0);
          setControlsVisible(false);
        } else {
          Animated.timing(controlsOpacity, {
            toValue: 0,
            duration: ANIMATION.duration.slow,
            useNativeDriver: true,
          }).start(() => setControlsVisible(false));
        }
      }, CONTROLS_HIDE_DELAY);
    }
  }, [isPlaying, controlsOpacity, settingsMenu, reducedMotionEnabled]);

  const showControls = useCallback(() => {
    setControlsVisible(true);
    if (reducedMotionEnabled) {
      controlsOpacity.setValue(1);
    } else {
      Animated.timing(controlsOpacity, {
        toValue: 1,
        duration: ANIMATION.duration.normal,
        useNativeDriver: true,
      }).start();
    }
    scheduleHideControls();
  }, [controlsOpacity, scheduleHideControls, reducedMotionEnabled]);

  const hideControls = useCallback(() => {
    if (hideControlsTimer.current) {
      clearTimeout(hideControlsTimer.current);
      hideControlsTimer.current = null;
    }
    if (reducedMotionEnabled) {
      controlsOpacity.setValue(0);
      setControlsVisible(false);
    } else {
      Animated.timing(controlsOpacity, {
        toValue: 0,
        duration: ANIMATION.duration.normal,
        useNativeDriver: true,
      }).start(() => setControlsVisible(false));
    }
  }, [controlsOpacity, reducedMotionEnabled]);

  // ============================================================================
  // DOUBLE-TAP SEEK HANDLER (YouTube-style)
  // ============================================================================

  const handleDoubleTapSeek = useCallback((side: 'left' | 'right') => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);

    const seekDirection = side === 'right' ? 1 : -1;
    const seekTime = DOUBLE_TAP_SEEK * seekDirection;

    if (duration > 0) {
      const newTime = Math.max(0, Math.min(currentTime + seekTime, duration));
      if (newTime < duration - 0.5) hasEndedRef.current = false;
      if (isYouTube) {
        youtubePlayerRef.current?.seekTo(newTime);
      } else {
        nativePlayerRef.current?.seekTo(newTime);
      }
      setCurrentTime(newTime);
      setProgress(newTime / duration);
    }

    const nextAmount =
      lastSeekSideRef.current === side ? seekAccumulatedRef.current + DOUBLE_TAP_SEEK : DOUBLE_TAP_SEEK;
    lastSeekSideRef.current = side;
    seekAccumulatedRef.current = nextAmount;
    setSeekAmount(nextAmount);
    setDoubleTapSide(side);

    seekAnimationOpacity.stopAnimation();
    seekAnimationOpacity.setValue(1);
    Animated.sequence([
      Animated.delay(500),
      Animated.timing(seekAnimationOpacity, {
        toValue: 0,
        duration: reducedMotionEnabled ? 0 : 300,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (!finished) return;
      seekAccumulatedRef.current = 0;
      lastSeekSideRef.current = null;
      setDoubleTapSide(null);
      setSeekAmount(0);
    });
  }, [isYouTube, duration, currentTime, seekAnimationOpacity, reducedMotionEnabled]);

  // ============================================================================
  // TAP HANDLER (Single tap = toggle controls, Double tap = seek)
  // ============================================================================

  const handleTap = useCallback((event: GestureResponderEvent) => {
    if (settingsMenu !== SettingsMenu.None) return;
    const { locationX } = event.nativeEvent;
    const now = Date.now();
    const isLeftSide = locationX < screenWidthRef.current / 2;

    if (tapTimeoutRef.current) {
      clearTimeout(tapTimeoutRef.current);
      tapTimeoutRef.current = null;
    }

    if (now - lastTapRef.current < DOUBLE_TAP_DELAY) {
      handleDoubleTapSeek(isLeftSide ? 'left' : 'right');
    } else {
      tapTimeoutRef.current = setTimeout(() => {
        tapTimeoutRef.current = null;
        if (controlsVisible) {
          hideControls();
        } else {
          showControls();
        }
      }, DOUBLE_TAP_DELAY);
    }

    lastTapRef.current = now;
  }, [settingsMenu, controlsVisible, hideControls, showControls, handleDoubleTapSeek]);

  const resetGesture = useCallback(() => {
    isGestureActive.current = false;
    setShowVolumeIndicator(false);
  }, []);

  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_, gestureState) => {
      return (
        gestureState.x0 > screenWidthRef.current / 2 &&
        Math.abs(gestureState.dy) > SWIPE_THRESHOLD &&
        Math.abs(gestureState.dy) > Math.abs(gestureState.dx)
      );
    },
    onPanResponderGrant: () => {
      isGestureActive.current = true;
      gestureStartVolumeRef.current = volumeRef.current;
      setShowVolumeIndicator(true);
    },
    onPanResponderMove: (_, gestureState) => {
      if (!isGestureActive.current) return;
      const deltaY = -gestureState.dy * GESTURE_SENSITIVITY;
      const newVolume = Math.max(0, Math.min(1, gestureStartVolumeRef.current + deltaY));
      const shouldMute = newVolume === 0;
      const muteChanged = isMutedRef.current !== shouldMute;
      volumeRef.current = newVolume;
      isMutedRef.current = shouldMute;
      setVolume(newVolume);
      if (isYouTubeRef.current) {
        youtubePlayerRef.current?.setVolume(newVolume);
        if (muteChanged) {
          youtubePlayerRef.current?.setMuted(shouldMute);
          setIsMuted(shouldMute);
        }
      } else {
        nativePlayerRef.current?.setVolume(newVolume);
        if (muteChanged) {
          nativePlayerRef.current?.setMuted(shouldMute);
          setIsMuted(shouldMute);
        }
      }
    },
    onPanResponderRelease: resetGesture,
    onPanResponderTerminate: resetGesture,
  }), [resetGesture]);

  const togglePlayPause = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (isYouTube) {
      if (hasEnded) {
        pendingReplayRef.current = true;
        hasEndedRef.current = true;
        userPausedRef.current = false;
        youtubePlayerRef.current?.seekTo(0);
        youtubePlayerRef.current?.play();
        setPlaybackState(PlaybackState.Playing);
        setProgress(0);
        setCurrentTime(0);
      } else if (isPlaying) {
        userPausedRef.current = true;
        youtubePlayerRef.current?.pause();
        setPlaybackState(PlaybackState.Paused);
      } else {
        userPausedRef.current = false;
        youtubePlayerRef.current?.play();
        setPlaybackState(PlaybackState.Playing);
      }
      showControls();
      return;
    }
    if (hasEnded) {
      pendingReplayRef.current = true;
      hasEndedRef.current = true;
      userPausedRef.current = false;
      nativePlayerRef.current?.seekTo(0);
      nativePlayerRef.current?.play();
      setPlaybackState(PlaybackState.Playing);
      setProgress(0);
      setCurrentTime(0);
    } else if (isPlaying) {
      userPausedRef.current = true;
      nativePlayerRef.current?.pause();
      setPlaybackState(PlaybackState.Paused);
    } else {
      userPausedRef.current = false;
      nativePlayerRef.current?.play();
      setPlaybackState(PlaybackState.Playing);
    }
    showControls();
  }, [hasEnded, isPlaying, isYouTube, showControls]);

  const toggleMute = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
    const nextMuted = !isMuted;
    if (isYouTube) {
      youtubePlayerRef.current?.setMuted(nextMuted);
    } else {
      nativePlayerRef.current?.setMuted(nextMuted);
    }
    setIsMuted(nextMuted);
    showControls();
  }, [isMuted, isYouTube, showControls]);

  const handleSeek = useCallback((seekProgress: number) => {
    if (duration > 0) {
      const seekTime = seekProgress * duration;
      if (seekTime < duration - 0.5) {
        if (hasEnded) {
          pendingReplayRef.current = true;
          hasEndedRef.current = true;
        } else {
          hasEndedRef.current = false;
        }
      }
      if (isYouTube) {
        youtubePlayerRef.current?.seekTo(seekTime);
        if (hasEnded) {
          userPausedRef.current = false;
          setPlaybackState(PlaybackState.Playing);
          youtubePlayerRef.current?.play();
        }
      } else {
        nativePlayerRef.current?.seekTo(seekTime);
        if (hasEnded) {
          userPausedRef.current = false;
          setPlaybackState(PlaybackState.Playing);
          nativePlayerRef.current?.play();
        }
      }
      setCurrentTime(seekTime);
      setProgress(seekProgress);
    }
    showControls();
  }, [isYouTube, duration, hasEnded, showControls]);

  const handleSeekStart = useCallback(() => {
    setIsSeeking(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, []);

  const handleSeeking = useCallback((seekProgress: number) => {
    if (duration > 0) {
      setSeekPreviewTime(seekProgress * duration);
    }
  }, [duration]);

  const handleSeekEnd = useCallback((seekProgress: number) => {
    setIsSeeking(false);
    handleSeek(seekProgress);
  }, [handleSeek]);

  const skipForward = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (duration > 0) {
      const newTime = Math.min(currentTime + SKIP_DURATION, duration);
      if (isYouTube) {
        youtubePlayerRef.current?.seekTo(newTime);
      } else {
        nativePlayerRef.current?.seekTo(newTime);
      }
      setCurrentTime(newTime);
      setProgress(newTime / duration);
    }
    showControls();
  }, [isYouTube, currentTime, duration, showControls]);

  const skipBackward = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const newTime = Math.max(currentTime - SKIP_DURATION, 0);
    if (duration > 0 && newTime < duration - 0.5) hasEndedRef.current = false;
    if (isYouTube) {
      youtubePlayerRef.current?.seekTo(newTime);
    } else {
      nativePlayerRef.current?.seekTo(newTime);
    }
    setCurrentTime(newTime);
    if (duration > 0) {
      setProgress(newTime / duration);
    }
    showControls();
  }, [isYouTube, currentTime, duration, showControls]);

  // ============================================================================
  // SETTINGS HANDLERS
  // ============================================================================

  // Toggle settings menu
  const toggleSettings = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSettingsMenu(prev => prev === SettingsMenu.None ? SettingsMenu.Main : SettingsMenu.None);
    if (hideControlsTimer.current) {
      clearTimeout(hideControlsTimer.current);
    }
  }, []);

  // Set playback speed
  const handleSpeedChange = useCallback((speed: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
    setPlaybackSpeed(speed);
    setSettingsMenu(SettingsMenu.None);
    showControls();
  }, [showControls]);

  // ============================================================================
  // OTHER HANDLERS
  // ============================================================================

  const handleClose = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
    safePause();
    onClose();
  }, [safePause, onClose]);

  // Handle like
  const handleLike = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onLike?.();
    showControls();
  }, [onLike, showControls]);

  // Handle share
  const handleShare = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onShare?.();
    showControls();
  }, [onShare, showControls]);

  // ============================================================================
  // RENDER HELPERS
  // ============================================================================

  // Render settings menu
  const renderSettingsMenu = () => {
    if (settingsMenu === SettingsMenu.None) return null;

    return (
      <View
        style={[styles.settingsOverlay, { backgroundColor: withAlpha('#000000', 0.6) }]}
        accessibilityViewIsModal
      >
        <TouchableOpacity
          style={styles.settingsBackdrop}
          activeOpacity={1}
          onPress={() => setSettingsMenu(SettingsMenu.None)}
          accessibilityRole="button"
          accessibilityLabel="Close settings"
        />
        <View
          style={[
            styles.settingsContainer,
            {
              backgroundColor: colors.card,
              maxHeight: screenHeight * 0.6,
              paddingBottom: Math.max(SPACING['2xl'], insets.bottom + SPACING.lg),
              paddingLeft: Math.max(SPACING.lg, insets.left + SPACING.md),
              paddingRight: Math.max(SPACING.lg, insets.right + SPACING.md),
            },
          ]}
        >
          {settingsMenu === SettingsMenu.Main && (
            <>
              <Text style={[styles.settingsTitle, { color: colors.text }]} accessibilityRole="header">
                Settings
              </Text>
              <TouchableOpacity
                style={[styles.settingsItem, { borderBottomColor: colors.border }]}
                onPress={() => setSettingsMenu(SettingsMenu.Speed)}
                accessibilityRole="button"
                accessibilityLabel={`Playback speed, currently ${getSpeedLabel(playbackSpeed)}`}
              >
                <View style={styles.settingsItemLeft}>
                  <Gauge size={ICON_SIZE.md} color={colors.text} strokeWidth={2} />
                  <Text style={[styles.settingsItemText, { color: colors.text }]}>Playback Speed</Text>
                </View>
                <View style={styles.settingsItemRight}>
                  <Text style={[styles.settingsItemValue, { color: colors.textMuted }]}>
                    {getSpeedLabel(playbackSpeed)}
                  </Text>
                  <ChevronRight size={ICON_SIZE.sm} color={colors.textMuted} strokeWidth={2} />
                </View>
              </TouchableOpacity>
            </>
          )}

          {settingsMenu === SettingsMenu.Speed && (
            <>
              <TouchableOpacity
                style={styles.settingsHeader}
                onPress={() => setSettingsMenu(SettingsMenu.Main)}
                accessibilityRole="button"
                accessibilityLabel="Back to settings"
              >
                <ChevronRight
                  size={ICON_SIZE.md}
                  color={colors.text}
                  strokeWidth={2}
                  style={{ transform: [{ rotate: '180deg' }] }}
                />
                <Text style={[styles.settingsTitle, { color: colors.text }]}>Playback Speed</Text>
              </TouchableOpacity>
              <ScrollView style={{ flexShrink: 1 }} showsVerticalScrollIndicator>
                {PLAYBACK_SPEEDS.map((speed) => (
                  <TouchableOpacity
                    key={speed.value}
                    style={[styles.settingsItem, { borderBottomColor: colors.border }]}
                    onPress={() => handleSpeedChange(speed.value)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: playbackSpeed === speed.value }}
                    accessibilityLabel={speed.label}
                  >
                    <Text style={[styles.settingsItemText, { color: colors.text }]}>
                      {speed.label}
                    </Text>
                    {playbackSpeed === speed.value && (
                      <Check size={ICON_SIZE.md} color={colors.primary} strokeWidth={2} />
                    )}
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </>
          )}
        </View>
      </View>
    );
  };

  if (!videoSource) return null;

  return (
    <Modal
      visible={!!videoSource}
      animationType={reducedMotionEnabled ? 'none' : 'slide'}
      presentationStyle="fullScreen"
      supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']}
      onRequestClose={handleClose}
      statusBarTranslucent
      navigationBarTranslucent
      testID={testID}
    >
      <View style={[styles.container, { backgroundColor: '#000000' }]}>
        <View
          style={styles.videoContainer}
          importantForAccessibility={settingsMenu !== SettingsMenu.None ? 'no-hide-descendants' : 'auto'}
          accessibilityElementsHidden={settingsMenu !== SettingsMenu.None}
          {...panResponder.panHandlers}
        >
          <Pressable
            onPress={handleTap}
            style={styles.videoTouchable}
            accessibilityLabel="Video canvas. Tap to toggle playback controls"
          >
            {isYouTube && youtubeVideoId ? (
              <View
                testID="modal-youtube-container"
                style={
                  !isFullscreen &&
                  screenHeight >= screenWidth &&
                  screenHeight - insets.top - insets.bottom >= YOUTUBE_PORTRAIT_MIN_HEIGHT
                    ? {
                        position: 'absolute',
                        top: insets.top + YOUTUBE_TOP_CLEARANCE,
                        bottom: insets.bottom + YOUTUBE_BOTTOM_CLEARANCE,
                        left: insets.left,
                        right: insets.right,
                      }
                    : { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }
                }
              >
                <YouTubeFeedPlayer
                  ref={youtubePlayerRef}
                  videoId={youtubeVideoId}
                  shouldMount={Boolean(safeSource)}
                  autoplay={autoPlay && isFocused}
                  isMuted={isMuted}
                  loop={loop}
                  onReady={handleYouTubeReady}
                  onPlayingChange={handleYouTubePlayingChange}
                  onBufferingChange={handleYouTubeBufferingChange}
                  onProgress={handlePlaybackProgress}
                  onEnded={handleYouTubeEnded}
                  onError={handleYouTubeError}
                  testID="modal-youtube-player"
                />
              </View>
            ) : safeSource ? (
              <NativeVideoSurface
                ref={nativePlayerRef}
                source={safeSource}
                width={screenWidth}
                height={screenHeight}
                autoPlay={autoPlay && isFocused}
                loop={loop}
                volume={volume}
                isMuted={isMuted}
                playbackSpeed={playbackSpeed}
                onStatusChange={handleNativeStatusChange}
                onPlayingChange={handleNativePlayingChange}
                onProgress={handlePlaybackProgress}
              />
            ) : null}
          </Pressable>

          {/* Double Tap Seek Indicator - Left */}
          {doubleTapSide === 'left' && (
            <Animated.View
              style={[
                styles.doubleTapIndicator,
                styles.doubleTapLeft,
                {
                  width: screenWidth / 2,
                  borderTopRightRadius: screenWidth / 2,
                  borderBottomRightRadius: screenWidth / 2,
                  opacity: seekAnimationOpacity,
                },
              ]}
            >
              <View style={styles.doubleTapContent}>
                <SkipBack size={ICON_SIZE['2xl']} color="#fff" strokeWidth={2} />
                <Text style={styles.doubleTapText}>{seekAmount} seconds</Text>
              </View>
            </Animated.View>
          )}

          {/* Double Tap Seek Indicator - Right */}
          {doubleTapSide === 'right' && (
            <Animated.View
              style={[
                styles.doubleTapIndicator,
                styles.doubleTapRight,
                {
                  width: screenWidth / 2,
                  borderTopLeftRadius: screenWidth / 2,
                  borderBottomLeftRadius: screenWidth / 2,
                  opacity: seekAnimationOpacity,
                },
              ]}
            >
              <View style={styles.doubleTapContent}>
                <SkipForward size={ICON_SIZE['2xl']} color="#fff" strokeWidth={2} />
                <Text style={styles.doubleTapText}>{seekAmount} seconds</Text>
              </View>
            </Animated.View>
          )}

          {/* Volume Indicator */}
          {showVolumeIndicator && (
            <View style={[styles.gestureIndicator, { backgroundColor: withAlpha('#000000', 0.8) }]}>
              {volume > 0 ? (
                <Volume2 size={ICON_SIZE.xl} color="#FFFFFF" strokeWidth={2} />
              ) : (
                <VolumeX size={ICON_SIZE.xl} color="#FFFFFF" strokeWidth={2} />
              )}
              <View style={styles.gestureIndicatorBar}>
                <View
                  style={[
                    styles.gestureIndicatorFill,
                    { width: `${volume * 100}%`, backgroundColor: colors.primary },
                  ]}
                />
              </View>
              <Text style={[styles.gestureIndicatorText, { color: '#FFFFFF' }]}>
                {Math.round(volume * 100)}%
              </Text>
            </View>
          )}

          {/* Loading Indicator */}
          {(isLoading || isBuffering) && (
            <View style={styles.loadingOverlay}>
              <ActivityIndicator size="large" color="#FFFFFF" />
              <Text style={[styles.loadingText, { color: '#FFFFFF' }]}>
                {isBuffering ? 'Buffering...' : 'Loading video...'}
              </Text>
            </View>
          )}

          {/* Error State */}
          {hasError && (
            <View style={styles.errorOverlay} accessibilityRole="alert">
              <Text style={[styles.errorText, { color: '#FFFFFF' }]}>
                Failed to load video
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: SPACING.md }}>
                <TouchableOpacity
                  onPress={async () => {
                    if (isYouTube) {
                      setPlaybackState(PlaybackState.Loading);
                      youtubePlayerRef.current?.reload();
                      return;
                    }
                    if (safeSource) {
                      setPlaybackState(PlaybackState.Loading);
                      try {
                        let retryUrl = safeSource;
                        if (videoDetails?.id) {
                          const fresh = await videoApi.refreshVideoUrl(videoDetails.id);
                          if (fresh?.videoUrl) retryUrl = fresh.videoUrl;
                        }
                        await nativePlayerRef.current?.replaceSource(retryUrl);
                      } catch {
                        setPlaybackState(PlaybackState.Error);
                      }
                    }
                  }}
                  style={[styles.errorButton, { backgroundColor: colors.primary }]}
                  accessibilityLabel="Retry loading video"
                  accessibilityRole="button"
                >
                  <Text style={[styles.errorButtonText, { color: colors.primaryText }]}>
                    Retry
                  </Text>
                </TouchableOpacity>
                {youtubeVideoId && (
                  <TouchableOpacity
                    onPress={() => {
                      Linking.openURL(getYouTubeWatchUrl(youtubeVideoId)).catch(() => {});
                    }}
                    style={[styles.errorButton, { backgroundColor: withAlpha('#FFFFFF', 0.2) }]}
                    accessibilityLabel="Open video on YouTube"
                    accessibilityRole="link"
                  >
                    <Text style={[styles.errorButtonText, { color: '#FFFFFF' }]}>
                      Open on YouTube
                    </Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  onPress={handleClose}
                  style={[styles.errorButton, { backgroundColor: withAlpha('#FFFFFF', 0.2) }]}
                  accessibilityLabel="Close video player"
                  accessibilityRole="button"
                >
                  <Text style={[styles.errorButtonText, { color: '#FFFFFF' }]}>
                    Close
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Seek Preview (when dragging slider) */}
          {isSeeking && (
            <View style={[styles.seekPreview, { backgroundColor: withAlpha('#000000', 0.85) }]}>
              <Text style={[styles.seekPreviewTime, { color: '#FFFFFF' }]}>
                {formatDuration(seekPreviewTime)}
              </Text>
            </View>
          )}

          {/* Controls Overlay */}
          <Animated.View
            style={[
              styles.controlsOverlay,
              {
                opacity: controlsOpacity,
                paddingTop: insets.top + SPACING.md,
                paddingBottom: insets.bottom + SPACING.md,
                paddingLeft: Math.max(SPACING.lg, insets.left + SPACING.sm),
                paddingRight: Math.max(SPACING.lg, insets.right + SPACING.sm),
              },
            ]}
            pointerEvents={controlsVisible ? 'auto' : 'none'}
            importantForAccessibility={controlsVisible ? 'auto' : 'no-hide-descendants'}
            accessibilityElementsHidden={!controlsVisible}
          >
            <View style={styles.topBar}>
              <TouchableOpacity
                onPress={handleClose}
                style={[styles.iconButton, { backgroundColor: withAlpha('#000000', 0.55) }]}
                accessibilityLabel="Close video player"
                accessibilityRole="button"
                accessibilityHint="Returns to previous screen"
              >
                <X size={ICON_SIZE.lg} color="#FFFFFF" strokeWidth={2} />
              </TouchableOpacity>

              <View style={styles.topCenter} />

              <View style={styles.topActions}>
                <TouchableOpacity
                  onPress={toggleSettings}
                  style={[styles.iconButton, { backgroundColor: withAlpha('#000000', 0.55) }]}
                  accessibilityLabel="Settings"
                  accessibilityRole="button"
                >
                  <Settings size={ICON_SIZE.lg} color="#FFFFFF" strokeWidth={2} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleShare}
                  style={[styles.iconButton, { backgroundColor: withAlpha('#000000', 0.55) }]}
                  accessibilityLabel="Share video"
                  accessibilityRole="button"
                >
                  <Share2 size={ICON_SIZE.lg} color="#FFFFFF" strokeWidth={2} />
                </TouchableOpacity>
              </View>
            </View>

            {/* Center Controls */}
            <View style={styles.centerControls}>
              <TouchableOpacity
                onPress={skipBackward}
                style={[styles.skipButton, { backgroundColor: withAlpha('#000000', 0.55) }]}
                accessibilityLabel="Skip backward 10 seconds"
                accessibilityRole="button"
              >
                <SkipBack size={ICON_SIZE.xl} color="#FFFFFF" strokeWidth={2} />
                <Text style={[styles.skipText, { color: '#FFFFFF' }]}>10</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={togglePlayPause}
                style={[styles.playButton, { backgroundColor: withAlpha(colors.primary, 0.9) }]}
                accessibilityLabel={hasEnded ? 'Replay video' : isPlaying ? 'Pause video' : 'Play video'}
                accessibilityRole="button"
                accessibilityState={{ selected: isPlaying }}
              >
                {hasEnded ? (
                  <RotateCcw size={ICON_SIZE['3xl']} color={colors.primaryText} strokeWidth={2} />
                ) : isPlaying ? (
                  <Pause size={ICON_SIZE['3xl']} color={colors.primaryText} fill={colors.primaryText} />
                ) : (
                  <Play size={ICON_SIZE['3xl']} color={colors.primaryText} fill={colors.primaryText} />
                )}
              </TouchableOpacity>

              <TouchableOpacity
                onPress={skipForward}
                style={[styles.skipButton, { backgroundColor: withAlpha('#000000', 0.55) }]}
                accessibilityLabel="Skip forward 10 seconds"
                accessibilityRole="button"
              >
                <SkipForward size={ICON_SIZE.xl} color="#FFFFFF" strokeWidth={2} />
                <Text style={[styles.skipText, { color: '#FFFFFF' }]}>10</Text>
              </TouchableOpacity>
            </View>

            {/* Bottom Controls */}
            <View style={styles.bottomControls}>
              {/* Video Info */}
              <View style={styles.videoInfo}>
                <Text
                  style={[styles.videoTitle, { color: '#FFFFFF' }]}
                  numberOfLines={2}
                  accessibilityRole="header"
                >
                  {videoDetails?.title || 'Untitled Video'}
                </Text>
                <View style={styles.videoStats}>
                  <View style={styles.statItem}>
                    <Heart
                      size={ICON_SIZE.sm}
                      color={withAlpha('#FFFFFF', 0.8)}
                      strokeWidth={2}
                    />
                    <Text style={[styles.statText, { color: withAlpha('#FFFFFF', 0.8) }]}>
                      {formatCount(videoDetails?.likes || 0)}
                    </Text>
                  </View>
                  <View style={styles.statItem}>
                    <Eye
                      size={ICON_SIZE.sm}
                      color={withAlpha('#FFFFFF', 0.8)}
                      strokeWidth={2}
                    />
                    <Text style={[styles.statText, { color: withAlpha('#FFFFFF', 0.8) }]}>
                      {formatCount(videoDetails?.views || 0)} views
                    </Text>
                  </View>
                  {playbackSpeed !== 1 && (
                    <View style={styles.statItem}>
                      <Gauge size={ICON_SIZE.sm} color="#FFFFFF" strokeWidth={2} />
                      <Text style={[styles.statText, { color: '#FFFFFF' }]}>
                        {getSpeedLabel(playbackSpeed)}
                      </Text>
                    </View>
                  )}
                </View>
              </View>

              {/* Progress Bar */}
              <View style={styles.progressContainer}>
                <Text
                  style={[styles.timeText, { color: '#FFFFFF' }]}
                  accessibilityLabel={`Current time: ${formatDuration(currentTime)}`}
                >
                  {formatDuration(isSeeking ? seekPreviewTime : currentTime)}
                </Text>
                <View style={styles.progressWrapper}>
                  <ProgressBar
                    progress={progress}
                    onSeek={handleSeekEnd}
                    onSeekStart={handleSeekStart}
                    onSeeking={handleSeeking}
                    size="medium"
                    showThumb
                    trackColor={withAlpha('#FFFFFF', 0.3)}
                    fillColor={colors.primary}
                    bufferedColor={withAlpha('#FFFFFF', 0.5)}
                    accessibilityLabel={`Video progress: ${Math.round(progress * 100)}%`}
                  />
                </View>
                <Text
                  style={[styles.timeText, { color: '#FFFFFF' }]}
                  accessibilityLabel={`Total duration: ${formatDuration(duration)}`}
                >
                  {formatDuration(duration)}
                </Text>
              </View>

              {/* Action Bar — 2026 Enhanced */}
              <View style={styles.actionBar}>
                <TouchableOpacity
                  onPress={toggleMute}
                  style={styles.actionButton}
                  accessibilityLabel={isMuted ? 'Unmute video' : 'Mute video'}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isMuted }}
                >
                  {isMuted ? (
                    <VolumeX size={ICON_SIZE.lg} color="#FFFFFF" strokeWidth={2} />
                  ) : (
                    <Volume2 size={ICON_SIZE.lg} color="#FFFFFF" strokeWidth={2} />
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleLike}
                  style={styles.actionButton}
                  accessibilityLabel={isLiked ? 'Unlike video' : 'Like video'}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isLiked }}
                >
                  <Heart
                    size={ICON_SIZE.lg}
                    color={isLiked ? '#FF2D55' : '#FFFFFF'}
                    fill={isLiked ? '#FF2D55' : 'transparent'}
                    strokeWidth={2}
                  />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setIsFullscreen(!isFullscreen)}
                  style={styles.actionButton}
                  accessibilityLabel={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isFullscreen }}
                >
                  {isFullscreen ? (
                    <Minimize2 size={ICON_SIZE.lg} color="#FFFFFF" strokeWidth={2} />
                  ) : (
                    <Maximize2 size={ICON_SIZE.lg} color="#FFFFFF" strokeWidth={2} />
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </Animated.View>

        </View>
        {renderSettingsMenu()}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  videoContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  videoTouchable: {
    flex: 1,
    width: '100%',
  },
  doubleTapIndicator: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
  },
  doubleTapLeft: {
    left: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  doubleTapRight: {
    right: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  doubleTapContent: {
    alignItems: 'center',
    gap: SPACING.xs,
  },
  doubleTapText: {
    color: '#fff',
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  // Gesture indicators (volume/brightness)
  gestureIndicator: {
    position: 'absolute',
    top: '45%',
    alignSelf: 'center',
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
    borderRadius: RADIUS.lg,
    alignItems: 'center',
    gap: SPACING.sm,
    minWidth: 120,
  },
  gestureIndicatorBar: {
    width: 100,
    height: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
    borderRadius: RADIUS.full,
    overflow: 'hidden',
  },
  gestureIndicatorFill: {
    height: '100%',
    borderRadius: RADIUS.full,
  },
  gestureIndicatorText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  // Seek preview
  seekPreview: {
    position: 'absolute',
    top: '35%',
    alignSelf: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.base,
  },
  seekPreviewTime: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize['2xl'],
  },
  // Loading & Error states
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    gap: SPACING.md,
  },
  loadingText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
  errorOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.9)',
    gap: SPACING.lg,
    padding: SPACING.xl,
  },
  errorText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.lg,
    textAlign: 'center',
  },
  errorButton: {
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.base,
    minHeight: COMPONENT_SIZE.touchTarget,
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorButtonText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
  // Controls overlay
  controlsOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  topCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  topActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  iconButton: {
    width: COMPONENT_SIZE.touchTarget,
    height: COMPONENT_SIZE.touchTarget,
    borderRadius: RADIUS.full,
    justifyContent: 'center',
    alignItems: 'center',
  },
  centerControls: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: SPACING['2xl'],
  },
  skipButton: {
    width: 56,
    height: 56,
    borderRadius: RADIUS.full,
    justifyContent: 'center',
    alignItems: 'center',
  },
  skipText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.xs,
    marginTop: -SPACING.xs,
  },
  playButton: {
    width: 72,
    height: 72,
    borderRadius: RADIUS.full,
    justifyContent: 'center',
    alignItems: 'center',
  },
  bottomControls: {
    gap: SPACING.md,
  },
  videoInfo: {
    gap: SPACING.xs,
  },
  videoTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.xl,
    lineHeight: TYPOGRAPHY.fontSize.xl * TYPOGRAPHY.lineHeight.normal,
  },
  videoStats: {
    flexDirection: 'row',
    gap: SPACING.lg,
  },
  statItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  statText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  progressContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  progressWrapper: {
    flex: 1,
  },
  timeText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.sm,
    minWidth: 45,
    textAlign: 'center',
  },
  actionBar: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: SPACING.lg,
  },
  actionButton: {
    width: COMPONENT_SIZE.touchTarget,
    height: COMPONENT_SIZE.touchTarget,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // Settings menu
  settingsOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
  },
  settingsBackdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  settingsContainer: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING['2xl'],
    paddingHorizontal: SPACING.lg,
  },
  settingsTitle: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.lg,
    marginBottom: SPACING.md,
    textAlign: 'center',
  },
  settingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
    minHeight: COMPONENT_SIZE.touchTarget,
  },
  settingsItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: SPACING.md,
    minHeight: COMPONENT_SIZE.touchTarget,
    borderBottomWidth: 1,
  },
  settingsItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  settingsItemRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  settingsItemText: {
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.base,
  },
  settingsItemValue: {
    fontFamily: TYPOGRAPHY.fontFamily.regular,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  // 2026: Settings toggle switches
  settingsToggle: {
    width: 44,
    height: 24,
    borderRadius: 12,
    backgroundColor: withAlpha('#FFFFFF', 0.15),
    padding: 2,
    justifyContent: 'center',
  },
  settingsToggleKnob: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  settingsToggleKnobActive: {
    alignSelf: 'flex-end',
  },
});

export const VideoPlayer = memo(VideoPlayerComponent);
export default VideoPlayer;
