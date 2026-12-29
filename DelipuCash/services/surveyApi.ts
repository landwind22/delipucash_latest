/**
 * Survey API Service
 * Dedicated API layer for survey-related operations
 * REST API integration - No mock data fallbacks
 *
 * Industry best practices:
 * - Typed request/response contracts
 * - Auth token forwarding
 * - Proper error mapping
 * - Request deduplication via TanStack Query (consumer-side)
 */

import {
  ApiResponse,
  Survey,
  SurveyResponse,
  UploadSurvey,
  PaginatedResponse,
} from "@/types";
import { useAuthStore } from '@/utils/auth/store';
import { silentRefresh, isTokenExpiredResponse } from './tokenRefresh';

const getCurrentUserId = (): string | null =>
  useAuthStore.getState().auth?.user?.id || null;

const getAuthToken = (): string | null =>
  useAuthStore.getState().auth?.token || null;

const rawApiUrl = process.env.EXPO_PUBLIC_API_URL || "https://delipucash-latest.vercel.app";
const API_BASE_URL = rawApiUrl.replace(/\/+$/, '').replace(/\/api$/i, '');

// API Routes
const SURVEY_ROUTES = {
  list: "/api/surveys/all",
  get: (id: string) => `/api/surveys/${id}`,
  questions: (id: string) => `/api/surveys/${id}/questions`,
  submit: (id: string) => `/api/surveys/${id}/responses`,
  create: "/api/surveys/upload",
  responses: (id: string) => `/api/surveys/${id}/responses`,
  checkAttempt: (id: string, userId: string) => `/api/surveys/${id}/attempt?userId=${userId}`,
  byStatus: (status: string) => `/api/surveys/status/${status}`,
  analytics: (id: string) => `/api/surveys/${id}/analytics`,
  delete: (id: string) => `/api/surveys/${id}`,
  update: (id: string) => `/api/surveys/${id}`,
  importPreview: "/api/surveys/import/preview",
  importSample: (format: string) => `/api/surveys/import/samples/${format}`,
} as const;

// Survey attempt status interface
export interface SurveyAttemptStatus {
  hasAttempted: boolean;
  attemptedAt: string | null;
  message: string;
}

// Survey submission response
export interface SurveySubmissionResult {
  success: boolean;
  submitted: boolean;
  reward: number;
  /** Config-driven points credited at submission (what the UI shows) */
  pointsAwarded?: number;
  /** UGX equivalent of pointsAwarded at the config conversion rate */
  cashEquivalent?: number;
  responseId?: string;
  submittedAt?: string;
  message: string;
  alreadyAttempted?: boolean;
}

const REQUEST_TIMEOUT_MS = 30_000;
const IMPORT_TIMEOUT_MS = 60_000;
const TIMEOUT_ERROR_MESSAGE = 'Request timed out. Please check your connection and try again.';

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

async function fetchAndParseWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  skipBodyOnStatus?: (status: number) => boolean,
): Promise<{ response: Response; looksJson: boolean; json: any; skippedBody: boolean }> {
  const controller = new AbortController();
  let timedOut = false;
  const externalSignal = init.signal;

  let rejectOnAbort!: (reason?: unknown) => void;
  const abortPromise = new Promise<never>((_, reject) => {
    rejectOnAbort = reject;
  });

  const onControllerAbort = () => {
    rejectOnAbort(timedOut ? new Error(TIMEOUT_ERROR_MESSAGE) : createAbortError());
  };
  const onExternalAbort = () => controller.abort();

  controller.signal.addEventListener('abort', onControllerAbort, { once: true });
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    if (!controller.signal.aborted) {
      timedOut = true;
      controller.abort();
    }
  }, timeoutMs);

  try {
    const response = await Promise.race([
      fetch(url, { ...init, signal: controller.signal }),
      abortPromise,
    ]);
    if (skipBodyOnStatus?.(response.status)) {
      controller.signal.removeEventListener('abort', onControllerAbort);
      controller.abort();
      return { response, looksJson: false, json: null, skippedBody: true };
    }
    const contentType = response.headers?.get?.('content-type');
    const looksJson = !contentType || contentType.includes('application/json');
    const json = await Promise.race([
      looksJson
        ? response.json().catch((err) => {
            if (controller.signal.aborted) throw err;
            return null;
          })
        : response.text().then((message) => ({ message })),
      abortPromise,
    ]);
    return { response, looksJson, json, skippedBody: false };
  } catch (error) {
    if (timedOut) {
      throw new Error(TIMEOUT_ERROR_MESSAGE);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', onControllerAbort);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function fetchJson<T>(
  path: string,
  init?: RequestInit,
  authToken?: string | null
): Promise<ApiResponse<T>> {
  const url = `${API_BASE_URL}${path}`;
  const { headers: initHeaders, ...initRest } = init || {};
  const safeInitHeaders =
    initHeaders && typeof initHeaders === 'object' && !Array.isArray(initHeaders)
      ? (initHeaders as Record<string, string>)
      : {};

  const doFetch = async (token: string | null, allowRefreshSkip: boolean) => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...safeInitHeaders,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    return fetchAndParseWithTimeout(
      url,
      { ...initRest, headers },
      REQUEST_TIMEOUT_MS,
      allowRefreshSkip ? isTokenExpiredResponse : undefined,
    );
  };

  try {
    const initialToken = authToken !== undefined ? authToken : getAuthToken();
    let result = await doFetch(initialToken, true);

    if (result.skippedBody) {
      const refreshed = await silentRefresh();
      if (!refreshed) {
        return {
          success: false,
          data: {} as T,
          status: result.response.status,
          error: 'Session expired. Please sign in again.',
        };
      }
      result = await doFetch(refreshed.token, false);
    }

    const { response, looksJson, json } = result;

    if (!looksJson || json === null) {
      return {
        success: false,
        data: {} as T,
        status: response.status,
        error:
          (json && typeof json.message === 'string' && json.message.slice(0, 200)) ||
          `Invalid server response (status ${response.status})`,
      };
    }

    if (response.status === 403 && json?.code === 'INVALID_TOKEN') {
      useAuthStore.getState().setAuth(null);
    }

    if (!response.ok) {
      return {
        success: false,
        data: json as T,
        status: response.status,
        error:
          (typeof json?.message === 'string' && json.message) ||
          (typeof json?.error === 'string' && json.error) ||
          `Request failed with status ${response.status}`,
      };
    }

    return { success: true, data: json as T, status: response.status };
  } catch (error) {
    return {
      success: false,
      data: {} as T,
      error: error instanceof Error ? error.message : "Network error",
    };
  }
}

function unwrapEnvelope<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && !Array.isArray(payload) && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

// Survey statistics interface
export interface SurveyStats {
  totalSurveys: number;
  activeSurveys: number;
  scheduledSurveys: number;
  completedSurveys: number;
  totalResponses: number;
  totalEarnings: number;
  averageCompletionRate: number;
}

// Survey filter options
export interface SurveyFilters {
  status?: "running" | "upcoming" | "scheduled" | "completed" | "all";
  search?: string;
  sortBy?: "newest" | "oldest" | "reward" | "responses";
  category?: string;
  page?: number;
  limit?: number;
}

// Survey with extended details
export interface SurveyWithDetails extends Survey {
  questions: UploadSurvey[];
  questionsCount: number;
  completionRate: number;
  estimatedTime: number;
  category?: string;
  tags?: string[];
}

// Survey analytics interface
export interface SurveyAnalytics {
  surveyId: string;
  title: string;
  totalResponses: number;
  completionRate: number;
  averageTime: number;
  responsesByDay: { date: string; count: number }[];
  questionStats: {
    questionId: string;
    questionText: string;
    questionType?: string;
    minValue?: number | null;
    maxValue?: number | null;
    responseDistribution: { option: string; count: number; percentage: number }[];
  }[];
}

// ===========================================
// Import Preview Types
// ===========================================

export interface ImportPreviewQuestion {
  id: string;
  text: string;
  type: string;
  options: string[];
  required: boolean;
  placeholder?: string;
  minValue?: number;
  maxValue?: number;
  points?: number;
}

export interface ImportInvalidRow {
  rowIndex: number;
  reason: string;
  rawValues: string[];
}

export interface ImportColumnMapping {
  headerIndex: number;
  headerText: string;
  targetField: string | null;
  confidence: number;
}

export interface ServerImportPreviewResponse {
  success: boolean;
  title?: string;
  description?: string;
  questions: ImportPreviewQuestion[];
  warnings: string[];
  errors: string[];
  invalidRows: ImportInvalidRow[];
  columnMappings: ImportColumnMapping[];
}

// ===========================================
// Survey API
// ===========================================
export const surveyApi = {
  /**
   * Get all surveys with optional filtering
   */
  async getAll(filters?: SurveyFilters): Promise<PaginatedResponse<Survey>> {
    const params = new URLSearchParams();
    if (filters?.status && filters.status !== "all") {
      params.append("status", filters.status);
    }
    if (filters?.search) params.append("search", filters.search);
    if (filters?.sortBy) params.append("sortBy", filters.sortBy);
    if (filters?.page) params.append("page", String(filters.page));
    if (filters?.limit) params.append("limit", String(filters.limit));

    const queryString = params.toString();
    const path = queryString ? `${SURVEY_ROUTES.list}?${queryString}` : SURVEY_ROUTES.list;

    const response = await fetchJson<{ data: Survey[]; pagination: any }>(path);
    const items = response.success ? unwrapEnvelope<Survey[]>(response.data) : [];

    return {
      success: response.success,
      data: Array.isArray(items) ? items : [],
      pagination: response.data?.pagination || { page: 1, limit: 10, total: 0, totalPages: 0 },
      error: response.error,
    };
  },

  async getRunning(): Promise<ApiResponse<Survey[]>> {
    const response = await fetchJson<Survey[] | { data: Survey[] }>(SURVEY_ROUTES.byStatus("running"));
    return {
      ...response,
      data: response.success ? unwrapEnvelope<Survey[]>(response.data) ?? [] : [],
    };
  },

  async getUpcoming(): Promise<ApiResponse<Survey[]>> {
    const response = await fetchJson<Survey[] | { data: Survey[] }>(SURVEY_ROUTES.byStatus("upcoming"));
    return {
      ...response,
      data: response.success ? unwrapEnvelope<Survey[]>(response.data) ?? [] : [],
    };
  },

  async getCompleted(): Promise<ApiResponse<Survey[]>> {
    const response = await fetchJson<Survey[] | { data: Survey[] }>(SURVEY_ROUTES.byStatus("completed"));
    return {
      ...response,
      data: response.success ? unwrapEnvelope<Survey[]>(response.data) ?? [] : [],
    };
  },

  /**
   * Get survey by ID
   */
  async getById(surveyId: string): Promise<ApiResponse<Survey | null>> {
    return fetchJson<Survey>(SURVEY_ROUTES.get(surveyId));
  },

  /**
   * Get survey with full details including questions
   */
  async getWithDetails(surveyId: string): Promise<ApiResponse<SurveyWithDetails | null>> {
    return fetchJson<SurveyWithDetails>(`${SURVEY_ROUTES.get(surveyId)}?include=questions`);
  },

  /**
   * Get survey questions
   */
  async getQuestions(surveyId: string): Promise<ApiResponse<UploadSurvey[]>> {
    return fetchJson<UploadSurvey[]>(SURVEY_ROUTES.questions(surveyId));
  },

  /**
   * Submit survey response
   * Backend extracts userId from JWT token
   */
  async submitResponse(
    surveyId: string,
    answers: Record<string, any>,
    startedAt?: string,
  ): Promise<ApiResponse<SurveySubmissionResult>> {
    return fetchJson<SurveySubmissionResult>(
      SURVEY_ROUTES.submit(surveyId),
      {
        method: "POST",
        body: JSON.stringify({
          responses: answers,
          ...(startedAt ? { startedAt } : {}),
        }),
      },
      getAuthToken()
    );
  },

  async checkAttempt(surveyId: string, userId: string): Promise<ApiResponse<SurveyAttemptStatus>> {
    return fetchJson<SurveyAttemptStatus>(SURVEY_ROUTES.checkAttempt(surveyId, userId), undefined, getAuthToken());
  },

  /**
   * Create a new survey
   */
  async create(surveyData: {
    title: string;
    description?: string;
    rewardAmount?: number;
    maxResponses?: number;
    totalBudget?: number;
    startDate?: string;
    endDate?: string;
    questions: Partial<UploadSurvey>[];
  }): Promise<ApiResponse<Survey>> {
    return fetchJson<Survey>(SURVEY_ROUTES.create, {
      method: "POST",
      body: JSON.stringify({ ...surveyData, userId: getCurrentUserId() }),
    }, getAuthToken());
  },

  /**
   * Update survey
   */
  async update(surveyId: string, data: Partial<Survey>): Promise<ApiResponse<Survey>> {
    return fetchJson<Survey>(SURVEY_ROUTES.update(surveyId), {
      method: "PUT",
      body: JSON.stringify(data),
    }, getAuthToken());
  },

  /**
   * Delete survey
   */
  async delete(surveyId: string): Promise<ApiResponse<{ deleted: boolean }>> {
    return fetchJson<{ deleted: boolean }>(SURVEY_ROUTES.delete(surveyId), {
      method: "DELETE",
    }, getAuthToken());
  },

  /**
   * Get survey responses
   */
  async getResponses(surveyId: string, page: number = 1, limit: number = 20): Promise<PaginatedResponse<SurveyResponse>> {
    const response = await fetchJson<{ data: SurveyResponse[]; pagination: any }>(
      `${SURVEY_ROUTES.responses(surveyId)}?page=${page}&limit=${limit}`,
      undefined,
      getAuthToken()
    );

    return {
      success: response.success,
      data: response.data?.data || [],
      pagination: response.data?.pagination || { page: 1, limit: 20, total: 0, totalPages: 0 },
      error: response.error,
    };
  },

  async getAnalytics(surveyId: string): Promise<ApiResponse<SurveyAnalytics>> {
    const response = await fetchJson<SurveyAnalytics | { data: SurveyAnalytics }>(
      SURVEY_ROUTES.analytics(surveyId),
      undefined,
      getAuthToken()
    );
    return {
      ...response,
      data: response.success ? unwrapEnvelope<SurveyAnalytics>(response.data) : (response.data as SurveyAnalytics),
    };
  },

  /**
   * Get survey statistics summary
   */
  async getStats(): Promise<ApiResponse<SurveyStats>> {
    return fetchJson<SurveyStats>("/api/surveys/stats");
  },

  /**
   * Upload file for server-side import preview.
   * Uses FormData (not JSON) since we're sending a file.
   */
  async importPreview(
    fileUri: string,
    fileName: string,
    mimeType: string,
  ): Promise<ApiResponse<ServerImportPreviewResponse>> {
    const token = getAuthToken();
    if (!token) {
      return { success: false, data: {} as ServerImportPreviewResponse, error: 'Not authenticated' };
    }

    const formData = new FormData();
    formData.append('file', {
      uri: fileUri,
      name: fileName,
      type: mimeType,
    } as unknown as Blob);

    const url = `${API_BASE_URL}${SURVEY_ROUTES.importPreview}`;
    const doUpload = (authTok: string, allowRefreshSkip: boolean) =>
      fetchAndParseWithTimeout(
        url,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${authTok}`,
          },
          body: formData,
        },
        IMPORT_TIMEOUT_MS,
        allowRefreshSkip ? isTokenExpiredResponse : undefined,
      );

    try {
      let result = await doUpload(token, true);
      if (result.skippedBody) {
        const refreshed = await silentRefresh();
        if (!refreshed) {
          return {
            success: false,
            data: {} as ServerImportPreviewResponse,
            status: result.response.status,
            error: 'Session expired. Please sign in again.',
          };
        }
        result = await doUpload(refreshed.token, false);
      }
      const { response, looksJson, json } = result;
      if (response.status === 403 && json?.code === 'INVALID_TOKEN') {
        useAuthStore.getState().setAuth(null);
      }
      if (!looksJson || json === null) {
        return {
          success: false,
          data: {} as ServerImportPreviewResponse,
          status: response.status,
          error: `Invalid server response (status ${response.status})`,
        };
      }
      if (!response.ok) {
        return {
          success: false,
          data: json as ServerImportPreviewResponse,
          status: response.status,
          error: json?.message || json?.error || `Import failed with status ${response.status}`,
        };
      }
      return { success: true, data: json as ServerImportPreviewResponse, status: response.status };
    } catch (error) {
      return {
        success: false,
        data: {} as ServerImportPreviewResponse,
        error: error instanceof Error ? error.message : 'Network error',
      };
    }
  },

  /**
   * Get the full URL for downloading a sample import template.
   */
  getImportSampleUrl(format: 'json' | 'csv' | 'tsv'): string {
    return `${API_BASE_URL}${SURVEY_ROUTES.importSample(format)}`;
  },
};

export default surveyApi;
