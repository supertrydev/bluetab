/**
 * @module utils/pkce
 *
 * WHY: OAuth sign-ins from the extension (Supertry account, integrations) need
 *      the same PKCE and state values.
 *
 * WHAT: randomBase64Url() and generatePKCE() on Web Crypto.
 */

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

/** 32 random bytes as base64url (43 characters). */
export function randomBase64Url(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/**
 * Generate a PKCE code_verifier and code_challenge pair (RFC 7636, S256).
 * code_verifier: 32 random bytes as base64url
 * code_challenge: base64url(SHA-256(verifier))
 */
export async function generatePKCE(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomBase64Url();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}
