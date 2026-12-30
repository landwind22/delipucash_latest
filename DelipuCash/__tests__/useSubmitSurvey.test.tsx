/**
 * Regression test for useSubmitSurvey retry behaviour.
 *
 * Submitting a survey response is a non-idempotent POST, and the server enforces a
 * single attempt per user (unique (userId, surveyId) → 409). Auto-retrying a POST
 * whose success response was merely lost would re-submit and surface a confusing
 * "already completed" error, so the mutation is configured with `retry: 0`. A
 * per-mutation `retry` overrides the QueryClient default, so this assertion is
 * meaningful even though the test client also defaults to no retries.
 */
import { renderHook, act, waitFor } from '@testing-library/react-native';
import { onlineManager } from '@tanstack/react-query';
import { createProvidersWrapper, createTestQueryClient } from '@/test-utils';
import { useCreateSurvey, useSubmitSurvey } from '@/services/hooks';
import { surveyResponseKeys } from '@/services/surveyResponseHooks';
import { surveyApi } from '@/services/surveyApi';
import * as tokenRefresh from '@/services/tokenRefresh';

describe('useSubmitSurvey', () => {
  let submitSpy: jest.SpyInstance;

  afterEach(() => submitSpy?.mockRestore());

  it('does NOT retry the POST when the submission fails', async () => {
    submitSpy = jest
      .spyOn(surveyApi, 'submitResponse')
      .mockResolvedValue({ success: false, error: 'network error' } as never);

    const { result } = renderHook(() => useSubmitSurvey(), {
      wrapper: createProvidersWrapper(),
    });

    act(() => {
      result.current.mutate({ surveyId: 's-1', responses: { q1: 'yes' } });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));

    // Called exactly once — a retry would invoke the endpoint a second time.
    expect(submitSpy).toHaveBeenCalledTimes(1);
  });

  it('returns the awarded points on success', async () => {
    submitSpy = jest.spyOn(surveyApi, 'submitResponse').mockResolvedValue({
      success: true,
      data: { pointsAwarded: 10, cashEquivalent: 400, message: 'ok' },
    } as never);

    const { result } = renderHook(() => useSubmitSurvey(), {
      wrapper: createProvidersWrapper(),
    });

    act(() => {
      result.current.mutate({ surveyId: 's-1', responses: { q1: 'yes' } });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pointsAwarded).toBe(10);
    expect(submitSpy).toHaveBeenCalledTimes(1);
  });

  it('forwards optional startedAt to surveyApi.submitResponse', async () => {
    submitSpy = jest.spyOn(surveyApi, 'submitResponse').mockResolvedValue({
      success: true,
      data: { pointsAwarded: 10, cashEquivalent: 400, message: 'ok' },
    } as never);

    const { result } = renderHook(() => useSubmitSurvey(), {
      wrapper: createProvidersWrapper(),
    });

    const startedAt = '2026-12-29T10:00:00.000Z';
    act(() => {
      result.current.mutate({ surveyId: 's-1', responses: { q1: 'yes' }, startedAt });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(submitSpy).toHaveBeenCalledWith('s-1', { q1: 'yes' }, startedAt);
  });

  it('executes immediately when offline instead of pausing silently', async () => {
    submitSpy = jest
      .spyOn(surveyApi, 'submitResponse')
      .mockResolvedValue({ success: false, error: 'offline network error' } as never);

    onlineManager.setOnline(false);
    try {
      const { result } = renderHook(() => useSubmitSurvey(), {
        wrapper: createProvidersWrapper(),
      });

      act(() => {
        result.current.mutate({ surveyId: 's-1', responses: { q1: 'yes' } });
      });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(submitSpy).toHaveBeenCalledTimes(1);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('aborts stalled survey submission requests after timeout', async () => {
    const originalFetch = global.fetch;
    jest.useFakeTimers();
    try {
      global.fetch = jest.fn((_url, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      }) as typeof fetch;

      const pending = surveyApi.submitResponse('s-1', { q1: 'yes' });
      await jest.advanceTimersByTimeAsync(30_000);
      const result = await pending;

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/timed out/i);
    } finally {
      jest.useRealTimers();
      global.fetch = originalFetch;
    }
  });

  it('aborts when response headers arrive but json() body stalls past timeout', async () => {
    const originalFetch = global.fetch;
    jest.useFakeTimers();
    try {
      global.fetch = jest.fn(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: () => new Promise(() => {}),
        } as unknown as Response)
      ) as typeof fetch;

      const pending = surveyApi.submitResponse('s-1', { q1: 'yes' });
      await jest.advanceTimersByTimeAsync(30_000);
      const result = await pending;

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/timed out/i);
    } finally {
      jest.useRealTimers();
      global.fetch = originalFetch;
    }
  });

  it('refreshes and retries on 401 without waiting for a stalled 401 body', async () => {
    const originalFetch = global.fetch;
    const refreshSpy = jest.spyOn(tokenRefresh, 'silentRefresh').mockResolvedValueOnce({
      token: 'fresh-token',
      refreshToken: 'fresh-refresh',
      user: { id: 'u-1' },
    } as never);
    let firstSignal: AbortSignal | null | undefined;
    try {
      global.fetch = jest
        .fn()
        .mockImplementationOnce((_url, init?: RequestInit) => {
          firstSignal = init?.signal;
          return Promise.resolve({
            ok: false,
            status: 401,
            headers: { get: () => 'application/json' },
            json: () => new Promise(() => {}),
          } as unknown as Response);
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 201,
          headers: { get: () => 'application/json' },
          json: () => Promise.resolve({ success: true, submitted: true, pointsAwarded: 10 }),
        } as unknown as Response) as typeof fetch;

      const result = await surveyApi.submitResponse('s-1', { q1: 'yes' });

      expect(firstSignal?.aborted).toBe(true);
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(true);
      expect(result.data?.pointsAwarded).toBe(10);
    } finally {
      refreshSpy.mockRestore();
      global.fetch = originalFetch;
    }
  });

  it('invalidates both list and infinite-list survey response keys on success', async () => {
    submitSpy = jest.spyOn(surveyApi, 'submitResponse').mockResolvedValue({
      success: true,
      data: { pointsAwarded: 10, cashEquivalent: 400, message: 'ok' },
    } as never);
    const queryClient = createTestQueryClient();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useSubmitSurvey(), {
      wrapper: createProvidersWrapper(queryClient),
    });

    act(() => {
      result.current.mutate({ surveyId: 's-1', responses: { q1: 'yes' } });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const predicateCall = invalidateSpy.mock.calls.find(
      ([arg]) => typeof (arg as { predicate?: unknown })?.predicate === 'function',
    );
    const predicate = (predicateCall?.[0] as { predicate: (q: { queryKey: readonly unknown[] }) => boolean }).predicate;
    expect(predicate({ queryKey: surveyResponseKeys.list('s-1') })).toBe(true);
    expect(predicate({ queryKey: surveyResponseKeys.infiniteList('s-1') })).toBe(true);
    expect(predicate({ queryKey: surveyResponseKeys.infiniteList('s-other') })).toBe(false);
    invalidateSpy.mockRestore();
  });
});

describe('useCreateSurvey', () => {
  let createSpy: jest.SpyInstance;

  afterEach(() => createSpy?.mockRestore());

  it('routes survey creation through surveyApi.create and does NOT retry on failure', async () => {
    createSpy = jest
      .spyOn(surveyApi, 'create')
      .mockResolvedValue({ success: false, error: 'timeout' } as never);

    const { result } = renderHook(() => useCreateSurvey(), {
      wrapper: createProvidersWrapper(),
    });

    act(() => {
      result.current.mutate({
        title: 'Test Survey',
        startDate: '2026-12-29T00:00:00.000Z',
        endDate: '2027-01-10T00:00:00.000Z',
        questions: [],
      });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(createSpy).toHaveBeenCalledTimes(1);
  });
});
