/**
 * Survey File Upload API Service
 *
 * Handles file uploads for survey questions of type 'file_upload'.
 * Uses FormData multipart upload with progress tracking.
 */

import { useAuthStore } from '@/utils/auth/store';
import { silentRefresh, isTokenExpiredResponse } from './tokenRefresh';

const rawApiUrl = process.env.EXPO_PUBLIC_API_URL || 'https://delipucash-latest.vercel.app';
const API_BASE_URL = rawApiUrl.replace(/\/+$/, '').replace(/\/api$/i, '');

function getAuthToken(): string | null {
  return useAuthStore.getState().auth?.token || null;
}

function authHeaders(token: string | null = getAuthToken()): Record<string, string> {
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

async function fetchFileJson<T extends { success: boolean; error?: string }>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const url = `${API_BASE_URL}${path}`;
  let response = await fetchWithTimeout(url, {
    ...options,
    headers: { Accept: 'application/json', ...(options.headers as Record<string, string> || {}), ...authHeaders() },
  });
  if (isTokenExpiredResponse(response.status)) {
    const refreshed = await silentRefresh();
    if (refreshed) {
      response = await fetchWithTimeout(url, {
        ...options,
        headers: { Accept: 'application/json', ...(options.headers as Record<string, string> || {}), ...authHeaders(refreshed.token) },
      });
    }
  }
  const contentType = response.headers?.get?.('content-type');
  const looksJson = !contentType || contentType.includes('application/json');
  const result = looksJson ? await response.json().catch(() => null) : null;
  if (response.status === 403 && result?.code === 'INVALID_TOKEN') {
    useAuthStore.getState().setAuth(null);
  }
  if (!looksJson || !result || !response.ok) {
    return {
      success: false,
      error: result?.error || result?.message || `Request failed with status ${response.status}`,
    } as T;
  }
  return result as T;
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 10000): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ============================================================================
// TYPES
// ============================================================================

export interface SurveyFileUploadResult {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  downloadUrl: string;
  uploadedAt: string;
}

export interface UploadProgressEvent {
  loaded: number;
  total: number;
  progress: number; // 0-100
}

export interface UploadOptions {
  onProgress?: (event: UploadProgressEvent) => void;
  /** Abort the in-flight XHR when this fires. */
  signal?: AbortSignal;
}

export const ALLOWED_SURVEY_FILE_TYPES = [
  // Documents
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'text/csv',
  // Images
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  // Archives
  'application/zip',
  'application/x-zip-compressed',
];

export async function uploadSurveyFile(
  surveyId: string,
  questionId: string,
  fileUri: string,
  fileName: string,
  mimeType: string,
  options: UploadOptions = {},
): Promise<{ success: boolean; data?: SurveyFileUploadResult; error?: string; cancelled?: boolean }> {
  const token = getAuthToken();
  if (!token) return { success: false, error: 'Not authenticated' };

  if (!ALLOWED_SURVEY_FILE_TYPES.includes(mimeType)) {
    return {
      success: false,
      error: 'This file type is not supported. Use a PDF, Word/Excel document, text/CSV file, image, or ZIP archive.',
    };
  }

  if (options.signal?.aborted) {
    return { success: false, error: 'Upload cancelled', cancelled: true };
  }

  const sendXhr = (authTok: string) =>
    new Promise<{ status: number; success: boolean; data?: SurveyFileUploadResult; error?: string; cancelled?: boolean }>((resolve) => {
      const formData = new FormData();
      formData.append('file', {
        uri: fileUri,
        name: fileName,
        type: mimeType,
      } as unknown as Blob);
      formData.append('questionId', questionId);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE_URL}/api/surveys/${surveyId}/files`);
      xhr.setRequestHeader('Authorization', `Bearer ${authTok}`);

      const onAbortSignal = () => xhr.abort();
      options.signal?.addEventListener('abort', onAbortSignal);
      const cleanup = () => options.signal?.removeEventListener('abort', onAbortSignal);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && options.onProgress) {
          options.onProgress({
            loaded: event.loaded,
            total: event.total,
            progress: Math.round((event.loaded / event.total) * 100),
          });
        }
      };

      xhr.onload = () => {
        cleanup();
        try {
          const response = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300 && response.success) {
            resolve({ status: xhr.status, success: true, data: response.data });
          } else {
            if (xhr.status === 403 && response?.code === 'INVALID_TOKEN') {
              useAuthStore.getState().setAuth(null);
            }
            resolve({ status: xhr.status, success: false, error: response.error || response.message || 'Upload failed' });
          }
        } catch {
          resolve({ status: xhr.status, success: false, error: 'Failed to parse response' });
        }
      };

      xhr.onabort = () => {
        cleanup();
        resolve({ status: 0, success: false, error: 'Upload cancelled', cancelled: true });
      };

      xhr.onerror = () => {
        cleanup();
        resolve({ status: 0, success: false, error: 'Network error during upload' });
      };

      xhr.send(formData);
    });

  let result = await sendXhr(token);
  if (isTokenExpiredResponse(result.status) && !result.cancelled) {
    const refreshed = await silentRefresh();
    if (refreshed && !options.signal?.aborted) {
      result = await sendXhr(refreshed.token);
    }
  }
  const { status: _status, ...publicResult } = result;
  return publicResult;
}

export async function getSurveyFileDownloadUrl(
  surveyId: string,
  fileId: string,
): Promise<{ success: boolean; data?: SurveyFileUploadResult; error?: string }> {
  try {
    return await fetchFileJson(`/api/surveys/${surveyId}/files/${fileId}`);
  } catch {
    return { success: false, error: 'Failed to fetch download URL' };
  }
}

export async function deleteSurveyFile(
  surveyId: string,
  fileId: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    return await fetchFileJson(`/api/surveys/${surveyId}/files/${fileId}`, { method: 'DELETE' });
  } catch {
    return { success: false, error: 'Failed to delete file' };
  }
}
