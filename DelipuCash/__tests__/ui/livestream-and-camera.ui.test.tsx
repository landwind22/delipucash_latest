import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { router } from 'expo-router';
import { renderWithProviders, screen, fireEvent } from '@/test-utils';
import { useCamera } from '@/hooks/useCamera';
import { LiveStreamScreen } from '@/components/livestream/LiveStreamScreen';
import { PermissionPrompt } from '@/components/livestream/PermissionPrompt';
import { PostCaptureDraft } from '@/components/livestream/PostCaptureDraft';
import { LiveChat } from '@/components/livestream/LiveChat';
import { useVideoStore } from '@/store/VideoStore';
import { useAuthStore } from '@/utils/auth/store';
import type { LivestreamChatPayload } from '@/services/sse/types';

let mockCameraPerm = { granted: true, canAskAgain: true, status: 'granted' };
let mockMicPerm = { granted: true, canAskAgain: true, status: 'granted' };
let mockMediaPerm = { granted: false, canAskAgain: true, status: 'denied' };
const mockRequestCameraPerm = jest.fn(async () => mockCameraPerm);
const mockRequestMicPerm = jest.fn(async () => mockMicPerm);
const mockRequestMediaPerm = jest.fn(async () => mockMediaPerm);
const mockRecordAsync = jest.fn();
const mockStopRecording = jest.fn();
const mockStartLivestream = jest.fn();
const mockEndLivestream = jest.fn();
const mockSendChat = jest.fn();
let mockSSEHandler: ((data: LivestreamChatPayload) => void) | null = null;
let mockCameraReadyCallback: (() => void) | null = null;
let mockHasVideoPremium = false;

jest.mock('expo-camera', () => {
  const actualReact = jest.requireActual<typeof import('react')>('react');
  const MockCameraView = actualReact.forwardRef(function MockCameraView(
    props: { onCameraReady?: () => void },
    ref: React.Ref<unknown>,
  ) {
    mockCameraReadyCallback = props.onCameraReady ?? null;
    actualReact.useImperativeHandle(
      ref,
      () => ({
        recordAsync: (...args: unknown[]) => mockRecordAsync(...args),
        stopRecording: () => mockStopRecording(),
      }),
      [],
    );
    return actualReact.createElement('CameraView', props);
  });
  return {
    __esModule: true,
    CameraView: MockCameraView,
    Camera: {
      getCameraPermissionsAsync: jest.fn(async () => mockCameraPerm),
      getMicrophonePermissionsAsync: jest.fn(async () => mockMicPerm),
    },
    useCameraPermissions: () => [mockCameraPerm, mockRequestCameraPerm],
    useMicrophonePermissions: () => [mockMicPerm, mockRequestMicPerm],
  };
});

jest.mock('expo-media-library', () => ({
  __esModule: true,
  usePermissions: () => [mockMediaPerm, mockRequestMediaPerm],
  getPermissionsAsync: jest.fn(async () => mockMediaPerm),
  createAssetAsync: jest.fn(async (uri: string) => ({ uri })),
}));

jest.mock('expo-screen-orientation', () => ({
  __esModule: true,
  OrientationLock: { UNKNOWN: 0, DEFAULT: 1, PORTRAIT_UP: 2 },
  getOrientationLockAsync: jest.fn(async () => 2),
  unlockAsync: jest.fn(async () => {}),
  lockAsync: jest.fn(async () => {}),
}));

jest.mock('expo-video-thumbnails', () => ({
  __esModule: true,
  getThumbnailAsync: jest.fn(async () => ({ uri: 'file:///thumb.jpg' })),
}));

jest.mock('expo-router', () => ({
  __esModule: true,
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
}));

jest.mock('@/hooks/useStatusBar', () => ({
  __esModule: true,
  useStatusBar: jest.fn(),
}));

jest.mock('@/services/purchasesHooks', () => ({
  __esModule: true,
  useVideoPremiumAccess: () => ({
    hasVideoPremium: mockHasVideoPremium,
    maxRecordingDuration: mockHasVideoPremium ? 1800 : 300,
    maxLivestreamDuration: mockHasVideoPremium ? 7200 : 300,
  }),
}));

jest.mock('@/services/hooks', () => ({
  __esModule: true,
  useStartLivestream: () => ({ mutateAsync: (...args: unknown[]) => mockStartLivestream(...args) }),
  useEndLivestream: () => ({ mutateAsync: (...args: unknown[]) => mockEndLivestream(...args) }),
}));

jest.mock('@/services/r2UploadHooks', () => ({
  __esModule: true,
  useUploadVideoToR2: () => ({ mutateAsync: jest.fn(), isUploading: false, isProcessing: false, progress: 0 }),
  useUploadMediaToR2: () => ({ mutateAsync: jest.fn(), isUploading: false, isProcessing: false, progress: 0 }),
}));

jest.mock('@/services/sse/useSSE', () => ({
  __esModule: true,
  useSSEEvent: (_event: string, cb: (data: LivestreamChatPayload) => void) => {
    mockSSEHandler = cb;
  },
}));

jest.mock('@/services/videoHooks', () => ({
  __esModule: true,
  useSendLivestreamChat: () => ({ mutate: mockSendChat, isPending: false }),
}));

describe('useCamera', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockCameraPerm = { granted: true, canAskAgain: true, status: 'granted' };
    mockMicPerm = { granted: true, canAskAgain: true, status: 'granted' };
    mockMediaPerm = { granted: false, canAskAgain: true, status: 'denied' };
    mockRecordAsync.mockReset();
    mockStopRecording.mockReset();
    mockRequestCameraPerm.mockClear();
    mockRequestMicPerm.mockClear();
    mockRequestMediaPerm.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('allows capture when camera and mic are granted even if optional media library is denied', () => {
    const { result } = renderHook(() => useCamera());
    expect(result.current.hasAllPermissions).toBe(true);
    expect(result.current.hasMediaLibraryPermission).toBe(false);
    expect(result.current.hasPermanentlyDenied).toBe(false);
  });

  it('tracks canAskAgain transitions for permanently denied required permissions', () => {
    mockCameraPerm = { granted: false, canAskAgain: true, status: 'denied' };
    const { result, rerender } = renderHook(() => useCamera());
    expect(result.current.hasPermanentlyDenied).toBe(false);

    mockCameraPerm = { granted: false, canAskAgain: false, status: 'denied' };
    rerender({});
    expect(result.current.hasPermanentlyDenied).toBe(true);
  });

  it('rejects startRecording when camera ref is null or permissions are missing', async () => {
    const { result } = renderHook(() => useCamera());
    await act(async () => {
      await expect(result.current.startRecording()).rejects.toThrow(/camera not ready/i);
    });

    mockMicPerm = { granted: false, canAskAgain: true, status: 'denied' };
    const noPerm = renderHook(() => useCamera());
    act(() => {
      noPerm.result.current.setCameraRef({
        recordAsync: mockRecordAsync,
        stopRecording: mockStopRecording,
      } as any);
    });
    await act(async () => {
      await expect(noPerm.result.current.startRecording()).rejects.toThrow(/permissions/i);
    });
  });

  it('resolves recording URI directly via recordAsync promise and stops on unmount ref clear', async () => {
    let resolveRecord!: (video: { uri: string }) => void;
    mockRecordAsync.mockImplementationOnce(
      () => new Promise<{ uri: string }>((resolve) => { resolveRecord = resolve; }),
    );
    mockStopRecording.mockImplementationOnce(() => {
      resolveRecord({ uri: 'file:///clip.mp4' });
    });

    const { result } = renderHook(() => useCamera());
    act(() => {
      result.current.setCameraRef({
        recordAsync: mockRecordAsync,
        stopRecording: mockStopRecording,
      } as any);
    });

    await act(async () => {
      await result.current.startRecording({ maxDuration: 120 });
    });
    expect(mockRecordAsync).toHaveBeenCalledWith({ maxDuration: 120 });

    let stoppedUri: string | null = null;
    await act(async () => {
      stoppedUri = await result.current.stopRecording();
    });
    expect(stoppedUri).toBe('file:///clip.mp4');

    let resolveSecond!: (video: { uri: string }) => void;
    mockRecordAsync.mockImplementationOnce(
      () => new Promise<{ uri: string }>((resolve) => { resolveSecond = resolve; }),
    );
    await act(async () => {
      await result.current.startRecording();
    });
    act(() => {
      result.current.setCameraRef(null);
    });
    expect(mockStopRecording).toHaveBeenCalledTimes(2);
    resolveSecond({ uri: 'file:///unmount.mp4' });
  });

  it('calls onRecordingEnded when recordAsync stops unexpectedly', async () => {
    const onRecordingEnded = jest.fn();
    mockRecordAsync.mockResolvedValueOnce({ uri: 'file:///auto.mp4' });

    const { result } = renderHook(() => useCamera({ onRecordingEnded }));
    act(() => {
      result.current.setCameraRef({
        recordAsync: mockRecordAsync,
        stopRecording: mockStopRecording,
      } as any);
    });

    await act(async () => {
      await result.current.startRecording();
      await Promise.resolve();
    });

    expect(onRecordingEnded).toHaveBeenCalledWith('file:///auto.mp4');
  });

  it('does not re-subscribe AppState when inline callbacks change', () => {
    const addListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockReturnValue({ remove: jest.fn() } as any);

    const { rerender } = renderHook(
      ({ tick }: { tick: number }) => useCamera({ onError: () => void tick }),
      { initialProps: { tick: 0 } },
    );
    const initialCalls = addListenerSpy.mock.calls.length;
    rerender({ tick: 1 });
    rerender({ tick: 2 });
    expect(addListenerSpy).toHaveBeenCalledTimes(initialCalls);
    expect(addListenerSpy.mock.calls.every(([event]) => event === 'change')).toBe(true);
  });

  it('clears recording refs after stopRecording timeout so a fresh recording can start', async () => {
    mockRecordAsync.mockImplementationOnce(() => new Promise(() => {}));
    const { result } = renderHook(() => useCamera());
    act(() => {
      result.current.setCameraRef({
        recordAsync: mockRecordAsync,
        stopRecording: mockStopRecording,
      } as any);
    });

    await act(async () => {
      await result.current.startRecording();
    });

    await act(async () => {
      const stopPromise = result.current.stopRecording();
      await jest.advanceTimersByTimeAsync(8_500);
      await stopPromise;
    });

    mockRecordAsync.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => {
      await result.current.startRecording();
    });
    expect(mockRecordAsync).toHaveBeenCalledTimes(2);
  });

  it('reset clears recording refs and computes hasPermanentlyDenied from current permissions', async () => {
    mockCameraPerm = { granted: false, canAskAgain: false, status: 'denied' };
    const { result } = renderHook(() => useCamera());
    act(() => {
      result.current.reset();
    });
    expect(result.current.hasPermanentlyDenied).toBe(true);
    expect(result.current.isRecording).toBe(false);
  });
});

describe('LiveStreamScreen and subcomponents', () => {
  beforeEach(() => {
    mockCameraPerm = { granted: true, canAskAgain: true, status: 'granted' };
    mockMicPerm = { granted: true, canAskAgain: true, status: 'granted' };
    mockMediaPerm = { granted: false, canAskAgain: true, status: 'denied' };
    mockHasVideoPremium = false;
    mockRecordAsync.mockReset();
    mockStopRecording.mockReset();
    mockStartLivestream.mockReset();
    mockEndLivestream.mockReset().mockResolvedValue({ success: true });
    mockSendChat.mockReset();
    mockSSEHandler = null;
    mockCameraReadyCallback = null;
    (router.push as jest.Mock).mockClear();
    useVideoStore.getState().reset();
    useAuthStore.setState({ auth: { token: 't1', user: { id: 'u1' } } as any, isReady: true });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('record mode starts camera directly without calling startLivestream or showing Connecting badge', async () => {
    let resolveRecord!: (video: { uri: string }) => void;
    mockRecordAsync.mockImplementationOnce(
      () => new Promise<{ uri: string }>((resolve) => { resolveRecord = resolve; }),
    );
    mockStopRecording.mockImplementationOnce(() => {
      resolveRecord({ uri: 'file:///recorded.mp4' });
    });

    renderWithProviders(<LiveStreamScreen visible mode="record" onClose={jest.fn()} />);

    act(() => {
      mockCameraReadyCallback?.();
    });

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Start recording'));
      await Promise.resolve();
    });

    expect(mockStartLivestream).not.toHaveBeenCalled();
    expect(screen.queryByText('Connecting...')).toBeNull();

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Stop recording'));
    });

    await waitFor(() => {
      expect(screen.getByText('New Post')).toBeTruthy();
    });
  });

  it('live mode rolls back server session and alerts only once on async camera failure', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockStartLivestream.mockResolvedValueOnce({
      sessionId: 'sess-1',
      streamKey: 'key-1',
      maxDuration: 300,
    });
    mockRecordAsync.mockRejectedValueOnce(new Error('HAL failure'));

    renderWithProviders(<LiveStreamScreen visible mode="live" onClose={jest.fn()} />);
    act(() => {
      mockCameraReadyCallback?.();
    });

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Go Live'));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockStartLivestream).toHaveBeenCalledTimes(1);
      expect(mockEndLivestream).toHaveBeenCalledWith({ sessionId: 'sess-1', duration: 0 });
    });
    expect(useVideoStore.getState().currentLivestream).toBeNull();
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith('Recording Error', 'HAL failure');
  });

  it('restores controls after auto-hide when recording ends and confirms before Upgrade discards recording', async () => {
    jest.useFakeTimers();
    try {
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const onClose = jest.fn();
      let resolveRecord!: (video: { uri: string }) => void;
      mockRecordAsync.mockImplementationOnce(
        () => new Promise<{ uri: string }>((resolve) => { resolveRecord = resolve; }),
      );
      renderWithProviders(
        <LiveStreamScreen visible mode="record" maxDuration={40} onClose={onClose} />,
      );
      act(() => {
        mockCameraReadyCallback?.();
      });

      await act(async () => {
        fireEvent.press(screen.getByLabelText('Start recording'));
        await Promise.resolve();
      });

      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });
      expect(screen.getByText('Extend')).toBeTruthy();

      fireEvent.press(screen.getByLabelText('Upgrade to extend recording time'));
      expect(onClose).not.toHaveBeenCalled();
      expect(alertSpy).toHaveBeenCalledWith(
        'Upgrade to Video Premium',
        expect.stringContaining('discarded'),
        expect.any(Array),
      );

      await act(async () => {
        resolveRecord({ uri: '' });
        await Promise.resolve();
      });
      expect(screen.getByLabelText('Start recording')).toBeTruthy();
      expect(screen.getByLabelText('Close camera')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('renders close button on PermissionPrompt when onClose is provided', () => {
    const onClose = jest.fn();
    renderWithProviders(<PermissionPrompt type="request" onClose={onClose} onRequestPermissions={jest.fn()} />);
    fireEvent.press(screen.getByLabelText('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('PostCaptureDraft disables inputs and shows spinner during isProcessing and confirms discard', () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const onDiscard = jest.fn();

    const { rerender } = renderWithProviders(
      <PostCaptureDraft
        videoUri="file:///draft.mp4"
        duration={1}
        onPublish={jest.fn()}
        onDiscard={onDiscard}
        isProcessing={false}
      />,
    );

    fireEvent.press(screen.getByLabelText('Discard recording'));
    expect(alertSpy).toHaveBeenCalledWith(
      'Discard Recording?',
      expect.any(String),
      expect.any(Array),
    );
    expect(onDiscard).not.toHaveBeenCalled();

    rerender(
      <PostCaptureDraft
        videoUri="file:///draft.mp4"
        duration={1}
        onPublish={jest.fn()}
        onDiscard={onDiscard}
        isProcessing
      />,
    );
    expect(screen.getByLabelText('Video title').props.editable).toBe(false);
    expect(screen.getByText('Finalizing...')).toBeTruthy();
  });

  it('LiveChat deduplicates messageId and resets messages on sessionId change', () => {
    const { rerender } = renderWithProviders(<LiveChat sessionId="s1" />);

    act(() => {
      mockSSEHandler?.({
        sessionId: 's1',
        messageId: 'm1',
        userId: 'u2',
        userName: 'Ada',
        text: 'Hello',
        timestamp: '2026-12-30T00:00:00.000Z',
      });
      mockSSEHandler?.({
        sessionId: 's1',
        messageId: 'm1',
        userId: 'u2',
        userName: 'Ada',
        text: 'Hello',
        timestamp: '2026-12-30T00:00:00.000Z',
      });
    });
    expect(screen.getAllByText('Hello')).toHaveLength(1);

    rerender(<LiveChat sessionId="s2" />);
    expect(screen.queryByText('Hello')).toBeNull();
    expect(screen.getByText('Chat messages will appear here')).toBeTruthy();
  });

  it('LiveChat ignores stale send onSuccess after sessionId changes', () => {
    let savedOptions: { onSuccess?: () => void } | undefined;
    mockSendChat.mockImplementationOnce((_vars: unknown, opts: { onSuccess?: () => void }) => {
      savedOptions = opts;
    });

    const { rerender } = renderWithProviders(<LiveChat sessionId="s1" />);
    fireEvent.changeText(screen.getByLabelText('Live chat message'), 'first');
    fireEvent.press(screen.getByLabelText('Send chat message'));

    rerender(<LiveChat sessionId="s2" />);
    fireEvent.changeText(screen.getByLabelText('Live chat message'), 'second');
    act(() => {
      savedOptions?.onSuccess?.();
    });
    expect(screen.getByLabelText('Live chat message').props.value).toBe('second');
  });
});
