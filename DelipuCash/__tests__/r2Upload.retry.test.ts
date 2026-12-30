/**
 * Regression tests for upload resilience (uploadVideoViaPresignedUrl).
 *
 * Before the fix, one transient network blip anywhere in the flow threw the
 * whole upload away:
 * - the R2 PUT had zero retries (a dropped connection lost the transfer), and
 * - the finalize POST had zero retries and no timeout (a single failed JSON
 *   request orphaned an already-completed R2 upload).
 *
 * These tests lock in: transfer retries get a FRESH presigned URL; finalize
 * retries transient 5xx without re-transferring the file; 4xx fails fast;
 * user cancellation is never retried.
 */
import {
  uploadVideoViaPresignedUrl,
  finalizeVideoUploadOnly,
  validateUpload,
} from '@/services/r2UploadService';

const mockSilentRefresh = jest.fn();
jest.mock('@/services/tokenRefresh', () => ({
  isTokenExpiredResponse: (status: number) => status === 401,
  silentRefresh: (...args: unknown[]) => mockSilentRefresh(...args),
  registerAuthStore: jest.fn(),
}));

/** Scripted XHR: each send() consumes the next action from MockXHR.script. */
class MockXHR {
  static instances: MockXHR[] = [];
  static script: ('error' | 'load' | number)[] = [];
  status = 0;
  responseText = '';
  timeout = 0;
  upload = { addEventListener: jest.fn() };
  listeners: Record<string, (() => void)[]> = {};
  constructor() {
    MockXHR.instances.push(this);
  }
  addEventListener(type: string, cb: () => void) {
    (this.listeners[type] ||= []).push(cb);
  }
  open = jest.fn();
  setRequestHeader = jest.fn();
  send = jest.fn(() => {
    const action = MockXHR.script.shift();
    if (!action) return;
    queueMicrotask(() => {
      if (action === 'error') this.fire('error');
      else if (typeof action === 'number') {
        this.status = action;
        this.fire('load');
      } else {
        this.status = 200;
        this.fire('load');
      }
    });
  });
  abort() {
    this.fire('abort');
  }
  fire(type: string) {
    (this.listeners[type] || []).forEach((cb) => cb());
  }
}

/** Route fetch calls: presign returns a numbered URL/key; finalize is scripted. */
let presignCount: number;
let finalizeCalls: any[];
let finalizeResponses: { status: number; body: Record<string, unknown> }[];

const jsonResponse = (status: number, body: Record<string, unknown>) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => 'application/json' },
  text: async () => JSON.stringify(body),
  json: async () => body,
});

describe('uploadVideoViaPresignedUrl — retry resilience', () => {
  const originalXHR = (global as any).XMLHttpRequest;
  const originalFetch = global.fetch;

  beforeEach(() => {
    MockXHR.instances = [];
    MockXHR.script = [];
    presignCount = 0;
    finalizeCalls = [];
    finalizeResponses = [];
    mockSilentRefresh.mockReset();

    (global as any).XMLHttpRequest = MockXHR as any;
    global.fetch = jest.fn(async (url: any, init?: any) => {
      const href = String(url);
      if (href.includes('/api/r2/presign/upload')) {
        presignCount += 1;
        return jsonResponse(200, {
          uploadUrl: `https://r2.example/put/${presignCount}`,
          key: `key-${presignCount}`,
          publicUrl: `https://cdn.example/${presignCount}`,
        });
      }
      if (href.includes('/api/r2/upload/finalize-video')) {
        finalizeCalls.push(JSON.parse(init.body));
        const next = finalizeResponses.shift() ??
          { status: 200, body: { video: { id: 'v1', videoUrl: 'https://cdn.example/1' } } };
        return jsonResponse(next.status, next.body);
      }
      throw new Error(`Unexpected fetch: ${href}`);
    }) as any;
  });

  afterEach(() => {
    (global as any).XMLHttpRequest = originalXHR;
    global.fetch = originalFetch;
  });

  it('retries a failed transfer with a FRESH presigned URL and finalizes with the retry key', async () => {
    MockXHR.script = ['error', 'load']; // first PUT drops, second succeeds

    const result = await uploadVideoViaPresignedUrl('file:///v.mp4', 'u1', { title: 'T' });

    expect(result.success).toBe(true);
    expect(presignCount).toBe(2); // fresh URL per attempt — expired links recover too
    expect(MockXHR.instances[1].open).toHaveBeenCalledWith('PUT', 'https://r2.example/put/2');
    expect(finalizeCalls[0].r2VideoKey).toBe('key-2'); // finalize uses the SUCCESSFUL attempt's key
  }, 15_000);

  it('retries a transient finalize 500 WITHOUT re-transferring the file', async () => {
    MockXHR.script = ['load'];
    finalizeResponses = [
      { status: 500, body: { message: 'upstream hiccup' } },
      { status: 200, body: { video: { id: 'v1', videoUrl: 'https://cdn.example/1' } } },
    ];

    const result = await uploadVideoViaPresignedUrl('file:///v.mp4', 'u1', { title: 'T' });

    expect(result.success).toBe(true);
    expect(finalizeCalls).toHaveLength(2);
    expect(MockXHR.instances).toHaveLength(1); // the expensive upload ran exactly once
  }, 15_000);

  it('fails fast on a non-retryable finalize 4xx', async () => {
    MockXHR.script = ['load'];
    finalizeResponses = [{ status: 400, body: { message: 'Bad metadata' } }];

    await expect(
      uploadVideoViaPresignedUrl('file:///v.mp4', 'u1', { title: 'T' }),
    ).rejects.toThrow('Bad metadata');

    expect(finalizeCalls).toHaveLength(1); // no pointless retries on validation errors
  });

  it('exposes finalizePayload on the error when finalize exhausts retries (queue recovery contract)', async () => {
    MockXHR.script = ['load'];
    finalizeResponses = [
      { status: 500, body: { message: 'down' } },
      { status: 500, body: { message: 'down' } },
      { status: 500, body: { message: 'down' } },
    ];

    const error = await uploadVideoViaPresignedUrl('file:///v.mp4', 'u1', { title: 'T' })
      .then(() => null)
      .catch((e) => e as Error & { finalizePayload?: Record<string, unknown> });

    expect(error).not.toBeNull();
    // The transfer succeeded — the payload lets callers queue a finalize-only
    // retry (idempotent server-side) instead of re-uploading the file.
    expect(error!.finalizePayload).toMatchObject({ r2VideoKey: 'key-1', title: 'T' });
    expect(MockXHR.instances).toHaveLength(1);
  }, 20_000);

  it('finalizeVideoUploadOnly re-sends just the finalize call (no file transfer)', async () => {
    const result = await finalizeVideoUploadOnly({ r2VideoKey: 'key-9', title: 'T' });

    expect(result.success).toBe(true);
    expect(finalizeCalls[0].r2VideoKey).toBe('key-9');
    expect(MockXHR.instances).toHaveLength(0); // no XHR — nothing re-uploaded
    expect(presignCount).toBe(0);
  });

  it('never retries after user cancellation', async () => {
    const controller = new AbortController();
    const promise = uploadVideoViaPresignedUrl(
      'file:///v.mp4',
      'u1',
      { title: 'T' },
      { signal: controller.signal },
    );

    // Wait for presign to resolve and the XHR to be created, then cancel.
    await new Promise((r) => setTimeout(r, 0));
    expect(MockXHR.instances).toHaveLength(1);
    controller.abort();

    await expect(promise).rejects.toThrow(/cancelled/i);
    expect(presignCount).toBe(1); // no fresh presign after a cancel
    expect(MockXHR.instances).toHaveLength(1);
  });

  it('validateUpload returns NETWORK_ERROR on fetch failure instead of FILE_TOO_LARGE', async () => {
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    const res = await validateUpload('u1', 1024, 'clip.mp4', 'video/mp4');
    expect(res.success).toBe(false);
    expect(res.data.error).toBe('NETWORK_ERROR');
  });

  it('fails fast without retrying on permanent presign 413 error', async () => {
    (global.fetch as jest.Mock).mockImplementationOnce(async () => {
      presignCount += 1;
      return jsonResponse(413, { message: 'File too large' });
    });

    await expect(
      uploadVideoViaPresignedUrl('file:///v.mp4', 'u1', { title: 'Big', fileSize: 999_999_999 }),
    ).rejects.toThrow('File too large');

    expect(presignCount).toBe(1);
    expect(MockXHR.instances).toHaveLength(0);
  });

  it('refreshes expired JWT even when 401 occurs on the final finalize attempt', async () => {
    MockXHR.script = ['load'];
    mockSilentRefresh.mockResolvedValueOnce({ token: 'refreshed' });
    finalizeResponses = [
      { status: 500, body: { message: 'hiccup 1' } },
      { status: 500, body: { message: 'hiccup 2' } },
      { status: 401, body: { message: 'Token expired' } },
      { status: 200, body: { video: { id: 'v1', videoUrl: 'https://cdn.example/1' } } },
    ];

    const result = await uploadVideoViaPresignedUrl('file:///v.mp4', 'u1', { title: 'T' });
    expect(result.success).toBe(true);
    expect(mockSilentRefresh).toHaveBeenCalledTimes(1);
    expect(finalizeCalls).toHaveLength(4);
    expect(MockXHR.instances).toHaveLength(1);
  }, 20_000);

  it('requests a fresh presigned URL when R2 PUT returns 403 (expired link)', async () => {
    MockXHR.script = [403, 'load'];

    const result = await uploadVideoViaPresignedUrl('file:///v.mp4', 'u1', { title: 'Expired' });
    expect(result.success).toBe(true);
    expect(presignCount).toBe(2);
    expect(MockXHR.instances).toHaveLength(2);
  }, 15_000);

  it('attaches finalizePayload on finalize 401 when silentRefresh transiently returns null', async () => {
    MockXHR.script = ['load'];
    mockSilentRefresh.mockResolvedValueOnce(null);
    finalizeResponses = [{ status: 401, body: { message: 'Token expired' } }];

    const err = await uploadVideoViaPresignedUrl('file:///v.mp4', 'u1', { title: 'Keep' })
      .then(() => null)
      .catch((e) => e as Error & { finalizePayload?: Record<string, unknown> });

    expect(err).not.toBeNull();
    expect(err!.finalizePayload).toMatchObject({ r2VideoKey: 'key-1', title: 'Keep' });
  });

  it('retries presign timeout as a timeout error instead of treating it as user cancel', async () => {
    jest.useFakeTimers();
    try {
      MockXHR.script = ['load'];
      let calls = 0;
      (global.fetch as jest.Mock).mockImplementation(async (url: any) => {
        const href = String(url);
        if (href.includes('/api/r2/presign/upload')) {
          calls += 1;
          if (calls === 1) {
            return new Promise((_resolve, reject) => {
              const err = new Error('The operation was aborted.');
              err.name = 'AbortError';
              setTimeout(() => reject(err), 15_000);
            });
          }
          presignCount += 1;
          return jsonResponse(200, {
            uploadUrl: 'https://r2.example/put/retry',
            key: 'key-retry',
            publicUrl: 'https://cdn.example/retry',
          });
        }
        return jsonResponse(200, { video: { id: 'v1', videoUrl: 'https://cdn.example/retry' } });
      });

      const promise = uploadVideoViaPresignedUrl('file:///v.mp4', 'u1', { title: 'Timeout' });
      await jest.advanceTimersByTimeAsync(17_000);
      const result = await promise;
      expect(result.success).toBe(true);
      expect(calls).toBe(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('preserves HTTP 413 status on HTML presign response and fails fast in one attempt', async () => {
    (global.fetch as jest.Mock).mockImplementationOnce(async () => {
      presignCount += 1;
      return {
        ok: false,
        status: 413,
        headers: { get: () => 'text/html' },
        text: async () => '<html>Payload Too Large</html>',
        json: async () => {
          throw new SyntaxError('Unexpected token <');
        },
      };
    });

    const err = await uploadVideoViaPresignedUrl('file:///v.mp4', 'u1', { title: 'HTML413' })
      .then(() => null)
      .catch((e) => e as Error & { status?: number });

    expect(err).not.toBeNull();
    expect(err!.status).toBe(413);
    expect(presignCount).toBe(1);
    expect(MockXHR.instances).toHaveLength(0);
  });

  it('preserves HTTP 413 status on HTML validateUpload response', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 413,
      headers: { get: () => 'text/html' },
      text: async () => '<html>Payload Too Large</html>',
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    });

    const res = await validateUpload('u1', 999_999_999, 'huge.mp4', 'video/mp4');
    expect(res.success).toBe(false);
    expect(res.data.error).toBe('NETWORK_ERROR');
    expect(res.status).toBe(413);
  });
});
