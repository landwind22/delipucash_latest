import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, AppState, AppStateStatus, Linking } from 'react-native';
import { Camera, CameraView, CameraType, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import * as MediaLibrary from 'expo-media-library';

export interface CameraState {
  hasPermission: boolean | null;
  hasMicrophonePermission: boolean | null;
  hasMediaLibraryPermission: boolean | null;
  hasAllPermissions: boolean;
  cameraCanAskAgain: boolean;
  microphoneCanAskAgain: boolean;
  mediaLibraryCanAskAgain: boolean;
  hasPermanentlyDenied: boolean;
  isReady: boolean;
  facing: CameraType;
  torchEnabled: boolean;
  zoom: number;
  error: string | null;
  isRequestingPermission: boolean;
  isRecording: boolean;
  recordingUri: string | null;
}

export interface UseCameraOptions {
  autoRequest?: boolean;
  initialFacing?: CameraType;
  onPermissionChange?: (granted: boolean) => void;
  onReady?: () => void;
  onError?: (error: string) => void;
  onRecordingEnded?: (uri: string | null) => void;
  onRecordingError?: (error: string) => void;
}

export interface UseCameraReturn extends CameraState {
  requestPermissions: () => Promise<boolean>;
  toggleFacing: () => void;
  setFacing: (facing: CameraType) => void;
  toggleTorch: () => void;
  setTorchEnabled: (enabled: boolean) => void;
  setZoom: (zoom: number) => void;
  cameraRef: React.RefObject<CameraView | null>;
  setCameraRef: (instance: CameraView | null) => void;
  markReady: () => void;
  startRecording: (options?: { maxDuration?: number }) => Promise<void>;
  stopRecording: () => Promise<string | null>;
  saveToMediaLibrary: (uri: string) => Promise<string | null>;
  openSettings: () => void;
  reset: () => void;
}

const STOP_TIMEOUT_MS = 8_000;

export function useCamera(options: UseCameraOptions = {}): UseCameraReturn {
  const autoRequest = options.autoRequest ?? false;
  const initialFacing = options.initialFacing ?? ('back' as CameraType);

  const callbacksRef = useRef({
    onPermissionChange: options.onPermissionChange,
    onReady: options.onReady,
    onError: options.onError,
    onRecordingEnded: options.onRecordingEnded,
    onRecordingError: options.onRecordingError,
  });

  useEffect(() => {
    callbacksRef.current = {
      onPermissionChange: options.onPermissionChange,
      onReady: options.onReady,
      onError: options.onError,
      onRecordingEnded: options.onRecordingEnded,
      onRecordingError: options.onRecordingError,
    };
  }, [
    options.onPermissionChange,
    options.onReady,
    options.onError,
    options.onRecordingEnded,
    options.onRecordingError,
  ]);

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [microphonePermission, requestMicrophonePermission] = useMicrophonePermissions();
  const [mediaLibraryPermission, requestMediaLibraryPermission] = MediaLibrary.usePermissions({
    writeOnly: true,
  });

  const cameraRef = useRef<CameraView | null>(null);
  const isMountedRef = useRef(true);
  const isRequestingRef = useRef(false);
  const isRecordingRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const recordingUriRef = useRef<string | null>(null);
  const recordingPromiseRef = useRef<Promise<string | null> | null>(null);
  const stopPromiseRef = useRef<Promise<string | null> | null>(null);
  const hasAllPermissionsRef = useRef(false);

  const stopCameraHardwareSafely = useCallback(() => {
    if (isRecordingRef.current && cameraRef.current) {
      try {
        cameraRef.current.stopRecording();
      } catch {
        // Ignore native camera teardown errors.
      }
    }
  }, []);

  const [state, setState] = useState<CameraState>(() => ({
    hasPermission: null,
    hasMicrophonePermission: null,
    hasMediaLibraryPermission: null,
    hasAllPermissions: false,
    cameraCanAskAgain: true,
    microphoneCanAskAgain: true,
    mediaLibraryCanAskAgain: true,
    hasPermanentlyDenied: false,
    isReady: false,
    facing: initialFacing,
    torchEnabled: false,
    zoom: 0,
    error: null,
    isRequestingPermission: false,
    isRecording: false,
    recordingUri: null,
  }));

  const setCameraRef = useCallback((instance: CameraView | null) => {
    if (!instance) {
      stopRequestedRef.current = true;
      stopCameraHardwareSafely();
    }
    cameraRef.current = instance;
  }, [stopCameraHardwareSafely]);

  const prevPermissionsRef = useRef<{
    camera: boolean | null;
    mic: boolean | null;
    media: boolean | null;
    cameraCanAskAgain: boolean;
    microphoneCanAskAgain: boolean;
    mediaLibraryCanAskAgain: boolean;
  }>({
    camera: null,
    mic: null,
    media: null,
    cameraCanAskAgain: true,
    microphoneCanAskAgain: true,
    mediaLibraryCanAskAgain: true,
  });

  const requestPermissions = useCallback(async (): Promise<boolean> => {
    if (Platform.OS === 'web') {
      setState(prev => ({
        ...prev,
        hasPermission: false,
        hasAllPermissions: false,
        error: 'Camera not supported on web',
      }));
      return false;
    }

    if (isRequestingRef.current) {
      return false;
    }
    isRequestingRef.current = true;
    setState(prev => ({ ...prev, isRequestingPermission: true, error: null }));

    try {
      const cameraResult = await requestCameraPermission();
      const micResult = await requestMicrophonePermission();

      const cameraGranted = cameraResult?.granted ?? false;
      const micGranted = micResult?.granted ?? false;
      const allGranted = Boolean(cameraGranted && micGranted);

      const mediaResult = allGranted ? await requestMediaLibraryPermission() : mediaLibraryPermission;
      const mediaGranted = mediaResult?.granted ?? false;
      hasAllPermissionsRef.current = allGranted;

      const camCanAsk = cameraResult?.canAskAgain ?? true;
      const micCanAsk = micResult?.canAskAgain ?? true;
      const mediaCanAsk = mediaResult?.canAskAgain ?? true;
      const anyRequiredPermanentlyDenied =
        (!cameraGranted && !camCanAsk) || (!micGranted && !micCanAsk);

      prevPermissionsRef.current = {
        camera: cameraGranted,
        mic: micGranted,
        media: mediaGranted,
        cameraCanAskAgain: camCanAsk,
        microphoneCanAskAgain: micCanAsk,
        mediaLibraryCanAskAgain: mediaCanAsk,
      };

      if (isMountedRef.current) {
        let errorMessage: string | null = null;
        if (!cameraGranted) errorMessage = 'Camera permission denied';
        else if (!micGranted) errorMessage = 'Microphone permission denied';

        setState(prev => ({
          ...prev,
          hasPermission: cameraGranted,
          hasMicrophonePermission: micGranted,
          hasMediaLibraryPermission: mediaGranted,
          hasAllPermissions: allGranted,
          cameraCanAskAgain: camCanAsk,
          microphoneCanAskAgain: micCanAsk,
          mediaLibraryCanAskAgain: mediaCanAsk,
          hasPermanentlyDenied: anyRequiredPermanentlyDenied,
          isRequestingPermission: false,
          error: errorMessage,
        }));

        callbacksRef.current.onPermissionChange?.(allGranted);
      }

      return allGranted;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to request permissions';

      if (isMountedRef.current) {
        setState(prev => ({
          ...prev,
          hasPermission: false,
          hasMicrophonePermission: false,
          hasAllPermissions: false,
          isRequestingPermission: false,
          error: errorMessage,
        }));

        callbacksRef.current.onError?.(errorMessage);
      }

      return false;
    } finally {
      isRequestingRef.current = false;
    }
  }, [requestCameraPermission, requestMicrophonePermission, requestMediaLibraryPermission, mediaLibraryPermission]);

  useEffect(() => {
    const cameraGranted = cameraPermission?.granted ?? null;
    const micGranted = microphonePermission?.granted ?? null;
    const mediaGranted = mediaLibraryPermission?.granted ?? null;
    const camCanAsk = cameraPermission?.canAskAgain ?? true;
    const micCanAsk = microphonePermission?.canAskAgain ?? true;
    const mediaCanAsk = mediaLibraryPermission?.canAskAgain ?? true;

    const prev = prevPermissionsRef.current;
    if (
      cameraGranted === prev.camera &&
      micGranted === prev.mic &&
      mediaGranted === prev.media &&
      camCanAsk === prev.cameraCanAskAgain &&
      micCanAsk === prev.microphoneCanAskAgain &&
      mediaCanAsk === prev.mediaLibraryCanAskAgain
    ) {
      return;
    }

    prevPermissionsRef.current = {
      camera: cameraGranted,
      mic: micGranted,
      media: mediaGranted,
      cameraCanAskAgain: camCanAsk,
      microphoneCanAskAgain: micCanAsk,
      mediaLibraryCanAskAgain: mediaCanAsk,
    };

    const allGranted = Boolean(cameraGranted && micGranted);
    hasAllPermissionsRef.current = allGranted;
    const anyRequiredPermanentlyDenied =
      (cameraGranted === false && !camCanAsk) || (micGranted === false && !micCanAsk);

    setState(curr => ({
      ...curr,
      hasPermission: cameraGranted,
      hasMicrophonePermission: micGranted,
      hasMediaLibraryPermission: mediaGranted,
      hasAllPermissions: allGranted,
      cameraCanAskAgain: camCanAsk,
      microphoneCanAskAgain: micCanAsk,
      mediaLibraryCanAskAgain: mediaCanAsk,
      hasPermanentlyDenied: anyRequiredPermanentlyDenied,
    }));

    if (cameraGranted !== null) {
      callbacksRef.current.onPermissionChange?.(allGranted);
    }
  }, [cameraPermission, microphonePermission, mediaLibraryPermission]);

  useEffect(() => {
    if (autoRequest && state.hasPermission === null && !state.isRequestingPermission) {
      void requestPermissions();
    }
  }, [autoRequest, state.hasPermission, state.isRequestingPermission, requestPermissions]);

  // Re-check permissions after user returns from device Settings (expo/expo#30351)
  const prevAppStateRef = useRef<AppStateStatus>(AppState.currentState);

  useEffect(() => {
    const handleForegroundResume = async (nextAppState: AppStateStatus) => {
      if (prevAppStateRef.current.match(/inactive|background/) && nextAppState === 'active') {
        if (!isMountedRef.current) return;
        try {
          const [camPerm, micPerm, mediaPerm] = await Promise.all([
            Camera.getCameraPermissionsAsync(),
            Camera.getMicrophonePermissionsAsync(),
            MediaLibrary.getPermissionsAsync(true),
          ]);

          const cameraGranted = camPerm?.granted ?? false;
          const micGranted = micPerm?.granted ?? false;
          const mediaGranted = mediaPerm?.granted ?? false;
          const allGranted = Boolean(cameraGranted && micGranted);
          hasAllPermissionsRef.current = allGranted;

          const camCanAsk = camPerm?.canAskAgain ?? true;
          const micCanAsk = micPerm?.canAskAgain ?? true;
          const mediaCanAsk = mediaPerm?.canAskAgain ?? true;
          const anyRequiredPermanentlyDenied =
            (!cameraGranted && !camCanAsk) || (!micGranted && !micCanAsk);

          if (isMountedRef.current) {
            prevPermissionsRef.current = {
              camera: cameraGranted,
              mic: micGranted,
              media: mediaGranted,
              cameraCanAskAgain: camCanAsk,
              microphoneCanAskAgain: micCanAsk,
              mediaLibraryCanAskAgain: mediaCanAsk,
            };

            setState(curr => ({
              ...curr,
              hasPermission: cameraGranted,
              hasMicrophonePermission: micGranted,
              hasMediaLibraryPermission: mediaGranted,
              hasAllPermissions: allGranted,
              cameraCanAskAgain: camCanAsk,
              microphoneCanAskAgain: micCanAsk,
              mediaLibraryCanAskAgain: mediaCanAsk,
              hasPermanentlyDenied: anyRequiredPermanentlyDenied,
            }));

            callbacksRef.current.onPermissionChange?.(allGranted);
          }
        } catch {
          callbacksRef.current.onError?.('Unable to verify updated camera permissions.');
        }
      }
      prevAppStateRef.current = nextAppState;
    };

    const subscription = AppState.addEventListener('change', handleForegroundResume);
    return () => subscription.remove();
  }, []);

  const toggleFacing = useCallback(() => {
    setState(prev => ({
      ...prev,
      facing: prev.facing === 'back' ? 'front' : 'back',
      torchEnabled: prev.facing === 'back' ? false : prev.torchEnabled,
    }));
  }, []);

  const setFacing = useCallback((facing: CameraType) => {
    setState(prev => ({
      ...prev,
      facing,
      torchEnabled: facing === 'front' ? false : prev.torchEnabled,
    }));
  }, []);

  const toggleTorch = useCallback(() => {
    setState(prev => (prev.facing === 'front' ? prev : { ...prev, torchEnabled: !prev.torchEnabled }));
  }, []);

  const setTorchEnabled = useCallback((enabled: boolean) => {
    setState(prev => (prev.facing === 'front' ? prev : { ...prev, torchEnabled: enabled }));
  }, []);

  const setZoom = useCallback((zoom: number) => {
    const clampedZoom = Math.max(0, Math.min(1, zoom));
    setState(prev => ({ ...prev, zoom: clampedZoom }));
  }, []);

  const markReady = useCallback(() => {
    if (isMountedRef.current) {
      setState(prev => ({ ...prev, isReady: true }));
      callbacksRef.current.onReady?.();
    }
  }, []);

  const openSettings = useCallback(() => {
    Linking.openSettings().catch(() => {
      callbacksRef.current.onError?.('Unable to open device settings.');
    });
  }, []);

  const reset = useCallback(() => {
    stopRequestedRef.current = true;
    stopCameraHardwareSafely();
    isRecordingRef.current = false;
    stopRequestedRef.current = false;
    recordingUriRef.current = null;
    recordingPromiseRef.current = null;
    stopPromiseRef.current = null;
    prevPermissionsRef.current = {
      camera: null,
      mic: null,
      media: null,
      cameraCanAskAgain: true,
      microphoneCanAskAgain: true,
      mediaLibraryCanAskAgain: true,
    };
    const cameraGranted = cameraPermission?.granted ?? null;
    const micGranted = microphonePermission?.granted ?? null;
    const mediaGranted = mediaLibraryPermission?.granted ?? null;
    const camCanAsk = cameraPermission?.canAskAgain ?? true;
    const micCanAsk = microphonePermission?.canAskAgain ?? true;
    const allGranted = Boolean(cameraGranted && micGranted);
    hasAllPermissionsRef.current = allGranted;
    setState({
      hasPermission: cameraGranted,
      hasMicrophonePermission: micGranted,
      hasMediaLibraryPermission: mediaGranted,
      hasAllPermissions: allGranted,
      cameraCanAskAgain: camCanAsk,
      microphoneCanAskAgain: micCanAsk,
      mediaLibraryCanAskAgain: mediaLibraryPermission?.canAskAgain ?? true,
      hasPermanentlyDenied:
        (cameraGranted === false && !camCanAsk) || (micGranted === false && !micCanAsk),
      isReady: false,
      facing: initialFacing,
      torchEnabled: false,
      zoom: 0,
      error: null,
      isRequestingPermission: false,
      isRecording: false,
      recordingUri: null,
    });
  }, [cameraPermission, microphonePermission, mediaLibraryPermission, initialFacing, stopCameraHardwareSafely]);

  const startRecording = useCallback(async (recordOptions?: { maxDuration?: number }): Promise<void> => {
    if (!cameraRef.current) {
      const msg = 'Camera not ready';
      setState(prev => ({ ...prev, error: msg }));
      callbacksRef.current.onError?.(msg);
      throw new Error(msg);
    }

    if (!hasAllPermissionsRef.current) {
      const msg = 'Camera and microphone permissions are required';
      setState(prev => ({ ...prev, error: msg }));
      callbacksRef.current.onError?.(msg);
      throw new Error(msg);
    }

    if (isRecordingRef.current) {
      return;
    }

    const maxDuration = recordOptions?.maxDuration ?? 3600;
    let rawPromise: Promise<{ uri: string } | undefined>;
    try {
      rawPromise = cameraRef.current.recordAsync({ maxDuration });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Recording failed';
      isRecordingRef.current = false;
      stopRequestedRef.current = false;
      recordingPromiseRef.current = null;
      if (isMountedRef.current) {
        setState(prev => ({ ...prev, isRecording: false, error: msg }));
      }
      throw error instanceof Error ? error : new Error(msg);
    }

    isRecordingRef.current = true;
    stopRequestedRef.current = false;
    recordingUriRef.current = null;
    setState(prev => ({ ...prev, isRecording: true, error: null, recordingUri: null }));

    const managedPromise = rawPromise
      .then((video) => {
        const uri = video?.uri ?? null;
        recordingUriRef.current = uri;
        if (isMountedRef.current) {
          setState(prev => ({ ...prev, isRecording: false, recordingUri: uri }));
          if (!stopRequestedRef.current) {
            callbacksRef.current.onRecordingEnded?.(uri);
          }
        }
        return uri;
      })
      .catch((error) => {
        const msg = error instanceof Error ? error.message : 'Recording failed';
        if (isMountedRef.current) {
          setState(prev => ({ ...prev, isRecording: false, error: msg }));
          if (callbacksRef.current.onRecordingError) {
            callbacksRef.current.onRecordingError(msg);
          } else {
            callbacksRef.current.onError?.(msg);
          }
        }
        return null;
      })
      .finally(() => {
        isRecordingRef.current = false;
        stopRequestedRef.current = false;
        recordingPromiseRef.current = null;
      });

    recordingPromiseRef.current = managedPromise;
  }, []);

  const stopRecording = useCallback(async (): Promise<string | null> => {
    if (stopPromiseRef.current) {
      return stopPromiseRef.current;
    }

    const activePromise = recordingPromiseRef.current;
    if (!activePromise) {
      const lastUri = recordingUriRef.current;
      recordingUriRef.current = null;
      return lastUri;
    }

    stopRequestedRef.current = true;
    try {
      cameraRef.current?.stopRecording();
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to stop recording';
      if (isMountedRef.current) {
        setState(prev => ({ ...prev, error: msg }));
        callbacksRef.current.onError?.(msg);
      }
    }

    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<string | null>((resolve) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        resolve(recordingUriRef.current);
      }, STOP_TIMEOUT_MS);
    });

    const pendingStop = Promise.race([activePromise, timeoutPromise]).finally(() => {
      if (timeoutId) clearTimeout(timeoutId);
      if (timedOut) {
        isRecordingRef.current = false;
        stopRequestedRef.current = false;
        recordingPromiseRef.current = null;
      }
      stopPromiseRef.current = null;
      recordingUriRef.current = null;
    });

    stopPromiseRef.current = pendingStop;
    return pendingStop;
  }, []);

  const saveToMediaLibrary = useCallback(async (uri: string): Promise<string | null> => {
    if (!state.hasMediaLibraryPermission) {
      return null;
    }

    try {
      const asset = await MediaLibrary.createAssetAsync(uri);
      return asset.uri;
    } catch {
      return null;
    }
  }, [state.hasMediaLibraryPermission]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopRequestedRef.current = true;
      stopCameraHardwareSafely();
    };
  }, [stopCameraHardwareSafely]);

  return {
    ...state,
    requestPermissions,
    toggleFacing,
    setFacing,
    toggleTorch,
    setTorchEnabled,
    setZoom,
    cameraRef,
    setCameraRef,
    markReady,
    startRecording,
    stopRecording,
    saveToMediaLibrary,
    openSettings,
    reset,
  };
}

export async function isCameraAvailable(): Promise<boolean> {
  if (Platform.OS === 'web') {
    return false;
  }

  try {
    const { Camera: ExpoCamera } = await import('expo-camera');
    const permissionResult = await ExpoCamera.getCameraPermissionsAsync();
    return permissionResult !== undefined;
  } catch {
    return false;
  }
}

export default useCamera;
