// The main window: live grid plus collapsible panels, re-rendered from each snapshot.
import type { SimKind, AddLineResult, Banner, BannerAction, HealthState, ImportResult, KeyRow, LccApi, MuteChoice, ProviderId, RefreshPhase, Room, Settings, Snapshot } from '../shared/types.ts';
import { isMuted } from '../main/alerts.ts';
const isMuteChoiceValue = (v: string): v is MuteChoice => v === 'off' || PAUSE_OPTIONS.some((o) => o.id === v);
import { LOCK_IDLE_STEPS, PAUSE_OPTIONS, PROVIDER_NAMES, SETTING_CHOICES, SITE_DOMAINS } from '../shared/types.ts';
import { PromptGate } from '../shared/promptgate.ts';
import { sortByName, sortInactive, sortNotEnabled, sortRecentlyOffline } from './sort.ts';
import { clock, emptyListHtml, pauseMenuLabel, esc, INACTIVE_TEXT, lastOnlineText, matchesQuery, sinceText } from './format.ts';
import { HEALTH_LABEL, noneLiveTitle, statusChecksRunning } from '../shared/messages.ts';
import { APP_ICON, PROVIDER_ICONS } from './icons.ts';
import { confirmParagraphs, type ConfirmOffer } from '../shared/confirm.ts';
import { overallPercent, stepStates, type ProgressView } from '../shared/progress.ts';
import { BROWSER_SYSTEM, browserByName, canGoPrivate, supportedBrowser } from '../shared/browsers.ts';
import { showAccelerator } from '../shared/privacy.ts';
import { APP_DISPLAY_NAME } from '../shared/appname.ts';
import { updateButton } from '../shared/updatebutton.ts';
import { AFFILIATE_NOTE, LEGAL_INTRO, affiliateSentence, LEGAL_STATEMENTS, TERMS_STATEMENT, TERMS_TEXT, USES_AFFILIATE_LINKS } from '../shared/legal.ts';

declare global {
  interface Window { lcc: LccApi }
}

type PanelId = 'private' | 'offline' | 'inactive' | 'not_checked';
const PANELS: Array<{ id: PanelId; title: string; hint: string; openByDefault: boolean }> = [
  { id: 'private', title: 'Private & Password', hint: 'Needs a password or a private show, A to Z', openByDefault: false },
  { id: 'offline', title: 'Recently Offline', hint: 'Most recently online first', openByDefault: true },
  { id: 'inactive', title: 'Inactive', hint: 'Grouped by reason, then A to Z', openByDefault: false },
  { id: 'not_checked', title: 'Provider Not Enabled', hint: 'These sites cannot be checked yet, by site then A to Z', openByDefault: false },
];
const ROWS_BEFORE_SHOW_ALL = 10;
const PHASE_TEXT: Record<RefreshPhase, string> = {
  live: 'live cams', private: 'private cams', offline: 'offline cams', not_checked: 'new cams', quiet: 'less active cams', archived: 'archived cams', last_seen: 'last online times',
};

const root = document.getElementById('app') as HTMLElement;
// The page is built once; only the toolbar, the filter row and the content are re-rendered,
// so text typed in the add panel survives refreshes.
/** Developer tools group: only built into the developer's own builds (see __DEV_TOOLS__ in scripts/build.mjs). */
const DEV_GROUP = '<div class="sgroup" id="g-developer"><h3>Developer tools</h3><div class="scard" id="devtools"><div class="srow dev-warn"><div class="srow-text"><span class="hint" data-warn>Shown only to the developer, in builds made on the developer&#39;s Mac. Not in the released app.</span></div></div><div id="devRows"><div class="srow"><div class="srow-text"><b>First-run confirmation</b><span class="hint">Forget your acceptance and show the screen again. Checking stops until you continue.</span></div><div class="srow-ctl"><button class="secondary" data-action="devLegal">Show again</button></div></div><div class="srow"><div class="srow-text"><b>Recovery key sheet</b><span class="hint">The sheet shown once when the data is first encrypted.</span></div><div class="srow-ctl"><button class="secondary" data-action="devRecovery">Show as first time</button></div></div><div class="srow"><div class="srow-text"><b>Sample notifications</b><span class="hint">Sends the macOS notification and the in-window notice, as if a made-up cam had its bell on.</span></div><div class="srow-ctl"><button class="secondary" data-action="devNotice" data-kind="back_online">Back online</button><button class="secondary" data-action="devNotice" data-kind="now_public">Now public</button></div></div><div class="srow"><div class="srow-text"><b>Confirmation windows</b><span class="hint">The app&#39;s own question windows, with made-up text. Shows what you chose.</span></div><div class="srow-ctl"><button class="secondary" data-action="devConfirm" data-kind="move">Move</button><button class="secondary" data-action="devConfirm" data-kind="update">Update</button><button class="secondary" data-action="devConfirm" data-kind="failed">Failed</button><button class="secondary" data-action="devConfirm" data-kind="uninstall">Uninstall</button><button class="secondary" data-action="devConfirm" data-kind="progress">Updating</button></div></div><div class="srow dev-sim"><div class="srow-text"><b>Pretend a condition</b><span class="hint">Shows the real banner, labelled “Simulation:”. Closing the banner ends it. Checking and your data are not affected.</span><div class="dev-btns"><button class="secondary" data-action="devSim" data-kind="no_internet">No internet</button><button class="secondary" data-action="devSim" data-kind="rate_limited">Rate limited</button><button class="secondary" data-action="devSim" data-kind="site_down">Site not responding</button><button class="secondary" data-action="devSim" data-kind="unexpected_data">Unexpected data</button><button class="secondary" data-action="devSim" data-kind="data_folder">Data folder unavailable</button></div></div></div></div><div id="siteKeys"></div></div></div>';
root.innerHTML = `
  <div class="top">
    <div class="toolbar" id="tb"></div>
    <div class="banners pinned" id="banners"></div>
    <section class="add" id="add" hidden aria-label="Add cams">
      <div class="add-head"><h2>Add cams</h2><span>Paste one or more cam links, separated by spaces or line breaks.</span><div class="spacer"></div><button class="secondary" data-action="add">Close</button></div>
      <div class="add-body">
        <div class="add-col">
          <textarea id="addText" rows="5" spellcheck="false" placeholder="https://chaturbate.com/cam_name/\nhttps://www.cam4.com/u/cam_name\nhttps://www.myfreecams.com/#cam_name"></textarea>
          <div class="add-actions"><button class="primary" data-action="submitAdd">Add cams</button><span class="kbd">⌘↩</span><div class="spacer"></div><button class="link" data-action="import">Import a list from a file…</button></div>
        </div>
        <div class="add-col"><div id="addSites" class="add-sites" aria-label="Sites that work"></div><div id="addSummary" class="add-summary"></div><div id="addResults" class="add-results"></div></div>
      </div>
    </section>
    <div class="settings-back" id="settings" hidden>
    <section class="settings-win" role="dialog" aria-modal="true" aria-label="Settings">
      <header class="settings-head"><h2>Settings</h2><button class="secondary" data-action="settings">Done</button></header>
      <div class="settings-body">
        <nav class="sjump" aria-label="Jump to"><a href="#" data-jump="g-sites">Sites</a><a href="#" data-jump="g-refresh">Refresh</a><a href="#" data-jump="g-notifications">Notifications</a><a href="#" data-jump="g-opening">Opening cams</a><a href="#" data-jump="g-privacy">Privacy and security</a><a href="#" data-jump="g-data">Data</a><a href="#" data-jump="g-app">App</a>${__DEV_TOOLS__ ? '<a href="#" data-jump="g-developer">Developer tools</a>' : ''}</nav>
        <div class="sgroup" id="g-sites"><h3>Sites</h3><div class="scard" id="sites"></div></div>
        <div class="sgroup" id="g-refresh"><h3>Refresh</h3><div class="scard"><div class="srow"><div class="srow-text"><span class="hint">Online, active and quiet cams are refreshed when the app starts. Initiating a Refresh (toolbar button, View &gt; Refresh All Cams Now, or ⌘R) affects all cams, including inactive.</span></div></div><div class="srow"><div class="srow-text"><b>Online cams</b><span class="hint">Keep live, private and password protected cams fresh.</span></div><div class="srow-ctl"><span class="hint">every</span><select id="liveSelect" data-setting="liveRecheckMinutes" aria-label="Refresh online cams every"></select></div></div><div class="srow"><div class="srow-text"><b>Active cams</b><span class="hint">Recently active performers who are offline right now, plus new cams.</span></div><div class="srow-ctl"><span class="hint">every</span><select id="refreshSelect" data-setting="refreshMinutes" aria-label="Refresh active cams every"></select></div></div><div class="srow"><div class="srow-text"><b>Quiet cams</b><span class="hint">We have not seen the performer online in a while, so these are refreshed less often.</span></div><div class="srow-ctl"><span class="hint">offline over</span><select id="daysSelect" data-setting="quietAfterDays" aria-label="Quiet after being offline for"></select><span class="hint">every</span><select id="quietEverySelect" data-setting="quietEveryMinutes" aria-label="Refresh quiet cams every"></select></div></div><div class="srow"><div class="srow-text"><b>Inactive cams</b><span class="hint">Banned, deleted, blocked, gone from the site, or offline for over 2 years. Each is refreshed on a staggered schedule.</span></div><div class="srow-ctl"><span class="hint">every</span><select id="archiveSelect" data-setting="archiveDays" aria-label="Refresh inactive cams every"></select></div></div></div></div>
        <div class="sgroup" id="g-notifications"><h3>Notifications</h3><div class="scard"><div class="srow"><div class="srow-text"><span class="hint" id="notifNote"></span></div></div><div class="srow"><div class="srow-text"><b>macOS notifications</b><span class="hint" id="notifHint"></span></div><div class="srow-ctl"><button class="secondary" data-action="testAlert">Test Notification</button><button class="secondary" data-action="notifSettings">Open System Settings</button></div></div><div class="srow"><div class="srow-text"><b>Pause notifications</b><span class="hint">Stop notifications for a set number of hours or until you turn it back on.</span></div><div class="srow-ctl"><select id="pauseSelect" aria-label="Pause notifications"></select></div></div><div class="srow"><div class="srow-text"><b>Group notifications</b><span class="hint">Several cams coming online together send one notification.</span></div><div class="srow-ctl"><button class="switch" id="groupSwitch" role="switch" aria-checked="false" aria-label="Group notifications" data-action="group"><i></i></button></div></div><div class="srow"><div class="srow-text"><b>Notification sound</b><span class="hint">Off makes notifications silent. macOS can also turn sounds off for this app in System Settings &gt; Notifications.</span></div><div class="srow-ctl"><button class="switch" id="soundSwitch" role="switch" aria-checked="true" aria-label="Notification sound" data-action="sound"><i></i></button></div></div><div class="srow"><div class="srow-text"><b>Repeat notifications for the same cam no sooner than</b><span class="hint">Stops a cam that flickers on and off from notifying again and again.</span></div><div class="srow-ctl"><select id="repeatSelect" data-setting="alertRepeatMinutes" aria-label="Repeat notifications for the same cam no sooner than"></select></div></div></div></div>
        <div class="sgroup" id="g-opening"><h3>Opening cams</h3><div class="scard"><div class="srow"><div class="srow-text"><b>Browser</b><span class="hint">Open cams in your chosen browser.</span></div><div class="srow-ctl"><select id="browserSelect" aria-label="Browser"></select></div></div><div class="srow"><div class="srow-text"><b>Open in a private window</b><span class="hint" id="privateHint">Use a private window when opening a cam.</span></div><div class="srow-ctl"><button class="switch" role="switch" aria-checked="false" aria-label="Open in a private window" data-toggle="incognito" id=privateSwitch><i></i></button></div></div><div class="srow"><div class="srow-text"><b>Show previews</b><span class="hint">Pull live preview images. Each site refreshes their previews at a different frequency. Turning this off shows the performer's avatar or the site's logo.</span></div><div class="srow-ctl"><button class="switch" role="switch" aria-checked="false" aria-label="Show previews" data-toggle="showThumbs"><i></i></button></div></div><div class="srow" id="affiliateRow" hidden><div class="srow-text"><b>Affiliate links</b><span class="hint" id="affiliateHint"></span></div></div></div></div>
        <div class="sgroup" id="g-privacy"><h3>Privacy and security</h3><div class="scard"><div class="srow"><div class="srow-text"><b>Database encryption</b><span class="hint"><span id="encHint"></span></span></div><div class="srow-ctl"><span class="chip" id="encChip"></span><button class="secondary" data-action="showRecovery" id="recoveryBtn">Show recovery key…</button></div></div><div class="srow"><div class="srow-text"><b>Require authentication to open</b><span class="hint"><span id="touchIdHint"></span></span></div><div class="srow-ctl"><button class="switch" role="switch" aria-checked="false" aria-label="Require authentication to open" data-action="touchId" id="touchIdSwitch"><i></i></button></div></div><div class="srow" id="lockIdleRow"><div class="srow-text"><b>Lock when idle</b><span class="hint">Locks the app when your Mac sleeps, the screen locks or your Mac has been idle for a set time.</span></div><div class="srow-ctl"><select id="lockIdleSelect" aria-label="Lock when idle"></select></div></div><div class="srow"><div class="srow-text"><b>Blur images</b><span class="hint">Live previews and avatars are blurred until you hover on the card.</span></div><div class="srow-ctl"><button class="switch" role="switch" aria-checked="false" aria-label="Blur images" data-toggle="blurThumbs"><i></i></button></div></div><div class="srow"><div class="srow-text"><b>Blur the app</b><span class="hint">The app is blurred while you are in another app.</span></div><div class="srow-ctl"><button class="switch" role="switch" aria-checked="false" aria-label="Blur the app" data-toggle="blurWhenAway"><i></i></button></div></div><div class="srow"><div class="srow-text"><b>Hide from screen sharing and recordings</b><span class="hint">The window appears black in screen shares, recordings and screenshots.</span></div><div class="srow-ctl"><button class="switch" role="switch" aria-checked="false" aria-label="Hide from screen sharing and recordings" data-toggle="hideFromCapture"><i></i></button></div></div><div class="srow"><div class="srow-text"><b>Quick-hide shortcut</b><span class="hint"><span id="quickHideHint">Hides the window instantly, and shows it again when pressed again.</span></span></div><div class="srow-ctl"><span class="value" id="quickHideKey"></span><button class="secondary" data-action="quickHideChange" id="quickHideChange">Change…</button></div></div><div class="srow"><div class="srow-text"><b>Generic notification text</b><span class="hint">Notifications do not display cam names. Clicking opens the app instead of the cam.</span></div><div class="srow-ctl"><button class="switch" role="switch" aria-checked="false" aria-label="Generic notification text" data-toggle="genericAlerts"><i></i></button></div></div></div></div>
        <div class="sgroup" id="g-data"><h3>Data</h3><div class="scard"><div class="srow"><div class="srow-text"><span class="hint">Your data is stored locally. Your key is located in the macOS Keychain.</span></div></div><div class="srow"><div class="srow-text"><b>Data folder</b><span class="hint"><span id="dataHint"></span></span></div><div class="srow-ctl"><button class="secondary" data-action="showData">Show</button><button class="secondary" data-action="chooseData">Choose…</button></div></div><div class="srow"><div class="srow-text"><b>Import / export cams</b><span class="hint">Import a list of cams from a .txt file: one link per line, with the word favorite after a link to mark a favorite. Export writes the same format as plain text, so anyone who opens it can read your list.</span></div><div class="srow-ctl"><button class="secondary" data-action="import">Import…</button><button class="secondary" data-action="exportList">Export…</button></div></div><div class="srow"><div class="srow-text"><b>Backups</b><span class="hint"><span id="backupHint"></span></span></div><div class="srow-ctl"><button class="secondary" data-action="showBackups">Show</button><button class="secondary" data-action="chooseBackups">Choose…</button><button class="secondary" id="backupDefault" data-action="backupDefault" hidden>Use default</button><button class="secondary" data-action="restore">Restore…</button></div></div><div class="srow"><div class="srow-text"><b>Back up now</b><span class="hint"><span id="backupLast"></span></span></div><div class="srow-ctl"><button class="secondary" data-action="backupNow">Back up now</button></div></div></div></div>
        <div class="sgroup" id="g-updates"><h3>Updates</h3><div class="scard"><div class="srow"><div class="srow-text"><b>Version</b><span class="hint" id="updateStatus"></span></div><div class="srow-ctl"><span class="value" id="versionValue"></span><button class="secondary" data-action="checkUpdates" id="checkUpdatesBtn">Check now</button></div></div><div class="srow"><div class="srow-text"><b>Check for updates</b><span class="hint">Once a day the app asks GitHub which version is newest. It sends nothing about you or your cams.</span></div><div class="srow-ctl"><button class="switch" role="switch" aria-checked="true" aria-label="Check for updates" data-toggle="checkUpdates"><i></i></button></div></div></div></div>
        <div class="sgroup" id="g-app"><h3>App</h3><div class="scard"><div class="srow"><div class="srow-text"><b>Terms accepted</b><span class="hint"><span id="legalHint"></span></span></div><div class="srow-ctl"><button class="secondary" data-action="viewLicense">View terms</button></div></div><div class="srow"><div class="srow-text"><b>Export diagnostics</b><span class="hint">Found a bug and want to report it? Please include this diagnostic report. It documents your settings, each site&#39;s connection status, refresh timing and recent errors. Cam names, links and folder paths are <i>excluded</i> from the report to protect your privacy.</span></div><div class="srow-ctl"><button class="secondary" data-action="diagnosticsCopy">Copy</button><button class="secondary" data-action="diagnostics">Export…</button></div></div></div></div>
        ${__DEV_TOOLS__ ? DEV_GROUP : ''}
      </div>
    </section>
    </div>
    <div class="filters" id="filters"></div>
  </div>
  <div class="content" id="content"></div>`;
const tbEl = document.getElementById('tb') as HTMLElement;
const filtersEl = document.getElementById('filters') as HTMLElement;
const contentEl = document.getElementById('content') as HTMLElement;
contentEl.innerHTML = '<div class="banners inline" id="bannersInline"></div><div id="main"></div><div class="panels" id="panels"></div>';
const bannersEl = document.getElementById('banners') as HTMLElement;
const bannersInlineEl = document.getElementById('bannersInline') as HTMLElement;
const mainEl = document.getElementById('main') as HTMLElement;
const panelsEl = document.getElementById('panels') as HTMLElement;
const addEl = document.getElementById('add') as HTMLElement;
const addText = document.getElementById('addText') as HTMLTextAreaElement;
let addOpen = false;
let settingsOpen = false;
const settingsEl = document.getElementById('settings') as HTMLElement;

function setSettingsOpen(open: boolean): void {
  settingsOpen = open;
  settingsEl.hidden = !open;
  render();
}

const groupSwitch = document.getElementById('groupSwitch') as HTMLButtonElement;
const soundSwitch = document.getElementById('soundSwitch') as HTMLButtonElement;
const browserSelect = document.getElementById('browserSelect') as HTMLSelectElement;
const privateSwitch = document.getElementById('privateSwitch') as HTMLButtonElement;
const privateHint = document.getElementById('privateHint') as HTMLElement;
const notifHint = document.getElementById('notifHint') as HTMLElement;
const quickHideKeyEl = document.getElementById('quickHideKey') as HTMLElement;
const quickHideChange = document.getElementById('quickHideChange') as HTMLButtonElement;
const quickHideHint = document.getElementById('quickHideHint') as HTMLElement;
const notifNote = document.getElementById('notifNote') as HTMLElement;
const pauseSelect = document.getElementById('pauseSelect') as HTMLSelectElement;
const muteSeg = document.getElementById('muteSeg') as HTMLElement;
const sitesEl = document.getElementById('sites') as HTMLElement;
const addSitesEl = document.getElementById('addSites') as HTMLElement;
const touchIdSwitch = document.getElementById('touchIdSwitch') as HTMLButtonElement;
const touchIdHint = document.getElementById('touchIdHint') as HTMLElement;
const lockIdleRow = document.getElementById('lockIdleRow') as HTMLElement;
const lockIdleSelect = document.getElementById('lockIdleSelect') as HTMLSelectElement;
const lockIdleText = (m: number): string => (m === 0 ? 'Never' : m === 60 ? '1 hour' : `${m} minute${m === 1 ? '' : 's'}`);
lockIdleSelect.innerHTML = LOCK_IDLE_STEPS.map((m) => `<option value="${m}">${lockIdleText(m)}</option>`).join('');
lockIdleSelect.addEventListener('change', () => { void window.lcc.setSetting('lockIdleMinutes', Number(lockIdleSelect.value)); });
const siteKeysEl = document.getElementById('siteKeys'); // only in developer builds
const encHint = document.getElementById('encHint') as HTMLElement;
const encChip = document.getElementById('encChip') as HTMLElement;
const recoveryBtn = document.getElementById('recoveryBtn') as HTMLButtonElement;
const backupLast = document.getElementById('backupLast') as HTMLElement;
const dataHint = document.getElementById('dataHint') as HTMLElement;
const versionValue = document.getElementById('versionValue') as HTMLElement;
const updateStatus = document.getElementById('updateStatus') as HTMLElement;
const checkUpdatesBtn = document.getElementById('checkUpdatesBtn') as HTMLButtonElement;
const legalHint = document.getElementById('legalHint') as HTMLElement;
const affiliateRow = document.getElementById('affiliateRow') as HTMLElement;
const affiliateHint = document.getElementById('affiliateHint') as HTMLElement;
const backupHint = document.getElementById('backupHint') as HTMLElement;
const backupDefault = document.getElementById('backupDefault') as HTMLElement;
/** Minutes as people say them: 45 minutes, 2 hours, 1 day. */
function minutesText(m: number): string {
  if (m >= 1440 && m % 1440 === 0) return `${m / 1440} day${m === 1440 ? '' : 's'}`;
  if (m >= 60 && m % 60 === 0) return `${m / 60} hour${m === 60 ? '' : 's'}`;
  return `${m} minute${m === 1 ? '' : 's'}`;
}
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The timing settings that are dropdowns: the select's id, the setting it changes and how a value reads. */
const TIMING_SELECTS: { id: string; key: keyof typeof SETTING_CHOICES; text: (n: number) => string }[] = [
  { id: 'liveSelect', key: 'liveRecheckMinutes', text: minutesText },
  { id: 'refreshSelect', key: 'refreshMinutes', text: minutesText },
  { id: 'daysSelect', key: 'quietAfterDays', text: (n) => plural(n, 'day') },
  { id: 'quietEverySelect', key: 'quietEveryMinutes', text: minutesText },
  { id: 'archiveSelect', key: 'archiveDays', text: (n) => plural(n, 'day') },
  { id: 'repeatSelect', key: 'alertRepeatMinutes', text: minutesText },
];

for (const t of TIMING_SELECTS) {
  const el = document.getElementById(t.id) as HTMLSelectElement;
  el.addEventListener('change', () => {
    void window.lcc.setSetting(t.key, Number(el.value)).then((saved) => {
      if (snap) snap = { ...snap, settings: saved };
      render();
    });
  });
}

/** Shows each timing setting's current value. A saved value that is not on the list is added, so it is never lost. */
function renderTimingSelects(settings: Settings): void {
  for (const t of TIMING_SELECTS) {
    const el = document.getElementById(t.id) as HTMLSelectElement;
    const current = settings[t.key];
    const choices: number[] = [...SETTING_CHOICES[t.key]];
    if (!choices.includes(current)) { choices.push(current); choices.sort((a, b) => a - b); }
    const markup = choices.map((n) => `<option value="${n}">${t.text(n)}</option>`).join('');
    if (el.dataset.markup !== markup) { el.innerHTML = markup; el.dataset.markup = markup; }
    if (document.activeElement !== el) el.value = String(current);
  }
}

function setAddOpen(open: boolean): void {
  addOpen = open;
  addEl.hidden = !open;
  if (open) {
    // Reopening starts fresh: the last results go and the "Works with" card comes back.
    addSitesEl.hidden = false;
    (document.getElementById('addSummary') as HTMLElement).textContent = '';
    (document.getElementById('addResults') as HTMLElement).innerHTML = '';
    addText.focus();
  }
  render();
}

const OUTCOME_TEXT: Record<AddLineResult['outcome'], string> = {
  added: 'Added', already: 'Already in your list', not_supported: 'Site not supported', not_a_room: 'Not a cam link',
};

async function submitAdd(): Promise<void> {
  const text = addText.value.trim();
  if (!text) return;
  const results = await window.lcc.addRooms(text);
  const n = (o: AddLineResult['outcome']) => results.filter((r) => r.outcome === o).length;
  const parts = [`${n('added')} added`];
  if (n('already')) parts.push(`${n('already')} already in your list`);
  const failed = n('not_supported') + n('not_a_room');
  if (failed) parts.push(`${failed} not added`);
  addSitesEl.hidden = true;
  (document.getElementById('addSummary') as HTMLElement).textContent = parts.join(' · ');
  (document.getElementById('addResults') as HTMLElement).innerHTML = results.map((r) =>
    `<div class="add-row ${r.outcome}"><span class="add-name">${esc(r.name ?? r.input)}</span><span class="add-msg">${OUTCOME_TEXT[r.outcome]}</span></div>`).join('');
  // Lines that did not pass stay in the box so they can be fixed and sent again.
  addText.value = results.filter((r) => r.outcome === 'not_supported' || r.outcome === 'not_a_room').map((r) => r.input).join('\n');
}

function setQuery(value: string): void {
  query = value;
  const box = document.getElementById('search') as HTMLInputElement | null;
  if (box && box.value !== value) box.value = value;
  render();
}
document.addEventListener('focusout', (e) => {
  if ((e.target as HTMLElement).id === 'search' && !redrawingToolbar) closeSearch();
});
// Filter pills that do not fit scroll sideways; fade the edge that has more.
function updatePillFade(): void {
  const el = document.getElementById('pills');
  if (!el) return;
  const more = el.scrollWidth > el.clientWidth + 1 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
  const before = el.scrollLeft > 1;
  el.classList.toggle('fade-right', more);
  el.classList.toggle('fade-left', before);
}
document.addEventListener('scroll', (e) => { if ((e.target as HTMLElement).id === 'pills') updatePillFade(); }, true);
window.addEventListener('resize', updatePillFade);
document.addEventListener('input', (e) => {
  const t = e.target as HTMLElement;
  if (t.id === 'search') setQuery((t as HTMLInputElement).value);
});
document.addEventListener('keydown', (e) => {
  const box = document.getElementById('search') as HTMLInputElement | null;
  if (e.key.toLowerCase() === 'f' && e.metaKey && !e.shiftKey && !e.altKey && box) {
    e.preventDefault();
    if (settingsOpen) setSettingsOpen(false);
    openSearch();
  } else if (e.key === 'Escape' && box && document.activeElement === box) {
    // First Esc clears the search, the next one leaves the box.
    if (query) setQuery(''); else { box.blur(); closeSearch(); }
  }
});
addText.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submitAdd(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && bellMenuOpen) { bellMenuOpen = false; render(); }
  else if (e.key === 'Escape' && addOpen) setAddOpen(false);
  else if (e.key === 'Escape' && settingsOpen) setSettingsOpen(false);
  const t = e.target as HTMLElement;
  if ((e.key === 'Enter' || e.key === ' ') && t.dataset.open && t.getAttribute('role') === 'button') {
    e.preventDefault();
    void window.lcc.openRoom(Number(t.dataset.open));
  }
});
let snap: Snapshot | null = null;
let filter: ProviderId | 'all' = 'all';
const showAll = new Set<PanelId>();
let toastTimer: number | undefined;

function loadOpen(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem('openPanels') ?? '{}') as Record<string, boolean>; } catch { return {}; }
}
const openPanels = loadOpen();
function isOpen(id: PanelId): boolean {
  return openPanels[id] ?? PANELS.find((p) => p.id === id)?.openByDefault ?? false;
}
function toggle(id: PanelId): void {
  openPanels[id] = !isOpen(id);
  try { localStorage.setItem('openPanels', JSON.stringify(openPanels)); } catch { /* not critical */ }
  render();
}

const ICON = {
  refresh: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e6e6ea" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20.5 3.5v5h-5"/></svg>',
  chev: '<svg class="chev" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#a6a6ad" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3l4 4-4 4"/></svg>',
  trash: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5h10M6.2 4.5V3.2c0-.4.3-.7.7-.7h2.2c.4 0 .7.3.7.7v1.3M4.5 4.5l.6 8.1c0 .5.4.9.9.9h4c.5 0 .9-.4.9-.9l.6-8.1M6.7 7v4M9.3 7v4"/></svg>',
  gear: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e6e6ea" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.9l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.9-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1-1.5 1.7 1.7 0 00-1.9.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.9 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1 1.7 1.7 0 00-.3-1.9l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.9.3h0a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5h0a1.7 1.7 0 001.9-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.9v0a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#e6e6ea" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>',
  bell: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11.5V7.2a4 4 0 018 0v4.3l1.2 1.2H2.8zM6.6 14a1.5 1.5 0 002.8 0"/></svg>',
  bellOn: '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11.5V7.2a4 4 0 018 0v4.3l1.2 1.2H2.8z"/><path d="M6.6 14a1.5 1.5 0 002.8 0" fill="none"/></svg>',
  bellMuted: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11.5V7.2a4 4 0 018 0v4.3l1.2 1.2H2.8zM6.6 14a1.5 1.5 0 002.8 0M2 2l12 12"/></svg>',
  fingerprint: '<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="#a79dff" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M6.5 7.5A7 7 0 0 1 19 12v1.5"/><path d="M5 11.5c0-1 .2-1.9.5-2.8"/><path d="M8.5 19.5A10 10 0 0 0 9 13a3 3 0 0 1 6 0c0 1.6-.1 3.2-.4 4.7"/><path d="M12 13c0 3-.5 5.6-1.6 8"/><path d="M17.8 17.5c.3-1.1.5-2.3.6-3.5"/><path d="M5.5 15.5c.3-.8.5-1.6.5-2.5"/><path d="M9.5 4.5A8.5 8.5 0 0 1 12 4"/></svg>',
  spin: '<svg class="spin" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="#a79dff" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8 2a6 6 0 1 1-6 6"/></svg>',
};

/** Shown for sites without a bundled icon: a plain camera, never a broken image. */
const GENERIC_ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#3a3a44"/><rect x="12" y="21" width="28" height="22" rx="5" fill="#c9c9d2"/><path d="M42 28l10-6v20l-10-6z" fill="#c9c9d2"/></svg>')}`;

function iconFor(p: ProviderId): string {
  return PROVIDER_ICONS[PROVIDER_NAMES[p]] ?? GENERIC_ICON;
}

function favicon(p: ProviderId): string {
  return `<img src="${iconFor(p)}" alt="">`;
}
function site(p: ProviderId): string {
  return `<div class="site">${favicon(p)}<span>${esc(PROVIDER_NAMES[p])}</span></div>`;
}

function panelOf(r: Room): PanelId | 'live' {
  if (r.status === 'live') return 'live';
  if (r.status === 'password') return 'private';
  // A new room waits for its first check for a few seconds. It sits with Recently Offline, not in a panel of its own.
  if (r.status === 'not_checked' && !r.notCheckedReason) return 'offline';
  return r.status;
}

/** Banners whose Details are open. */
const openBanners = new Set<string>();
const BANNER_ACTION_TEXT: Record<BannerAction, string> = { retry: 'Retry', copy_diagnostics: 'Copy diagnostics', show_folder: 'Show folder', choose_folder: 'Choose folder…', add_key: 'Add key…', skip_key: 'Do not remind me', update: 'Update…', whats_new: 'What\'s new' };
const WARN_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.2l6.2 11H1.8z"/><path d="M8 6.6v3M8 11.6v.1"/></svg>';
function bannersHtml(list: Banner[]): string {
  return list.map((b) => {
    const open = openBanners.has(b.id);
    const actions = b.actions.map((a) => `<button class="b-btn" data-banner="${esc(b.id)}" data-banner-act="${a}">${BANNER_ACTION_TEXT[a]}</button>`).join('');
    const details = open ? `<dl class="b-details">${b.details.map((d) => `<dt>${esc(d.label)}</dt><dd>${esc(d.value)}</dd>`).join('')}</dl>` : '';
    return `<div class="banner ${b.severity}" role="alert"><div class="b-main"><span class="b-ico">${WARN_ICON}</span><span class="b-text">${esc(b.text)}</span><div class="b-actions">${actions}<button class="b-btn" data-banner="${esc(b.id)}" data-banner-act="details" aria-expanded="${open}">${open ? 'Hide details' : 'Details'}</button><button class="b-x" data-banner="${esc(b.id)}" data-banner-act="dismiss" aria-label="Hide this message" title="Hide until it changes">×</button></div></div>${details}</div>`;
  }).join('');
}

function statusLine(s: Snapshot, now: number): string {
  const r = s.refresh;
  const hiddenNote = s.hiddenBanners > 0 ? `<span class="warn">· ${s.hiddenBanners} issue${s.hiddenBanners === 1 ? '' : 's'} hidden</span><button class="link" data-action="showBanners">Show</button>` : '';
  if (r.kind === 'running') {
    const pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
    // "Chaturbate slowed down, 12 rooms left for later": those rooms keep their last state and are checked in a later run.
    const slowed = s.health.filter((h) => h.state === 'slowed').map((h) => {
      const n = r.skipped[h.provider] ?? 0;
      return `${PROVIDER_NAMES[h.provider]} slowed down${n > 0 ? `, ${n} cam${n === 1 ? '' : 's'} left for later` : ''}`;
    });
    const slow = slowed.length ? `<span class="warn">· ${esc(slowed.join('; '))}</span>` : '';
    return `<div class="status">${ICON.spin}<span>Checking ${PHASE_TEXT[r.phase]} ${r.done} of ${r.total}</span><div class="bar"><div data-pct="${pct}"></div></div>${slow}${hiddenNote}</div>`;
  }
  if (r.kind === 'waiting_network') return `<div class="status">${ICON.spin}<span>Waiting for network…</span></div>`;
  if (r.kind === 'paused_sleep') return '<div class="status"><span>Paused while the Mac sleeps</span></div>';
  if (r.lastFinished === null) return '<div class="status"><span>Not checked yet</span></div>';
  const parts = [`<span>Checked ${clock(r.lastFinished)}</span>`];
  if (r.nextAt !== null) parts.push(`<span class="next">· next check ${clock(r.nextAt)}</span>`);
  if (r.failedCount > 0) parts.push(`<span class="warn">· ${r.failedCount} cam${r.failedCount === 1 ? '' : 's'} could not be checked</span><button class="link" data-action="failedRooms">Details</button>`);
  else parts.push('<span class="sort">· Sorted by most recently online</span>');
  void now;
  return `<div class="status">${parts.join(' ')}${hiddenNote}</div>`;
}

/** Version of each room's saved picture (the performer's own), from the latest snapshot. */
let savedPics: Record<number, number> = {};
const savedPicUrl = (id: number): string => `lcc-thumb://saved/${id}?v=${savedPics[id] ?? 0}`;

function card(r: Room, s: Snapshot, now: number): string {
  const version = s.thumbs[r.id];
  // Thumbnails are served from memory by the main process at a stable address; the version changes when the picture does.
  const pic = version !== undefined ? `lcc-thumb://room/${r.id}?v=${version}` : savedPics[r.id] !== undefined ? savedPicUrl(r.id) : null;
  const ph = r.provider === 'chaturbate' || r.provider === 'cam4' ? `ph-${r.provider}` : 'ph-other';
  const picClass = s.thumbPhotos.includes(r.id) || version === undefined ? 'pic photo' : 'pic';
  const visual = pic ? `<img class="${picClass}" src="${esc(pic)}" alt="">` : `<img class="fav" src="${iconFor(r.provider)}" alt="">`;
  // A short looping clip, held in memory by the main process. The address sits in data-clip and syncClips loads it only
  // for the card being pointed at, so a redraw or a card nobody points at never loads or decodes a clip.
  const clip = s.clips[r.id] !== undefined ? `<video class="clip" data-clip="lcc-thumb://clip/${r.id}?v=${s.clips[r.id]}" muted loop playsinline preload="none" tabindex="-1" aria-hidden="true"></video>` : '';
  const stale = r.checkFailed ? `<span class="stale" title="${esc(r.lastError ?? 'Last check failed')}, retrying">Not updated</span>` : '';
  return `<div class="card" role="button" tabindex="0" data-open="${r.id}" aria-label="Open ${esc(r.username)} in the browser">
    <div class="thumb ${ph}">${visual}${clip}<div class="badge"><i></i>LIVE</div>${stale}${bellBtn(r, 'on-thumb')}${trashBtn(r, 'on-thumb')}</div>
    <div class="meta"><div class="since">${esc(sinceText(r, now))}</div><div class="name">${esc(r.username)}</div>${site(r.provider)}</div>
  </div>`;
}

function trashBtn(r: Room, cls: string): string {
  return `<button class="trash ${cls}" data-delete="${r.id}" aria-label="Delete ${esc(r.username)}" title="Delete">${ICON.trash}</button>`;
}

function bellBtn(r: Room, cls: string): string {
  const label = r.notify ? `Turn off notifications for ${r.username}` : `Notify me when ${r.username} goes live`;
  return `<button class="bell ${cls}${r.notify ? ' on' : ''}" data-bell="${r.id}" aria-pressed="${r.notify}" aria-label="${esc(label)}" title="${r.notify ? 'Notifications on' : 'Notify me when live'}">${r.notify ? ICON.bellOn : ICON.bell}</button>`;
}

/** " · last online 3 hours ago" or " · last online today", or nothing when no time is known. */
function lastSeen(r: Room, now: number): string {
  if (r.lastOnline === null) return '';
  const t = lastOnlineText(r, now);
  return ' · ' + (/^last online/i.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : `last online ${t}`);
}

/** The site's own wording, tidied. It says "region or gender" and does not say which applied. */
function blockedText(detail: string | null): string {
  const t = (detail ?? '').replace(/^access denied\.?\s*/i, '').replace(/\.$/, '').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Not available in your region';
}

function rowWhen(r: Room, now: number): string {
  switch (r.status) {
    case 'private': return esc(`${r.statusDetail ?? 'Private show'}${lastSeen(r, now)}`);
    case 'password': {
      const held = r.statusSince !== null ? now - r.statusSince : 0;
      const days = Math.floor(held / (24 * 3600 * 1000));
      const label = days >= 1 ? `Password protected for ${days} day${days === 1 ? '' : 's'}` : 'Password protected';
      return esc(`${label}${lastSeen(r, now)}`);
    }
    case 'offline': return esc(lastOnlineText(r, now));
    case 'inactive':
      if (r.inactiveReason === 'blocked') return esc(`${blockedText(r.statusDetail)}${lastSeen(r, now)}`);
      // Banned, deleted and similar rows show a time only when the app has one (a lookup that found nothing adds no text).
      return esc(`${r.inactiveReason ? INACTIVE_TEXT[r.inactiveReason] : 'Inactive'}${r.inactiveReason === 'offline_2y' ? '' : lastSeen(r, now)}`);
    case 'not_checked': return esc(r.notCheckedReason ?? (r.checkFailed ? 'First check failed, retrying' : 'Checking…'));
    case 'live': return '';
  }
}

function row(r: Room, now: number): string {
  const av = ['chaturbate', 'cam4', 'stripchat', 'camsoda'].includes(r.provider) ? `av-${r.provider}` : 'av-other';
  const warn = r.checkFailed && r.status !== 'not_checked' ? `<span class="warnmark" title="${esc(r.lastError ?? 'Last check failed')}, retrying">⚠︎ Not updated</span>` : '';
  return `<div class="row" role="button" tabindex="0" data-open="${r.id}" aria-label="Open ${esc(r.username)} in the browser">
    ${savedPics[r.id] !== undefined
      ? `<button class="avatar avpic" data-enlarge="${r.id}" aria-label="Enlarge the picture of ${esc(r.username)}" title="Enlarge"><img src="${esc(savedPicUrl(r.id))}" alt=""></button>`
      : `<div class="avatar ${av}">${esc(r.username.charAt(0).toUpperCase())}</div>`}
    <div class="rname">${esc(r.username)}</div>${site(r.provider)}<div class="when">${rowWhen(r, now)}</div>${warn}${bellBtn(r, 'in-row')}${trashBtn(r, 'in-row')}
  </div>`;
}

function panel(id: PanelId, rooms: Room[], now: number): string {
  if (rooms.length === 0) return ''; // empty panels are hidden
  const def = PANELS.find((p) => p.id === id);
  if (!def) return '';
  const open = isOpen(id);
  const limit = showAll.has(id) ? rooms.length : ROWS_BEFORE_SHOW_ALL;
  const body = open
    ? `<div class="rows">${rooms.slice(0, limit).map((r) => row(r, now)).join('')}${rooms.length > limit ? `<button class="show-all" data-showall="${id}">Show all ${rooms.length}</button>` : ''}</div>`
    : '';
  return `<section class="panel${open ? ' open' : ''}">
    <button class="panel-head" data-toggle="${id}" aria-expanded="${open}">${ICON.chev}<h2>${esc(def.title)}</h2><span class="count">${rooms.length}</span><span class="hint">${esc(def.hint)}</span></button>
    ${body}</section>`;
}

const CHIP_CLASS: Record<HealthState, string> = { ok: 'ok', slowed: 'warn', failing: 'bad', waiting: 'idle', unsupported: 'warn' };

function mutedText(s: Snapshot, now: number): string {
  const m = s.alerts.mutedUntil;
  if (m === 'forever') return 'Notifications paused until you turn them back on';
  if (typeof m !== 'number') return '';
  return `Notifications paused until ${clock(m)}${m - now > 20 * 3600 * 1000 ? ' tomorrow' : ''}`;
}

/** Time left on a mute, short: "45m", "1h", "∞". */
function muteLeft(s: Snapshot, now: number): string {
  const m = s.alerts.mutedUntil;
  if (m === 'forever') return '∞';
  if (typeof m !== 'number') return '';
  const mins = Math.max(1, Math.ceil((m - now) / 60_000));
  return mins < 60 ? `${mins}m` : `${Math.round(mins / 60)}h`;
}

/** What is typed in the toolbar search. Kept here because the toolbar is redrawn when other things change. */
let query = '';
const SEARCH_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.6"/><path d="M10.6 10.6L14 14"/></svg>';
/** On a narrow window the search box is an icon; this opens the box over the toolbar. */
function openSearch(): void {
  document.body.classList.add('search-open');
  const box = document.getElementById('search') as HTMLInputElement | null;
  box?.focus();
  box?.select();
}
/** True while the toolbar is being redrawn: replacing the box must not count as leaving it. */
let redrawingToolbar = false;
function closeSearch(): void {
  document.body.classList.remove('search-open');
}
const SEARCH_INPUT = '<input class="search" id="search" type="text" placeholder="Search  ⌘F" spellcheck="false" autocomplete="off" aria-label="Search cams">';

let bellMenuOpen = false;
function bellButton(s: Snapshot, now: number): string {
  const muted = isMuted(s.alerts.mutedUntil, now);
  const title = muted ? mutedText(s, now) : 'Notifications';
  const menu = !bellMenuOpen ? '' : `<div class="menu" role="menu">${muted
    ? '<button role="menuitem" data-mute="off">Resume notifications</button>'
    : PAUSE_OPTIONS.map((o) => `<button role="menuitem" data-mute="${o.id}">${esc(pauseMenuLabel(o.label))}</button>`).join('')}
    <div class="menu-sep"></div><button role="menuitem" data-action="notifPrefs">Notification settings…</button></div>`;
  return `<div class="bell-wrap"><button class="icon-btn bell-btn${muted ? ' muted' : ''}" data-action="bellMenu" aria-haspopup="menu" aria-expanded="${bellMenuOpen}" aria-label="${esc(title)}" title="${esc(title)}">${muted ? ICON.bellMuted : ICON.bell}${muted ? `<span class="left">${esc(muteLeft(s, now))}</span>` : ''}</button>${menu}</div>`;
}

function render(): void {
  if (!snap) return;
  const s = snap;
  savedPics = s.pictures;
  const now = Date.now();
  const all = s.rooms.filter((r) => (filter === 'all' || r.provider === filter) && matchesQuery(r, PROVIDER_NAMES[r.provider], query));
  const live = all.filter((r) => r.status === 'live').sort((a, b) => (b.liveSince ?? 0) - (a.liveSince ?? 0));
  const allLive = s.rooms.filter((r) => r.status === 'live');
  const running = s.refresh.kind === 'running' || s.refresh.kind === 'waiting_network';

  const byPanel = (id: PanelId) => all.filter((r) => panelOf(r) === id);
  const offline = sortRecentlyOffline(byPanel('offline'));

  // Provider pills count live rooms.
  const counts = new Map<ProviderId, number>();
  for (const r of allLive) counts.set(r.provider, (counts.get(r.provider) ?? 0) + 1);
  if (filter !== 'all' && !counts.has(filter)) filter = 'all';
  const pills = [`<button class="pill${filter === 'all' ? ' on' : ''}" data-filter="all">All  ${allLive.length}</button>`]
    .concat([...counts.entries()].sort((a, b) => b[1] - a[1]).map(([p, n]) =>
      `<button class="pill${filter === p ? ' on' : ''}" data-filter="${p}">${esc(PROVIDER_NAMES[p])}  ${n}</button>`));

  const focus = rememberFocus();
  renderTimingSelects(s.settings);
  groupSwitch.setAttribute('aria-checked', String(s.settings.groupAlerts === 1));
  soundSwitch.setAttribute('aria-checked', String(s.settings.alertSound === 1));
  for (const sw of document.querySelectorAll<HTMLElement>('[data-toggle]')) {
    sw.setAttribute('aria-checked', String(s.settings[sw.dataset.toggle as keyof Settings] === 1));
  }
  renderBrowserChoice(s);
  // The sites whose links carry the authors' affiliate code in this build (hidden when there are none).
  const affiliateText = affiliateSentence(s.affiliateSites.map((p) => PROVIDER_NAMES[p]));
  affiliateRow.hidden = affiliateText === '';
  affiliateHint.textContent = affiliateText;
  renderNotifCheck(s);
  touchIdSwitch.setAttribute('aria-checked', String(s.touchId.on));
  touchIdSwitch.disabled = !s.touchId.on && !s.touchId.available;
  touchIdHint.textContent = s.touchId.available || s.touchId.on
    ? 'Requires Touch ID, your Mac password or the recovery key to unlock the app.'
    : 'This Mac cannot use Touch ID right now (no sensor, no fingerprint set up, or the lid is closed).';
  const idle = s.settings.lockIdleMinutes;
  if (document.activeElement !== lockIdleSelect) lockIdleSelect.value = String(idle);
  lockIdleRow.classList.toggle('off', !s.touchId.on);
  lockIdleSelect.disabled = !s.touchId.on;
  document.body.classList.toggle('blur-thumbs', s.settings.blurThumbs === 1);
  blurAway = s.settings.blurWhenAway === 1;
  applyAway();
  quickHideKeyEl.textContent = capturing ? 'Press keys…' : showAccelerator(s.quickHideKey);
  quickHideHint.textContent = s.quickHideWorks
    ? 'Hides the window instantly, and shows it again when pressed again.'
    : 'Another app already uses this key combination, so it does not work yet. Press Change… to pick another.';
  const favs = s.alerts.bellsOn;
  notifNote.textContent = `You have ${favs} favorite${favs === 1 ? '' : 's'}. Toggle the bell icon to enable notifications for a cam.`;
  // The pause list: "Not paused", then the choices. A timed pause that is running shows as its own selected entry.
  const m = s.alerts.mutedUntil;
  const timed = isMuted(m, now) && m !== 'forever';
  const pauseChoices: [string, string][] = [
    ['off', 'Not paused'],
    ...(timed ? [['running', `Paused until ${clock(m as number)}`] as [string, string]] : []),
    ...PAUSE_OPTIONS.map((o): [string, string] => [o.id, o.label]),
  ];
  const pauseMarkup = pauseChoices.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('');
  if (pauseSelect.dataset.markup !== pauseMarkup) { pauseSelect.innerHTML = pauseMarkup; pauseSelect.dataset.markup = pauseMarkup; }
  pauseSelect.value = m === 'forever' ? 'forever' : timed ? 'running' : 'off';
  // Only sites the app supports are listed; a cam on another site says "Not supported yet" on its own card.
  const supportedHealth = s.health.filter((h) => h.state !== 'unsupported');
  // The Add panel's "Works with" card: shown beside the box until you add something.
  setHtml(addSitesEl, supportedHealth.length
    ? `<h3>Works with</h3>${supportedHealth.map((h) => `<div class="add-site"><span class="sicon">${favicon(h.provider)}</span><b>${esc(PROVIDER_NAMES[h.provider])}</b><span class="add-domain">${esc(SITE_DOMAINS[h.provider])}</span></div>`).join('')}`
    : '');
  setHtml(sitesEl, supportedHealth.length
    ? supportedHealth.map((h) => `<div class="srow site"><span class="sicon">${favicon(h.provider)}</span><b class="sname">${esc(PROVIDER_NAMES[h.provider])}</b>${h.state === 'waiting' ? '<span class="chip none"></span>' : `<span class="chip ${CHIP_CLASS[h.state]}"><i></i>${HEALTH_LABEL[h.state]}</span>`}<span class="sdetail">${esc(h.detail)}</span><span class="srooms">${h.rooms} cam${h.rooms === 1 ? '' : 's'}</span></div>`).join('')
    : '<div class="srow"><div class="srow-text"><span class="hint">No sites to show yet.</span></div></div>');
  if (s.cleanup && !cleanupShown) { cleanupShown = true; showCleanupSheet(s.cleanup); }
  if (!s.cleanup) cleanupShown = false;
  if (siteKeysEl) setHtml(siteKeysEl, s.keys.length
    ? s.keys.map((k) => {
      const saved = k.fields.some((f) => f.saved);
      const chip = { ready: ['ok', 'Ready'], missing: ['warn', 'Key missing'], skipped: ['idle', 'Skipped'], rejected: ['bad', 'Key refused'] }[k.status];
      return `<div class="srow site"><span class="sicon">${favicon(k.provider)}</span><b class="sname">${esc(PROVIDER_NAMES[k.provider])}</b><span class="chip ${chip[0]}"><i></i>${chip[1]}</span><span class="sdetail"></span>`
        + `<span class="srow-ctl">${k.status === 'skipped' ? `<button class="secondary" data-key="unskip" data-p="${k.provider}">Remind me</button>` : ''}`
        + `<button class="secondary" data-key="edit" data-p="${k.provider}">${saved ? 'Replace…' : 'Add key…'}</button>`
        + `${saved ? `<button class="secondary" data-key="remove" data-p="${k.provider}">Remove</button>` : ''}</span></div>`;
    }).join('')
    : '<div class="srow keys-row"><div class="srow-text"><b>Site keys</b><span class="hint">No site needs a key yet. A site that does will appear here. Keys are stored encrypted and are never shown again.</span></div></div>');
  const sec = s.security;
  encChip.innerHTML = `<i></i>${sec.encrypted ? 'Encrypted' : 'Not encrypted'}`;
  encChip.className = `chip ${sec.encrypted ? 'ok' : 'warn'}`;
  recoveryBtn.hidden = !sec.encrypted;
  versionValue.textContent = s.system.version;
  updateStatus.textContent = s.update.status;
  const ub = updateButton(s.update);
  checkUpdatesBtn.textContent = ub.label;
  checkUpdatesBtn.dataset.action = ub.action;
  checkUpdatesBtn.disabled = ub.disabled;
  legalHint.textContent = `You confirmed that adult content is legal where you live and that you are of legal age, your responsibility, and the terms of use${s.legalAcceptedAt ? ` on ${dateText(s.legalAcceptedAt)}` : ''}.`;
  renderLegal(s.legalAcceptedAt);
  dataHint.textContent = s.system.dataFolder;
  encHint.textContent = sec.encrypted
    ? `Your cams, history and settings are saved encrypted. The key is kept in this Mac's Keychain.${sec.saveError ? ` Saving failed: ${sec.saveError}` : sec.lastSaved ? ` Last saved ${clock(sec.lastSaved)}.` : ''}`
    : 'Not available: this Mac did not provide a Keychain to keep the key in, so your data is saved as a plain file.';
  backupHint.textContent = sec.encrypted ? `Encrypted. Weekly, keeps the last 4, in ${sec.backups.folder}, apart from the data folder.${sec.backups.custom ? ' Older backups stay in the folder they were made in.' : ''}` : 'Backups need encryption, which is not available on this Mac.';
  backupDefault.hidden = !sec.backups.custom;
  backupLast.textContent = sec.backups.error ? `Last backup failed: ${sec.backups.error}` : sec.backups.last ? `Last backup: ${dateText(sec.backups.last)}` : 'No backup yet.';
  if (sec.recoveryPending && !recoveryShownOnce && s.legalAcceptedAt !== null) { recoveryShownOnce = true; void showRecovery(true); }
  // The search box keeps its text and focus when the rest of the toolbar is redrawn.
  const searchBox = document.getElementById('search') as HTMLInputElement | null;
  const searchFocus = searchBox !== null && document.activeElement === searchBox ? { start: searchBox.selectionStart, end: searchBox.selectionEnd } : null;
  redrawingToolbar = true;
  const tbChanged = setHtml(tbEl, `
    <h1>Live Now</h1>
    <button class="icon-btn${running ? ' spinning' : ''}" data-action="refresh" aria-label="Refresh all cams now" title="Refresh all cams now (⌘R)">${ICON.refresh}</button>
    <div class="spacer"></div>
    ${SEARCH_INPUT}
    <button class="icon-btn search-btn${query.trim() ? ' has-query' : ''}" data-action="openSearch" aria-label="Search cams" title="Search (⌘F)">${SEARCH_ICON}</button>
    ${bellButton(s, now)}
    <button class="icon-btn${settingsOpen ? ' active-plain' : ''}" data-action="settings" aria-label="Settings" aria-pressed="${settingsOpen}" title="Settings (⌘,)">${ICON.gear}</button>
    <button class="icon-btn${addOpen ? ' active' : ''}" data-action="add" aria-label="Add cams" aria-pressed="${addOpen}" title="Add cams">${ICON.plus}</button>`);
  const bannerHtml = bannersHtml(s.banners);
  setHtml(bannersEl, bannerHtml);
  setHtml(bannersInlineEl, bannerHtml);
  updatePillFade();
  redrawingToolbar = false;
  if (tbChanged) {
    const box = document.getElementById('search') as HTMLInputElement;
    box.value = query;
    if (searchFocus) { box.focus(); box.setSelectionRange(searchFocus.start, searchFocus.end); }
  }
  if (setHtml(filtersEl, `${s.rooms.length ? `<div class="pills" id="pills">${pills.join('')}</div>` : ''}<div class="spacer"></div>${statusLine(s, now)}`)) {
    // Progress bar width is set through the DOM because the page's security policy blocks inline styles.
    filtersEl.querySelectorAll<HTMLElement>('[data-pct]').forEach((el) => { el.style.width = `${el.dataset.pct ?? 0}%`; });
  }

  if (s.rooms.length > 0 && all.length === 0) {
    setHtml(mainEl, `<div class="empty"><h2>No cams match</h2><p>${query.trim() ? `Nothing in your list matches “${esc(query.trim())}”.` : 'Nothing to show for this site.'}</p>${query.trim() ? '<button class="secondary" data-action="clearSearch">Clear search</button>' : ''}</div>`);
  } else if (s.rooms.length === 0) {
    setHtml(mainEl, emptyListHtml());
  } else if (live.length === 0 && query.trim()) {
    setHtml(mainEl, `<div class="empty"><h2>${noneLiveTitle(statusChecksRunning(s.refresh), true)}</h2><p>${all.length} matching cam${all.length === 1 ? '' : 's'} below.</p><button class="secondary" data-action="clearSearch">Clear search</button></div>`);
  } else if (live.length === 0) {
    const next = s.refresh.kind === 'idle' && s.refresh.nextAt ? ` Next check at ${clock(s.refresh.nextAt)}.` : '';
    setHtml(mainEl, `<div class="empty"><h2>${noneLiveTitle(statusChecksRunning(s.refresh), false)}</h2><p>Watching ${all.length} cam${all.length === 1 ? '' : 's'}.${next}</p></div>`);
  } else {
    if (!mainEl.firstElementChild?.classList.contains('grid')) {
      mainEl.innerHTML = '<div class="grid"></div>';
      lastHtml.delete(mainEl);
    }
    patchKeyed(mainEl.firstElementChild as HTMLElement, live.map((r) => ({ key: `c${r.id}`, html: card(r, s, now) })));
  }

  const panels: Array<[PanelId, Room[]]> = [
    ['private', sortByName(byPanel('private'))], ['offline', offline], ['inactive', sortInactive(byPanel('inactive'))],
    ['not_checked', sortNotEnabled(byPanel('not_checked'))],
  ];
  patchKeyed(panelsEl, panels.filter(([, list]) => list.length > 0).map(([id, list]) => ({ key: `p${id}`, html: panel(id, list, now) })));
  restoreFocus(focus);
  syncClips();
  watchCards();
}

// ---- Partial redraw: only parts whose markup changed are replaced, so images stay put and focus is kept.

const lastHtml = new WeakMap<Element, string>();

/** Replaces an element's content only if the markup changed. Returns true if it did. */
function setHtml(el: HTMLElement, html: string): boolean {
  if (lastHtml.get(el) === html) return false;
  lastHtml.set(el, html);
  el.innerHTML = html;
  return true;
}

function fromHtml(html: string, key: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  const el = (t.content.firstElementChild as HTMLElement | null) ?? document.createElement('div');
  el.dataset.key = key;
  lastHtml.set(el, html);
  return el;
}

/** Updates keyed children in order, replacing only those whose markup changed. */
function patchKeyed(container: HTMLElement, items: Array<{ key: string; html: string }>): void {
  const existing = new Map<string, HTMLElement>();
  for (const child of Array.from(container.children) as HTMLElement[]) {
    const key = child.dataset.key;
    if (key && !existing.has(key)) existing.set(key, child);
    else child.remove();
  }
  let prev: Element | null = null;
  for (const item of items) {
    let el = existing.get(item.key);
    existing.delete(item.key);
    if (!el || lastHtml.get(el) !== item.html) {
      const fresh = fromHtml(item.html, item.key);
      if (el) el.replaceWith(fresh);
      el = fresh;
    }
    const want: Element | null = prev ? prev.nextElementSibling : container.firstElementChild;
    if (want !== el) container.insertBefore(el, want);
    prev = el;
  }
  existing.forEach((el) => el.remove());
}

const FOCUS_ATTRS = ['bell', 'mute', 'open', 'delete', 'toggle', 'filter', 'showall', 'action'] as const;
type FocusMark = { attr: string; value: string } | null;

function rememberFocus(): FocusMark {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body) return null;
  for (const a of FOCUS_ATTRS) {
    const v = el.dataset[a];
    if (v !== undefined) return { attr: `data-${a}`, value: v };
  }
  return null;
}

/** If a redraw replaced the focused element, focus its replacement. */
function restoreFocus(mark: FocusMark): void {
  if (!mark || (document.activeElement && document.activeElement !== document.body)) return;
  root.querySelector<HTMLElement>(`[${mark.attr}="${CSS.escape(mark.value)}"]`)?.focus({ preventScroll: true });
}

function toast(title: string, sub = ''): void {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}`;
  document.body.append(el);
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.remove(), 4500);
}

function showImport(r: ImportResult): void {
  const bits = [`${r.alreadyThere} already in your list`];
  if (r.favorites) bits.push(`${r.favorites} favorite${r.favorites === 1 ? '' : 's'}`);
  if (r.unrecognised.length) bits.push(`${r.unrecognised.length} line${r.unrecognised.length === 1 ? '' : 's'} not recognised`);
  toast(`Added ${r.added} cam${r.added === 1 ? '' : 's'}`, bits.join(' · '));
}

document.addEventListener('click', (e) => {
  if (e.target === settingsEl) { setSettingsOpen(false); return; }
  const t = (e.target as HTMLElement).closest<HTMLElement>('[data-enlarge],[data-bell],[data-mute],[data-delete],[data-open],[data-toggle],[data-filter],[data-showall],[data-action],[data-jump]');
  // Any click outside the toolbar bell closes its menu.
  if (bellMenuOpen && t?.dataset.action !== 'bellMenu') { bellMenuOpen = false; render(); }
  if (!t) return;
  const d = t.dataset;
  if (d.jump) e.preventDefault();
  if (d.enlarge) showPicture(Number(d.enlarge));
  else if (d.bell) void toggleBell(Number(d.bell));
  else if (d.mute) void window.lcc.muteAlerts(d.mute as MuteChoice);
  else if (d.delete) void window.lcc.deleteRoom(Number(d.delete));
  else if (d.open) void window.lcc.openRoom(Number(d.open));
  else if (d.toggle) toggle(d.toggle as PanelId);
  else if (d.filter) { filter = d.filter as ProviderId | 'all'; render(); }
  else if (d.showall) { showAll.add(d.showall as PanelId); render(); }
  else if (d.action === 'clearSearch') setQuery('');
  else if (d.action === 'openSearch') openSearch();
  else if (d.action === 'showBanners') void window.lcc.showHiddenBanners();
  else if (d.action === 'failedRooms') showFailedRooms();
  else if (d.action === 'refresh') void window.lcc.refreshNow();
  else if (d.action === 'add') setAddOpen(!addOpen);
  else if (d.action === 'settings') setSettingsOpen(!settingsOpen);
  else if (d.action === 'submitAdd') void submitAdd();
  else if (d.action === 'bellMenu') { bellMenuOpen = !bellMenuOpen; render(); }
  else if (d.action === 'notifPrefs') { setSettingsOpen(true); document.getElementById('g-notifications')?.scrollIntoView({ block: 'start' }); }
  else if (d.action === 'testAlert') { void window.lcc.testAlert(); toast('Test notification sent', 'Look for it in the top right of the screen.'); }
  else if (d.action === 'notifSettings') void window.lcc.openNotificationSettings();
  else if (d.action === 'sound') void window.lcc.setSetting('alertSound', snap?.settings.alertSound === 1 ? 0 : 1);
  else if (d.action === 'group') void window.lcc.setSetting('groupAlerts', snap?.settings.groupAlerts === 1 ? 0 : 1);
  else if (d.action === 'showRecovery') void showRecovery(false);
  else if (d.action === 'viewLicense') showLicense();
  else if (d.jump) document.getElementById(d.jump)?.scrollIntoView({ block: 'start' });
  else if (d.action === 'quickHideChange') startCapture();
  else if (__DEV_TOOLS__ && d.action === 'devLegal') void window.lcc.devResetLegal?.();
  else if (__DEV_TOOLS__ && d.action === 'devRecovery') void showRecovery(true);
  else if (__DEV_TOOLS__ && d.action === 'devConfirm') { void window.lcc.devSampleConfirm?.((d.kind ?? 'move') as 'move' | 'update' | 'failed' | 'uninstall' | 'progress'); }
  else if (__DEV_TOOLS__ && d.action === 'devNotice') { void window.lcc.devSampleNotice?.(d.kind === 'now_public' ? 'now_public' : 'back_online'); }
  else if (__DEV_TOOLS__ && d.action === 'devSim') { setSettingsOpen(false); void window.lcc.devSimulate?.(d.kind ? (d.kind as SimKind) : null); }
  else if (d.action === 'backupNow') void window.lcc.backUpNow().then((ok) => toast(ok ? 'Backup made' : 'Backup failed', ok ? '' : 'See Settings for the reason.'));
  else if (d.action === 'showData') void window.lcc.showDataFolder();
  else if (d.action === 'touchId') {
    const on = touchIdSwitch.getAttribute('aria-checked') !== 'true';
    void window.lcc.setTouchId(on).then((r) => { if (!r.ok) toast('Touch ID not turned on', r.error); });
  }
  else if (d.action === 'chooseData') void chooseDataFolder();
  else if (d.action === 'chooseBackups') void changeBackupFolder(false);
  else if (d.action === 'backupDefault') void changeBackupFolder(true);
  else if (d.action === 'showBackups') void window.lcc.showBackups();
  else if (d.action === 'restore') void restore();
  else if (d.action === 'exportList') void window.lcc.exportRoomList();
  else if (d.action === 'checkUpdates') void window.lcc.checkForUpdates();
  else if (d.action === 'installUpdate') void window.lcc.bannerAction('update', 'update');
  else if (d.action === 'diagnosticsCopy') void window.lcc.copyDiagnostics().then((ok) => ok && toast('Diagnostics copied', 'Cam names, links and folder paths were left out.'));
  else if (d.action === 'diagnostics') void window.lcc.exportDiagnostics().then((ok) => ok && toast('Diagnostics saved', 'Cam names, links and folder paths were left out.'));
  else if (d.action === 'import') void window.lcc.importRoomList().then((r) => r && showImport(r));
});

function dateText(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${clock(ts)}`;
}

// ---- Rooms that could not be checked: what failed and why, from the status line's Details.
function showFailedRooms(): void {
  if (!snap) return;
  const failed = snap.rooms.filter((r) => r.checkFailed).sort((a, b) => a.username.localeCompare(b.username));
  document.querySelector('.sheet-back')?.remove();
  const back = document.createElement('div');
  back.className = 'sheet-back';
  const rows = failed.map((r) => `<div class="fail-row"><b>${esc(r.username)}</b><span class="muted">${esc(PROVIDER_NAMES[r.provider])}</span><span class="fail-why">${esc(r.lastError ?? 'The last check failed')}</span></div>`).join('');
  back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="frTitle">
    <h2 id="frTitle">${failed.length === 0 ? 'Every cam was checked' : `${failed.length} cam${failed.length === 1 ? '' : 's'} could not be checked`}</h2>
    <p>${failed.length === 0 ? 'The last problems have cleared.' : 'These cams stay where they were, marked "Not updated", and are tried again at the next check.'}</p>
    ${rows ? `<div class="fail-list">${rows}</div>` : ''}
    <div class="sheet-actions"><button class="secondary" data-sheet="again">Check again</button><div class="spacer"></div><button class="primary" data-sheet="done">Close</button></div>
  </div>`;
  document.body.append(back);
  const close = (): void => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('click', (e) => {
    if (e.target === back) { close(); return; }
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-sheet]')?.dataset.sheet;
    if (a === 'again') { void window.lcc.refreshNow(); close(); }
    if (a === 'done') close();
  });
  back.querySelector<HTMLButtonElement>('[data-sheet="done"]')?.focus();
}

// ---- First-run confirmation: covers the whole window until accepted. Nothing behind it can be reached.
const legalEl = document.createElement('div');
legalEl.className = 'legal';
legalEl.hidden = true;
document.body.appendChild(legalEl);

function legalBoxes(): HTMLInputElement[] { return [...legalEl.querySelectorAll<HTMLInputElement>('input[data-legal-box]')]; }
legalEl.addEventListener('change', () => {
  const go = legalEl.querySelector<HTMLButtonElement>('#legalContinue');
  if (go) go.disabled = !legalBoxes().every((b) => b.checked);
});
legalEl.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const act = t.closest<HTMLElement>('[data-legal]')?.dataset.legal;
  if (act === 'quit') void window.lcc.quit();
  else if (act === 'license') { const l = legalEl.querySelector<HTMLElement>('#legalLicense'); if (l) { l.hidden = !l.hidden; const b = t.closest<HTMLElement>('[data-legal]'); if (b) b.textContent = l.hidden ? 'View terms' : 'Hide terms'; } }
  else if (t.closest('#legalContinue') && legalBoxes().every((b) => b.checked)) {
    (legalEl.querySelector('#legalContinue') as HTMLButtonElement).disabled = true;
    void window.lcc.acceptLegal();
  }
});

function renderLegal(acceptedAt: number | null): void {
  const needed = acceptedAt === null;
  legalEl.hidden = !needed;
  root.inert = needed;
  if (!needed) { legalEl.replaceChildren(); return; } // emptied, so the next showing starts with clear boxes
  if (legalEl.firstChild) return; // built once per showing, so the ticked boxes survive refreshes
  const boxes = [...LEGAL_STATEMENTS, TERMS_STATEMENT];
  legalEl.innerHTML = `<div class="sheet legal-card" role="dialog" aria-modal="true" aria-labelledby="legalTitle">
    <h2 id="legalTitle">Before you start</h2>
    <p>${esc(LEGAL_INTRO)}</p>
    ${boxes.map((t, i) => `<label class="check"><input type="checkbox" data-legal-box="${i}"><span>${esc(t)}${i === boxes.length - 1 ? ' <button class="link" data-legal="license" type="button">Hide terms</button>' : ''}</span></label>`).join('')}
    ${USES_AFFILIATE_LINKS ? `<p class="muted"><b>Affiliate links.</b> ${esc(AFFILIATE_NOTE)}</p>` : ''}
    <pre class="license" id="legalLicense">${esc(TERMS_TEXT)}</pre>
    <div class="sheet-actions"><button class="primary" id="legalContinue" disabled>Continue</button><button class="secondary" data-legal="quit" type="button">Quit</button></div>
    <p class="muted legal-foot">Shown once. You can see the date you accepted in Settings.</p>
  </div>`;
  legalBoxes()[0]?.focus();
}

// ---- Notifications: macOS gives no way to read the permission, so the status comes from the last test alert.
let askShown = false;
// The question needs an answer: Escape does nothing while the sheet is open, and does not reach Settings behind it.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.querySelector('#testAlertSheet')) { e.preventDefault(); e.stopPropagation(); }
}, true);

/** A sheet asking whether the test alert appeared. It stays until Yes or No is chosen. */
// ---- After a data folder move: offer the old copy for the Trash.
let cleanupShown = false;
function showCleanupSheet(c: NonNullable<Snapshot['cleanup']>): void {
  const back = document.createElement('div');
  back.className = 'sheet-back';
  back.id = 'cleanupSheet';
  back.innerHTML = `<div class="sheet ta-card" role="dialog" aria-modal="true" aria-labelledby="cuTitle">
    <h2 id="cuTitle">Move the old copy to the Trash?</h2>
    <p>Your data now lives in ${esc(c.to)}. The old copy in ${esc(c.from)} is no longer used. You can still get it back from the Trash.</p>
    <div class="sheet-actions"><button class="secondary" data-cu="keep">Keep it</button><button class="primary" data-cu="trash">Move to Trash</button></div>
  </div>`;
  document.body.append(back);
  back.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-cu]')?.dataset.cu;
    if (!a) return;
    back.remove();
    void window.lcc.answerCleanup(a === 'trash');
  });
  back.querySelector<HTMLButtonElement>('[data-cu="trash"]')?.focus();
}

// ---- Site keys: a paste sheet. The values go to the main process and are never shown or returned.
function showKeySheet(row: KeyRow): void {
  document.querySelector('#keySheet')?.remove();
  const back = document.createElement('div');
  back.className = 'sheet-back';
  back.id = 'keySheet';
  const boxes = row.fields.map((f) => `<label class="key-field"><span>${esc(f.label)}</span><input type="password" class="rk-input" data-field="${esc(f.id)}" spellcheck="false" autocomplete="off" placeholder="${f.saved ? 'Saved. Paste to replace' : 'Paste here'}"></label>`).join('');
  back.innerHTML = `<div class="sheet ta-card" role="dialog" aria-modal="true" aria-labelledby="ksTitle">
    <h2 id="ksTitle">${esc(PROVIDER_NAMES[row.provider])} key</h2>
    <p>Paste the key from your ${esc(PROVIDER_NAMES[row.provider])} account. It is stored encrypted on this Mac and is never shown again.</p>
    ${boxes}<p class="err" id="ksErr" hidden></p>
    <div class="sheet-actions"><button class="secondary" data-ks="cancel">Cancel</button><button class="primary" data-ks="save">Save</button></div>
  </div>`;
  document.body.append(back);
  const err = back.querySelector<HTMLElement>('#ksErr') as HTMLElement;
  const close = (): void => back.remove();
  const save = async (): Promise<void> => {
    try {
      for (const input of back.querySelectorAll<HTMLInputElement>('input[data-field]')) {
        if (input.value.trim()) await window.lcc.setProviderKey(row.provider, input.dataset.field ?? '', input.value);
      }
      close();
    } catch (e) {
      err.textContent = (e instanceof Error ? e.message : 'The key could not be saved.').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      err.hidden = false;
    }
  };
  back.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-ks]')?.dataset.ks;
    if (a === 'cancel') close(); else if (a === 'save') void save();
  });
  back.addEventListener('keydown', (e) => { if (e.key === 'Enter') void save(); }, true);
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }, true);
  back.querySelector<HTMLInputElement>('input')?.focus();
}

siteKeysEl?.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-key]');
  const provider = el?.dataset.p as ProviderId | undefined;
  const row = snap?.keys.find((k) => k.provider === provider);
  if (!el || !row) return;
  if (el.dataset.key === 'edit') showKeySheet(row);
  else if (el.dataset.key === 'remove') void window.lcc.removeProviderKey(row.provider);
  else if (el.dataset.key === 'unskip') void window.lcc.skipProviderKey(row.provider, false);
});

function showTestAlertSheet(): void {
  document.querySelector('#testAlertSheet')?.remove();
  const back = document.createElement('div');
  back.className = 'sheet-back';
  back.id = 'testAlertSheet';
  back.innerHTML = `<div class="sheet ta-card" role="dialog" aria-modal="true" aria-labelledby="taTitle">
    <h2 id="taTitle">Did the test notification appear?</h2>
    <p>It shows in the top right of the screen for a few seconds, and stays in Notification Center. If you did not see it, choose No for the steps to fix it.</p>
    <div class="sheet-actions"><button class="secondary" data-ta="no">No</button><button class="primary" data-ta="yes">Yes</button></div>
  </div>`;
  document.body.append(back);
  const answer = (appeared: boolean): void => { back.remove(); askShown = false; void window.lcc.answerTestAlert(appeared); };
  back.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-ta]')?.dataset.ta;
    if (a === 'yes') answer(true);
    else if (a === 'no') answer(false);
  });
  back.querySelector<HTMLButtonElement>('[data-ta="yes"]')?.focus();
}

// ---- The app's own confirmation window (src/shared/confirm.ts): one at a time, answered with the button's index.
const confirmQueue: ConfirmOffer[] = [];
let confirmOpen = false;
function showConfirm(offer: ConfirmOffer): void {
  confirmQueue.push(offer);
  if (!confirmOpen) nextConfirm();
}
function nextConfirm(): void {
  const offer = confirmQueue.shift();
  if (!offer) { confirmOpen = false; return; }
  confirmOpen = true;
  // Focus goes back to where it was only for a keyboard user: after a mouse click, a programmatic focus() would draw a lasting focus ring.
  const before = document.activeElement instanceof HTMLElement && document.activeElement.matches(':focus-visible') ? document.activeElement : null;
  const body = confirmParagraphs(offer.text).map((p) => `<p>${p.map((x) => (x.bold ? `<b>${esc(x.text)}</b>` : esc(x.text))).join('')}</p>`).join('');
  const buttons = offer.buttons.map((b, i) => `<button class="${b.kind === 'primary' ? 'primary' : 'secondary'}${b.kind === 'danger' ? ' danger' : ''}" data-cf="${i}">${esc(b.label)}</button>`).join('');
  const back = document.createElement('div');
  back.className = 'sheet-back cf-back';
  back.innerHTML = `<div class="sheet cf-card${offer.stacked ? ' cf-stacked' : ''}" role="alertdialog" aria-modal="true" aria-labelledby="cfTitle" aria-describedby="cfText">
    <div class="cf-icon${offer.badge === 'problem' ? ' cf-problem' : ''}"><img src="${APP_ICON}" alt=""></div>
    <h2 id="cfTitle">${esc(offer.title)}</h2>
    <div class="cf-text" id="cfText">${body}</div>
    <div class="cf-actions">${buttons}</div>
  </div>`;
  document.body.append(back);
  const all = [...back.querySelectorAll<HTMLButtonElement>('[data-cf]')];
  const answer = (i: number): void => {
    back.remove();
    document.removeEventListener('keydown', onKey, true);
    before?.focus();
    void window.lcc.answerConfirm(offer.id, i);
    nextConfirm();
  };
  // Return presses the default button (or the focused one), Esc the cancel button if there is one, Tab stays inside the window.
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (offer.cancelIndex !== null) answer(offer.cancelIndex);
    } else if (e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      const focused = all.indexOf(document.activeElement as HTMLButtonElement);
      answer(focused >= 0 ? focused : offer.defaultIndex);
    } else if (e.key === 'Tab') {
      e.preventDefault(); e.stopPropagation();
      const at = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(at + (e.shiftKey ? all.length - 1 : 1)) % all.length]?.focus();
    } else if (!(e.metaKey && e.key.toLowerCase() === 'q') && !['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) {
      // Nothing else reaches the page underneath (for example Cmd+F, which would open search and take the focus away).
      e.stopPropagation();
      if (e.metaKey || e.ctrlKey) e.preventDefault();
    }
  };
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('click', (e) => {
    const i = (e.target as HTMLElement).closest<HTMLElement>('[data-cf]')?.dataset.cf;
    if (i !== undefined) answer(Number(i));
  });
  all[offer.defaultIndex]?.focus();
}
window.lcc.onConfirm(showConfirm);
// ---- The progress window (src/shared/progress.ts): drawn again for every change, never dismissed by the person.
/** Amber warning triangle beside the progress note (owner, 2026-12-17: "draw the eye"). Attributes only: the CSP allows no inline styles. */
const PG_NOTE_ICON = '<svg class="pg-note-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3.2 1.8 20.6h20.4Z" fill="#ff9f0a"/><rect x="11" y="9" width="2" height="6.6" rx="1" fill="#1c1c1e"/><circle cx="12" cy="18" r="1.15" fill="#1c1c1e"/></svg>';
const PROGRESS_MARK: Record<'done' | 'active' | 'todo', string> = { done: '\u2713', active: '\u2022', todo: '' };
function showProgress(view: ProgressView | null): void {
  let back = document.getElementById('progressBack');
  if (!view) { back?.remove(); document.removeEventListener('keydown', blockKeys, true); return; }
  const states = stepStates(view);
  const steps = view.steps.map((s, i) => `<li class="pg-${states[i]}"><span class="pg-mark" aria-hidden="true">${PROGRESS_MARK[states[i] ?? 'todo']}</span>${esc(s)}${states[i] === 'active' ? '<span class="sr-only"> (in progress)</span>' : ''}</li>`).join('');
  const pct = overallPercent(view);
  const html = `<div class="sheet cf-card" role="dialog" aria-modal="true" aria-labelledby="pgTitle" aria-describedby="pgText" aria-busy="true">
    <div class="cf-icon"><img src="${APP_ICON}" alt=""></div>
    <h2 id="pgTitle">${esc(view.title)}</h2>
    <div class="cf-text" id="pgText"><p>${esc(view.text)}</p></div>
    <div class="pg-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i class="pg-fill pg-w${Math.round(pct / 5) * 5}"></i></div>
    <ol class="pg-steps">${steps}</ol>
    ${view.note ? `<p class="pg-note">${PG_NOTE_ICON}<span>${esc(view.note)}</span></p>` : ''}
  </div>`;
  if (!back) {
    back = document.createElement('div');
    back.id = 'progressBack';
    back.className = 'sheet-back cf-back';
    document.body.append(back);
    document.addEventListener('keydown', blockKeys, true);
  }
  back.innerHTML = html;
}
/** While the progress window is open nothing reaches the page underneath (the app is replacing itself). */
function blockKeys(e: KeyboardEvent): void {
  if (e.metaKey && e.key.toLowerCase() === 'q') return;
  if (['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) return;
  e.preventDefault(); e.stopPropagation();
}
window.lcc.onProgress(showProgress);

function renderNotifCheck(s: Snapshot): void {
  const c = s.notifCheck;
  const when = c.at ? new Date(c.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  if (c.asking && !askShown) { askShown = true; showTestAlertSheet(); }
  if (!c.asking) askShown = false;
  if (c.result === 'ok') {
    notifHint.textContent = `Your last test notification appeared (${when}). macOS can still hide notifications later, for example while a Focus is on. Test again any time to check.`;
  } else if (c.result === 'blocked') {
    notifHint.textContent = `Your last test notification did not appear (${when}). Open System Settings > Notifications > ${APP_DISPLAY_NAME}, turn on Allow Notifications and choose Banners or Alerts, and check that no Focus is on. Then test again.`;
  } else {
    notifHint.textContent = 'Manage notifications in System Settings. Test Notification checks that one appears.';
  }
}

// ---- Opening rooms: the browser list, and whether a private window is possible for the choice.
function renderBrowserChoice(s: Snapshot): void {
  const options: [string, string][] = [[BROWSER_SYSTEM, 'System default'], ...s.browsers.map((b): [string, string] => [b, b])];
  const markup = options.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
  if (browserSelect.dataset.markup !== markup) { browserSelect.innerHTML = markup; browserSelect.dataset.markup = markup; }
  // A saved browser that is no longer installed shows as the system default.
  browserSelect.value = options.some(([v]) => v === s.browser) ? s.browser : BROWSER_SYSTEM;
  const can = canGoPrivate(browserSelect.value, s.browsers, s.defaultBrowser);
  const sys = browserSelect.value === BROWSER_SYSTEM;
  const dflt = supportedBrowser(s.defaultBrowser);
  const dfltName = s.defaultBrowser ? s.defaultBrowser.replace(/\.app$/i, '') : null;
  privateSwitch.disabled = !can;
  if (can) {
    privateHint.textContent = sys && dflt ? `Use a private window when opening a cam, in your system default browser (${dflt}).` : 'Use a private window when opening a cam.';
  } else if (sys) {
    privateHint.textContent = dflt && browserByName(dflt)?.kind === 'safari'
      ? 'Your system default browser is Safari, which cannot be told to open a private window from outside, so cams open normally. Choose another browser above to use this.'
      : `Your system default browser${dfltName ? ` (${dfltName})` : ''} cannot be told to open a private window from outside, so cams open normally. Choose a supported browser above to use this.`;
  } else {
    privateHint.textContent = `${browserSelect.value} cannot be told to open a private window from outside, so cams open normally.`;
  }
}
browserSelect.addEventListener('change', () => { void window.lcc.setBrowser(browserSelect.value); });
pauseSelect.addEventListener('change', () => { if (isMuteChoiceValue(pauseSelect.value)) void window.lcc.muteAlerts(pauseSelect.value); });

// ---- Privacy: blur while the app is not in front, and choosing the quick-hide key.
let blurAway = false;
let windowFocused = document.hasFocus();
function applyAway(): void { document.body.classList.toggle('blur-away', blurAway && !windowFocused); }
window.addEventListener('blur', () => { windowFocused = false; applyAway(); });
window.addEventListener('focus', () => { windowFocused = true; applyAway(); });

document.addEventListener('click', (e) => {
  const sw = (e.target as HTMLElement).closest<HTMLElement>('[data-toggle]');
  if (!sw || !snap) return;
  const key = sw.dataset.toggle as keyof Settings;
  void window.lcc.setSetting(key, snap.settings[key] === 1 ? 0 : 1);
});

let capturing = false;
function startCapture(): void {
  capturing = true;
  quickHideKeyEl.textContent = 'Press keys…';
  quickHideChange.textContent = 'Cancel';
}
function stopCapture(): void {
  capturing = false;
  quickHideChange.textContent = 'Change…';
  if (snap) quickHideKeyEl.textContent = showAccelerator(snap.quickHideKey);
}
document.addEventListener('keydown', (e) => {
  if (!capturing) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') { stopCapture(); return; }
  if (['Meta', 'Control', 'Alt', 'Shift'].includes(e.key)) return; // wait for the real key
  const code = e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : /^F\d+$/.test(e.code) ? e.code : '';
  if (!code) return;
  const accelerator = [e.metaKey ? 'Command' : '', e.ctrlKey ? 'Control' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', code].filter(Boolean).join('+');
  void window.lcc.setQuickHideKey(accelerator).then((r) => {
    if (r.ok) stopCapture(); else toast('Shortcut not changed', r.error);
  });
}, true);

/** The license text, read again from Settings. */
/** The saved picture, bigger, until a click or Escape. It is the picture the app keeps (about 256 px), so it is not blown up further. */
function showPicture(id: number): void {
  const room = snap?.rooms.find((r) => r.id === id);
  const back = document.createElement('div');
  back.className = 'sheet-back pic-back';
  back.innerHTML = `<div class="pic-big" role="dialog" aria-modal="true" aria-label="Picture"><img src="${esc(savedPicUrl(id))}" alt=""><div class="pic-name">${esc(room?.username ?? '')}</div></div>`;
  const close = (): void => { back.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  back.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(back);
}

function showLicense(): void {
  const back = document.createElement('div');
  back.className = 'sheet-back';
  back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="Terms"><h2>Terms</h2><ul class="terms">${[...LEGAL_STATEMENTS, TERMS_STATEMENT].map((t) => `<li>${esc(t)}</li>`).join('')}</ul><pre class="license">${esc(TERMS_TEXT)}</pre><div class="sheet-actions"><div class="spacer"></div><button class="secondary" data-close="1">Close</button></div></div>`;
  const close = (): void => { back.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  back.addEventListener('click', (e) => { if (e.target === back || (e.target as HTMLElement).closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(back);
}

// ---- Recovery key sheet: shown once after the data is first encrypted, and from Settings.
let recoveryShownOnce = false;
async function showRecovery(firstTime: boolean): Promise<void> {
  const got = await window.lcc.getRecoveryKey();
  if (!got.ok) { if (!firstTime) toast('Recovery key not shown', got.error); return; }
  const key = got.key;
  document.querySelector('.sheet-back')?.remove();
  const back = document.createElement('div');
  back.className = 'sheet-back';
  back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="rkTitle">
    <h2 id="rkTitle">${firstTime ? 'Your data is now encrypted' : 'Recovery key'}</h2>
    <p>${firstTime ? 'Save this recovery key somewhere safe, outside this Mac (a password manager is ideal). ' : ''}You need it to open your data on another Mac, or if this Mac's Keychain is reset. Without it your cams cannot be recovered, except from a plain cam-list export.</p>
    <div class="rk" id="rkText">${esc(key)}</div>
    <div class="sheet-actions"><button class="secondary" data-sheet="copy">Copy</button><div class="spacer"></div>
      ${firstTime ? '<label class="check"><input type="checkbox" id="rkSaved"> I have saved it somewhere safe</label>' : ''}
      <button class="primary" data-sheet="done" ${firstTime ? 'disabled' : ''}>Done</button></div>
  </div>`;
  document.body.append(back);
  const done = back.querySelector<HTMLButtonElement>('[data-sheet="done"]');
  back.querySelector<HTMLInputElement>('#rkSaved')?.addEventListener('change', (e) => { if (done) done.disabled = !(e.target as HTMLInputElement).checked; });
  back.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-sheet]')?.dataset.sheet;
    if (a === 'copy') void window.lcc.copyRecoveryKey().then((r) => r.ok ? toast('Recovery key copied', 'Paste it into your password manager. It is taken off the clipboard in 1 minute.') : toast('Not copied', r.error));
    if (a === 'done') { back.remove(); if (firstTime) void window.lcc.recoveryKeySeen(); }
  });
  done?.focus();
}

/** A small sheet asking for a recovery key (restoring a backup made with another key). */
function askRecoveryKey(error: string | null): Promise<string | null> {
  return new Promise((resolve) => {
    document.querySelector('.sheet-back')?.remove();
    const back = document.createElement('div');
    back.className = 'sheet-back';
    back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><h2>This backup was saved with another key</h2>
      <p>Type or paste the recovery key that belonged to it.</p>${error ? `<p class="err">${esc(error)}</p>` : ''}
      <input class="rk-input" id="rkIn" spellcheck="false" autocomplete="off" placeholder="XXXX-XXXX-…">
      <div class="sheet-actions"><div class="spacer"></div><button class="secondary" data-sheet="cancel">Cancel</button><button class="primary" data-sheet="ok">Restore</button></div></div>`;
    document.body.append(back);
    const input = back.querySelector<HTMLInputElement>('#rkIn');
    input?.focus();
    const finish = (v: string | null) => { back.remove(); resolve(v); };
    back.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-sheet]')?.dataset.sheet;
      if (a === 'cancel') finish(null);
      if (a === 'ok') finish(input?.value ?? '');
    });
    input?.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(input.value); if (e.key === 'Escape') finish(null); });
  });
}

async function restore(): Promise<void> {
  let result = await window.lcc.restoreBackup();
  while (result.kind === 'need_key') {
    const typed = await askRecoveryKey(result.error);
    if (typed === null) return;
    result = await window.lcc.restoreBackup(typed);
  }
  if (result.kind === 'failed') toast('Could not restore', result.error);
}

async function toggleBell(id: number): Promise<void> {
  const room = snap?.rooms.find((r) => r.id === id);
  if (!room) return;
  await window.lcc.setNotify(id, !room.notify);
  if (!room.notify) toast(`Notifications on for ${room.username}`, 'You get a macOS notification when this cam goes live.');
}

window.lcc.onSnapshot((s) => { snap = s; render(); });
window.lcc.onImported(showImport);

// ---- Which live cards are on screen. Only their pictures are refreshed, and none while the window is hidden.
const onScreen = new Set<number>();
let lastSent = '';
let sendTimer: number | undefined;

function sendVisible(): void {
  window.clearTimeout(sendTimer);
  sendTimer = window.setTimeout(() => {
    const ids = document.visibilityState === 'visible' ? [...onScreen].sort((a, b) => a - b) : [];
    const key = ids.join(',');
    if (key === lastSent) return;
    lastSent = key;
    window.lcc.setVisibleThumbs(ids);
  }, 250);
}

const topEl = root.querySelector('.top') as HTMLElement;
let measureQueued = false;

/** Cards count as on screen when any part shows between the pinned header and the bottom of the window. */
function measureCards(): void {
  measureQueued = false;
  const top = topEl.getBoundingClientRect().bottom;
  const bottom = window.innerHeight;
  const now = new Set<number>();
  mainEl.querySelectorAll<HTMLElement>('.card[data-open]').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.bottom > top && r.top < bottom) now.add(Number(el.dataset.open));
  });
  const same = now.size === onScreen.size && [...now].every((id) => onScreen.has(id));
  if (same) return;
  onScreen.clear();
  now.forEach((id) => onScreen.add(id));
  sendVisible();
}

function watchCards(): void {
  if (measureQueued) return;
  measureQueued = true;
  requestAnimationFrame(measureCards);
}
// A live picture that fails to load is swapped for the site icon, so a card never shows a broken image.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains('pic')) return;
  const id = Number(img.closest<HTMLElement>('[data-open]')?.dataset.open);
  const room = snap?.rooms.find((r) => r.id === id);
  img.className = 'fav';
  img.src = room ? iconFor(room.provider) : GENERIC_ICON;
}, true);

window.addEventListener('scroll', watchCards, { passive: true });
window.addEventListener('resize', watchCards);
document.addEventListener('visibilitychange', sendVisible);

// Pointing at a live card asks for a fresher picture (the main process limits how often).
let hovered = 0;
mainEl.addEventListener('mouseover', (e) => {
  const card = (e.target as HTMLElement).closest<HTMLElement>('.card[data-open]');
  const id = card ? Number(card.dataset.open) : 0;
  if (id === hovered) return;
  hovered = id;
  if (id) window.lcc.hoverThumb(id);
  syncClips();
});

// The pointer left the grid (to the panels, the toolbar or out of the window): nothing is pointed at.
mainEl.addEventListener('mouseleave', () => {
  hovered = 0;
  syncClips();
});
document.addEventListener('visibilitychange', syncClips);

/**
 * Plays the clip of the card being pointed at and unloads every other one, so at most one clip is loaded and playing.
 * Nothing plays while the window is hidden.
 */
function syncClips(): void {
  const playing = document.hidden ? 0 : hovered;
  for (const v of mainEl.querySelectorAll<HTMLVideoElement>('video.clip')) {
    const id = Number(v.closest<HTMLElement>('.card[data-open]')?.dataset.open);
    const want = v.dataset.clip ?? '';
    if (id && id === playing && want) {
      if (v.getAttribute('src') !== want) v.src = want;
      if (v.paused) void v.play().catch(() => undefined);
    } else if (v.hasAttribute('src')) {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
  }
}
window.lcc.onOpenSettings(() => setSettingsOpen(true));
window.lcc.onNotice((n) => toast(n.title, n.sub));
document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-banner-act]');
  if (!el) return;
  const id = el.dataset.banner ?? '';
  const act = el.dataset.bannerAct;
  if (act === 'details') { if (openBanners.has(id)) openBanners.delete(id); else openBanners.add(id); render(); }
  else if (act === 'dismiss') void window.lcc.dismissBanner(id);
  else if (act === 'add_key') { setSettingsOpen(true); document.getElementById('devtools')?.scrollIntoView({ block: 'center' }); }
  else if (act === 'retry' || act === 'copy_diagnostics' || act === 'show_folder' || act === 'choose_folder' || act === 'skip_key' || act === 'update' || act === 'whats_new') {
    void window.lcc.bannerAction(id, act).then(() => { if (act === 'copy_diagnostics') toast('Diagnostics copied', 'Cam names, links and folder names are removed.'); });
  }
});
window.lcc.onOpenAdd(() => setAddOpen(true));
// ---- Locked data: a recovery screen instead of the app, until the recovery key opens it.
const LOCK_TEXT = {
  no_key: 'The key that opens your data is not in this Mac\'s Keychain. This happens on a new Mac, after the Keychain was reset, or if Keychain access was refused.',
  wrong_key: 'The key in this Mac\'s Keychain does not open your data.',
  damaged: 'Your data file could not be read.',
} as const;

async function changeBackupFolder(useDefault: boolean): Promise<void> {
  const r = await (useDefault ? window.lcc.useDefaultBackupFolder() : window.lcc.chooseBackupFolder());
  if (r.kind === 'failed') toast('Backup folder not changed', r.error);
  else if (r.kind === 'done') toast('Backup folder changed', 'A backup was made there. Older backups stay where they were.');
}

async function chooseDataFolder(): Promise<void> {
  const r = await window.lcc.chooseDataFolder();
  if (r.kind === 'failed') toast('Data folder not changed', r.error);
}

/** Shown instead of the app when the chosen data folder is not there (an unplugged drive, say). */
function showFolderMissing(detail: string): void {
  root.innerHTML = `<div class="locked"><div class="sheet">
    <h2>Your data folder is not available</h2><p>Your list is kept in a folder that cannot be reached right now. If it is on an external drive, plug it in.</p>
    <p class="muted">${esc(detail)}</p><p class="err" id="folderErr" hidden></p>
    <div class="sheet-actions"><button class="link" data-lock="default">Use the default folder…</button><div class="spacer"></div>
      <button class="secondary" data-lock="quit">Quit</button><button class="primary" data-lock="retry">Try again</button></div>
  </div></div>`;
  const err = document.getElementById('folderErr') as HTMLElement;
  root.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-lock]')?.dataset.lock;
    if (a === 'retry') void window.lcc.folderRetry().then((r) => { if (!r.ok) { err.textContent = r.error; err.hidden = false; } });
    else if (a === 'quit') void window.lcc.quit();
    else if (a === 'default') void window.lcc.folderUseDefault();
  });
}

/** Shown at launch when "Require Touch ID to open" is on. Nothing else is loaded until it is passed. */
function showTouchIdLock(): void {
  root.innerHTML = `<div class="locked"><div class="sheet ti-card">
    <div class="ti-icon" aria-hidden="true">${ICON.fingerprint}</div>
    <h2 class="ti-title">${esc(APP_DISPLAY_NAME)} is locked</h2><p class="ti-sub">Unlock it with Touch ID or your Mac password.</p><p class="ti-wait muted">Waiting for Touch ID…</p>
    <p class="err" id="tiErr" hidden></p>
    <div class="ti-main"><button class="primary" data-lock="touch">Unlock…</button></div>
    <div class="ti-rk" id="tiRk" hidden>
      <p>Or enter your recovery key. It is 14 groups of 4 letters and digits.</p>
      <input class="rk-input" id="unlockIn" spellcheck="false" autocomplete="off" placeholder="XXXX-XXXX-…" aria-label="Recovery key">
    </div>
    <div class="sheet-actions"><button class="link" data-lock="rk" id="tiRkLink">Use recovery key instead…</button><div class="spacer"></div>
      <button class="secondary" data-lock="quit">Quit</button><button class="primary" data-lock="unlock" id="tiRkGo" hidden>Unlock</button></div>
  </div></div>`;
  const err = document.getElementById('tiErr') as HTMLElement;
  const input = document.getElementById('unlockIn') as HTMLInputElement;
  const card = root.querySelector<HTMLElement>('.ti-card') as HTMLElement;
  const say = (text: string | null): void => { err.textContent = text ?? ''; err.hidden = !text; };
  const gate = new PromptGate();
  // While the system prompt is up the card only waits: no second message and no button next to the real one.
  const touch = async (auto: boolean): Promise<void> => {
    say(null);
    gate.start();
    card.classList.add('ti-waiting');
    const r = await window.lcc.unlockWithTouchId(auto);
    gate.end(Date.now());
    // Passed: the page is about to reload into the list, so the card stays in its waiting look (no flash of the full card).
    if (r.ok) { const w = card.querySelector('.ti-wait'); if (w) w.textContent = 'Opening…'; return; }
    card.classList.remove('ti-waiting');
    if (r.error) say(r.error);
    // The window was not in front when the main side looked (a lock or launch while away): ask at the next chance.
    if (!r.error && auto) gate.rearm();
  };
  const recover = async (): Promise<void> => {
    const r = await window.lcc.unlock(input.value);
    if (!r.ok) say(r.error);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') void recover(); });
  root.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-lock]')?.dataset.lock;
    if (a === 'touch') void touch(false);
    else if (a === 'quit') void window.lcc.quit();
    else if (a === 'unlock') void recover();
    else if (a === 'rk') {
      (document.getElementById('tiRk') as HTMLElement).hidden = false;
      (document.getElementById('tiRkGo') as HTMLElement).hidden = false;
      (document.getElementById('tiRkLink') as HTMLElement).hidden = true;
      input.focus();
    }
  });
  // Ask straight away if the window is in front; after a lock while away, wait until it is brought forward. Cancelling
  // never asks again by itself: only pressing Unlock, or bringing the window forward again, does.
  window.addEventListener('blur', () => gate.blur(Date.now()));
  const bringForward = (): void => { if (gate.focus(Date.now())) void touch(true); };
  window.addEventListener('focus', bringForward);
  // Clicking the window counts as bringing it forward too (a focus event can come before this page was ready).
  window.addEventListener('pointerdown', bringForward);
  // The main side also says so when the window is brought to the front (Dock icon, app switcher).
  window.lcc.onAskTouchId(bringForward);
  if (gate.askAtStart(document.hasFocus())) void touch(true);
}

function showLocked(reason: keyof typeof LOCK_TEXT, detail: string): void {
  root.innerHTML = `<div class="locked"><div class="sheet">
    <h2>Your data is locked</h2><p>${esc(LOCK_TEXT[reason])}</p>${detail ? `<p class="muted">${esc(detail)}</p>` : ''}
    <p>Enter your recovery key to open it. It is 14 groups of 4 letters and digits.</p>
    <input class="rk-input" id="unlockIn" spellcheck="false" autocomplete="off" placeholder="XXXX-XXXX-…" aria-label="Recovery key">
    <p class="err" id="unlockErr" hidden></p>
    <div class="sheet-actions"><button class="link" data-lock="over">Start over with an empty list…</button><div class="spacer"></div>
      <button class="secondary" data-lock="quit">Quit</button><button class="primary" data-lock="unlock">Unlock</button></div>
  </div></div>`;
  const input = document.getElementById('unlockIn') as HTMLInputElement;
  const err = document.getElementById('unlockErr') as HTMLElement;
  const tryUnlock = async () => {
    const r = await window.lcc.unlock(input.value);
    if (!r.ok) { err.textContent = r.error; err.hidden = false; }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') void tryUnlock(); });
  root.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-lock]')?.dataset.lock;
    if (a === 'unlock') void tryUnlock();
    else if (a === 'quit') void window.lcc.quit();
    else if (a === 'over') void window.lcc.startOver();
  });
  input.focus();
}

void window.lcc.getLockState().then((l) => {
  if (l.locked) {
    if (l.reason === 'no_folder') showFolderMissing(l.detail);
    else if (l.reason === 'touch_id') showTouchIdLock();
    else showLocked(l.reason, l.detail);
    return;
  }
  void window.lcc.getSnapshot().then((s) => { snap = s; render(); });
});
// Keep "Online 2h 5m" and "24 minutes ago" current between refreshes.
window.setInterval(render, 30_000);
