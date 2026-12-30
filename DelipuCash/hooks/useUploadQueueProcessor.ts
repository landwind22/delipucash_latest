/**
 * useUploadQueueProcessor
 *
 * Global hook that processes pending video uploads when the device
 * comes back online. Mount once in _layout.tsx.
 *
 * - Processes uploads sequentially (one at a time to avoid bandwidth contention)
 * - Automatic retry budget pauses at MAX_RETRIES while keeping recoverable records;
 *   reconnect, app foreground, or user switch restarts the retry budget.
 * - Cross-user guard: skips uploads from a different userId
 * - Race condition guard: skips items already being processed
 *
 * Follows the same architecture as useOfflineQueueProcessor (reward answers).
 */

import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { File } from 'expo-file-system';
import { useVideoStore } from '@/store/VideoStore';
import { useAuthStore } from '@/utils/auth/store';
import { useToast } from '@/components/ui/Toast';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import {
  uploadVideoViaPresignedUrl,
  uploadThumbnailViaPresignedUrl,
  finalizeVideoUploadOnly,
  getFinalizePayload,
  isPermanentUploadError,
} from '@/services/r2UploadService';

const MAX_RETRIES = 3;
const BASE_RETRY_DELAY_MS = 5_000;
const MAX_RETRY_DELAY_MS = 60_000;

function fileExists(uri: string): boolean {
  if (Platform.OS === 'web' || !uri.startsWith('file://')) {
    return true;
  }
  try {
    const exists = new File(uri).exists;
    return typeof exists === 'boolean' ? exists : true;
  } catch {
    return true;
  }
}

export function useUploadQueueProcessor() {
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const processingRef = useRef<Set<string>>(new Set());
  const isProcessingRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToastRef = useRef(showToast);

  useEffect(() => {
    showToastRef.current = showToast;
  }, [showToast]);

  useEffect(() => {
    let isMounted = true;
    let rerunRequested = false;

    const clearRetryTimer = () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };

    const scheduleRetryIfNeeded = (currentUserId: string) => {
      clearRetryTimer();
      if (!isMounted || !onlineManager.isOnline()) return;
      const remaining = useVideoStore
        .getState()
        .pendingUploads.filter(
          (u) => u.userId === currentUserId && u.retryCount < MAX_RETRIES,
        );
      if (remaining.length === 0) return;

      const minRetryCount = Math.min(...remaining.map((u) => u.retryCount));
      const delay = Math.min(
        BASE_RETRY_DELAY_MS * 2 ** Math.max(0, minRetryCount),
        MAX_RETRY_DELAY_MS,
      );
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        if (isMounted && onlineManager.isOnline()) {
          void processQueue();
        }
      }, delay);
    };

    const processQueue = async () => {
      if (!onlineManager.isOnline()) return;
      if (isProcessingRef.current) {
        rerunRequested = true;
        return;
      }
      isProcessingRef.current = true;
      clearRetryTimer();

      let currentUserId: string | undefined;

      try {
        const auth = useAuthStore.getState().auth;
        if (!auth?.user?.id) return;

        currentUserId = auth.user.id;
        const pending = [...useVideoStore.getState().pendingUploads];
        if (pending.length === 0) return;

        const retryable = pending.filter(
          (u) => u.userId === currentUserId && u.retryCount < MAX_RETRIES,
        );
        if (retryable.length > 0) {
          showToastRef.current({
            message: `Retrying ${retryable.length} queued upload${retryable.length === 1 ? '' : 's'}…`,
            type: 'info',
          });
        }

        for (const upload of pending) {
          if (!isMounted || useAuthStore.getState().auth?.user?.id !== currentUserId) {
            return;
          }

          if (processingRef.current.has(upload.id)) continue;

          if (upload.userId !== currentUserId) continue;

          if (upload.retryCount >= MAX_RETRIES) continue;

          processingRef.current.add(upload.id);

          try {
            if (upload.finalizePayload) {
              await finalizeVideoUploadOnly(upload.finalizePayload);
              if (!isMounted || useAuthStore.getState().auth?.user?.id !== currentUserId) {
                return;
              }
              useVideoStore.getState().removePendingUpload(upload.id);
              queryClient.invalidateQueries({ queryKey: ['videos'] });
              showToastRef.current({
                message: `"${upload.title}" published!`,
                type: 'success',
              });
              continue;
            }

            if (!fileExists(upload.videoUri)) {
              useVideoStore.getState().removePendingUpload(upload.id);
              showToastRef.current({
                message: `"${upload.title}" can't be uploaded — the video file no longer exists on this device.`,
                type: 'error',
              });
              continue;
            }

            let thumbnailUri = upload.thumbnailUri;
            if (thumbnailUri && !fileExists(thumbnailUri)) {
              thumbnailUri = undefined;
            }

            let thumbnailData: { key: string; publicUrl: string; mimeType: string } | undefined;
            if (thumbnailUri) {
              const thumbFileName = thumbnailUri.split('/').pop() || 'thumbnail.jpg';
              thumbnailData = await uploadThumbnailViaPresignedUrl(
                thumbnailUri, upload.userId, thumbFileName, 'image/jpeg'
              );
            }

            const result = await uploadVideoViaPresignedUrl(
              upload.videoUri,
              upload.userId,
              { title: upload.title, description: upload.description, duration: upload.duration },
              {},
              thumbnailData
            );

            if (!result.success) {
              throw new Error(result.error || 'Upload failed');
            }

            if (!isMounted || useAuthStore.getState().auth?.user?.id !== currentUserId) {
              return;
            }
            useVideoStore.getState().removePendingUpload(upload.id);
            queryClient.invalidateQueries({ queryKey: ['videos'] });

            showToastRef.current({
              message: `"${upload.title}" uploaded successfully!`,
              type: 'success',
            });
          } catch (error) {
            if (!isMounted || useAuthStore.getState().auth?.user?.id !== currentUserId) {
              return;
            }
            const errorMsg = error instanceof Error ? error.message : 'Unknown error';
            if (isPermanentUploadError(error)) {
              useVideoStore.getState().removePendingUpload(upload.id);
              showToastRef.current({
                message: `Upload of "${upload.title}" failed: ${errorMsg}`,
                type: 'error',
              });
              continue;
            }

            const finalizePayload = getFinalizePayload(error);
            useVideoStore.getState().incrementUploadRetry(upload.id, errorMsg, finalizePayload);
            const updatedRetryCount =
              useVideoStore.getState().pendingUploads.find((u) => u.id === upload.id)?.retryCount ??
              upload.retryCount + 1;
            if (updatedRetryCount >= MAX_RETRIES) {
              showToastRef.current({
                message: `Upload of "${upload.title}" paused after multiple attempts — will retry when connection improves.`,
                type: 'warning',
              });
            }
          } finally {
            processingRef.current.delete(upload.id);
          }
        }
      } finally {
        isProcessingRef.current = false;
        if (rerunRequested && isMounted && onlineManager.isOnline()) {
          rerunRequested = false;
          void processQueue();
        } else if (currentUserId) {
          rerunRequested = false;
          scheduleRetryIfNeeded(currentUserId);
        }
      }
    };

    let wasOnline = onlineManager.isOnline();
    const restartRetryBudgetAndProcess = () => {
      const uid = useAuthStore.getState().auth?.user?.id;
      if (!uid || !onlineManager.isOnline()) return;
      useVideoStore.getState().resetPendingUploadRetries(uid, processingRef.current);
      void processQueue();
    };

    const unsubscribeOnline = onlineManager.subscribe((isOnline) => {
      const reconnected = !wasOnline && isOnline;
      wasOnline = isOnline;
      if (reconnected) {
        restartRetryBudgetAndProcess();
      } else if (isOnline) {
        void processQueue();
      } else {
        clearRetryTimer();
      }
    });

    let previousCount = useVideoStore.getState().pendingUploads.length;
    const unsubscribeQueue = useVideoStore.subscribe((state) => {
      const nextCount = state.pendingUploads.length;
      const grew = nextCount > previousCount;
      previousCount = nextCount;
      if (grew && onlineManager.isOnline()) {
        void processQueue();
      } else if (nextCount === 0) {
        clearRetryTimer();
      }
    });

    let previousUserId = useAuthStore.getState().auth?.user?.id ?? null;
    const unsubscribeAuth = useAuthStore.subscribe((state) => {
      const nextUserId = state.auth?.user?.id ?? null;
      if (nextUserId && nextUserId !== previousUserId && onlineManager.isOnline()) {
        restartRetryBudgetAndProcess();
      } else if (!nextUserId) {
        clearRetryTimer();
      }
      previousUserId = nextUserId;
    });

    let previousAppState = AppState.currentState;
    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      const cameFromBackground = previousAppState === 'background' && nextState === 'active';
      previousAppState = nextState;
      if (cameFromBackground && onlineManager.isOnline()) {
        restartRetryBudgetAndProcess();
      }
    });

    if (onlineManager.isOnline()) {
      restartRetryBudgetAndProcess();
    }

    return () => {
      isMounted = false;
      clearRetryTimer();
      unsubscribeOnline();
      unsubscribeQueue();
      unsubscribeAuth();
      appStateSubscription.remove();
    };
  }, [queryClient]);
}
