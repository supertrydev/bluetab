#!/usr/bin/env node
/**
 * Print the CHANGELOG.md section of one version.
 *
 *   node scripts/release/changelog-section.cjs 2.2.0             Markdown (GitHub release)
 *   node scripts/release/changelog-section.cjs 2.2.0 --text      plain text (Firefox Add-ons notes)
 *   node scripts/release/changelog-section.cjs 2.2.0 --firefox   the "## 2.2.0 for Firefox" section
 *
 * A section starts at "## <version>" (optionally followed by " (...)") and ends at the next
 * "## " heading. Exits with 1 when the section is missing or empty.
 */
const fs = require('fs');
const path = require('path');

function changelogSection(changelog, version, { firefox = false } = {}) {
    const heading = firefox ? `## ${version} for Firefox` : `## ${version}`;
    const lines = changelog.split('\n');
    const start = lines.findIndex(line => line === heading || line.startsWith(`${heading} (`));
    if (start < 0) return '';
    const rest = lines.slice(start + 1);
    const end = rest.findIndex(line => line.startsWith('## '));
    return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
}

/** Markdown → plain text for store notes: unwrap bullets, drop emphasis and code marks. */
function toPlainText(markdown) {
    const blocks = [];
    for (const line of markdown.split('\n')) {
        const text = line.trim();
        if (!text) { blocks.push(''); continue; }
        if (text.startsWith('### ')) { blocks.push(`${text.slice(4)}:`); continue; }
        if (text.startsWith('- ')) { blocks.push(`• ${text.slice(2)}`); continue; }
        const last = blocks.length - 1;
        if (last >= 0 && blocks[last]) blocks[last] += ` ${text}`;
        else blocks.push(text);
    }
    return blocks.join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
        .trim();
}

if (require.main === module) {
    const [version, ...flags] = process.argv.slice(2);
    if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
        console.error('Usage: changelog-section.cjs <X.Y.Z> [--text] [--firefox]');
        process.exit(2);
    }
    const changelog = fs.readFileSync(path.join(__dirname, '..', '..', 'CHANGELOG.md'), 'utf8');
    const section = changelogSection(changelog, version, { firefox: flags.includes('--firefox') });
    if (!section) {
        console.error(`CHANGELOG.md has no section for ${version}.`);
        process.exit(1);
    }
    process.stdout.write(`${flags.includes('--text') ? toPlainText(section) : section}\n`);
}

module.exports = { changelogSection, toPlainText };
