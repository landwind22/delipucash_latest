/**
 * Survey Webhook API Service
 *
 * CRUD + test for survey webhooks.
 */

import { useAuthStore } from '@/utils/auth/store';
import { silentRefresh, isTokenExpiredResponse } from './tokenRefresh';

const rawApiUrl = process.env.EXPO_PUBLIC_API_URL || 'https://delipucash-latest.vercel.app';
const API_BASE_URL = rawApiUrl.replace(/\/+$/, '').replace(/\/api$/i, '');

function getAuthToken(): string | null {
  return useAuthStore.getState().auth?.token || null;
}

function authHeaders(token: string | null = getAuthToken()): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 10000): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchWebhookJson<T extends { success: boolean; message?: string }>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const url = `${API_BASE_URL}${path}`;
  try {
    let res = await fetchWithTimeout(url, {
      ...init,
      headers: { ...(init.headers as Record<string, string> || {}), ...authHeaders() },
    });
    if (isTokenExpiredResponse(res.status)) {
      const refreshed = await silentRefresh();
      if (refreshed) {
        res = await fetchWithTimeout(url, {
          ...init,
          headers: { ...(init.headers as Record<string, string> || {}), ...authHeaders(refreshed.token) },
        });
      }
    }
    const contentType = res.headers?.get?.('content-type');
    const looksJson = !contentType || contentType.includes('application/json');
    const json = looksJson
      ? await res.json().catch(() => null)
      : { message: await res.text() };
    if (res.status === 403 && json?.code === 'INVALID_TOKEN') {
      useAuthStore.getState().setAuth(null);
    }
    if (!looksJson || json === null) {
      return {
        success: false,
        message: `Invalid server response (status ${res.status})`,
      } as T;
    }
    if (!res.ok) {
      return {
        success: false,
        message: json?.message || json?.error || `Request failed with status ${res.status}`,
      } as T;
    }
    return json as T;
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Network error',
    } as T;
  }
}

// ── Types ──────────────────────────────────────────────────────────

export interface SurveyWebhook {
  id: string;
  surveyId: string;
  url: string;
  events: string[];
  secret?: string | null;
  hasSecret?: boolean;
  isActive: boolean;
  lastFired?: string | null;
  lastStatus?: number | null;
  failCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateWebhookPayload {
  url: string;
  events: string[];
  secret?: string;
}

export interface UpdateWebhookPayload {
  url?: string;
  events?: string[];
  secret?: string;
  isActive?: boolean;
}

// ── API Calls ──────────────────────────────────────────────────────

export async function createWebhook(
  surveyId: string,
  payload: CreateWebhookPayload,
): Promise<{ success: boolean; data?: SurveyWebhook; message?: string }> {
  return fetchWebhookJson(`/api/surveys/${surveyId}/webhooks`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listWebhooks(
  surveyId: string,
): Promise<{ success: boolean; data?: SurveyWebhook[]; message?: string }> {
  return fetchWebhookJson(`/api/surveys/${surveyId}/webhooks`);
}

export async function updateWebhook(
  surveyId: string,
  webhookId: string,
  payload: UpdateWebhookPayload,
): Promise<{ success: boolean; data?: SurveyWebhook; message?: string }> {
  return fetchWebhookJson(`/api/surveys/${surveyId}/webhooks/${webhookId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteWebhook(
  surveyId: string,
  webhookId: string,
): Promise<{ success: boolean; message?: string }> {
  return fetchWebhookJson(`/api/surveys/${surveyId}/webhooks/${webhookId}`, {
    method: 'DELETE',
  });
}

export async function testWebhook(
  surveyId: string,
  webhookId: string,
): Promise<{ success: boolean; statusCode?: number; status?: number; message?: string }> {
  return fetchWebhookJson(`/api/surveys/${surveyId}/webhooks/${webhookId}/test`, {
    method: 'POST',
  });
}
