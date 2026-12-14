#!/usr/bin/env node
/**
 * Upload a package to the Chrome Web Store and submit it for review
 * (Chrome Web Store API v2, service account).
 *
 *   node scripts/release/cws-publish.mjs <package.zip> <X.Y.Z>
 *
 * Environment:
 *   CWS_SERVICE_ACCOUNT_JSON  the service account's JSON key (secret)
 *   CWS_PUBLISHER_ID          Developer Dashboard → Publisher → Settings
 *   CWS_EXTENSION_ID          the store item ID
 *   CWS_PUBLISH_TYPE          DEFAULT_PUBLISH (default): the version goes live as soon as
 *                             the review approves it. STAGED_PUBLISH: after approval it
 *                             waits for "Publish" in the dashboard.
 * For tests: CWS_API_BASE and GOOGLE_TOKEN_URL replace the Google endpoints.
 */
import { createSign } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';

const API = process.env.CWS_API_BASE ?? 'https://chromewebstore.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const PUBLISH_TYPES = new Set(['STAGED_PUBLISH', 'DEFAULT_PUBLISH']);
const POLL_MS = Number(process.env.CWS_POLL_MS ?? 5000);
const POLL_LIMIT_MS = 5 * 60 * 1000;

function fail(message) {
    console.error(`::error::${message}`);
    process.exit(1);
}

function summary(line) {
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

const base64url = value => Buffer.from(value).toString('base64url');

async function accessToken(account) {
    const audience = account.token_uri ?? 'https://oauth2.googleapis.com/token';
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(JSON.stringify({
        iss: account.client_email, scope: SCOPE, aud: audience, iat: now, exp: now + 3600,
    }))}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(account.private_key, 'base64url');
    const response = await fetch(process.env.GOOGLE_TOKEN_URL ?? audience, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion: `${unsigned}.${signature}`,
        }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.access_token) {
        fail(`Google sign-in of the service account failed (HTTP ${response.status}): ${body.error ?? ''} ${body.error_description ?? ''}`.trim());
    }
    return body.access_token;
}

async function call(token, method, url, body, contentType) {
    const response = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(contentType ? { 'Content-Type': contentType } : {}) },
        body,
    });
    const text = await response.text();
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text.slice(0, 500) }; }
    if (!response.ok) fail(`${method} ${new URL(url).pathname} failed (HTTP ${response.status}): ${JSON.stringify(json.error ?? json)}`);
    return json;
}

async function main() {
    const [zipPath, version] = process.argv.slice(2);
    if (!zipPath || !/^\d+\.\d+\.\d+$/.test(version ?? '')) fail('Usage: cws-publish.mjs <package.zip> <X.Y.Z>');
    const { CWS_SERVICE_ACCOUNT_JSON: keyJson, CWS_PUBLISHER_ID: publisher, CWS_EXTENSION_ID: item } = process.env;
    const publishType = process.env.CWS_PUBLISH_TYPE || 'DEFAULT_PUBLISH';
    if (!keyJson || !publisher || !item) fail('CWS_SERVICE_ACCOUNT_JSON, CWS_PUBLISHER_ID and CWS_EXTENSION_ID are required.');
    if (!PUBLISH_TYPES.has(publishType)) fail(`CWS_PUBLISH_TYPE must be STAGED_PUBLISH or DEFAULT_PUBLISH, not ${publishType}.`);
    let account;
    try { account = JSON.parse(keyJson); } catch { fail('CWS_SERVICE_ACCOUNT_JSON is not valid JSON.'); }
    if (!account.client_email || !account.private_key) fail('CWS_SERVICE_ACCOUNT_JSON has no client_email or private_key.');

    const token = await accessToken(account);
    const itemPath = `publishers/${encodeURIComponent(publisher)}/items/${encodeURIComponent(item)}`;

    let upload = await call(token, 'POST', `${API}/upload/v2/${itemPath}:upload`, readFileSync(zipPath), 'application/zip');
    const started = Date.now();
    let state = upload.uploadState;
    while (state === 'IN_PROGRESS' || state === 'UPLOAD_IN_PROGRESS') {
        if (Date.now() - started > POLL_LIMIT_MS) fail('The Chrome Web Store did not finish processing the upload within 5 minutes.');
        await new Promise(resolve => setTimeout(resolve, POLL_MS));
        const status = await call(token, 'GET', `${API}/v2/${itemPath}:fetchStatus`);
        state = status.lastAsyncUploadState;
        upload = { ...upload, uploadState: state };
    }
    if (state !== 'SUCCEEDED') fail(`Chrome Web Store upload ended in state ${state}: ${JSON.stringify(upload)}`);
    if (upload.crxVersion && upload.crxVersion !== version) fail(`The store read version ${upload.crxVersion} from the package, expected ${version}.`);
    summary(`Chrome Web Store: uploaded ${version}.`);

    const published = await call(token, 'POST', `${API}/v2/${itemPath}:publish`, JSON.stringify({ publishType }), 'application/json');
    for (const warning of published.warningInfo?.warnings ?? []) console.log(`::warning::${warning.reason}: ${warning.description}`);
    summary(`Chrome Web Store: submitted for review (${publishType}), state ${published.state ?? 'unknown'}.`);
    if (publishType === 'STAGED_PUBLISH') {
        summary('After approval, open the Developer Dashboard and press Publish to release it.');
    }
}

await main();
