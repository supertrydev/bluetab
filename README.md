<div align="center">

<img src="src/assets/icon128.png" width="88" alt="Bluetab logo" />

# Bluetab

### Save every tab. Find it fast. Keep fewer in sight, none closed.

A calm, private tab manager for Chrome and Firefox.<br/>
The free plan runs on your device. No account needed.

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/hddffdgifegmcilhcnamabcamdbpogdb?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white&color=2563eb)](https://chromewebstore.google.com/detail/hddffdgifegmcilhcnamabcamdbpogdb)
[![Firefox Add-ons](https://img.shields.io/amo/v/bluetab?label=Firefox%20Add-ons&logo=firefoxbrowser&logoColor=white&color=ff7139)](https://addons.mozilla.org/firefox/addon/bluetab/)
[![CI](https://github.com/supertrydev/bluetab/actions/workflows/ci.yml/badge.svg)](https://github.com/supertrydev/bluetab/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

[![mcptry](https://mcptry.com/badge/net.supertry/bluetab)](https://mcptry.com/servers/net.supertry/bluetab)

**[Website](https://bluetab.in)** · **[Install](#install)** · **[Features](#features)** · **[Build from source](#build-from-source)** · **[Report a bug](https://github.com/supertrydev/bluetab/issues/new?template=bug.yml)**

<img src=".github/assets/banner.webp" alt="Save every tab. Find it fast. Three loose tabs above a ferry, a lighthouse and an orange sun." width="100%" />

</div>

## Why Bluetab

You opened those tabs for a reason. Bluetab keeps the reason.

- **One keystroke** saves the whole window as a group you can reopen anytime.
- **Group Memory** puts a reopened tab back in the group it came from when you save again.
- **Brain Dump** catches a thought on any page without leaving it.
- **ADHD Mode** keeps fewer tabs in sight. Extra tabs fold into collapsed tab groups; nothing is closed.

All of this is free, works offline, and sends nothing to our servers.

<div align="center">
<img src=".github/assets/demo.gif" alt="Alt+S saves two tabs as a group, a search finds one of them, and one click reopens both" width="88%" />
</div>

## Install

| Browser | Get Bluetab |
|---|---|
| Chrome, Edge, Brave and other Chromium browsers | [Chrome Web Store](https://chromewebstore.google.com/detail/hddffdgifegmcilhcnamabcamdbpogdb) |
| Firefox 140 or later (desktop) | [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/bluetab/) |

Safari and mobile browsers are not supported.

## Features

<picture>
<source media="(prefers-color-scheme: dark)" srcset=".github/assets/manager-dark.webp" />
<img src=".github/assets/manager-light.webp" alt="The Bluetab manager with five saved groups, two projects and tags" width="100%" />
</picture>

<table>
<tr>
<td width="50%" valign="top">
<img src=".github/assets/save.webp" alt="Three tabs saved as the group Island trip" /><br/>
<b>Save every tab in one keystroke</b><br/>
<kbd>Alt</kbd>+<kbd>S</kbd> saves the window as a reusable group. Right-click to save one tab, the tabs to its left or right, or a link.
</td>
<td width="50%" valign="top">
<img src=".github/assets/group-memory.webp" alt="A reopened tab back in its group, Hike" /><br/>
<b>Tabs that remember where they belong</b><br/>
Open a saved tab, keep working, save again. It returns to its group with the same name, color, tags and context.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src=".github/assets/brain-dump.webp" alt="A Brain Dump note with the page it was written on" /><br/>
<b>Catch the thought. Keep the page.</b><br/>
<kbd>Alt</kbd>+<kbd>Q</kbd> opens a quick note with the page attached. Search it later, or turn it into a group or a reminder.
</td>
<td width="50%" valign="top">
<img src=".github/assets/adhd-mode.webp" alt="Visible Tab Limit set to five, older tabs in a Hidden group" /><br/>
<b>Fewer tabs in sight. None closed.</b><br/>
Visible Tab Limit, Visual Time (a Pomodoro as a shrinking disc), Flowtime, Hard Focus, Simplify Mode and Safe Auto-Suspend.
</td>
</tr>
</table>

**And more**

- Quick search (<kbd>Alt</kbd>+<kbd>K</kbd>) from any page: tabs, groups, notes, archives and commands.
- Search group names, tab titles, URLs and tags. Type `bt` in the address bar to search saved tabs.
- Projects for ongoing work, tags to connect related ideas.
- Reminders that bring a saved group back when it matters.
- Password-protected archives with AES-256 encryption.
- Import tab lists, bookmark files and browser bookmarks. Back up and restore anytime.
- Site blocking for focus sessions, RSS feeds, an optional custom new tab page.
- English, Türkçe, Español, Português (Brasil), Bahasa Indonesia and العربية (right-to-left layout).

### Local backups

Both **Export Backup** and **Session Backup** save groups, tags, projects, Brain Dump notes, reminders, Group Memory, feed folders and subscriptions, starred articles, archives, Flow rules, pins, collapsed groups, layout, and settings. Password-protected archives stay encrypted and require their password to open. The password hint, archive reason, and archive date are readable in the file. The JSON file uses `formatVersion: 3`, records the exporting app version, and can be opened through **Import Backup**. Older Bluetab backup files are still supported.

Session backups also capture open browser windows, tabs, and native tab groups. Private windows are excluded. Automatic backups default to weekly. You can back up on demand and download any history entry as a JSON file with its browser session and any retained saved data. Importing a session file lets you keep its tabs closed, save them as groups, or open them in new windows. Manual JSON exports contain saved data only. Session history is stored in the browser and is deleted with the extension. **Also restore settings** controls whether the backup applies its settings. In Settings, importing into an empty Bluetab selects this option for you. Onboarding keeps your current settings.

Restoring adds missing items and preserves what you have now. Missing tabs are appended to existing groups in their backed-up order. Select **Return matching items to their backed-up versions** to replace later edits to matching items. Tabs added since the backup are kept in either mode. If an archive’s password changed after the backed-up version, the local archive and its newer password are kept.

Local backups leave out statistics and Wrapped, Pomodoro history, AI chats, integration and sign-in data, cloud and bridge state, active timers, unstarred articles, and cached reader copies.

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| <kbd>Alt</kbd>+<kbd>T</kbd> in Firefox · assign a key in Chrome | Open the Bluetab sidebar or side panel |
| <kbd>Alt</kbd>+<kbd>S</kbd> | Save all tabs |
| <kbd>Alt</kbd>+<kbd>B</kbd> | Open the manager |
| <kbd>Alt</kbd>+<kbd>Q</kbd> | Brain Dump |
| <kbd>Alt</kbd>+<kbd>K</kbd> | Search open tabs, saved tabs, groups and projects |
| `bt` <kbd>Space</kbd> in the address bar | Search saved tabs |

Change them in `chrome://extensions/shortcuts` or in Firefox under Add-ons → ⚙ → Manage Extension Shortcuts.

## Bluetab Pro (optional)

| | Free | Pro |
|---|:---:|:---:|
| Save, groups, projects, tags, search | ✓ | ✓ |
| Group Memory, Brain Dump, ADHD Mode, focus tools | ✓ | ✓ |
| Encrypted archives, import, backup | ✓ | ✓ |
| Works without an account | ✓ | |
| End-to-end encrypted sync across devices | | ✓ |
| Share a saved group as one clean link | | ✓ |
| Flow rules that sort familiar sites into the right project | | ✓ |
| Bluetab AI: ask about saved tabs, summarize pages, act in connected apps | | ✓ |
| MCP: use your saved tabs in Claude, ChatGPT, Cursor and VS Code | | ✓ |
| Send groups and notes to the task, notes and calendar apps you connect | | ✓ |

Pro is $10/month or $99/year at [supertry.net](https://supertry.net/signup). Pro features run on Supertry's servers; this repository contains the extension.

Cloud Sync includes feed subscriptions, feed folders, starred articles, and archives without a password. Feed read state, unstarred articles, reader copies, password-protected archives, offline readings, statistics, Pomodoro history, AI chats, and session backup history stay on the device.

## Privacy by design

- Free features run in your browser. No account, and no analytics or tracking code in the extension.
- Cloud Sync encrypts data on your device before upload, including feed addresses, folder names, and starred article IDs.
- AI and app connections stay off until you turn them on. On Firefox, signing in first asks for the browser's built-in data consent.
- No remote code: everything the extension runs ships in the package and is built from this repository.
- We do not sell your data. [Privacy policy](https://supertry.net/privacy)

## Build from source

Requires Node.js 22 (see `.nvmrc`) and npm 10 or later.

```sh
git clone https://github.com/supertrydev/bluetab.git
cd bluetab
npm ci
npm run build           # Chrome  → dist/
npm run build:firefox   # Firefox → dist-firefox/
```

Load your build:

- **Chrome:** `chrome://extensions` → Developer mode → **Load unpacked** → `dist/`
- **Firefox:** `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → `dist-firefox/manifest.json`

Checks:

```sh
npm test                          # unit and contract tests (Jest)
npm run lint && npm run type-check
npm run lint:firefox              # Mozilla's add-on linter
```

Store packages: `npm run package:cws` and `npm run package:amo`. Firefox reviewers: see [BUILD-FIREFOX.md](BUILD-FIREFOX.md).

## How it's built

Manifest V3 · TypeScript · React 18 · Vite · Tailwind CSS · i18next · Jest.
One codebase for both browsers. Browser-specific code lives in `src/platform/` and is chosen at build time.

```text
src/
├── background/   service worker (Chrome) / event page (Firefox)
├── sidepanel/    side panel (Chrome) / sidebar (Firefox)
├── options/      the manager: groups, projects, feeds, help
├── settings/     settings screens
├── newtab/       optional new tab page
├── content/      Brain Dump modal, floating button
├── services/     storage, sync, AI, integrations, focus tools
├── platform/     Chrome and Firefox differences
└── i18n/         translations (store texts in _locales/)
```

## Contributing

Bug reports and ideas are welcome: [open an issue](https://github.com/supertrydev/bluetab/issues/new/choose).
Pull requests go to `dev`; `main` is the version in the stores. See [CONTRIBUTING.md](CONTRIBUTING.md).
Contributors sign a one-time CLA. The CLA Assistant asks on your first pull request.

## Security

Please do not open a public issue for security problems. Email **support@supertry.net** or use GitHub's private vulnerability reporting. See [SECURITY.md](SECURITY.md).

## License

Bluetab is free software under the [GNU AGPL v3.0](LICENSE).
Notification sounds are from Pixabay under the Pixabay Content License ([NOTICE](NOTICE)).
"Bluetab" and the Bluetab logo are trademarks of Supertry LLC; forks must use their own name and logo ([TRADEMARKS.md](TRADEMARKS.md)).

<div align="center">
<sub>Made by <a href="https://supertry.net">Supertry</a> · <a href="https://bluetab.in">bluetab.in</a> · <a href="https://x.com/bluetabapp">@bluetabapp</a></sub>
</div>
