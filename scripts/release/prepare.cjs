#!/usr/bin/env node
/**
 * Prepare a release on dev:  npm run release:prepare -- 2.2.0
 *
 * 1. Checks: branch dev, clean tree, same as origin/dev, X.Y.Z above the current version,
 *    tag vX.Y.Z not taken.
 * 2. CHANGELOG.md: renames "## Unreleased" to "## X.Y.Z", or accepts an existing "## X.Y.Z".
 * 3. Minor and major versions: Help → Changes (src/options/components/HelpPage.tsx) must list
 *    X.Y.Z (general/surum-numarasi-proseduru.md, rule 6).
 * 4. Writes X.Y.Z to package.json, package-lock.json and manifest.json.
 * 5. Commits "Bluetab X.Y.Z", pushes dev and opens the dev → main release PR.
 *
 * Merging that PR (merge commit) starts .github/workflows/release.yml.
 * --no-push stops after the commit.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { changelogSection } = require('./changelog-section.cjs');

const root = path.resolve(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const write = (file, text) => fs.writeFileSync(path.join(root, file), text);
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: root, encoding: 'utf8', ...options }).trim();

function fail(message) {
    console.error(`release:prepare: ${message}`);
    process.exit(1);
}

function compare(a, b) {
    const [x, y] = [a, b].map(value => value.split('.').map(Number));
    for (let index = 0; index < 3; index += 1) if (x[index] !== y[index]) return x[index] - y[index];
    return 0;
}

/** Replace the "version" value right after "name": "bluetab" (package.json, both places in the lock file). */
function setPackageVersion(text, from, to, expected) {
    let count = 0;
    const next = text.replace(/("name": "bluetab",\s*"version": ")([^"]+)(")/g, (match, head, value, tail) => {
        if (value !== from) fail(`found version ${value}, expected ${from}`);
        count += 1;
        return `${head}${to}${tail}`;
    });
    if (count !== expected) fail(`expected ${expected} version field(s), found ${count}`);
    return next;
}

function setManifestVersion(text, from, to) {
    const pattern = new RegExp(`("version": ")${from.replace(/\./g, '\\.')}(")`);
    if (!pattern.test(text)) fail(`manifest.json has no "version": "${from}"`);
    return text.replace(pattern, `$1${to}$2`);
}

function main() {
    const args = process.argv.slice(2);
    const version = args.find(arg => !arg.startsWith('--'));
    const push = !args.includes('--no-push');
    if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) fail('usage: npm run release:prepare -- X.Y.Z [--no-push]');

    const current = JSON.parse(read('package.json')).version;
    if (compare(version, current) <= 0) fail(`${version} is not above the current version ${current}`);
    if (run('git', ['branch', '--show-current']) !== 'dev') fail('switch to the dev branch first');
    if (run('git', ['status', '--porcelain'])) fail('commit or stash your changes first');
    if (push) {
        run('git', ['fetch', 'origin', 'dev', '--tags', '--quiet']);
        if (run('git', ['rev-parse', 'HEAD']) !== run('git', ['rev-parse', 'origin/dev'])) {
            fail('dev differs from origin/dev; pull or push first');
        }
    }
    if (run('git', ['tag', '--list', `v${version}`])) fail(`tag v${version} already exists`);

    let changelog = read('CHANGELOG.md');
    if (!changelogSection(changelog, version)) {
        if (!/^## Unreleased$/m.test(changelog)) {
            fail(`CHANGELOG.md needs a "## Unreleased" or "## ${version}" section with the changes`);
        }
        changelog = changelog.replace(/^## Unreleased$/m, `## ${version}`);
        if (!changelogSection(changelog, version)) fail('the "## Unreleased" section of CHANGELOG.md is empty');
    }

    const [major, minor] = version.split('.');
    const [currentMajor, currentMinor] = current.split('.');
    if ((major !== currentMajor || minor !== currentMinor) && !read('src/options/components/HelpPage.tsx').includes(`version: '${version}'`)) {
        fail(`a minor or major version needs Help → Changes entries for ${version} in src/options/components/HelpPage.tsx (six languages)`);
    }

    write('CHANGELOG.md', changelog);
    write('package.json', setPackageVersion(read('package.json'), current, version, 1));
    write('package-lock.json', setPackageVersion(read('package-lock.json'), current, version, 2));
    write('manifest.json', setManifestVersion(read('manifest.json'), current, version));
    for (const file of ['package.json', 'package-lock.json', 'manifest.json']) {
        const parsed = JSON.parse(read(file));
        const values = file === 'package-lock.json' ? [parsed.version, parsed.packages[''].version] : [parsed.version];
        if (values.some(value => value !== version)) fail(`${file} was not updated`);
    }

    run('git', ['add', 'CHANGELOG.md', 'package.json', 'package-lock.json', 'manifest.json']);
    run('git', ['commit', '--quiet', '-m', `Bluetab ${version}`]);
    console.log(`Committed "Bluetab ${version}" on dev.`);
    if (!push) return;

    run('git', ['push', '--quiet', 'origin', 'dev'], { stdio: ['ignore', 'pipe', 'inherit'] });
    const body = [
        `Release PR for Bluetab ${version}. Merge with **Create a merge commit** (not squash).`,
        '',
        'After the merge, the Release workflow tags the version, builds the store packages,',
        'drafts the GitHub release and waits for approval (Actions → Release → Review deployments)',
        'before submitting to the Chrome Web Store and Firefox Add-ons.',
        '',
        '## Changes',
        '',
        changelogSection(read('CHANGELOG.md'), version),
    ].join('\n');
    const url = run('gh', ['pr', 'create', '--base', 'main', '--head', 'dev', '--title', `Bluetab ${version}`, '--body', body]);
    console.log(`Release PR: ${url}`);
}

if (require.main === module) main();

module.exports = { compare, setPackageVersion, setManifestVersion };
