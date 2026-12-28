/**
 * Unified Redemption Hooks — Single source of truth for all reward redemption flows.
 *
 * Replaces the divergent paths:
 * - useWithdraw (hooks.ts) for the Withdraw tab
 * - Direct rewardsApi.redeem() calls in reward answer screens
 *
 * Features:
 * - Optimistic TanStack cache + Zustand wallet deduction with rollback
 * - Unified cache invalidation (transactions, rewards, user, userStats)
 * - Burst polling trigger for quick transaction visibility when SSE is down
 * - Durable idempotency key management (survives retry, cleared on success)
 * - Rich error extraction from backend { error, message } responses
 */

import { useCallback, useRef } from 'react';
import { Platform } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { rewardsApi } from './api';
import { queryKeys } from './hooks';
import { transactionQueryKeys } from './transactionHooks';
import { configKeys, DEFAULT_CONFIG, pointsToUgx, type RewardConfig } from './configHooks';
import { clearStoredAppleAttestKey, getDeviceAttestationHeaders } from './deviceAttestation';
import { useAuthStore } from '@/utils/auth/store';
import { useInstantRewardStore } from '@/store/InstantRewardStore';
import { useSSEStore } from '@/store/SSEStore';

export class RedemptionApiError extends Error {
  status?: number;
  code?: string;
  requiresVerification?: boolean;
  maskedPhone?: string;

  constructor(
    message: string,
    meta?: {
      status?: number;
      code?: string;
      requiresVerification?: boolean;
      maskedPhone?: string;
    },
  ) {
    super(message);
    this.name = 'RedemptionApiError';
    this.status = meta?.status;
    this.code = meta?.code;
    this.requiresVerification = meta?.requiresVerification;
    this.maskedPhone = meta?.maskedPhone;
  }
}

export interface ParsedRedemptionError {
  title: string;
  message: string;
  code?: string;
  status?: number;
  requiresVerification: boolean;
  maskedPhone?: string;
  recoverableToDetails: boolean;
}

export function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    if (typeof obj.message === 'string' && obj.message) return obj.message;
    if (typeof obj.error === 'string' && obj.error) return obj.error;
  }
  if (typeof err === 'string' && err) return err;
  return 'Something went wrong. Please try again.';
}

export function parseRedemptionError(err: unknown): ParsedRedemptionError {
  const apiErr = err instanceof RedemptionApiError ? err : null;
  const code = apiErr?.code;
  const status = apiErr?.status;
  const requiresVerification =
    Boolean(apiErr?.requiresVerification) ||
    code === 'PHONE_NOT_VERIFIED' ||
    status === 412;

  if (requiresVerification) {
    return {
      title: 'Verify Your Number',
      message:
        apiErr?.message ||
        'Verify this Mobile Money number with a 6-digit email code before your first withdrawal.',
      code: code || 'PHONE_NOT_VERIFIED',
      status: status ?? 412,
      requiresVerification: true,
      maskedPhone: apiErr?.maskedPhone,
      recoverableToDetails: false,
    };
  }

  if (code === 'INTEGRITY_FAILED' || status === 403) {
    return {
      title: 'Verified App Required',
      message:
        'Withdrawals require the official DelipuCash app from Google Play or the App Store for payout security. Please update or reinstall from the official store and try again.',
      code: code || 'INTEGRITY_FAILED',
      status: status ?? 403,
      requiresVerification: false,
      recoverableToDetails: false,
    };
  }

  if (code === 'VELOCITY_24H' || code === 'VELOCITY_BURST' || status === 429) {
    return {
      title: 'Withdrawal Limit Reached',
      message: extractErrorMessage(err),
      code: code || 'VELOCITY_LIMIT',
      status: status ?? 429,
      requiresVerification: false,
      recoverableToDetails: false,
    };
  }

  if (code === 'PROVIDER_PHONE_MISMATCH' || code === 'INVALID_PHONE') {
    return {
      title: 'Check Phone Number',
      message: extractErrorMessage(err),
      code,
      status,
      requiresVerification: false,
      recoverableToDetails: true,
    };
  }

  return {
    title: 'Redemption Failed',
    message: extractErrorMessage(err),
    code,
    status,
    requiresVerification: false,
    recoverableToDetails: false,
  };
}

// ─── Idempotency Key Generation ──────────────────────────────────────────────

function generateRedemptionKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `rdm-${globalThis.crypto.randomUUID()}`;
  }
  return `rdm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

// ─── Types ───────────────────────────────────────────────────────────────────

export interface RedeemParams {
  /** Points to redeem (universal canonical unit) */
  pointsToRedeem: number;
  /** UGX cash value (derived from points via config rate) */
  cashValue: number;
  /** Mobile money provider */
  provider: 'MTN' | 'AIRTEL';
  /** Phone number for disbursement */
  phoneNumber: string;
  /** Redemption type */
  type: 'CASH' | 'AIRTIME';
  /** Caller-supplied idempotency key for retry persistence */
  idempotencyKey?: string;
}

export interface RedeemResult {
  success: boolean;
  transactionRef?: string;
  message?: string;
  pointsDeducted?: number;
  cashValue?: number;
  provider?: string;
  status?: 'SUCCESSFUL' | 'PENDING' | 'FAILED';
}

// ─── Optimistic Context ──────────────────────────────────────────────────────

interface OptimisticContext {
  previousUser: unknown;
  previousZustandBalance: number;
}

// ─── Hook ────────────────────────────────────────────────────────────────────

export function useRedeem() {
  const queryClient = useQueryClient();
  const idempotencyKeyRef = useRef<string | null>(null);

  const mutation = useMutation<RedeemResult, Error, RedeemParams, OptimisticContext>({
    mutationKey: ['rewards', 'redeem'],

    mutationFn: async (data) => {
      const key = data.idempotencyKey || idempotencyKeyRef.current || generateRedemptionKey();
      idempotencyKeyRef.current = key;

      const attestationHeaders = await getDeviceAttestationHeaders();

      let response = await rewardsApi.redeem({
        pointsToRedeem: data.pointsToRedeem,
        cashValue: data.cashValue,
        provider: data.provider.toUpperCase(),
        phoneNumber: data.phoneNumber,
        type: data.type,
        idempotencyKey: key,
        extraHeaders: attestationHeaders,
      });

      const initialPayload = (response.data && typeof response.data === 'object'
        ? response.data
        : undefined) as Record<string, unknown> | undefined;
      const currentUserId = useAuthStore.getState().auth?.user?.id;
      if (
        !response.success &&
        Platform.OS === 'ios' &&
        initialPayload?.reason === 'device_key_not_registered' &&
        currentUserId
      ) {
        await clearStoredAppleAttestKey(currentUserId);
        const refreshedHeaders = await getDeviceAttestationHeaders();
        response = await rewardsApi.redeem({
          pointsToRedeem: data.pointsToRedeem,
          cashValue: data.cashValue,
          provider: data.provider.toUpperCase(),
          phoneNumber: data.phoneNumber,
          type: data.type,
          idempotencyKey: key,
          extraHeaders: refreshedHeaders,
        });
      }

      if (!response.success) {
        const payload = (response.data && typeof response.data === 'object'
          ? response.data
          : undefined) as Record<string, unknown> | undefined;
        const code = typeof payload?.error === 'string' ? payload.error : undefined;
        if (code === 'IDEMPOTENCY_PREVIOUSLY_FAILED') {
          idempotencyKeyRef.current = null;
        }
        throw new RedemptionApiError(extractErrorMessage(payload || response), {
          status: response.status,
          code,
          requiresVerification: Boolean(payload?.requiresVerification),
          maskedPhone: typeof payload?.phoneNumber === 'string' ? payload.phoneNumber : undefined,
        });
      }

      return response.data as RedeemResult;
    },

    // Optimistic update: immediately deduct points from UI
    onMutate: async (variables) => {
      // Cancel in-flight refetches so they don't overwrite our optimistic value
      await queryClient.cancelQueries({ queryKey: queryKeys.user });

      // Snapshot the previous user data for rollback
      const previousUser = queryClient.getQueryData(queryKeys.user);

      queryClient.setQueryData(queryKeys.user, (old: any) => {
        if (!old) return old;
        const newPoints = Math.max(0, (old.points ?? 0) - variables.pointsToRedeem);
        return {
          ...old,
          points: newPoints,
          ...(old.walletBalance != null ? { walletBalance: newPoints } : {}),
        };
      });

      // Optimistically update Zustand wallet (stored in UGX)
      const store = useInstantRewardStore.getState();
      const previousZustandBalance = store.walletBalance;
      store.updateWalletBalance(Math.max(0, previousZustandBalance - variables.cashValue));

      return { previousUser, previousZustandBalance };
    },

    onError: (_err, _variables, context) => {
      // Rollback TanStack cache
      if (context?.previousUser) {
        queryClient.setQueryData(queryKeys.user, context.previousUser);
      }
      // Rollback Zustand wallet
      if (context?.previousZustandBalance != null) {
        useInstantRewardStore.getState().updateWalletBalance(context.previousZustandBalance);
      }
    },

    onSuccess: (data) => {
      // Clear idempotency key on success (next redemption gets a fresh key)
      idempotencyKeyRef.current = null;

      if (data?.pointsDeducted != null) {
        const currentUser = queryClient.getQueryData(queryKeys.user) as any;
        const rewardConfig =
          (queryClient.getQueryData(configKeys.rewards()) as RewardConfig | undefined) ??
          DEFAULT_CONFIG;
        if (currentUser?.points != null) {
          useInstantRewardStore.getState().syncWalletFromServer(
            pointsToUgx(Math.max(0, currentUser.points), rewardConfig),
          );
        }
      }

      // Unified cache invalidation — covers ALL redemption consumers
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions });
      queryClient.invalidateQueries({ queryKey: queryKeys.rewards });
      queryClient.invalidateQueries({ queryKey: queryKeys.user });
      queryClient.invalidateQueries({ queryKey: queryKeys.userStats });
      queryClient.invalidateQueries({ queryKey: transactionQueryKeys.all });
      queryClient.invalidateQueries({ queryKey: transactionQueryKeys.summary() });

      // Trigger burst polling so the new transaction appears quickly when SSE is down
      useSSEStore.getState().startBurstPolling(120_000);
    },

    onSettled: () => {
      // Always refetch user to ensure final consistency regardless of outcome
      queryClient.invalidateQueries({ queryKey: queryKeys.user });
    },
  });

  // Helper to reset the idempotency key for a fresh redemption flow
  const resetIdempotencyKey = useCallback(() => {
    idempotencyKeyRef.current = null;
  }, []);

  return { ...mutation, resetIdempotencyKey, idempotencyKeyRef };
}

export function useSendPhoneVerificationCode() {
  return useMutation({
    mutationFn: async (phoneNumber: string) => {
      const response = await rewardsApi.sendPhoneVerificationCode(phoneNumber);
      if (!response.success) {
        throw new Error(extractErrorMessage(response.data || response));
      }
      return response.data;
    },
  });
}

export function useVerifyPhoneCode() {
  return useMutation({
    mutationFn: async ({ phoneNumber, code }: { phoneNumber: string; code: string }) => {
      const response = await rewardsApi.verifyPhoneCode(phoneNumber, code);
      if (!response.success) {
        throw new Error(extractErrorMessage(response.data || response));
      }
      return response.data;
    },
  });
}
