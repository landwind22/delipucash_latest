import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { useUploadQueueProcessor } from '@/hooks/useUploadQueueProcessor';
import { useVideoStore } from '@/store/VideoStore';
import { useAuthStore } from '@/utils/auth/store';
import {
  uploadVideoViaPresignedUrl,
  finalizeVideoUploadOnly,
} from '@/services/r2UploadService';

const mockShowToast = jest.fn();
const mockExistingUris = new Set<string>();
const mockThrowingUris = new Set<string>();

jest.mock('expo-file-system', () => ({
  File: jest.fn().mockImplementation((uri: string) => {
    if (mockThrowingUris.has(uri)) {
      throw new Error('Malformed URI');
    }
    return {
      uri,
      get exists() {
        return mockExistingUris.has(uri);
      },
    };
  }),
}));

jest.mock('@/components/ui/Toast', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));

jest.mock('@/services/r2UploadService', () => ({
  uploadVideoViaPresignedUrl: jest.fn(),
  uploadThumbnailViaPresignedUrl: jest.fn(),
  finalizeVideoUploadOnly: jest.fn(),
  getFinalizePayload: (error: unknown) => {
    const payload = (error as { finalizePayload?: Record<string, unknown> } | null)?.finalizePayload;
    return payload && typeof payload === 'object' ? payload : undefined;
  },
  isPermanentUploadError: (error: unknown) => {
    const err = error as { status?: number; isPresignedPut?: boolean } | null;
    if (err?.isPresignedPut && err.status === 403) return false;
    const status = err?.status;
    return typeof status === 'number' && [400, 403, 404, 413, 422].includes(status);
  },
}));

describe('useUploadQueueProcessor', () => {
  const createWrapper = (client: QueryClient) =>
    function Wrapper({ children }: { children: React.ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    };

  beforeEach(() => {
    jest.useFakeTimers();
    mockShowToast.mockClear();
    mockExistingUris.clear();
    mockThrowingUris.clear();
    (uploadVideoViaPresignedUrl as jest.Mock).mockReset();
    (finalizeVideoUploadOnly as jest.Mock).mockReset();
    onlineManager.setOnline(true);
    useVideoStore.getState().reset();
    useAuthStore.setState({
      auth: { token: 't1', user: { id: 'u1' } } as any,
      isReady: true,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('uses SDK 54 File.exists to upload existing queued video and drop missing files', async () => {
    mockExistingUris.add('file:///exists.mp4');
    (uploadVideoViaPresignedUrl as jest.Mock).mockResolvedValueOnce({ success: true, data: { id: 'v1' } });

    useVideoStore.getState().enqueuePendingUpload({
      videoUri: 'file:///exists.mp4',
      title: 'Good Clip',
      description: '',
      duration: 5,
      userId: 'u1',
    });
    useVideoStore.getState().enqueuePendingUpload({
      videoUri: 'file:///missing.mp4',
      title: 'Missing Clip',
      description: '',
      duration: 5,
      userId: 'u1',
    });

    const client = new QueryClient();
    renderHook(() => useUploadQueueProcessor(), { wrapper: createWrapper(client) });

    await waitFor(() => {
      expect(useVideoStore.getState().pendingUploads).toHaveLength(0);
    });

    expect(uploadVideoViaPresignedUrl).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('no longer exists') }),
    );
    expect(mockShowToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: '"Good Clip" uploaded successfully!' }),
    );
  });

  it('processes an upload enqueued while already online without needing reconnect', async () => {
    mockExistingUris.add('file:///live.mp4');
    (uploadVideoViaPresignedUrl as jest.Mock).mockResolvedValueOnce({ success: true, data: { id: 'v2' } });

    const client = new QueryClient();
    renderHook(() => useUploadQueueProcessor(), { wrapper: createWrapper(client) });

    act(() => {
      useVideoStore.getState().enqueuePendingUpload({
        videoUri: 'file:///live.mp4',
        title: 'Online Enqueue',
        description: '',
        duration: 3,
        userId: 'u1',
      });
    });

    await waitFor(() => {
      expect(uploadVideoViaPresignedUrl).toHaveBeenCalledTimes(1);
      expect(useVideoStore.getState().pendingUploads).toHaveLength(0);
    });
  });

  it('skips uploads belonging to another user without deleting them', async () => {
    useVideoStore.getState().enqueuePendingUpload({
      videoUri: 'file:///other.mp4',
      title: 'Other User',
      description: '',
      duration: 4,
      userId: 'u2',
    });

    const client = new QueryClient();
    renderHook(() => useUploadQueueProcessor(), { wrapper: createWrapper(client) });

    await act(async () => {
      await Promise.resolve();
    });

    expect(useVideoStore.getState().pendingUploads).toHaveLength(1);
    expect(uploadVideoViaPresignedUrl).not.toHaveBeenCalled();
  });

  it('preserves finalizePayload on transient failure and drops permanent 4xx immediately', async () => {
    mockExistingUris.add('file:///retry.mp4');
    mockExistingUris.add('file:///perm.mp4');

    const transientError = Object.assign(new Error('500 down'), {
      status: 500,
      finalizePayload: { r2VideoKey: 'k1', title: 'Retry Clip' },
    });
    const permanentError = Object.assign(new Error('File too large'), { status: 413 });

    (uploadVideoViaPresignedUrl as jest.Mock)
      .mockRejectedValueOnce(transientError)
      .mockRejectedValueOnce(permanentError);
    (finalizeVideoUploadOnly as jest.Mock).mockResolvedValueOnce({ success: true, data: { id: 'v3' } });

    useVideoStore.getState().enqueuePendingUpload({
      videoUri: 'file:///retry.mp4',
      title: 'Retry Clip',
      description: '',
      duration: 5,
      userId: 'u1',
    });
    useVideoStore.getState().enqueuePendingUpload({
      videoUri: 'file:///perm.mp4',
      title: 'Too Big',
      description: '',
      duration: 5,
      userId: 'u1',
    });

    const client = new QueryClient();
    renderHook(() => useUploadQueueProcessor(), { wrapper: createWrapper(client) });

    await waitFor(() => {
      const pending = useVideoStore.getState().pendingUploads;
      expect(pending).toHaveLength(1);
      expect(pending[0].title).toBe('Retry Clip');
      expect(pending[0].finalizePayload).toEqual({ r2VideoKey: 'k1', title: 'Retry Clip' });
      expect(pending[0].retryCount).toBe(1);
    });

    await act(async () => {
      jest.advanceTimersByTime(10_000);
    });

    await waitFor(() => {
      expect(finalizeVideoUploadOnly).toHaveBeenCalledWith({ r2VideoKey: 'k1', title: 'Retry Clip' });
      expect(useVideoStore.getState().pendingUploads).toHaveLength(0);
    });
  });

  it('does not delete content:// URIs or file:// URIs where File constructor throws', async () => {
    mockThrowingUris.add('file:///has spaces.mp4');
    (uploadVideoViaPresignedUrl as jest.Mock)
      .mockResolvedValueOnce({ success: true, data: { id: 'c1' } })
      .mockResolvedValueOnce({ success: true, data: { id: 'c2' } });

    useVideoStore.getState().enqueuePendingUpload({
      videoUri: 'content://media/external/video/media/42',
      title: 'Content URI',
      description: '',
      duration: 5,
      userId: 'u1',
    });
    useVideoStore.getState().enqueuePendingUpload({
      videoUri: 'file:///has spaces.mp4',
      title: 'Spaced Path',
      description: '',
      duration: 5,
      userId: 'u1',
    });

    const client = new QueryClient();
    renderHook(() => useUploadQueueProcessor(), { wrapper: createWrapper(client) });

    await waitFor(() => {
      expect(uploadVideoViaPresignedUrl).toHaveBeenCalledTimes(2);
      expect(useVideoStore.getState().pendingUploads).toHaveLength(0);
    });
  });

  it('retains queued upload on 401 when refresh transiently fails', async () => {
    mockExistingUris.add('file:///auth.mp4');
    const authErr = Object.assign(new Error('Token expired'), {
      status: 401,
      finalizePayload: { r2VideoKey: 'k-auth', title: 'Auth Clip' },
    });
    (uploadVideoViaPresignedUrl as jest.Mock).mockRejectedValueOnce(authErr);

    useVideoStore.getState().enqueuePendingUpload({
      videoUri: 'file:///auth.mp4',
      title: 'Auth Clip',
      description: '',
      duration: 5,
      userId: 'u1',
    });

    const client = new QueryClient();
    renderHook(() => useUploadQueueProcessor(), { wrapper: createWrapper(client) });

    await waitFor(() => {
      const pending = useVideoStore.getState().pendingUploads;
      expect(pending).toHaveLength(1);
      expect(pending[0].finalizePayload).toEqual({ r2VideoKey: 'k-auth', title: 'Auth Clip' });
    });
  });

  it('processes a valid upload enqueued right after a missing-file item synchronously dropped', async () => {
    mockExistingUris.add('file:///second-valid.mp4');
    (uploadVideoViaPresignedUrl as jest.Mock).mockResolvedValueOnce({
      success: true,
      data: { id: 'v-second' },
    });

    const client = new QueryClient();
    renderHook(() => useUploadQueueProcessor(), { wrapper: createWrapper(client) });

    act(() => {
      useVideoStore.getState().enqueuePendingUpload({
        videoUri: 'file:///does-not-exist.mp4',
        title: 'Ghost',
        description: '',
        duration: 2,
        userId: 'u1',
      });
    });

    await waitFor(() => {
      expect(useVideoStore.getState().pendingUploads).toHaveLength(0);
    });

    act(() => {
      useVideoStore.getState().enqueuePendingUpload({
        videoUri: 'file:///second-valid.mp4',
        title: 'Valid After Ghost',
        description: '',
        duration: 3,
        userId: 'u1',
      });
    });

    await waitFor(() => {
      expect(uploadVideoViaPresignedUrl).toHaveBeenCalledTimes(1);
      expect(useVideoStore.getState().pendingUploads).toHaveLength(0);
    });
  });

  it('retains upload and finalizePayload when automatic retries exhaust, then resumes on reconnect and foreground', async () => {
    mockExistingUris.add('file:///outage.mp4');
    const appStateListeners: ((state: AppStateStatus) => void)[] = [];
    const appStateSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, handler) => {
        appStateListeners.push(handler as (state: AppStateStatus) => void);
        return { remove: jest.fn() } as any;
      });

    try {
      const outageError = Object.assign(new Error('503 outage'), {
        status: 503,
        finalizePayload: { r2VideoKey: 'k-outage', title: 'Outage Clip' },
      });
      (uploadVideoViaPresignedUrl as jest.Mock).mockRejectedValueOnce(outageError);
      (finalizeVideoUploadOnly as jest.Mock).mockRejectedValue(new Error('503 still down'));

      useVideoStore.getState().enqueuePendingUpload({
        videoUri: 'file:///outage.mp4',
        title: 'Outage Clip',
        description: '',
        duration: 6,
        userId: 'u1',
      });

      const client = new QueryClient();
      renderHook(() => useUploadQueueProcessor(), { wrapper: createWrapper(client) });

      await waitFor(() => {
        expect(useVideoStore.getState().pendingUploads[0]?.retryCount).toBe(1);
      });

      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });
      await waitFor(() => {
        expect(useVideoStore.getState().pendingUploads[0]?.retryCount).toBe(2);
      });

      await act(async () => {
        await jest.advanceTimersByTimeAsync(20_000);
      });
      await waitFor(() => {
        const pending = useVideoStore.getState().pendingUploads;
        expect(pending).toHaveLength(1);
        expect(pending[0].retryCount).toBe(3);
        expect(pending[0].finalizePayload).toEqual({ r2VideoKey: 'k-outage', title: 'Outage Clip' });
      });
      expect(mockShowToast).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'warning',
          message: expect.stringContaining('paused after multiple attempts'),
        }),
      );

      const callsBeforeWait = (finalizeVideoUploadOnly as jest.Mock).mock.calls.length;
      await act(async () => {
        await jest.advanceTimersByTimeAsync(120_000);
      });
      expect(finalizeVideoUploadOnly).toHaveBeenCalledTimes(callsBeforeWait);

      (finalizeVideoUploadOnly as jest.Mock).mockResolvedValueOnce({
        success: true,
        data: { id: 'v-outage' },
      });
      await act(async () => {
        onlineManager.setOnline(false);
        onlineManager.setOnline(true);
      });
      await waitFor(() => {
        expect(useVideoStore.getState().pendingUploads).toHaveLength(0);
      });

      useVideoStore.setState({
        pendingUploads: [
          {
            id: 'fg-1',
            videoUri: 'file:///outage.mp4',
            title: 'Paused Foreground',
            description: '',
            duration: 4,
            userId: 'u1',
            createdAt: new Date().toISOString(),
            retryCount: 3,
            finalizePayload: { r2VideoKey: 'k-fg', title: 'Paused Foreground' },
          },
        ],
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(useVideoStore.getState().pendingUploads).toHaveLength(1);
      (finalizeVideoUploadOnly as jest.Mock).mockResolvedValueOnce({
        success: true,
        data: { id: 'v-fg' },
      });
      await act(async () => {
        appStateListeners.forEach((cb) => cb('background'));
        appStateListeners.forEach((cb) => cb('active'));
      });
      await waitFor(() => {
        expect(useVideoStore.getState().pendingUploads).toHaveLength(0);
      });
    } finally {
      appStateSpy.mockRestore();
    }
  });

  it('ignores inactive-to-active transitions and does not reset in-flight upload retry count', async () => {
    mockExistingUris.add('file:///inflight.mp4');
    const appStateListeners: ((state: AppStateStatus) => void)[] = [];
    const appStateSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, handler) => {
        appStateListeners.push(handler as (state: AppStateStatus) => void);
        return { remove: jest.fn() } as any;
      });
    const prevState = AppState.currentState;
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });

    try {
      let rejectInflight!: (err: Error) => void;
      (finalizeVideoUploadOnly as jest.Mock).mockImplementationOnce(
        () => new Promise((_res, rej) => { rejectInflight = rej; }),
      );

      useVideoStore.getState().enqueuePendingUpload({
        videoUri: 'file:///inflight.mp4',
        title: 'Inflight Clip',
        description: '',
        duration: 5,
        userId: 'u1',
        finalizePayload: { r2VideoKey: 'k-inflight', title: 'Inflight Clip' },
      });
      const id = useVideoStore.getState().pendingUploads[0].id;
      act(() => {
        useVideoStore.getState().incrementUploadRetry(id, 'err1');
      });

      const client = new QueryClient();
      renderHook(() => useUploadQueueProcessor(), { wrapper: createWrapper(client) });

      await waitFor(() => {
        expect(rejectInflight).toBeDefined();
      });

      act(() => {
        useVideoStore.getState().incrementUploadRetry(id, 'err1');
        useVideoStore.getState().incrementUploadRetry(id, 'err2');
        appStateListeners.forEach((cb) => cb('inactive'));
        appStateListeners.forEach((cb) => cb('active'));
        appStateListeners.forEach((cb) => cb('background'));
        appStateListeners.forEach((cb) => cb('active'));
      });
      expect(useVideoStore.getState().pendingUploads[0].retryCount).toBe(2);

      await act(async () => {
        rejectInflight(Object.assign(new Error('503'), { status: 503 }));
      });
      await waitFor(() => {
        expect(useVideoStore.getState().pendingUploads[0]?.retryCount).toBe(3);
      });
      expect(mockShowToast).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'warning',
          message: expect.stringContaining('paused after multiple attempts'),
        }),
      );
    } finally {
      Object.defineProperty(AppState, 'currentState', { value: prevState, configurable: true });
      appStateSpy.mockRestore();
    }
  });
});
