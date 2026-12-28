import { useCallback, useEffect, useRef } from 'react';
import { Platform } from 'react-native';

const IOS_DISMISS_FALLBACK_MS = 350;

export function useChainedModal() {
  const pendingActionRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);

  const clearScheduled = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const runPendingAction = useCallback(() => {
    clearScheduled();
    const action = pendingActionRef.current;
    if (!action) return;
    pendingActionRef.current = null;
    action();
  }, [clearScheduled]);

  const scheduleAfterClose = useCallback(
    (closeCurrent: () => void, openNext: () => void) => {
      clearScheduled();
      pendingActionRef.current = openNext;
      closeCurrent();

      if (Platform.OS === 'ios') {
        timerRef.current = setTimeout(runPendingAction, IOS_DISMISS_FALLBACK_MS);
      } else {
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          runPendingAction();
        });
      }
    },
    [clearScheduled, runPendingAction],
  );

  useEffect(() => {
    return () => {
      clearScheduled();
      pendingActionRef.current = null;
    };
  }, [clearScheduled]);

  return {
    scheduleAfterClose,
    handleModalDismiss: runPendingAction,
  };
}
