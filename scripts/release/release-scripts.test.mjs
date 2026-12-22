// Tests for the release scripts: node --test scripts/release/release-scripts.test.mjs
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const CWS_PUBLISH = fileURLToPath(new URL('./cws-publish.mjs', import.meta.url));
const { changelogSection, toPlainText, fitStoreNotes } = require('./changelog-section.cjs');
const { compare, setPackageVersion, setManifestVersion } = require('./prepare.cjs');

const changelog = `# Changelog

## 2.2.0

### Archive

- A timeline with **filters**: date,
  protection and \`tags\`.
- See [the docs](https://example.com).

## 2.1.0 for Firefox

- Firefox fix.

## 2.1.0 (10 December 2026)

- Sign in with Supertry.
`;

test('changelogSection finds a version, a dated heading and a Firefox-only section', () => {
    assert.match(changelogSection(changelog, '2.2.0'), /^### Archive/);
    assert.equal(changelogSection(changelog, '2.1.0'), '- Sign in with Supertry.');
    assert.equal(changelogSection(changelog, '2.1.0', { firefox: true }), '- Firefox fix.');
    assert.equal(changelogSection(changelog, '9.9.9'), '');
});

test('toPlainText unwraps bullets and drops markdown marks', () => {
    assert.equal(toPlainText(changelogSection(changelog, '2.2.0')),
        'Archive:\n\n• A timeline with filters: date, protection and tags.\n• See the docs (https://example.com).');
});

test('fitStoreNotes keeps whole items within the Firefox Add-ons limit', () => {
    assert.equal(fitStoreNotes('• Short.', '2.4.0'), '• Short.');
    const long = `Archive:\n\n${'• An item of the list.\n'.repeat(200)}\nFixes:\n\n• Last.`;
    const notes = fitStoreNotes(long, '2.4.0');
    assert.ok(notes.length <= 3000 && notes.length > 2900);
    assert.match(notes, /• An item of the list\.\n\nAll changes: https:\S+ \(2\.4\.0\)$/);
});

test('version helpers', () => {
    assert.ok(compare('2.2.0', '2.1.9') > 0);
    assert.ok(compare('2.10.0', '2.9.0') > 0);
    assert.equal(compare('2.1.0', '2.1.0'), 0);
    const lock = '{\n  "name": "bluetab",\n  "version": "2.1.0",\n  "packages": {\n    "": {\n      "name": "bluetab",\n      "version": "2.1.0",\n      "dependencies": { "x": { "version": "2.1.0" } }';
    const next = setPackageVersion(lock, '2.1.0', '2.2.0', 2);
    assert.equal((next.match(/"version": "2\.2\.0"/g) ?? []).length, 2);
    assert.match(next, /"x": \{ "version": "2\.1\.0" \}/);
    assert.equal(setManifestVersion('{ "version": "2.1.0" }', '2.1.0', '2.2.0'), '{ "version": "2.2.0" }');
});

test('cws-publish signs in, uploads, waits for processing and submits for review', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const calls = [];
    let polls = 0;
    const server = createServer((request, response) => {
        let body = '';
        request.setEncoding('latin1');
        request.on('data', chunk => { body += chunk; });
        request.on('end', () => {
            calls.push(`${request.method} ${request.url}`);
            const send = (status, json) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(json)); };
            if (request.url === '/token') {
                const [header, claims, signature] = new URLSearchParams(body).get('assertion').split('.');
                const valid = createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, signature, 'base64url');
                const payload = JSON.parse(Buffer.from(claims, 'base64url'));
                assert.ok(valid);
                assert.equal(payload.scope, 'https://www.googleapis.com/auth/chromewebstore');
                assert.equal(payload.iss, 'release@example.iam.gserviceaccount.com');
                return send(200, { access_token: 'token-1' });
            }
            assert.equal(request.headers.authorization, 'Bearer token-1');
            if (request.url === '/upload/v2/publishers/pub-1/items/item-1:upload') {
                assert.equal(body, 'zip-bytes');
                return send(200, { uploadState: 'IN_PROGRESS' });
            }
            if (request.url === '/v2/publishers/pub-1/items/item-1:fetchStatus') {
                polls += 1;
                return send(200, { lastAsyncUploadState: polls > 1 ? 'SUCCEEDED' : 'IN_PROGRESS' });
            }
            if (request.url === '/v2/publishers/pub-1/items/item-1:publish') {
                assert.deepEqual(JSON.parse(body), { publishType: 'DEFAULT_PUBLISH' });
                return send(200, { state: 'PENDING_REVIEW' });
            }
            send(404, { error: { message: 'unexpected' } });
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const dir = mkdtempSync(join(tmpdir(), 'cws-'));
    writeFileSync(join(dir, 'package.zip'), 'zip-bytes');
    const summaryFile = join(dir, 'summary.md');
    const result = await new Promise(resolve => execFile(process.execPath,
        [CWS_PUBLISH, join(dir, 'package.zip'), '2.2.0'], {
            env: {
                ...process.env,
                CWS_API_BASE: base,
                GOOGLE_TOKEN_URL: `${base}/token`,
                CWS_POLL_MS: '10',
                CWS_PUBLISHER_ID: 'pub-1',
                CWS_EXTENSION_ID: 'item-1',
                CWS_PUBLISH_TYPE: '',
                GITHUB_STEP_SUMMARY: summaryFile,
                CWS_SERVICE_ACCOUNT_JSON: JSON.stringify({
                    client_email: 'release@example.iam.gserviceaccount.com',
                    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
                    token_uri: 'https://oauth2.googleapis.com/token',
                }),
            },
        }, (error, stdout, stderr) => resolve({ error, stdout, stderr })));
    server.close();
    assert.equal(result.error, null, result.stderr);
    assert.deepEqual(calls, [
        'POST /token',
        'POST /upload/v2/publishers/pub-1/items/item-1:upload',
        'GET /v2/publishers/pub-1/items/item-1:fetchStatus',
        'GET /v2/publishers/pub-1/items/item-1:fetchStatus',
        'POST /v2/publishers/pub-1/items/item-1:publish',
    ]);
    assert.match(readFileSync(summaryFile, 'utf8'), /submitted for review \(DEFAULT_PUBLISH\), state PENDING_REVIEW/);
});

test('cws-publish stops when the store reads another version from the package', async () => {
    const server = createServer((request, response) => {
        request.resume();
        request.on('end', () => {
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify(request.url === '/token' ? { access_token: 't' } : { uploadState: 'SUCCEEDED', crxVersion: '2.1.0' }));
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const dir = mkdtempSync(join(tmpdir(), 'cws-'));
    writeFileSync(join(dir, 'package.zip'), 'zip');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const result = await new Promise(resolve => execFile(process.execPath,
        [CWS_PUBLISH, join(dir, 'package.zip'), '2.2.0'], {
            env: {
                ...process.env, CWS_API_BASE: base, GOOGLE_TOKEN_URL: `${base}/token`, CWS_PUBLISHER_ID: 'p', CWS_EXTENSION_ID: 'i',
                CWS_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }),
            },
        }, (error, stdout, stderr) => resolve({ error, stderr })));
    server.close();
    assert.notEqual(result.error, null);
    assert.match(result.stderr, /read version 2\.1\.0 from the package, expected 2\.2\.0/);
});
