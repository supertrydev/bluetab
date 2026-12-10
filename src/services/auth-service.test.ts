import { createHash, webcrypto } from 'node:crypto';
import { AuthService } from './auth-service';
import * as AuthState from '../utils/auth-state';

const REDIRECT = 'https://hddffdgifegmcilhcnamabcamdbpogdb.chromiumapp.org/';
const FREE = { isActive: false, plan: 'free' as const, productId: null, expiresAt: null, cancelAtPeriodEnd: false };
const SESSION = {
  token: 'session-token',
  expiresAt: '2030-01-01T00:00:00.000Z',
  user: { id: 'u1', email: 'reader@example.test', name: 'Reader', image: null, emailVerified: true, createdAt: '2026-01-01T00:00:00.000Z' },
};

const launch = jest.fn<Promise<string | undefined>, [{ url: string; interactive: boolean }]>();
const fetchMock = jest.fn();
let save: jest.SpyInstance;

const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
/** The sign-in window answers with these parameters, plus the state it was opened with. */
const answerWith = (params: Record<string, string>, base = REDIRECT) => launch.mockImplementation(async ({ url }) => {
  const state = new URL(url).searchParams.get('state')!;
  return `${base}?${new URLSearchParams({ state, ...params }).toString()}`;
});

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  (globalThis as { chrome?: unknown }).chrome = { identity: { getRedirectURL: () => REDIRECT, launchWebAuthFlow: launch } };
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  launch.mockReset();
  fetchMock.mockReset().mockResolvedValue(json(200, SESSION));
  save = jest.spyOn(AuthState, 'saveAuthState').mockResolvedValue(true);
  jest.spyOn(AuthService, 'checkSubscription').mockResolvedValue(FREE);
});

afterEach(() => jest.restoreAllMocks());

describe('AuthService.loginWithBrowser', () => {
  it('opens supertry.net with PKCE, exchanges the code and saves the session', async () => {
    answerWith({ code: 'one-time-code' });

    const result = await AuthService.loginWithBrowser();

    expect(result.success).toBe(true);
    const [{ url, interactive }] = launch.mock.calls[0];
    const start = new URL(url);
    expect(interactive).toBe(true);
    expect(start.origin + start.pathname).toBe('https://supertry.net/extension/connect');
    expect(start.searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(start.searchParams.get('code_challenge_method')).toBe('S256');
    expect(start.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetchMock.mock.calls[0];
    expect(endpoint).toBe('https://supertry.net/api/extension/session');
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit' });
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ code: 'one-time-code', redirect_uri: REDIRECT });
    expect(createHash('sha256').update(body.code_verifier).digest('base64url')).toBe(start.searchParams.get('code_challenge'));
    // The verifier is the secret half: it must never be in the address of the window.
    expect(url).not.toContain(body.code_verifier);

    expect(save).toHaveBeenCalledWith('session-token', 'session-token', SESSION.user, FREE, Date.parse(SESSION.expiresAt));
  });

  it('uses new secrets for every sign-in', async () => {
    answerWith({ code: 'c' });
    await AuthService.loginWithBrowser();
    await AuthService.loginWithBrowser();
    const [first, second] = launch.mock.calls.map(([{ url }]) => new URL(url).searchParams);
    expect(first.get('state')).not.toBe(second.get('state'));
    expect(first.get('code_challenge')).not.toBe(second.get('code_challenge'));
  });

  it.each([
    ['another state', { code: 'c', state: 'someone-else' }, REDIRECT],
    ['another address', { code: 'c' }, 'https://evil.example/'],
    ['a look-alike address', { code: 'c' }, 'https://hddffdgifegmcilhcnamabcamdbpogdb.chromiumapp.org.evil.example/'],
    ['no code', {}, REDIRECT],
    ['an error', { error: 'server_error' }, REDIRECT],
  ])('refuses an answer with %s', async (_name, params, base) => {
    answerWith(params as Record<string, string>, base);
    expect(await AuthService.loginWithBrowser()).toMatchObject({ success: false, errorCode: 'SIGN_IN_FAILED' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it.each(['The user did not approve access.', 'User cancelled or denied access.'])('treats "%s" as cancelled', async (message) => {
    launch.mockRejectedValue(new Error(message));
    expect(await AuthService.loginWithBrowser()).toMatchObject({ success: false, errorCode: 'CANCELLED' });
  });

  it('treats Cancel on the page as cancelled', async () => {
    answerWith({ error: 'access_denied' });
    expect(await AuthService.loginWithBrowser()).toMatchObject({ success: false, errorCode: 'CANCELLED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a window that could not open', async () => {
    launch.mockRejectedValue(new Error('Authorization page could not be loaded.'));
    expect(await AuthService.loginWithBrowser()).toMatchObject({ success: false, errorCode: 'NETWORK_ERROR' });
  });

  it.each([[400, 'SIGN_IN_FAILED'], [429, 'RATE_LIMITED'], [500, 'SIGN_IN_FAILED']])('handles a %s answer to the exchange', async (status, errorCode) => {
    answerWith({ code: 'c' });
    fetchMock.mockResolvedValue(json(status, { error: 'x' }));
    expect(await AuthService.loginWithBrowser()).toMatchObject({ success: false, errorCode });
    expect(save).not.toHaveBeenCalled();
  });

  it.each([new TypeError('Failed to fetch'), new DOMException('slow', 'TimeoutError')])('handles a failed exchange request', async (error) => {
    answerWith({ code: 'c' });
    fetchMock.mockRejectedValue(error);
    expect(await AuthService.loginWithBrowser()).toMatchObject({ success: false, errorCode: 'NETWORK_ERROR' });
  });

  it.each([{}, { token: '' }, { token: 't', user: {} }, null])('refuses an unreadable session %j', async (body) => {
    answerWith({ code: 'c' });
    fetchMock.mockResolvedValue(json(200, body));
    expect(await AuthService.loginWithBrowser()).toMatchObject({ success: false, errorCode: 'SIGN_IN_FAILED' });
    expect(save).not.toHaveBeenCalled();
  });

  it('opens one window when pressed twice, and can be used again afterwards', async () => {
    answerWith({ code: 'c' });
    const [a, b] = await Promise.all([AuthService.loginWithBrowser(), AuthService.loginWithBrowser()]);
    expect(a.success && b.success).toBe(true);
    expect(launch).toHaveBeenCalledTimes(1);
    await AuthService.loginWithBrowser();
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('never logs the code, the verifier or the token', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    answerWith({ code: 'secret-code' });
    await AuthService.loginWithBrowser();
    fetchMock.mockResolvedValue(json(400, {}));
    await AuthService.loginWithBrowser();
    const printed = JSON.stringify([log.mock.calls, (console.error as jest.Mock).mock.calls]);
    const { code_verifier } = JSON.parse(fetchMock.mock.calls[0][1].body);
    for (const secret of ['secret-code', 'session-token', code_verifier]) expect(printed).not.toContain(secret);
  });
});
