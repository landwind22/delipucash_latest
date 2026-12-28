/**
 * Quiz Session API and Hooks
 * Handles quiz question fetching, answer submission, points management, and reward redemption
 * REST API integration - No mock data fallbacks
 */

import { useMutation, useQuery, useQueryClient, UseQueryResult, UseMutationResult } from '@tanstack/react-query';
import { 
  QuizQuestion, 
  UserPoints,
  RewardRedemptionRequest,
  RewardRedemptionResult,
  PaymentStatus,
} from '@/types';
import { api, API_ROUTES } from './api';
import {
  pointsToUgx as configPointsToUgx,
  getRedemptionOptions as configGetRedemptionOptions,
  type RewardConfig,
} from './configHooks';

export interface SaveQuizSessionRequest {
  sessionId?: string;
  answers: { questionId: string; selectedAnswer: string; timeTaken: number }[];
  startedAt?: string;
  completedAt?: string;
}

export interface SaveQuizSessionResponse {
  id: string;
  userId: string;
  totalPoints: number;
  correctCount: number;
  incorrectCount: number;
  maxStreak: number;
  currentStreak: number;
  averageTimePerQuestion: number;
  startedAt: string | null;
  completedAt: string;
  skippedAlreadyAttempted?: number;
  replayed?: boolean;
}

async function fetchQuizQuestions(limit: number = 10, category?: string): Promise<QuizQuestion[]> {
  const params: Record<string, string> = { limit: String(limit) };
  if (category) params.category = category;

  const { data } = await api.get<{ questions?: unknown } | unknown[]>(API_ROUTES.quiz.questions, { params });
  const questions = Array.isArray(data) ? data : data?.questions;
  if (!Array.isArray(questions)) {
    return [];
  }

  return questions.map((q: Record<string, unknown>): QuizQuestion => ({
    id: String(q.id || ''),
    text: String(q.text || q.question || ''),
    options: q.options as Record<string, string> | string[] | undefined,
    correctAnswer: (q.correctAnswer || q.answer) as string | string[],
    explanation: q.explanation as string | undefined,
    category: q.category as string | undefined,
    difficulty: (q.difficulty || 'medium') as 'easy' | 'medium' | 'hard',
    pointValue: Number(q.pointValue || q.rewardAmount || 10),
    timeLimit: Number(q.timeLimit || 90),
    type: determineQuestionType(q.options),
  }));
}

function determineQuestionType(options: unknown): QuizQuestion['type'] {
  if (!options) return 'text';
  const optionArray = Array.isArray(options) ? options : Object.values(options as object);
  if (optionArray.length === 2) {
    const normalized = optionArray.map((o) => String(o).toLowerCase());
    if (
      (normalized.includes('true') && normalized.includes('false')) ||
      (normalized.includes('yes') && normalized.includes('no'))
    ) {
      return 'boolean';
    }
  }
  return 'single_choice';
}

async function fetchUserPoints(userId: string): Promise<UserPoints> {
  try {
    const { data } = await api.get<UserPoints>(API_ROUTES.quiz.points(userId));
    return data;
  } catch {
    return {
      userId,
      totalPoints: 0,
      availablePoints: 0,
      redeemedPoints: 0,
      pendingRedemption: 0,
    };
  }
}

async function updateUserPoints(userId: string, pointsToAdd: number, sessionId: string): Promise<UserPoints> {
  const { data } = await api.put<UserPoints>(API_ROUTES.quiz.updatePoints, {
    userId,
    points: pointsToAdd,
    sessionId,
    source: 'quiz_session',
  });
  return data;
}

async function saveQuizSession(session: SaveQuizSessionRequest): Promise<SaveQuizSessionResponse> {
  const { data } = await api.post<SaveQuizSessionResponse>(API_ROUTES.quiz.sessions, session);
  return data;
}

function generateIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

async function redeemReward(request: RewardRedemptionRequest): Promise<RewardRedemptionResult> {
  const idempotencyKey = request.idempotencyKey || generateIdempotencyKey();
  const { data } = await api.post<RewardRedemptionResult>(API_ROUTES.quiz.redeem, {
    ...request,
    idempotencyKey,
  });
  return data;
}

async function initiateDisbursement(
  userId: string,
  amount: number,
  phoneNumber: string,
  provider: 'MTN' | 'AIRTEL',
): Promise<{ success: boolean; reference: string; status: PaymentStatus }> {
  const { data } = await api.post<{ success: boolean; reference: string; status: PaymentStatus }>(
    API_ROUTES.quiz.disburse,
    {
      userId,
      amount,
      phoneNumber,
      provider,
      reason: 'Quiz rewards redemption',
    },
  );
  return data;
}

// ===========================================
// Query Keys
// ===========================================

export const quizQueryKeys = {
  questions: (limit?: number, category?: string) => ['quiz', 'questions', limit, category] as const,
  userPoints: (userId: string) => ['user', 'points', userId] as const,
  session: (sessionId: string) => ['quiz', 'session', sessionId] as const,
  sessions: (userId: string) => ['quiz', 'sessions', userId] as const,
};

// ===========================================
// React Query Hooks
// ===========================================

/**
 * Hook to fetch quiz questions
 */
export function useQuizQuestions(
  limit: number = 10, 
  category?: string,
  enabled: boolean = true
): UseQueryResult<QuizQuestion[], Error> {
  return useQuery({
    queryKey: quizQueryKeys.questions(limit, category),
    queryFn: () => fetchQuizQuestions(limit, category),
    enabled,
    staleTime: 1000 * 60 * 5, // 5 minutes
  });
}

/**
 * Hook to fetch user's points
 */
export function useUserPoints(userId: string): UseQueryResult<UserPoints, Error> {
  return useQuery({
    queryKey: quizQueryKeys.userPoints(userId),
    queryFn: () => fetchUserPoints(userId),
    enabled: !!userId,
    staleTime: 1000 * 30, // 30 seconds
  });
}

/**
 * Hook to update user's points
 */
export function useUpdatePoints(): UseMutationResult<
  UserPoints, 
  Error, 
  { userId: string; pointsToAdd: number; sessionId: string }
> {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: ({ userId, pointsToAdd, sessionId }) => 
      updateUserPoints(userId, pointsToAdd, sessionId),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(quizQueryKeys.userPoints(variables.userId), data);
      queryClient.invalidateQueries({ queryKey: ['user'] });
    },
  });
}

export function useSaveQuizSession(): UseMutationResult<
  SaveQuizSessionResponse,
  Error,
  SaveQuizSessionRequest
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: saveQuizSession,
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: quizQueryKeys.sessions(data.userId) });
      queryClient.invalidateQueries({ queryKey: quizQueryKeys.userPoints(data.userId) });
      queryClient.invalidateQueries({ queryKey: ['quiz', 'questions'] });
      queryClient.invalidateQueries({ queryKey: ['user'] });
      queryClient.invalidateQueries({ queryKey: ['rewards'] });
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
    },
  });
}

/**
 * Hook to redeem rewards
 */
export function useRedeemReward(): UseMutationResult<RewardRedemptionResult, Error, RewardRedemptionRequest> {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: redeemReward,
    onSuccess: (_, variables) => {
      // Unified cache invalidation — keep in sync with useWithdraw in hooks.ts
      queryClient.invalidateQueries({ queryKey: quizQueryKeys.userPoints(variables.userId) });
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['user'] });
      queryClient.invalidateQueries({ queryKey: ['rewards'] });
    },
  });
}

/**
 * Hook to initiate cash disbursement
 */
export function useInitiateDisbursement(): UseMutationResult<
  { success: boolean; reference: string; status: PaymentStatus },
  Error,
  { userId: string; amount: number; phoneNumber: string; provider: 'MTN' | 'AIRTEL' }
> {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: ({ userId, amount, phoneNumber, provider }) => 
      initiateDisbursement(userId, amount, phoneNumber, provider),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: quizQueryKeys.userPoints(variables.userId) });
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
    },
  });
}

// ===========================================
// Points Conversion Utilities
// Delegates to config-driven helpers; accepts optional RewardConfig
// ===========================================

/** UI fallback — overridden by config.minWithdrawalPoints at runtime */
export const MIN_REDEMPTION_POINTS = 50;

/**
 * Convert points to cash value (UGX).
 * Pass `config` for config-driven rate; falls back to legacy 100 UGX/pt.
 */
export function pointsToCash(points: number, config?: RewardConfig | null): number {
  if (config) return configPointsToUgx(points, config);
  return points * 100; // legacy fallback
}

/**
 * Check if user can redeem
 */
export function canRedeem(availablePoints: number, config?: RewardConfig | null): boolean {
  const min = config?.minWithdrawalPoints ?? MIN_REDEMPTION_POINTS;
  return availablePoints >= min;
}

/**
 * Get redemption options based on available points
 */
export function getRedemptionOptions(availablePoints: number, config?: RewardConfig | null): {
  points: number;
  cashValue: number;
  label: string;
}[] {
  if (config) {
    return configGetRedemptionOptions(config)
      .filter(opt => opt.points <= availablePoints)
      .map(opt => ({
        ...opt,
        label: `${opt.points} points = UGX ${opt.cashValue.toLocaleString()}`,
      }));
  }
  // Legacy fallback
  const options = [50, 100, 200, 500, 1000];
  return options
    .filter(pts => pts <= availablePoints)
    .map(pts => ({
      points: pts,
      cashValue: pointsToCash(pts),
      label: `${pts} points = UGX ${pointsToCash(pts).toLocaleString()}`,
    }));
}
