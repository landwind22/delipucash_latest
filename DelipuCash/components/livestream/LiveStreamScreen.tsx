import React, { memo, useRef, useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  Animated,
  KeyboardAvoidingView,
  Platform,
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStatusBar } from '@/hooks/useStatusBar';
import { Clock, Crown } from 'lucide-react-native';
import * as ScreenOrientation from 'expo-screen-orientation';
import { router, Href } from 'expo-router';
import { CameraView } from 'expo-camera';
import { useTheme, SPACING, TYPOGRAPHY, RADIUS, withAlpha } from '@/utils/theme';
import { announce, useReducedMotion, useScreenReader } from '@/utils/accessibility';
import { FONT_SCALE } from '@/hooks/useResponsiveLayout';
import { useCamera } from '@/hooks/useCamera';
import {
  MAX_UPLOAD_SIZE_FREE,
  MAX_UPLOAD_SIZE_PREMIUM,
  MAX_RECORDING_DURATION,
  MAX_RECORDING_DURATION_PREMIUM,
  MAX_LIVESTREAM_DURATION,
  MAX_LIVESTREAM_DURATION_PREMIUM,
  formatDuration,
} from '@/utils/video-utils';
import { useVideoPremiumAccess } from '@/services/purchasesHooks';
import { useVideoStore, useVideoRecordingProgress, useVideoLivestreamStatus } from '@/store/VideoStore';
import { useStartLivestream, useEndLivestream } from '@/services/hooks';
import { useAuthStore } from '@/utils/auth/store';
import { useUploadVideoToR2, useUploadMediaToR2 } from '@/services/r2UploadHooks';
import { getFinalizePayload, isPermanentUploadError } from '@/services/r2UploadService';

import { CameraControls } from './CameraControls';
import { BottomControls } from './BottomControls';
import { RecordingTimer } from './RecordingTimer';
import { RecordingProgressBar } from './RecordingProgressBar';
import { PermissionPrompt } from './PermissionPrompt';
import { GradientOverlay } from './GradientOverlay';
import { PreLiveLobby } from './PreLiveLobby';
import { StreamHealthBadge } from './StreamHealthBadge';
import { LiveChat } from './LiveChat';
import { PostCaptureDraft } from './PostCaptureDraft';

export interface LiveStreamScreenProps {
  visible?: boolean;
  mode?: 'live' | 'record';
  onClose?: () => void;
  onVideoUploaded?: (videoData: RecordedVideo) => void;
  maxDuration?: number;
  asModal?: boolean;
  onUpgradeRequired?: () => void;
}

export interface RecordedVideo {
  id: string;
  uri: string;
  duration: number;
  thumbnailUri?: string;
  title?: string;
}

export const LiveStreamScreen = memo<LiveStreamScreenProps>(({
  visible = true,
  mode = 'record',
  onClose,
  onVideoUploaded,
  maxDuration: propMaxDuration,
  asModal = false,
  onUpgradeRequired,
}) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const screenReaderEnabled = useScreenReader();
  const { hasVideoPremium, maxRecordingDuration, maxLivestreamDuration } = useVideoPremiumAccess();
  const userId = useAuthStore(state => state.auth?.user?.id) ?? null;

  const storeRecordingProgress = useVideoRecordingProgress();
  const storeLivestreamStatus = useVideoLivestreamStatus();

  const storeActions = useVideoStore.getState;
  const storeStartRecording = useCallback(() => storeActions().startRecording(), [storeActions]);
  const storeStopRecording = useCallback(() => storeActions().stopRecording(), [storeActions]);
  const updateRecordingDuration = useCallback((d: number) => storeActions().updateRecordingDuration(d), [storeActions]);
  const storeStartLivestream = useCallback((sid?: string, sk?: string) => storeActions().startLivestream(sid, sk), [storeActions]);
  const storeSetLivestreamLive = useCallback(() => storeActions().setLivestreamLive(), [storeActions]);
  const storeSetLivestreamEnding = useCallback(() => storeActions().setLivestreamEnding(), [storeActions]);
  const storeEndLivestream = useCallback(() => storeActions().endLivestream(), [storeActions]);

  const isRecording = storeRecordingProgress.isRecording;

  const startLivestreamMutation = useStartLivestream();
  const endLivestreamMutation = useEndLivestream();
  const endLivestreamMutateAsyncRef = useRef(endLivestreamMutation.mutateAsync);

  useEffect(() => {
    endLivestreamMutateAsyncRef.current = endLivestreamMutation.mutateAsync;
  }, [endLivestreamMutation.mutateAsync]);

  const uploadVideoHook = useUploadVideoToR2();
  const uploadMediaHook = useUploadMediaToR2();

  useEffect(() => {
    useVideoStore.getState().setPremiumStatus({
      hasVideoPremium,
      maxUploadSize: hasVideoPremium ? MAX_UPLOAD_SIZE_PREMIUM : MAX_UPLOAD_SIZE_FREE,
      maxRecordingDuration: hasVideoPremium ? MAX_RECORDING_DURATION_PREMIUM : MAX_RECORDING_DURATION,
      maxLivestreamDuration: hasVideoPremium ? MAX_LIVESTREAM_DURATION_PREMIUM : MAX_LIVESTREAM_DURATION,
    });
  }, [hasVideoPremium]);

  const effectiveMaxDuration =
    propMaxDuration ?? (mode === 'live' ? maxLivestreamDuration : maxRecordingDuration);

  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const recordingTitleRef = useRef<string>('');
  const isStartingRef = useRef(false);
  const isStoppingRef = useRef(false);
  const isMountedRef = useRef(true);
  const cancelledStartRef = useRef(false);
  const recordingTimeRef = useRef(0);
  const stopRecordingRef = useRef<(() => void) | null>(null);
  const fadeAnim = useRef(new Animated.Value(1)).current;

  const isUploading = uploadVideoHook.isUploading || uploadMediaHook.isUploading;
  const isProcessing = uploadVideoHook.isProcessing || uploadMediaHook.isProcessing;
  const uploadProgress = uploadMediaHook.isUploading ? uploadMediaHook.progress : uploadVideoHook.progress;

  const [recordingTime, setRecordingTime] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const [showLimitWarning, setShowLimitWarning] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [showLobby, setShowLobby] = useState(mode === 'live');
  const [draftState, setDraftState] = useState<{ videoUri: string; duration: number } | null>(null);

  useEffect(() => {
    if (visible) {
      setShowLobby(mode === 'live');
    }
  }, [mode, visible]);

  const saveToMediaLibraryRef = useRef<((uri: string) => Promise<string | null>) | null>(null);

  const endServerSessionBestEffort = useCallback((durationSeconds: number) => {
    const activeSessionId = sessionIdRef.current;
    if (!activeSessionId) return;
    sessionIdRef.current = null;
    endLivestreamMutateAsyncRef
      .current({ sessionId: activeSessionId, duration: durationSeconds })
      .catch(() => {});
  }, []);

  const handleCameraError = useCallback((error: string) => {
    Alert.alert('Camera Error', error);
  }, []);

  const handleUnexpectedRecordingEnd = useCallback(async (uri: string | null) => {
    if (useVideoStore.getState().currentRecording?.status !== 'recording' && !sessionIdRef.current) {
      return;
    }
    const finalDuration = recordingTimeRef.current;
    storeStopRecording();
    if (mode === 'live') {
      storeEndLivestream();
    }
    endServerSessionBestEffort(finalDuration);
    setIsConnecting(false);
    isStartingRef.current = false;

    if (uri) {
      await saveToMediaLibraryRef.current?.(uri);
      if (isMountedRef.current) {
        setDraftState({ videoUri: uri, duration: finalDuration });
      }
    }
  }, [mode, storeStopRecording, storeEndLivestream, endServerSessionBestEffort]);

  const handleRecordingError = useCallback((message: string) => {
    storeStopRecording();
    if (mode === 'live') {
      storeEndLivestream();
    }
    endServerSessionBestEffort(recordingTimeRef.current);
    setIsConnecting(false);
    isStartingRef.current = false;
    Alert.alert('Recording Error', message);
  }, [mode, storeStopRecording, storeEndLivestream, endServerSessionBestEffort]);

  const {
    hasPermission,
    hasAllPermissions,
    hasMicrophonePermission,
    hasMediaLibraryPermission,
    isRequestingPermission,
    cameraCanAskAgain,
    microphoneCanAskAgain,
    mediaLibraryCanAskAgain,
    hasPermanentlyDenied,
    requestPermissions,
    openSettings,
    setCameraRef,
    facing,
    torchEnabled,
    toggleFacing,
    toggleTorch,
    zoom,
    setZoom,
    isReady,
    markReady,
    startRecording: cameraStartRecording,
    stopRecording: cameraStopRecording,
    saveToMediaLibrary,
  } = useCamera({
    autoRequest: false,
    initialFacing: 'back',
    onError: handleCameraError,
    onRecordingEnded: handleUnexpectedRecordingEnd,
    onRecordingError: handleRecordingError,
  });

  useEffect(() => {
    saveToMediaLibraryRef.current = saveToMediaLibrary;
  }, [saveToMediaLibrary]);

  useStatusBar({
    style: 'light',
    enabled: Boolean(visible && hasPermission && hasAllPermissions && !draftState),
  });

  const isFrontCamera = facing === 'front';
  const isTorchOn = torchEnabled;
  const zoomLevel = zoom;

  const navigateToUpgrade = useCallback(() => {
    onUpgradeRequired?.();
    onClose?.();
    router.push('/video-subscription' as Href);
  }, [onUpgradeRequired, onClose]);

  const handleUpgrade = useCallback(() => {
    if (isRecording || isConnecting || isStoppingRef.current) {
      Alert.alert(
        'Upgrade to Video Premium',
        'Leave this recording to open Video Premium? Your current recording will stop and be discarded.',
        [
          { text: 'Keep Recording', style: 'cancel' },
          {
            text: 'Leave & Upgrade',
            style: 'destructive',
            onPress: async () => {
              cancelledStartRef.current = true;
              setIsConnecting(false);
              isStartingRef.current = false;
              recordingTitleRef.current = '';
              await cameraStopRecording();
              endServerSessionBestEffort(recordingTimeRef.current);
              storeStopRecording();
              storeEndLivestream();
              navigateToUpgrade();
            },
          },
        ],
      );
      return;
    }
    navigateToUpgrade();
  }, [
    isRecording,
    isConnecting,
    cameraStopRecording,
    endServerSessionBestEffort,
    storeStopRecording,
    storeEndLivestream,
    navigateToUpgrade,
  ]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cancelledStartRef.current = true;
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      fadeAnim.stopAnimation();
      endServerSessionBestEffort(recordingTimeRef.current);
      storeStopRecording();
      storeEndLivestream();
    };
  }, [fadeAnim, endServerSessionBestEffort, storeStopRecording, storeEndLivestream]);

  useEffect(() => {
    if (!visible || Platform.OS === 'web') return;

    let active = true;
    let previousLock: ScreenOrientation.OrientationLock | null = null;

    (async () => {
      try {
        const currentLock = await ScreenOrientation.getOrientationLockAsync();
        if (active && currentLock !== ScreenOrientation.OrientationLock.UNKNOWN) {
          previousLock = currentLock;
        }
      } catch {
        previousLock = null;
      }
      if (active) {
        ScreenOrientation.unlockAsync().catch(() => {});
      }
    })();

    return () => {
      active = false;
      ScreenOrientation.lockAsync(previousLock ?? ScreenOrientation.OrientationLock.DEFAULT).catch(() => {});
    };
  }, [visible]);

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;

    if (!isRecording) {
      setShowControls(true);
      fadeAnim.setValue(1);
      return;
    }

    if (showControls && !showLobby && !screenReaderEnabled) {
      timeout = setTimeout(() => {
        if (reduceMotion) {
          fadeAnim.setValue(0);
          setShowControls(false);
        } else {
          Animated.timing(fadeAnim, {
            toValue: 0,
            duration: 500,
            useNativeDriver: true,
          }).start(({ finished }) => {
            if (finished && isMountedRef.current) {
              setShowControls(false);
            }
          });
        }
      }, 5000);
    }

    return () => {
      if (timeout) clearTimeout(timeout);
      fadeAnim.stopAnimation();
    };
  }, [showControls, isRecording, showLobby, screenReaderEnabled, reduceMotion, fadeAnim]);

  useEffect(() => {
    if (showLimitWarning && !hasVideoPremium) {
      const remaining = Math.max(0, effectiveMaxDuration - recordingTimeRef.current);
      announce(
        `${mode === 'live' ? 'Livestream' : 'Recording'} ends in ${formatDuration(remaining)}.`,
      );
    }
  }, [showLimitWarning, hasVideoPremium, effectiveMaxDuration, mode]);

  useEffect(() => {
    if (isRecording) {
      recordingTimeRef.current = 0;
      setRecordingTime(0);
      setShowLimitWarning(false);
      recordingTimerRef.current = setInterval(() => {
        recordingTimeRef.current += 1;
        const newTime = recordingTimeRef.current;

        setRecordingTime(newTime);
        updateRecordingDuration(newTime);

        if (!hasVideoPremium && newTime === effectiveMaxDuration - 30) {
          setShowLimitWarning(true);
        }

        if (newTime >= effectiveMaxDuration) {
          stopRecordingRef.current?.();

          if (!hasVideoPremium) {
            const isLiveMode = mode === 'live';
            const freeLimit = isLiveMode ? MAX_LIVESTREAM_DURATION : MAX_RECORDING_DURATION;
            const premiumLimit = isLiveMode
              ? MAX_LIVESTREAM_DURATION_PREMIUM
              : MAX_RECORDING_DURATION_PREMIUM;
            Alert.alert(
              isLiveMode ? 'Livestream Limit Reached' : 'Recording Limit Reached',
              `Free users can ${isLiveMode ? 'livestream' : 'record'} up to ${formatDuration(freeLimit)}. Upgrade to Video Premium for up to ${formatDuration(premiumLimit)}.`,
              [
                { text: 'Later', style: 'cancel' },
                { text: 'Upgrade Now', onPress: handleUpgrade },
              ],
            );
          }
        }
      }, 1000);
    } else {
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      setShowLimitWarning(false);
    }

    return () => {
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
    };
  }, [isRecording, effectiveMaxDuration, hasVideoPremium, mode, handleUpgrade, updateRecordingDuration]);

  const toggleCamera = useCallback(() => {
    toggleFacing();
  }, [toggleFacing]);

  const handleTorchToggle = useCallback(() => {
    toggleTorch();
  }, [toggleTorch]);

  const handleZoomIn = useCallback(() => {
    setZoom(Math.min(zoom + 0.1, 0.8));
  }, [zoom, setZoom]);

  const handleZoomOut = useCallback(() => {
    setZoom(Math.max(zoom - 0.1, 0));
  }, [zoom, setZoom]);

  const handleClose = useCallback(() => {
    if (isRecording || isConnecting) {
      Alert.alert(
        isConnecting ? 'Cancel Connecting?' : 'Stop Recording?',
        isConnecting
          ? 'Stop connecting and exit?'
          : 'Are you sure you want to stop and discard the current recording?',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: isConnecting ? 'Exit' : 'Stop & Exit',
            style: 'destructive',
            onPress: async () => {
              if (
                useVideoStore.getState().currentRecording?.status !== 'recording' &&
                !isStartingRef.current &&
                !isConnecting
              ) {
                return;
              }
              cancelledStartRef.current = true;
              setIsConnecting(false);
              isStartingRef.current = false;
              recordingTitleRef.current = '';

              await cameraStopRecording();
              endServerSessionBestEffort(recordingTimeRef.current);

              storeStopRecording();
              storeEndLivestream();
              onClose?.();
            },
          },
        ],
      );
    } else {
      recordingTitleRef.current = '';
      onClose?.();
    }
  }, [isRecording, isConnecting, onClose, cameraStopRecording, endServerSessionBestEffort, storeStopRecording, storeEndLivestream]);

  const toggleControls = useCallback(() => {
    if (!showControls) {
      setShowControls(true);
      if (reduceMotion) {
        fadeAnim.setValue(1);
      } else {
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 300,
          useNativeDriver: true,
        }).start();
      }
    }
  }, [showControls, reduceMotion, fadeAnim]);

  const startRecording = useCallback(async () => {
    if (isRecording || isStartingRef.current) return;
    isStartingRef.current = true;
    cancelledStartRef.current = false;

    if (!userId) {
      Alert.alert('Sign In Required', 'Please sign in to start recording.');
      isStartingRef.current = false;
      return;
    }

    if (!hasAllPermissions) {
      Alert.alert(
        'Permissions Required',
        'Camera and microphone permissions are required to record videos.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Grant Permissions', onPress: requestPermissions },
        ],
      );
      isStartingRef.current = false;
      return;
    }

    if (!isReady) {
      Alert.alert('Camera Initializing', 'Please wait a moment for the camera to start.');
      isStartingRef.current = false;
      return;
    }

    const sessionTitle =
      recordingTitleRef.current || (mode === 'live' ? 'Live Stream' : 'Recording');

    if (mode === 'live') {
      setIsConnecting(true);
      try {
        const response = await startLivestreamMutation.mutateAsync({
          title: sessionTitle,
          type: 'livestream',
        });

        if (!isMountedRef.current || cancelledStartRef.current) {
          endLivestreamMutateAsyncRef
            .current({ sessionId: response.sessionId, duration: 0 })
            .catch(() => {});
          if (isMountedRef.current) {
            setIsConnecting(false);
          }
          isStartingRef.current = false;
          return;
        }

        sessionIdRef.current = response.sessionId;
        storeStartLivestream(response.sessionId, response.streamKey);
      } catch (error) {
        if (!isMountedRef.current || cancelledStartRef.current) {
          isStartingRef.current = false;
          return;
        }
        setIsConnecting(false);
        isStartingRef.current = false;
        const message = error instanceof Error ? error.message : 'Failed to start livestream';
        Alert.alert('Connection Error', message, [
          { text: 'Try Again', onPress: startRecording },
          { text: 'Cancel', style: 'cancel' },
        ]);
        return;
      }
    }

    try {
      await cameraStartRecording({ maxDuration: effectiveMaxDuration });
    } catch {
      if (sessionIdRef.current) {
        endServerSessionBestEffort(0);
        storeEndLivestream();
      }
      storeStopRecording();
      if (isMountedRef.current) {
        setIsConnecting(false);
        Alert.alert('Recording Error', 'Failed to start recording. Please try again.');
      }
      isStartingRef.current = false;
      return;
    }

    if (!isMountedRef.current || cancelledStartRef.current) {
      await cameraStopRecording();
      endServerSessionBestEffort(0);
      storeEndLivestream();
      storeStopRecording();
      isStartingRef.current = false;
      return;
    }

    storeStartRecording();
    if (mode === 'live') {
      storeSetLivestreamLive();
    }
    setIsConnecting(false);
    setShowControls(true);
    isStartingRef.current = false;

    if (reduceMotion) {
      fadeAnim.setValue(1);
    } else {
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 300,
        useNativeDriver: true,
      }).start();
    }
  }, [
    isRecording,
    userId,
    mode,
    effectiveMaxDuration,
    reduceMotion,
    fadeAnim,
    storeStartRecording,
    storeStopRecording,
    startLivestreamMutation,
    storeStartLivestream,
    storeSetLivestreamLive,
    storeEndLivestream,
    endServerSessionBestEffort,
    hasAllPermissions,
    requestPermissions,
    cameraStartRecording,
    cameraStopRecording,
    isReady,
  ]);

  const stopRecording = useCallback(async () => {
    if (isStoppingRef.current) return;
    isStoppingRef.current = true;
    const finalDuration = recordingTimeRef.current;

    try {
      if (mode === 'live') {
        storeSetLivestreamEnding();
      }

      const videoUri = await cameraStopRecording();

      storeStopRecording();
      endServerSessionBestEffort(finalDuration);
      if (mode === 'live') {
        storeEndLivestream();
      }

      if (videoUri) {
        await saveToMediaLibrary(videoUri);
        if (isMountedRef.current) {
          setDraftState({ videoUri, duration: finalDuration });
        }
      } else if (isMountedRef.current) {
        Alert.alert('Recording Error', 'No video was recorded.');
      }
    } finally {
      isStoppingRef.current = false;
    }
  }, [
    mode,
    storeStopRecording,
    storeSetLivestreamEnding,
    storeEndLivestream,
    endServerSessionBestEffort,
    cameraStopRecording,
    saveToMediaLibrary,
  ]);

  useEffect(() => {
    stopRecordingRef.current = stopRecording;
  }, [stopRecording]);

  const handleGoLiveFromLobby = useCallback((title: string) => {
    recordingTitleRef.current = title;
    setShowLobby(false);
    void startRecording();
  }, [startRecording]);

  const handlePublish = useCallback(async (metadata: { title: string; description: string; thumbnailUri?: string }) => {
    if (!draftState || !userId || isUploading || isProcessing) return;

    const { videoUri, duration } = draftState;

    try {
      const result = metadata.thumbnailUri
        ? await uploadMediaHook.mutateAsync({
            videoUri,
            userId,
            title: metadata.title,
            description: metadata.description,
            duration,
            thumbnailUri: metadata.thumbnailUri,
          })
        : await uploadVideoHook.mutateAsync({
            videoUri,
            userId,
            title: metadata.title,
            description: metadata.description,
            duration,
          });

      recordingTitleRef.current = '';
      setDraftState(null);
      onVideoUploaded?.({
        id: result.data?.id || `video_${Date.now()}`,
        uri: videoUri,
        duration,
        title: metadata.title,
      });
      Alert.alert(
        'Video Published',
        'Your video is live!',
        [{ text: 'OK', onPress: onClose }],
        { cancelable: false },
      );
    } catch (err) {
      const error = err instanceof Error ? err : new Error('Upload failed');
      const msg = error.message.toLowerCase();
      const finalizePayload = getFinalizePayload(err);

      const errStatus = (err as { status?: number } | null)?.status;
      const nonRetryable = [
        'validation', 'not signed in', 'user_not_found', 'user not found',
        'file too large', 'invalid file', 'file not found in storage',
      ];
      if (
        !finalizePayload &&
        (isPermanentUploadError(err) || errStatus === 401 || nonRetryable.some(p => msg.includes(p)))
      ) {
        Alert.alert('Upload Failed', error.message);
        return;
      }

      setDraftState(null);
      useVideoStore.getState().enqueuePendingUpload({
        videoUri,
        thumbnailUri: metadata.thumbnailUri,
        title: metadata.title,
        description: metadata.description,
        duration,
        userId,
        finalizePayload,
      });
      Alert.alert('Upload Queued', 'Upload will retry when connection improves.');
      onClose?.();
    }
  }, [draftState, userId, isUploading, isProcessing, uploadMediaHook, uploadVideoHook, onVideoUploaded, onClose]);

  const handleDiscard = useCallback(() => {
    recordingTitleRef.current = '';
    setDraftState(null);
    onClose?.();
  }, [onClose]);

  const handleRecordPress = useCallback(() => {
    if (isRecording) {
      void stopRecording();
    } else {
      void startRecording();
    }
  }, [isRecording, startRecording, stopRecording]);

  let content: React.ReactNode;

  const permissionStatuses = {
    camera: { granted: hasPermission, canAskAgain: cameraCanAskAgain },
    microphone: { granted: hasMicrophonePermission, canAskAgain: microphoneCanAskAgain },
    mediaLibrary: { granted: hasMediaLibraryPermission, canAskAgain: mediaLibraryCanAskAgain },
  };

  if (hasPermission === null) {
    content = (
      <PermissionPrompt
        type="request"
        onRequestPermissions={requestPermissions}
        onClose={onClose}
        isRequesting={isRequestingPermission}
        title="Enable Camera Access"
        description="To record videos and go live, we need access to your camera and microphone. Gallery backup is optional."
      />
    );
  } else if (hasPermission === false || !hasAllPermissions) {
    const missingPermissions: string[] = [];
    if (!hasPermission) missingPermissions.push('Camera');
    if (!hasMicrophonePermission) missingPermissions.push('Microphone');

    const description = hasPermanentlyDenied
      ? `Some permissions were permanently denied. Please open your device settings to grant: ${missingPermissions.join(', ')}.`
      : missingPermissions.length > 0
        ? `The following permissions are required: ${missingPermissions.join(', ')}. Please grant access to continue.`
        : 'Please grant camera and microphone access to record videos.';

    content = (
      <PermissionPrompt
        type="request"
        onRequestPermissions={requestPermissions}
        onOpenSettings={openSettings}
        onClose={onClose}
        isRequesting={isRequestingPermission}
        permissionStatuses={permissionStatuses}
        hasPermanentlyDenied={hasPermanentlyDenied}
        title="Permissions Required"
        description={description}
      />
    );
  } else if (draftState) {
    content = (
      <PostCaptureDraft
        videoUri={draftState.videoUri}
        duration={draftState.duration}
        onPublish={handlePublish}
        onDiscard={handleDiscard}
        isUploading={isUploading}
        uploadProgress={uploadProgress}
        isProcessing={isProcessing}
      />
    );
  } else {
    const liveBadgeStatus = isConnecting ? 'connecting' : storeLivestreamStatus.status;

    content = (
      <View style={styles.safeArea}>
        <TouchableOpacity
          activeOpacity={1}
          accessible={false}
          style={styles.cameraContainer}
          onPress={toggleControls}
        >
          <View style={styles.cameraWrapper}>
            <CameraView
              ref={setCameraRef}
              style={StyleSheet.absoluteFill}
              facing={facing}
              enableTorch={torchEnabled}
              zoom={zoom}
              onCameraReady={markReady}
              mode="video"
            />

            {!isReady && (
              <View style={styles.cameraLoadingOverlay}>
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={FONT_SCALE.body}
                  style={styles.cameraLoadingText}
                >
                  Initializing camera...
                </Text>
              </View>
            )}

            {showLobby && !isRecording && (
              <PreLiveLobby
                onGoLive={handleGoLiveFromLobby}
                onCancel={handleClose}
                maxDuration={effectiveMaxDuration}
                hasVideoPremium={hasVideoPremium}
                isCameraReady={isReady}
              />
            )}

            {mode === 'live' && (isConnecting || storeLivestreamStatus.isActive) && (
              <View style={[styles.healthBadgeContainer, { top: insets.top + 104, left: Math.max(SPACING.lg, insets.left) }]}>
                <StreamHealthBadge status={liveBadgeStatus} uploadHealth="good" />
              </View>
            )}

            <RecordingProgressBar
              isRecording={isRecording}
              maxDuration={effectiveMaxDuration * 1000}
              currentTime={recordingTime}
            />

            {showLimitWarning && !hasVideoPremium && (
              <View
                accessibilityRole="alert"
                style={[
                  styles.limitWarningBanner,
                  {
                    top: insets.top + 140,
                    left: Math.max(SPACING.lg, insets.left),
                    right: Math.max(SPACING.lg, insets.right),
                    backgroundColor: withAlpha(colors.warning, 0.96),
                  },
                ]}
              >
                <View style={styles.limitWarningContent}>
                  <Clock size={16} color={colors.onWarning} strokeWidth={2} />
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={FONT_SCALE.label}
                    style={[styles.limitWarningText, { color: colors.onWarning }]}
                  >
                    {mode === 'live' ? 'Livestream' : 'Recording'} ends in{' '}
                    {formatDuration(Math.max(0, effectiveMaxDuration - recordingTime))}
                  </Text>
                </View>
                <TouchableOpacity
                  style={[styles.upgradeBannerButton, { backgroundColor: colors.card }]}
                  onPress={handleUpgrade}
                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                  accessibilityRole="button"
                  accessibilityLabel="Upgrade to extend recording time"
                >
                  <Crown size={14} color={colors.warning} strokeWidth={2} />
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={FONT_SCALE.label}
                    style={[styles.upgradeBannerText, { color: colors.warning }]}
                  >
                    Extend
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            <GradientOverlay position="top" />
            <GradientOverlay position="bottom" height={200} />

            <CameraControls
              isFrontCamera={isFrontCamera}
              onToggleCamera={toggleCamera}
              isTorchOn={isTorchOn}
              onToggleTorch={handleTorchToggle}
              zoomLevel={zoomLevel}
              onZoomIn={handleZoomIn}
              onZoomOut={handleZoomOut}
              onClose={handleClose}
              fadeAnim={fadeAnim}
              visible={showControls}
              isRecording={isRecording}
              isConnecting={isConnecting}
            />

            <RecordingTimer
              currentTime={recordingTime}
              maxDuration={effectiveMaxDuration}
              isRecording={isRecording}
            />

            {mode === 'live' && isRecording && storeLivestreamStatus.sessionId && (
              <KeyboardAvoidingView
                behavior="padding"
                pointerEvents="box-none"
                style={StyleSheet.absoluteFill}
              >
                <LiveChat
                  sessionId={storeLivestreamStatus.sessionId}
                  inputEnabled
                />
              </KeyboardAvoidingView>
            )}

            <BottomControls
              isRecording={isRecording}
              isUploading={isUploading}
              isConnecting={isConnecting}
              mode={mode}
              onRecordPress={handleRecordPress}
              fadeAnim={fadeAnim}
              visible={showControls}
              uploadProgress={uploadProgress}
              maxDuration={effectiveMaxDuration}
              hasVideoPremium={hasVideoPremium}
            />
          </View>
        </TouchableOpacity>
      </View>
    );
  }

  if (asModal) {
    return (
      <Modal
        visible={visible}
        animationType={reduceMotion ? 'none' : 'slide'}
        presentationStyle="fullScreen"
        onRequestClose={handleClose}
        statusBarTranslucent
        navigationBarTranslucent
      >
        {content}
      </Modal>
    );
  }

  return visible ? content : null;
});

LiveStreamScreen.displayName = 'LiveStreamScreen';

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#000000',
  },
  cameraContainer: {
    flex: 1,
  },
  cameraWrapper: {
    flex: 1,
    backgroundColor: '#000000',
  },
  cameraLoadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.8)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 50,
  },
  cameraLoadingText: {
    color: '#FFFFFF',
    fontFamily: TYPOGRAPHY.fontFamily.medium,
    fontSize: TYPOGRAPHY.fontSize.md,
  },
  limitWarningBanner: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    zIndex: 100,
  },
  limitWarningContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  limitWarningText: {
    flex: 1,
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.sm,
  },
  upgradeBannerButton: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.xs,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    gap: 4,
  },
  upgradeBannerText: {
    fontFamily: TYPOGRAPHY.fontFamily.bold,
    fontSize: TYPOGRAPHY.fontSize.xs,
  },
  healthBadgeContainer: {
    position: 'absolute',
    zIndex: 90,
  },
});

export default LiveStreamScreen;
