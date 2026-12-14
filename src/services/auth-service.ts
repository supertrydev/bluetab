/**
 * @module services/auth-service
 *
 * WHY: Communicate with Supertry API for authentication.
 *      Handles login, logout, token refresh, and subscription checks.
 *
 * WHAT: Provides AuthService class with static methods for:
 *       - Sign-in through supertry.net in the browser's sign-in window
 *       - Session management
 *       - Subscription status checks
 *       - Token refresh
 *       - Auto-sync setup on login
 *
 * HOW: Uses fetch API to call Supertry endpoints.
 *      Stores tokens encrypted via auth-state.ts.
 *      Triggers auto-sync setup after successful login.
 *
 * NOT: Does not handle UI - use auth components for that.
 */

import { config } from '../config/config'
import * as AuthState from '../utils/auth-state'
import { generatePKCE, randomBase64Url } from '../utils/pkce'
import type { AuthResult, SubscriptionStatus, User, AuthSession } from '../types/auth'

/** Answer of POST /api/extension/session. */
interface ExtensionSessionResponse {
    token: string
    expiresAt?: string
    user: Partial<User> & { id: string; email: string }
}

function isExtensionSession(value: unknown): value is ExtensionSessionResponse {
    const data = value as Partial<ExtensionSessionResponse> | null
    return typeof data?.token === 'string' && data.token !== ''
        && typeof data.user?.id === 'string' && typeof data.user.email === 'string'
}

/** Closing the sign-in window rejects the call; Chrome and Firefox word it differently. */
const WINDOW_CLOSED = /did not approve|cancell?ed|denied access|access[_ ]denied|(?:window|popup)(?: was| has been)?[_ ]closed|user closed/i
const WINDOW_ALREADY_OPEN = /only one web auth flow is allowed at a time|(?:web auth flow|sign-in window) (?:is )?already (?:open|in progress)/i
const NETWORK_FAILURE = /page could not be loaded|load[_ ]failed|network(?:[_ -]?error| request failed)|failed to fetch|fetch failed|timed?[_ -]?out|net::err_|err_(?:connection_|name_not_resolved|internet_disconnected)|ns_error_(?:net_|connection_|unknown_host|offline)/i

export class AuthService {
    private static signInInProgress: Promise<AuthResult> | null = null

    /**
     * Sign in on supertry.net (Google, GitHub or email) in the browser's sign-in
     * window. OAuth authorization code with PKCE: the window hands back a one-time
     * code that only this call can exchange for the extension's own session.
     * A second call while a window is open joins the first one.
     */
    static loginWithBrowser(): Promise<AuthResult> {
        this.signInInProgress ??= this.runBrowserSignIn().finally(() => {
            this.signInInProgress = null
        })
        return this.signInInProgress
    }

    private static async runBrowserSignIn(): Promise<AuthResult> {
        const failed = (errorCode: AuthResult['errorCode'], error: string): AuthResult => {
            if (errorCode !== 'CANCELLED') console.error('[BlueTab][Auth] Sign-in failed:', error)
            return { success: false, errorCode, error }
        }

        try {
            const redirectUri = chrome.identity.getRedirectURL()
            const state = randomBase64Url()
            const { verifier, challenge } = await generatePKCE()
            const url = new URL(config.supertry.connectPath, config.supertry.baseUrl)
            url.search = new URLSearchParams({
                // Firefox reads this exact parameter to know when to close the window.
                redirect_uri: redirectUri,
                state,
                code_challenge: challenge,
                code_challenge_method: 'S256',
            }).toString()

            let redirected: string | undefined
            try {
                redirected = await chrome.identity.launchWebAuthFlow({ url: url.href, interactive: true })
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error)
                if (WINDOW_ALREADY_OPEN.test(message)) return failed('WINDOW_ALREADY_OPEN', message)
                if (!NETWORK_FAILURE.test(String(error)) && WINDOW_CLOSED.test(message)) {
                    return failed('CANCELLED', 'Sign-in window closed')
                }
                throw error
            }
            if (!redirected) return failed('CANCELLED', 'Sign-in window closed')

            if (!redirected.startsWith(redirectUri)) return failed('SIGN_IN_FAILED', 'Unexpected sign-in address')
            const answer = new URL(redirected).searchParams
            if (answer.get('state') !== state) {
                return failed('SIGN_IN_FAILED', 'Sign-in answer does not match this request')
            }
            if (answer.get('error') === 'access_denied') return failed('CANCELLED', 'Sign-in cancelled')
            const code = answer.get('code')
            if (!code) return failed('SIGN_IN_FAILED', 'Supertry sent no sign-in code')

            const response = await fetch(`${config.supertry.baseUrl}${config.supertry.sessionEndpoint}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // The session comes from the code alone, never from supertry.net cookies.
                credentials: 'omit',
                body: JSON.stringify({ code, code_verifier: verifier, redirect_uri: redirectUri }),
                signal: AbortSignal.timeout(config.auth.signInTimeoutMs),
            })
            if (response.status === 429) return failed('RATE_LIMITED', 'Too many sign-in attempts')
            if (!response.ok) return failed('SIGN_IN_FAILED', `Supertry refused the sign-in (${response.status})`)

            const data: unknown = await response.json()
            if (!isExtensionSession(data)) return failed('SIGN_IN_FAILED', 'Unreadable answer from Supertry')
            return await this.saveSession(data)
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            return failed(NETWORK_FAILURE.test(String(error)) ? 'NETWORK_ERROR' : 'SIGN_IN_FAILED', message)
        }
    }

    private static async saveSession(session: ExtensionSessionResponse): Promise<AuthResult> {
        const user: User = {
            id: session.user.id,
            email: session.user.email,
            name: session.user.name ?? null,
            image: session.user.image ?? null,
            emailVerified: session.user.emailVerified ?? false,
            createdAt: session.user.createdAt ?? new Date().toISOString(),
        }

        // Check subscription
        const subscription = await this.checkSubscription(session.token, user.id)

        // Default 7 days if the server sends no readable date
        const serverExpiry = session.expiresAt ? Date.parse(session.expiresAt) : NaN
        const expiresAt = Number.isNaN(serverExpiry) ? Date.now() + 7 * 24 * 60 * 60 * 1000 : serverExpiry

        const saved = await AuthState.saveAuthState(session.token, session.token, user, subscription, expiresAt)
        if (!saved) return { success: false, errorCode: 'SIGN_IN_FAILED', error: 'Failed to save session' }

        return { success: true, session: { user, token: session.token, expiresAt } }
    }

    /**
     * Logout and clear session
     */
    static async logout(): Promise<void> {
        try {
            const token = await AuthState.getAccessToken()

            if (token) {
                // Notify server (best effort)
                await fetch(`${config.supertry.baseUrl}${config.supertry.authEndpoint}/sign-out-token`, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                    },
                    signal: AbortSignal.timeout(config.auth.signInTimeoutMs),
                }).catch(() => {
                    // Ignore server errors during logout
                })
            }
        } finally {
            // Clear sync session data via service worker message (same reason as autoSetup)
            try {
                await chrome.runtime.sendMessage({ type: 'SYNC_CLEAR_ON_LOGOUT' })
            } catch {
                console.warn('[BlueTab][Auth] Failed to send SYNC_CLEAR_ON_LOGOUT to service worker')
            }

            await AuthState.clearAuthState()
            console.log('[BlueTab][Auth] Logged out')
        }
    }

    /**
     * Get current session
     */
    static async getSession(): Promise<AuthSession | null> {
        const authState = await AuthState.getAuthState()

        if (!authState.isLoggedIn || !authState.user) {
            return null
        }

        const token = await AuthState.getAccessToken()
        if (!token) {
            return null
        }

        return {
            user: authState.user,
            token,
            expiresAt: authState.lastChecked + config.auth.sessionCheckInterval,
        }
    }

    /**
     * Check subscription status from Supertry
     */
    static async checkSubscription(token?: string, signingInUserId?: string): Promise<SubscriptionStatus> {
        const defaultFree: SubscriptionStatus = {
            isActive: false,
            plan: 'free',
            productId: null,
            expiresAt: null,
            cancelAtPeriodEnd: false,
        }
        const signal = AbortSignal.timeout(config.auth.signInTimeoutMs)

        try {
            const accessToken = token || await AuthState.getAccessToken()

            if (!accessToken) {
                return defaultFree
            }

            const response = await fetch(`${config.supertry.baseUrl}${config.supertry.subscriptionEndpoint}`, {
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${accessToken}`,
                },
                signal,
            })

            if (!response.ok) {
                return defaultFree
            }

            const data = await response.json()

            console.log('[BlueTab][Auth] Subscription API raw response:', JSON.stringify(data, null, 2))

            // Handle different response formats
            const subscription = data.subscription || data

            console.log('[BlueTab][Auth] Parsed subscription object:', JSON.stringify(subscription, null, 2))

            const isActive = subscription.status === 'active' || subscription.isActive || false

            const status: SubscriptionStatus = {
                isActive,
                plan: subscription.plan || (isActive || subscription.productId ? 'pro' : 'free'),
                productId: subscription.productId || null,
                expiresAt: subscription.periodEnd || subscription.expiresAt || null,
                cancelAtPeriodEnd: subscription.cancelAtPeriodEnd || false,
            }

            console.log('[BlueTab][Auth] Computed subscription status:', JSON.stringify(status, null, 2))

            // Update stored subscription
            await AuthState.updateSubscription(status)

            return status
        } catch (error) {
            console.error('[BlueTab][Auth] Subscription check failed:', error)
            if (signal.aborted && signingInUserId !== undefined) {
                const stored = await AuthState.getAuthState()
                if (stored.user?.id === signingInUserId) return stored.subscription ?? defaultFree
            }
            return defaultFree
        }
    }

    /**
     * Force-refresh the token regardless of local expiry.
     * Use this when the server has already returned 401 (reactive refresh).
     * Distinguishes between a truly invalid session (401) and transient errors (5xx, network).
     */
    static async forceRefreshToken(): Promise<{ success: boolean; sessionInvalid: boolean }> {
        try {
            const token = await AuthState.getAccessToken()
            if (!token) {
                return { success: false, sessionInvalid: true }
            }

            const response = await fetch(`${config.supertry.baseUrl}${config.supertry.authEndpoint}/refresh`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                },
                signal: AbortSignal.timeout(config.auth.signInTimeoutMs),
            })

            if (!response.ok) {
                if (response.status === 401) {
                    console.log('[BlueTab][Auth] Force refresh rejected (401), clearing session')
                    await AuthState.clearAuthState()
                    return { success: false, sessionInvalid: true }
                }
                console.warn(`[BlueTab][Auth] Force refresh failed with status ${response.status} (transient)`)
                return { success: false, sessionInvalid: false }
            }

            const data = await response.json()
            const newExpiry = data.expiresAt
                ? new Date(data.expiresAt).getTime()
                : Date.now() + (7 * 24 * 60 * 60 * 1000)

            await AuthState.updateTokenExpiry(newExpiry)
            console.log('[BlueTab][Auth] Token force-refreshed successfully')
            return { success: true, sessionInvalid: false }
        } catch (error) {
            console.error('[BlueTab][Auth] Force refresh network error (transient):', error)
            return { success: false, sessionInvalid: false }
        }
    }

    /**
     * Refresh token if needed.
     * Calls POST /api/auth/refresh to extend the session expiry on the server,
     * then updates the local token expiry to match.
     */
    static async refreshTokenIfNeeded(): Promise<boolean> {
        const needsRefresh = await AuthState.needsTokenRefresh()

        if (!needsRefresh) {
            return true
        }

        try {
            const token = await AuthState.getAccessToken()

            if (!token) {
                return false
            }

            const response = await fetch(`${config.supertry.baseUrl}${config.supertry.authEndpoint}/refresh`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                },
                signal: AbortSignal.timeout(config.auth.signInTimeoutMs),
            })

            if (!response.ok) {
                if (response.status === 401) {
                    // Session truly expired or invalid — clear local state
                    console.log('[BlueTab][Auth] Token refresh rejected (401), clearing session')
                    await AuthState.clearAuthState()
                }
                return false
            }

            const data = await response.json()
            const newExpiry = data.expiresAt
                ? new Date(data.expiresAt).getTime()
                : Date.now() + (7 * 24 * 60 * 60 * 1000)

            await AuthState.updateTokenExpiry(newExpiry)

            console.log('[BlueTab][Auth] Token refreshed successfully')
            return true
        } catch (error) {
            console.error('[BlueTab][Auth] Token refresh error:', error)
            return false
        }
    }

    /**
     * Check if user is logged in
     */
    static async isLoggedIn(): Promise<boolean> {
        const authState = await AuthState.getAuthState()
        return authState.isLoggedIn
    }

    /**
     * Check if user has pro subscription
     */
    static async isPro(): Promise<boolean> {
        const authState = await AuthState.getAuthState()
        return authState.isPro
    }
}
