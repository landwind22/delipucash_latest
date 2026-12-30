/**
 * Survey Response Hooks
 * TanStack Query hooks for survey responses data fetching
 * 
 * Following industry best practices:
 * - TanStack Query for server state (data fetching, caching, refetching)
 * - Zustand for client-only state (UI preferences, filters, view mode)
 * 
 * This separation ensures:
 * - Automatic caching and deduplication
 * - Background refetching
 * - Optimistic updates
 * - Error handling with retries
 * - Loading states managed automatically
 */

import {
  type QueryClient,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  UseQueryResult,
  useSuspenseQuery,
} from '@tanstack/react-query';
import { useCallback, useMemo, useRef } from 'react';
import type { Survey, SurveyResponse, UploadSurvey } from '@/types';
import { UserRole } from '@/types';
import { useAuthStore } from '@/utils/auth/store';
import { surveyApi } from './surveyApi';

// ============================================================================
// QUERY KEYS
// ============================================================================

export const surveyResponseKeys = {
  all: ['surveyResponses'] as const,
  lists: () => [...surveyResponseKeys.all, 'list'] as const,
  list: (surveyId: string, filters?: ResponseFilters) => 
    [...surveyResponseKeys.lists(), surveyId, filters] as const,
  infiniteList: (surveyId: string, filters?: Omit<ResponseFilters, 'page'>) =>
    [...surveyResponseKeys.all, 'infinite-list', surveyId, filters] as const,
  details: () => [...surveyResponseKeys.all, 'detail'] as const,
  detail: (surveyId: string) => [...surveyResponseKeys.details(), surveyId] as const,
  analytics: (surveyId: string) => [...surveyResponseKeys.all, 'analytics', surveyId] as const,
  ownership: (surveyId: string, userId: string) => 
    [...surveyResponseKeys.all, 'ownership', surveyId, userId] as const,
};

// ============================================================================
// TYPES
// ============================================================================

export interface ResponseFilters {
  page?: number;
  limit?: number;
  startDate?: string;
  endDate?: string;
}

export interface SurveyResponsesData {
  responses: SurveyResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface SurveyAnalyticsData {
  totalResponses: number;
  completionRate: number;
  averageCompletionTime: number;
  responsesByDay: { date: string; count: number }[];
  questionStats: {
    questionId: string;
    questionText: string;
    questionType: string;
    minValue?: number | null;
    maxValue?: number | null;
    answerDistribution: Record<string, number>;
  }[];
}

export interface SurveyWithQuestions extends Survey {
  questions: UploadSurvey[];
}

// ============================================================================
// HOOKS
// ============================================================================

/**
 * Hook to check if user owns a survey
 * Uses caching to prevent redundant ownership checks
 */
export function useSurveyOwnership(
  surveyId: string | undefined,
  userId: string | undefined
): UseQueryResult<boolean, Error> {
  return useQuery({
    queryKey: surveyResponseKeys.ownership(surveyId || '', userId || ''),
    queryFn: async () => {
      if (!surveyId || !userId) return false;
      const role = useAuthStore.getState().auth?.user?.role;
      if (role === UserRole.ADMIN || role === UserRole.MODERATOR) return true;
      const response = await surveyApi.getById(surveyId);
      if (!response.success) {
        throw new Error(response.error || 'Failed to verify survey ownership');
      }
      if (!response.data) return false;
      return response.data.userId === userId;
    },
    enabled: !!surveyId && !!userId,
    staleTime: 1000 * 60 * 10,
    gcTime: 1000 * 60 * 30,
  });
}

/**
 * Hook to fetch survey details with questions
 * Cached for efficiency across components
 */
export function useSurveyWithQuestions(
  surveyId: string | undefined
): UseQueryResult<Survey | null, Error> {
  return useQuery({
    queryKey: surveyResponseKeys.detail(surveyId || ''),
    queryFn: async () => {
      if (!surveyId) return null;
      const response = await surveyApi.getById(surveyId);
      if (!response.success) throw new Error(response.error || 'Failed to fetch survey');
      return response.data || null;
    },
    enabled: !!surveyId,
    staleTime: 1000 * 60 * 5, // 5 minutes
    gcTime: 1000 * 60 * 15, // 15 minutes cache
  });
}

/**
 * Hook to fetch survey responses with pagination
 * Supports filtering by date range
 */
export function useSurveyResponses(
  surveyId: string | undefined,
  filters?: ResponseFilters,
  options?: { enabled?: boolean }
): UseQueryResult<SurveyResponsesData, Error> {
  return useQuery({
    queryKey: surveyResponseKeys.list(surveyId || '', filters),
    queryFn: async () => {
      if (!surveyId) {
        return {
          responses: [],
          pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
        };
      }
      
      const response = await surveyApi.getResponses(
        surveyId,
        filters?.page || 1,
        filters?.limit || 100
      );
      
      if (!response.success) {
        throw new Error(response.error || 'Failed to fetch responses');
      }
      
      // Transform PaginatedResponse to SurveyResponsesData format
      return {
        responses: response.data,
        pagination: response.pagination,
      };
    },
    enabled: options?.enabled !== false && !!surveyId,
    staleTime: 1000 * 60 * 2, // 2 minutes - responses can change
    gcTime: 1000 * 60 * 10, // 10 minutes cache
    refetchOnWindowFocus: true, // Refetch when user returns to tab
    retry: 2,
  });
}

const MAX_LOAD_ALL_PAGES = 50;

export function useInfiniteSurveyResponses(
  surveyId: string | undefined,
  filters?: Omit<ResponseFilters, 'page'>,
  options?: { enabled?: boolean },
) {
  const limit = filters?.limit || 100;
  return useInfiniteQuery({
    queryKey: surveyResponseKeys.infiniteList(surveyId || '', filters),
    initialPageParam: 1,
    queryFn: async ({ pageParam }): Promise<SurveyResponsesData> => {
      if (!surveyId) {
        return {
          responses: [],
          pagination: { page: 1, limit, total: 0, totalPages: 0 },
        };
      }
      const response = await surveyApi.getResponses(surveyId, pageParam, limit);
      if (!response.success) {
        throw new Error(response.error || 'Failed to fetch responses');
      }
      return {
        responses: response.data,
        pagination: response.pagination,
      };
    },
    getNextPageParam: (lastPage) =>
      lastPage.pagination.page < lastPage.pagination.totalPages
        ? lastPage.pagination.page + 1
        : undefined,
    enabled: options?.enabled !== false && !!surveyId,
    staleTime: 1000 * 60 * 2,
    gcTime: 1000 * 60 * 10,
    refetchOnWindowFocus: true,
    retry: 2,
  });
}

/**
 * Hook to fetch survey analytics
 * Computed server-side for efficiency
 */
export function useSurveyAnalytics(
  surveyId: string | undefined,
  options?: { enabled?: boolean }
): UseQueryResult<SurveyAnalyticsData, Error> {
  return useQuery({
    queryKey: surveyResponseKeys.analytics(surveyId || ''),
    queryFn: async () => {
      if (!surveyId) {
        return {
          totalResponses: 0,
          completionRate: 0,
          averageCompletionTime: 0,
          responsesByDay: [],
          questionStats: [],
        };
      }
      
      const response = await surveyApi.getAnalytics(surveyId);
      
      if (!response.success) {
        throw new Error(response.error || 'Failed to fetch analytics');
      }
      
      // Map the API response to SurveyAnalyticsData format
      return {
        totalResponses: response.data.totalResponses,
        completionRate: response.data.completionRate,
        averageCompletionTime: response.data.averageTime,
        responsesByDay: response.data.responsesByDay,
        questionStats: response.data.questionStats.map(stat => ({
          questionId: stat.questionId,
          questionText: stat.questionText,
          questionType: stat.questionType || 'text',
          minValue: stat.minValue ?? null,
          maxValue: stat.maxValue ?? null,
          answerDistribution: stat.responseDistribution.reduce((acc, item) => {
            acc[item.option] = item.count;
            return acc;
          }, {} as Record<string, number>),
        })),
      };
    },
    enabled: options?.enabled !== false && !!surveyId,
    staleTime: 1000 * 60 * 5, // 5 minutes
    gcTime: 1000 * 60 * 15, // 15 minutes cache
  });
}

export function useSurveyResponseData(
  surveyId: string | undefined,
  userId: string | undefined,
  filters?: {
    dateRange?: { startDate: string; endDate: string };
    page?: number;
    limit?: number;
  }
) {
  const activeSurveyIdRef = useRef(surveyId);
  activeSurveyIdRef.current = surveyId;

  const ownership = useSurveyOwnership(surveyId, userId);
  const survey = useSurveyWithQuestions(surveyId);
  const responsesQuery = useInfiniteSurveyResponses(
    surveyId,
    {
      limit: filters?.limit,
      startDate: filters?.dateRange?.startDate,
      endDate: filters?.dateRange?.endDate,
    },
    { enabled: ownership.data === true },
  );
  const analytics = useSurveyAnalytics(surveyId, {
    enabled: ownership.data === true,
  });

  const flattenedResponses = useMemo(() => {
    const pages = responsesQuery.data?.pages;
    if (!pages || pages.length === 0) return [];
    const seen = new Set<string>();
    const merged: SurveyResponse[] = [];
    for (const page of pages) {
      for (const item of page.responses) {
        if (item.id && seen.has(item.id)) continue;
        if (item.id) seen.add(item.id);
        merged.push(item);
      }
    }
    return merged;
  }, [responsesQuery.data?.pages]);

  const pagination = useMemo(() => {
    const pages = responsesQuery.data?.pages;
    if (!pages || pages.length === 0) return undefined;
    return pages[pages.length - 1].pagination;
  }, [responsesQuery.data?.pages]);

  const fetchNextPage = responsesQuery.fetchNextPage;
  const loadAllResponses = useCallback(async () => {
    const targetSurveyId = surveyId;
    let latestPages = responsesQuery.data?.pages ?? [];
    let pagesFetched = latestPages.length;
    let lastPage = latestPages.length > 0 ? latestPages[latestPages.length - 1] : undefined;
    let hasMore = Boolean(lastPage && lastPage.pagination.page < lastPage.pagination.totalPages);
    let stalled = false;

    while (hasMore && pagesFetched < MAX_LOAD_ALL_PAGES) {
      if (activeSurveyIdRef.current !== targetSurveyId) {
        return { loadedCount: 0, totalCount: 0, truncated: false };
      }
      const prevCount = pagesFetched;
      const next = await fetchNextPage();
      if (activeSurveyIdRef.current !== targetSurveyId) {
        return { loadedCount: 0, totalCount: 0, truncated: false };
      }
      if (next.isError) {
        throw next.error || new Error('Failed to load remaining responses');
      }
      const nextPages = next.data?.pages;
      if (!nextPages || nextPages.length <= prevCount) {
        stalled = true;
        break;
      }
      latestPages = nextPages;
      pagesFetched = latestPages.length;
      lastPage = latestPages[latestPages.length - 1];
      hasMore = Boolean(lastPage && lastPage.pagination.page < lastPage.pagination.totalPages);
    }

    const seen = new Set<string>();
    let loadedCount = 0;
    for (const page of latestPages) {
      for (const item of page.responses) {
        if (item.id) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
        }
        loadedCount += 1;
      }
    }
    const totalCount = lastPage?.pagination.total ?? loadedCount;

    return {
      loadedCount,
      totalCount,
      truncated:
        stalled ||
        (hasMore && pagesFetched >= MAX_LOAD_ALL_PAGES) ||
        loadedCount < totalCount,
    };
  }, [fetchNextPage, responsesQuery.data?.pages, surveyId]);

  const isLoading = ownership.isLoading || survey.isLoading;
  const isLoadingResponses = responsesQuery.isLoading || analytics.isLoading;
  const isLoadMoreError = Boolean(responsesQuery.isFetchNextPageError);
  const loadMoreError = isLoadMoreError ? responsesQuery.error : null;
  const isError =
    ownership.isError ||
    survey.isError ||
    (responsesQuery.isError && flattenedResponses.length === 0) ||
    analytics.isError;
  const error =
    ownership.error ||
    survey.error ||
    (flattenedResponses.length === 0 ? responsesQuery.error : null) ||
    analytics.error;

  const dataUpdatedAt = Math.max(
    responsesQuery.dataUpdatedAt || 0,
    analytics.dataUpdatedAt || 0,
    survey.dataUpdatedAt || 0
  );

  return {
    isOwner: ownership.data,
    isCheckingOwnership: ownership.isLoading,
    ownershipError: ownership.error,
    isOwnershipError: ownership.isError,
    isPaused: ownership.fetchStatus === 'paused' || survey.fetchStatus === 'paused',
    survey: survey.data,
    questions: survey.data?.uploads || [],
    responses: flattenedResponses,
    pagination,
    hasNextPage: Boolean(responsesQuery.hasNextPage),
    isFetchingNextPage: responsesQuery.isFetchingNextPage,
    isLoadMoreError,
    loadMoreError,
    fetchNextPage,
    loadAllResponses,
    analytics: analytics.data,
    isLoading,
    isLoadingResponses,
    isFetching: responsesQuery.isFetching || analytics.isFetching || survey.isFetching,
    isRefetching: responsesQuery.isRefetching || analytics.isRefetching,
    isError,
    error,
    dataUpdatedAt,
    refetchResponses: responsesQuery.refetch,
    refetchAnalytics: analytics.refetch,
    refetchAll: () => {
      ownership.refetch();
      responsesQuery.refetch();
      analytics.refetch();
      survey.refetch();
    },
  };
}

export function invalidateSurveyResponseLists(queryClient: QueryClient, surveyId: string) {
  queryClient.invalidateQueries({
    predicate: (query) =>
      Array.isArray(query.queryKey) &&
      query.queryKey[0] === 'surveyResponses' &&
      (query.queryKey[1] === 'list' || query.queryKey[1] === 'infinite-list') &&
      query.queryKey[2] === surveyId,
  });
}

export function useInvalidateSurveyResponses() {
  const queryClient = useQueryClient();
  const invalidateResponses = (surveyId: string) => {
    invalidateSurveyResponseLists(queryClient, surveyId);
  };
  
  return {
    invalidateResponses,
    invalidateAnalytics: (surveyId: string) => {
      queryClient.invalidateQueries({ 
        queryKey: surveyResponseKeys.analytics(surveyId) 
      });
    },
    invalidateAll: (surveyId: string) => {
      queryClient.invalidateQueries({ 
        queryKey: surveyResponseKeys.detail(surveyId) 
      });
      invalidateResponses(surveyId);
      queryClient.invalidateQueries({ 
        queryKey: surveyResponseKeys.analytics(surveyId) 
      });
    },
  };
}

/**
 * Hook to prefetch survey responses
 * Use for optimistic UI when navigating to response screen
 */
export function usePrefetchSurveyResponses() {
  const queryClient = useQueryClient();
  
  return async (surveyId: string, filters?: ResponseFilters) => {
    await Promise.all([
      queryClient.prefetchQuery({
        queryKey: surveyResponseKeys.detail(surveyId),
        queryFn: async () => {
          const response = await surveyApi.getById(surveyId);
          return response.data;
        },
        staleTime: 1000 * 60 * 5,
      }),
      queryClient.prefetchQuery({
        queryKey: surveyResponseKeys.list(surveyId, filters),
        queryFn: async () => {
          const response = await surveyApi.getResponses(
            surveyId,
            filters?.page || 1,
            filters?.limit || 100
          );
          return {
            responses: response.data,
            pagination: response.pagination,
          };
        },
        staleTime: 1000 * 60 * 2,
      }),
    ]);
  };
}

// ============================================================================
// Suspense Hooks (2026 — use inside <Suspense> boundary)
// ============================================================================

/**
 * Suspense-enabled survey detail.
 * Throws promise while loading — guaranteed non-null data on render.
 */
export function useSuspenseSurveyDetail(surveyId: string) {
  return useSuspenseQuery({
    queryKey: surveyResponseKeys.detail(surveyId),
    queryFn: async () => {
      const response = await surveyApi.getById(surveyId);
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Survey not found');
      }
      return response.data;
    },
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 15,
    retry: 2,
  });
}

/**
 * Suspense-enabled survey responses.
 * Throws promise while loading — guaranteed non-null data on render.
 */
export function useSuspenseSurveyResponses(surveyId: string, filters?: ResponseFilters) {
  return useSuspenseQuery({
    queryKey: surveyResponseKeys.list(surveyId, filters),
    queryFn: async (): Promise<SurveyResponsesData> => {
      const response = await surveyApi.getResponses(
        surveyId,
        filters?.page || 1,
        filters?.limit || 100
      );
      if (!response.success) {
        throw new Error(response.error || 'Failed to fetch responses');
      }
      return {
        responses: response.data,
        pagination: response.pagination,
      };
    },
    staleTime: 1000 * 60 * 2,
    gcTime: 1000 * 60 * 10,
    retry: 2,
  });
}

/**
 * Suspense-enabled survey analytics.
 */
export function useSuspenseSurveyAnalytics(surveyId: string) {
  return useSuspenseQuery({
    queryKey: surveyResponseKeys.analytics(surveyId),
    queryFn: async (): Promise<SurveyAnalyticsData> => {
      const response = await surveyApi.getAnalytics(surveyId);
      if (!response.success) {
        throw new Error(response.error || 'Failed to fetch analytics');
      }
      return {
        totalResponses: response.data.totalResponses,
        completionRate: response.data.completionRate,
        averageCompletionTime: response.data.averageTime,
        responsesByDay: response.data.responsesByDay,
        questionStats: response.data.questionStats.map(stat => ({
          questionId: stat.questionId,
          questionText: stat.questionText,
          questionType: stat.questionType || 'text',
          minValue: stat.minValue ?? null,
          maxValue: stat.maxValue ?? null,
          answerDistribution: stat.responseDistribution.reduce((acc, item) => {
            acc[item.option] = item.count;
            return acc;
          }, {} as Record<string, number>),
        })),
      };
    },
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 15,
    retry: 2,
  });
}

export default {
  useSurveyOwnership,
  useSurveyWithQuestions,
  useSurveyResponses,
  useInfiniteSurveyResponses,
  useSurveyAnalytics,
  useSurveyResponseData,
  useInvalidateSurveyResponses,
  usePrefetchSurveyResponses,
  // Suspense variants
  useSuspenseSurveyDetail,
  useSuspenseSurveyResponses,
  useSuspenseSurveyAnalytics,
};
