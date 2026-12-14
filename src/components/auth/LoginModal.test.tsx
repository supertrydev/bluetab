/** @jest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LoginModal } from './LoginModal';
import { AuthService } from '@/services/auth-service';
import * as platform from '@/platform/extension-platform';
import type { AuthResult } from '@/types/auth';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/utils/auth-state', () => ({
  getAuthState: jest.fn(async () => ({ isLoggedIn: false, user: null, subscription: null, isPro: false, lastChecked: 0, offlineSince: null })),
}));

let container: HTMLDivElement;
let root: Root;
let signIn: jest.SpyInstance;
let warnings: jest.SpyInstance;
const onClose = jest.fn();
const onSuccess = jest.fn();

const render = (isOpen = true) => act(async () => root.render(<LoginModal isOpen={isOpen} onClose={onClose} onSuccess={onSuccess} />));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const button = () => [...dialog().querySelectorAll('button')].find(node => /withSupertry|signingIn/.test(node.textContent ?? ''))!;
const press = () => act(async () => button().click());
function pendingSignIn() {
  let finish!: (result: AuthResult) => void;
  signIn.mockReturnValue(new Promise<AuthResult>(resolve => { finish = resolve; }));
  return (result: AuthResult) => act(async () => finish(result));
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { chrome?: unknown }).chrome = { storage: { local: { onChanged: { addListener() {}, removeListener() {} } } } };
  onClose.mockReset();
  onSuccess.mockReset();
  signIn = jest.spyOn(AuthService, 'loginWithBrowser').mockResolvedValue({ success: true });
  warnings = jest.spyOn(console, 'error').mockImplementation(() => {});
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await render();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  jest.restoreAllMocks();
});

it('has one sign-in button and no fields', () => {
  expect(dialog().querySelectorAll('input')).toHaveLength(0);
  // The other button is the dialog's own close button.
  expect([...dialog().querySelectorAll('button')].filter(node => node.textContent?.includes('auth.'))).toEqual([button()]);
  expect(button().textContent).toBe('auth.login.withSupertry');
  expect(dialog().textContent).not.toMatch(/password|forgot|createAccount/i);
});

it('signs in, tells the caller and closes', async () => {
  await press();
  expect(signIn).toHaveBeenCalledTimes(1);
  expect(onSuccess).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('is busy while the window is open', async () => {
  const finish = pendingSignIn();
  await press();
  expect(button().disabled).toBe(true);
  expect(button().textContent).toContain('auth.login.signingIn');
  await finish({ success: true });
  expect(onSuccess).toHaveBeenCalledTimes(1);
});

it('goes back to normal without an error when cancelled', async () => {
  signIn.mockResolvedValue({ success: false, errorCode: 'CANCELLED', error: 'Sign-in window closed' });
  await press();
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(button().disabled).toBe(false);
  expect(onClose).not.toHaveBeenCalled();
});

it.each([
  ['WINDOW_ALREADY_OPEN', 'auth.login.windowAlreadyOpen'],
  ['NETWORK_ERROR', 'auth.login.networkError'],
  ['RATE_LIMITED', 'auth.login.rateLimited'],
  ['SIGN_IN_FAILED', 'auth.login.failed'],
  [undefined, 'auth.login.failed'],
])('shows the translated message for %s and clears it on the next try', async (errorCode, key) => {
  signIn.mockResolvedValueOnce({ success: false, errorCode, error: 'internal detail' });
  await press();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(key);
  await press();
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it('asks for the Firefox consent before anything else and stops without it', async () => {
  jest.spyOn(platform, 'requestAccountDataConsent').mockResolvedValue(false);
  await press();
  expect(signIn).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('auth.login.consentDenied');
});

it.each([
  ['with its close button', () => act(async () => [...dialog().querySelectorAll('button')].find(node => node !== button())!.click())],
  ['by its parent', () => render(false)],
])('does not run the follow-up when closed %s while the window is open', async (_name, close) => {
  const finish = pendingSignIn();
  await press();
  await close();
  onClose.mockClear();
  await finish({ success: true });
  expect(onSuccess).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it('still reports success when the parent re-renders as signed in and drops the modal', async () => {
  const finish = pendingSignIn();
  await press();
  await act(async () => root.render(null));
  await finish({ success: true });
  expect(onSuccess).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(warnings).not.toHaveBeenCalled();
});

it('finishes normally when closed and opened again before the window is done', async () => {
  const finish = pendingSignIn();
  await press();
  await render(false);
  await render(true);
  await finish({ success: true });
  expect(onSuccess).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});
