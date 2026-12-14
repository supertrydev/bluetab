#!/usr/bin/env bash
# Submit a new listed version to Firefox Add-ons (AMO) with web-ext.
#
#   bash scripts/release/amo-submit.sh <X.Y.Z> [--firefox]
#
# Reads release/bluetab-<X.Y.Z>-firefox.zip (the add-on) and -source.zip (for reviewers).
# The release notes come from CHANGELOG.md. Returns after the submission; Mozilla's
# review publishes the version later. Needs WEB_EXT_API_KEY and WEB_EXT_API_SECRET
# (the AMO JWT issuer and secret).
set -euo pipefail
VERSION="$1"
FLAG="${2:-}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ADDON="$ROOT/release/bluetab-$VERSION-firefox.zip"
SOURCE="$ROOT/release/bluetab-$VERSION-source.zip"
: "${WEB_EXT_API_KEY:?WEB_EXT_API_KEY (AMO JWT issuer) is required}"
: "${WEB_EXT_API_SECRET:?WEB_EXT_API_SECRET (AMO JWT secret) is required}"
[ -f "$ADDON" ] && [ -f "$SOURCE" ] || { echo "::error::Missing $ADDON or $SOURCE"; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/addon"
unzip -q "$ADDON" -d "$WORK/addon"
MANIFEST_VERSION="$(node -p "require('$WORK/addon/manifest.json').version")"
[ "$MANIFEST_VERSION" = "$VERSION" ] || { echo "::error::The Firefox package says $MANIFEST_VERSION, expected $VERSION"; exit 1; }

NOTE_ARGS=(--text)
[ "$FLAG" = "--firefox" ] && NOTE_ARGS+=(--firefox)
NOTES="$(node "$ROOT/scripts/release/changelog-section.cjs" "$VERSION" "${NOTE_ARGS[@]}")"
node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ version: { release_notes: { "en-US": process.argv[2] } } }))' \
    "$WORK/metadata.json" "$NOTES"

WEB_EXT_VERSION="$(node -p "require('$ROOT/package.json').devDependencies['web-ext']")"
npx --yes "web-ext@$WEB_EXT_VERSION" sign \
    --channel listed \
    --source-dir "$WORK/addon" \
    --artifacts-dir "$WORK/artifacts" \
    --upload-source-code "$SOURCE" \
    --amo-metadata "$WORK/metadata.json" \
    --approval-timeout 0

echo "Firefox Add-ons: version $VERSION submitted for review." | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
