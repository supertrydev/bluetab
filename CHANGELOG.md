# Changelog

All notable changes to Bluetab. Versions are the same in the Chrome Web Store
and Firefox Add-ons.

## 2.4.0

### Quick search

- Alt+K opens a search box over the page you are on. It finds open tabs, saved
  tabs, groups, projects, notes and archives.
- It also runs commands, saves a note when you start with "+", filters when you
  start with "/", calculates, and searches the web with your browser's own
  search engine. Ctrl+K (⌘K on a Mac) shows what you can do with the selected
  result.
- Settings has a Quick search section for quick links, short names and
  favourites. Bookmarks and history are searched only after you turn them on.
- The Shortcuts tab in Help shows what you can type and the keys really assigned
  in your browser.
- This uses a new permission, "search", which starts a web search with your
  default search engine. The browser does not ask you to approve anything.

### Custom new tab page

- A new layout: the clock and a Brain Dump note at the top, quick search in the
  middle, your next three reminders under it and your last three groups at the
  bottom. Each part can be turned off in Settings > General.
- Six soft colour backgrounds and a plain one, for light and dark.
- Choose where the cursor starts: Bluetab's search box or the address bar.
- Web searches go to your browser's default search engine. They always went to
  Google before.

### Saving tabs

- Saving keeps your browser tab groups. Each one is saved as its own group with
  its name, and Flow rules leave those tabs where they are.
- Saved tabs keep their full address, including what follows #. Pages that
  differ only after # were treated as one, so a message could open the inbox
  and a PDF lost its page.
- On new installs, saving no longer opens the manager. The browser moves to the
  next tab. Your own setting does not change.
- When a saved address or file cannot open, Bluetab says why and lets you copy
  the address.

### Brain Dump

- Point at the floating button to list your notes for the page you are on. The
  card on page load shows the newest note and opens the others below it.
- Set a reminder while you write a note. Its notification opens the note.
- Select several notes to copy them, save their links as a group, or delete them.
- The Alt+Q window also opens on Bluetab's own pages, and a site's own styles no
  longer change how it looks.
- Notes open where you keep the side panel: in the browser or in the manager.
- Notes written on the same page are separated by a line instead of dashes.

### Flow (Pro)

- A new page with your rules in the order they run and a panel that shows which
  rule catches a tab. You can run the rules on tabs you already saved, preview
  the moves and undo them.
- AI suggestions now see your saved groups. Password-protected groups and local
  files are left out.

### AI apps (Pro)

- Addresses sent to connected AI apps keep headings, page numbers and app pages
  after #. Sign-in codes, keys and anything unrecognised are still left out.
- An AI app that moves or copies a saved tab no longer shortens its address.

### Setup, import and backup

- You can import saved tabs from OneTab, Session Buddy, Toby, bookmarks or
  Bluetab while setting up.
- Bookmark files exported by Chrome and Firefox can be imported again.
- Restoring a backup during setup brings back every tab, also when a group has
  the same address twice.

### Fixes

- Chrome no longer assigns Alt+T to Open Bluetab. Set your own key at
  chrome://extensions/shortcuts. Firefox keeps Alt+T.
- The side panel, manager, Flow, feeds and Settings switch language at once.
- Cloud Sync: a new device could miss a change made while another device was
  uploading.
- Firefox: Statistics keeps the icons of the sites you visited.
- Project colors and the highlight for notes of the current site are calmer in
  the dark theme.

## 2.3.0

### Updates

- Chrome and Brave can apply Bluetab updates while you’re away. The manager also
  shows an Update now button that brings you back to the same section.

### Backups

- Export Backup and the automatic session backup now save the same data. The
  exported file gains Brain Dump notes, reminders and all settings; the session
  backup gains reminders, Flow rules, pins and settings. Both screens list what
  is left out.
- Both local backups include password-protected archives. They stay encrypted
  and open with their original password after restore. Restoring keeps a local
  archive if its password changed after the backed-up version.
- Restoring never removes anything. Missing items come back; tabs, note text and
  blocked sites you added after the backup stay. Importing the same file twice
  changes nothing. You can choose to return matching items to their backed-up
  versions and to restore settings.
- Every session backup can be downloaded as a file with its windows, tabs and
  tab groups, and imported on another computer.
- Back up now works at any time. Automatic backups run weekly unless you chose
  another frequency, and the first one no longer waits a whole period. Private
  windows are not saved.
- A part that cannot be read no longer stops the export, and incomplete session
  backups no longer push out the last complete ones.

### Cloud Sync

- Feed subscriptions, feed folders, starred articles and archives without a
  password now sync across devices with end-to-end encryption.
- Something you deleted on one device no longer comes back on another.
- Signing in with another account no longer asks for the previous account's sync
  password. The old device record is dropped and normal setup is offered.
- Changes made right after reconnecting a device are synced. They were missed
  until Bluetab's background worker restarted.
- Without Cloud Sync, every edit was kept in a waiting list that kept growing
  and was rewritten on each save. It now holds one entry per item.

### Archive

- New archive passwords need at least 12 characters. Archives made with a
  shorter password still open with it.
- The Password Protection circle in Create Archive now responds to a click.
  Only its label did.

### Notifications

- Chrome and Brave now show the notifications for a new Bluetab version, saved
  tabs and saved Brain Dump notes. They were rejected because the icon could
  not be found. Firefox was not affected.

### ADHD Mode and Brain Dump

- Changing Visible Tab Limit always takes effect at once. The previous limit was
  sometimes applied instead, and turning the feature on waited for the next tab
  change.
- The Brain Dump window is no longer washed out in the light theme.

### MCP

- Changes an AI app made before you first turned on MCP on a device are now
  applied. They were marked as skipped and lost.

## 2.2.0

### Archive

- Archives appear on a timeline by month, with the selected archive's tabs
  beside the list. Filter by date range (including a custom range), password
  protection and tag, and sort by date, name, tab count, size or access count.
  Tags keep their colours.
- The archive button sits next to Edit above your groups instead of floating in
  the corner.
- Restoring an archive saves the group first and removes the archive only after
  that, so a failed save never loses it.

### Notes, backups and AI apps

- Brain Dump keeps every note. Before, the oldest notes were removed after 200.
- Changes that AI apps make through MCP while Bluetab is closed are applied the
  next time it opens.
- Settings → AI apps opens Bluetab in the Claude directory and explains what AI
  apps can read and change.
- Automatic session backups include Group Memory. Restoring a backup merges it
  by ID: matching items return to their backed-up state, missing items come
  back and everything else stays.
- AI Organize names groups in your interface language.

### Fixes

- Ending Hard Focus without a running Pomodoro asks for confirmation without
  showing "0s left".
- Tabs without an icon show a grey circle.
- Teams keeps addresses that differ only by a trailing slash or by http and
  https apart.
- Sign-in stops waiting after a time limit and says what went wrong: a sign-in
  window is already open, the network failed, there were too many attempts, or
  permission was denied.

## 2.1.0

- Sign in or sign up with Supertry in your browser: Google, GitHub and email all
  work. Before, people who joined with Google or GitHub could not sign in to the
  extension. The email and password fields in Bluetab are gone.

## 2.0.0

### Manager, notes and sharing

- You can dock the full side panel in the manager and choose what the toolbar
  icon does. The panel remembers its width and whether it is collapsed.
- The floating note hint opens Brain Dump at the newest note for that page.
  Related notes appear first with a This site label.
- Archive uses the new manager look, including search, date filters, and
  controls for viewing, restoring, and deleting archives.
- Bluetab shows one notification after each version update. Click it to open
  that version's changes in Help.
- Group and project menus show Share as link (Bluet) with a Pro badge. The menu
  explains Bluet sharing and how to get started if you need Pro.

### New look

- Every screen uses one set of surfaces, corners, controls and text sizes. Text
  has a contrast of at least 4.5:1 in both themes and control edges at least
  3:1; no text is smaller than 12 px. Features, shortcuts and animations stay.
- A group in a project takes the project's color and carries its label, in the
  manager and in the side panel. The colors are chosen per theme and tested for
  contrast.
- The side panel shows group notes and has the manager's restore button and a
  copy button on each saved tab. The free AI view is one message and one button.
- Share menus show the real logos of the places you can share to.

### Side panel

- Flow applies your rules to ungrouped tabs. The new Pro Organize action uses
  Bluetab AI to group unpinned, ungrouped web tabs in the current window.
- Open-tab Organize sends tab titles, addresses without query strings or
  fragments, and existing browser group names from that window to Bluetab AI.

### Feeds, rebuilt

- Feeds live in folders instead of free-text categories. Existing categories
  become folders on the first visit; read, starred and pinned state and
  notification filters are kept. Feeds are dragged into folders, and folders
  can be renamed, reordered, muted and deleted without losing their feeds.
- Smart views (Today, Unread, Starred, All), articles grouped by day with their
  source, a reader that only takes room while an article is open, reading
  options, and keyboard shortcuts.
- Adding takes the address of a site and finds its feed. Suggested sources can
  be added together; sources in another language than English are offered only
  in that language. OPML keeps folders both ways.
- Feeds, folders and starred articles are part of backups.
- Settings > Feeds turns notifications on per folder and feed. Notifications
  are translated and count every new article.

### Settings

- Tab Behavior, Side Panel, Group Memory and Floating Button have sections of
  their own.
- Search finds any text in Settings, goes to it and marks it; Enter moves on to
  the next match.
- The HTML export is a self-contained page in the app's look, with projects,
  tags and notes, light, dark, right-to-left and print.

### Bluet

- Account > Bluet Connection signs in with Bluet in the browser's sign-in
  window and connects by itself. There is no code to copy and paste any more.

### Statistics

- Statistics measures active time: the time a web page is in front while the
  browser window has focus and you are at the computer (a playing video keeps
  counting, a locked screen never does). The chart shows it as columns per
  hour, day or month, and sites are ranked by the time spent on them.
- Site names come from the address, with the right spelling for known sites (X,
  YouTube, Gmail, Google Docs, ChatGPT and others). Local files and servers are
  one entry. Every card says what it measures.
- Comparisons use the same length of time: this week so far against the same
  days of last week. Saved tabs and saved groups show what is saved now.
- Counts are no longer lost when events arrive at once. New tabs count, also
  blank ones; tabs restored by the browser or by Bluetab do not. Saved groups
  count only when you save one, not when they arrive by sync or a backup.
  Focus time includes Pomodoro work and counts overlapping focus once.
- Site icons come from the browser itself; visited sites are no longer sent to
  Google for icons. Statistics can be cleared in Settings. Existing statistics
  stay on the device.
- The new `idle` permission tells Bluetab whether you are at the computer. It
  shows no install warning in Chrome or Firefox.

### Fixed

- HTML export: addresses and icons are fully escaped.
- The manager search finds group notes.
- Locked groups are locked in the side panel too: their tabs cannot be opened,
  renamed or deleted there.
- Refreshing feeds checks all of them, not only those that are due, and no
  longer overwrites what was read while it ran. Starred articles are never
  dropped, and articles over the limit no longer come back as new.
- Links in the feed reader open in a tab instead of replacing the page.
- The collapsed sidebar no longer squeezes the sign-in button.

## 1.0.7

- Teams no longer reopens shared tabs that are still loading or have been
  redirected when a participant's browser tab group is missing.
- Smart Group Naming (Pro) names unnamed groups as soon as it is on, without
  waiting for the one-time AI notice. Its setting explains that tab titles
  and addresses are sent to Bluetab AI. Names are written in your interface
  language.
- Creating a GitHub issue in a repository outside your connected list always
  asks for confirmation, even with "Always allow" on or an empty connected list.
- Deleting groups in the manager, popup or side panel, including bulk deletion,
  offers Undo for 10 seconds. Undo restores their position, Group Memory and pins.
- Automatic backup is on by default and runs monthly; existing explicit choices
  are kept. Snapshots include saved groups, tags, projects, Brain Dump notes and
  archives. Password-protected archives stay encrypted. Of the ten snapshots
  kept, the newest three retain saved data; older snapshots keep windows only.
  Restoring merges saved data, preserving newer records absent from the backup,
  and older window-only backups still work. Settings show the last backup time.
- A one-time notice explains why a restored group leaves the saved list when
  Group Memory is on, and how saving its open tabs brings it back to the same
  group. The notice closes after 30 seconds or when dismissed.
- Bluetab bundles English as a fallback and loads your selected language from
  packaged locale files on demand, instead of loading all six languages.
- The Brain Dump shortcut script receives its translations from the worker,
  shrinking from about 1.24 MB to 13 KB. The worker uses a separate group-naming
  module, so it no longer loads the full AI service.
- Background alarms run only when their features need them, including the
  one-minute sync poll only after sync is set up. A fresh install keeps only
  monthly backup and kill-switch refresh alarms, avoiding minute-by-minute wakes.
- Both builds check bundle sizes and permissions against reviewed baselines,
  catching unexpected growth, new assets and added permissions.
- A repeatable memory measurement script uses a fixed 100-tab fixture. With
  that fixture in headless Chromium, side panel JavaScript heap fell from
  7.54 MiB in 1.0.6 to 6.23 MiB; this measures the panel heap, not total browser RAM.
- Search ignores case, accents and Arabic harakat in every language: "istanbul"
  finds "İstanbul" and "cafe" finds "Café" (manager, side panel, popup, new tab,
  Brain Dump, archives and the `bt` address-bar search).
- Onboarding keeps the same card height on every step, so Next stays in place;
  language and theme are dropdowns. The side panel's save button uses the brand colour.
- A fresh install opens the manager with a "Getting started with Bluetab" example
  group and a short welcome.
- Onboarding ends with three optional focus questions that set up ADHD mode (tabs in
  sight, focus timer, idle tabs).
- On Chrome, Brave, Edge and Opera, saving and closing tabs shows about how much memory
  was freed (measured, shown only above 50 MB). New permission `system.memory`, which
  shows no install warning; not used on Firefox.
- Settings → About is a full About page: links (website, release notes, source,
  bug form, support, privacy, terms), "Rate Bluetab" for the Chrome Web Store or
  Firefox Add-ons, copyable diagnostics for bug reports, the AGPL-3.0 license and
  the open-source libraries Bluetab uses.
- Help → Changelog shows only the latest version with four short notes and a
  link to previous releases. Full release notes remain here and on GitHub.

## 1.0.6

- The onboarding wizard opens the side panel as you reach its introduction.
- Creating browser tab groups can recover if the browser changes the group ID.
  Opera requires at least two tabs for a new browser group.
- The Help page opens the GitHub bug and feature request forms directly.
- The ChatGPT setup guide shows how to connect Bluetab from the ChatGPT directory.
- Chrome and Firefox add-on ZIPs use a stable file order and timestamps.
- Sync requires a sync password on every device. Devices using legacy sync
  can disconnect and start fresh from Sync settings while keeping local data.
- Pro integrations no longer fail when an expired token is refreshed from a
  background action (for example a right-click send). The service worker
  loads no code through dynamic import, and the build checks it.

## 1.0.5

The first release for Firefox, and the next Chrome Web Store update after
1.0.3. It includes everything in 1.0.4 (below), which was not published to the
stores.

**Security**
- Teams no longer puts your session token in the WebSocket URL
  (`/ws/teams/<code>?token=…`). The token travels as a WebSocket subprotocol
  (`bluetab.v1, bluetab.auth.<base64url>`); the server answers with
  `bluetab.v1` only. Needs the Teams server from supertry.net with
  subprotocol support (older servers reject 1.0.5 Teams connections).

**Fixes**
- Settings → About shows the installed version (it showed 1.0.3).
- The Help page changelog lists 1.0.3 and 1.0.5.

## 1.0.4

Security update (git tag `v1.0.4`, not published to the stores; shipped as part
of 1.0.5).

**Security**
- Sync no longer puts your session token in the event stream URL
  (`/api/sync/events?token=…`), where server and proxy logs could record it.
  The token now travels only in the `Authorization` header.
- Updated DOMPurify to 3.4.17, which fixes several sanitizer bypasses. Bluetab
  uses DOMPurify to clean page content before AI summaries.
- Updated Zod, the AI SDK, nanoid, PostCSS and other dependencies with
  published security advisories. `npm audit` reports no known
  vulnerabilities, in shipped code or in the build tools.
- Build tools: Vite 7 (was 4), ESLint 9 (was 8) with typescript-eslint 8.
  Removed the shadcn CLI from the project dependencies (run it with `npx`).

**Firefox (first release)**
- Firefox 140 or later (desktop). The side panel is a Firefox sidebar; the
  toolbar button opens and closes it.
- Signing in asks for Firefox's built-in data collection consent first.
- Notification sounds and page summaries run without Chrome's offscreen API.
- Permission prompts (sites, bookmarks, history) open reliably in Firefox.
- A link opened in a new tab is no longer mistaken for an empty new tab when
  the custom new tab page is on.

## 1.0.3

First public release of the source code (git tag `v1.0.3`). Matches the
Chrome Web Store package.

- Import keeps OneTab titles intact and reads Session Buddy JSON exports.
- Import reads workspace exports that contain collections of cards.
- Sync asks for a device name when a browser joins, and recognizes Brave,
  Edge, Opera and Vivaldi.
- Bluetab AI shows a one-time notice about what it sends before the first
  request.
- Bluetab AI can act in connected apps and always asks before an outward
  action.
- The Help page lists support@supertry.net.
- An optional one-question survey opens after uninstalling.
- The review prompt opens the current Chrome Web Store reviews page.
- Store builds no longer include debug logging.
- The product name is spelled "Bluetab" everywhere in the interface.
