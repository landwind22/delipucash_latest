import { registerAuthStore, silentRefresh } from '@/services/tokenRefresh';
import type { AuthData } from '@/utils/auth/store';

describe('silentRefresh session isolation', () => {
  const originalFetch = global.fetch;
  let currentAuth: AuthData | null;
  let setAuth: jest.Mock;

  beforeEach(() => {
    currentAuth = {
      token: 'token-a',
      refreshToken: 'refresh-a',
      user: { id: 'user-a' } as AuthData['user'],
    };
    setAuth = jest.fn((next: AuthData | null) => {
      currentAuth = next;
    });
    registerAuthStore({
      getAuth: () => currentAuth,
      setAuth,
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it.each([401, 403])(
    'does not clear user B auth when user A refresh fails with HTTP %i',
    async (status) => {
      let resolveFetch!: (value: Response) => void;
      global.fetch = jest.fn(
        () => new Promise<Response>((resolve) => { resolveFetch = resolve; }),
      ) as any;

      const refreshPromise = silentRefresh();

      currentAuth = {
        token: 'token-b',
        refreshToken: 'refresh-b',
        user: { id: 'user-b' } as AuthData['user'],
      };

      resolveFetch({ ok: false, status } as Response);
      const result = await refreshPromise;

      expect(result).toBeNull();
      expect(setAuth).not.toHaveBeenCalled();
      expect(currentAuth?.user?.id).toBe('user-b');
    },
  );

  it('clears auth on HTTP 401 when the initiating refresh token is still active', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: false, status: 401 } as Response) as any;

    const result = await silentRefresh();

    expect(result).toBeNull();
    expect(setAuth).toHaveBeenCalledWith(null);
    expect(currentAuth).toBeNull();
  });
});
