// Small checks the release workflow runs (.github/workflows/release.yml in the public repo).
//   node scripts/release-tools.mjs check-tag <tag>     the tag must be v + the version in package.json
//   node scripts/release-tools.mjs notes <version>     prints that version's section of CHANGELOG.md (fails if missing or empty)
//   node scripts/release-tools.mjs names <version>     prints the two download file names: versioned, then fixed
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Plain version numbers only: 1.2.3 or 1.2.3-beta.1. Anything else is refused, so a tag cannot smuggle text into a file name or a regex.
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;

export function checkVersion(version) {
  if (!VERSION.test(version)) throw new Error(`"${version}" is not a plain version number (like 1.2.3 or 1.2.3-beta.1).`);
}

/** The tag for a release must be "v" plus the version in package.json, so the file and the tag cannot disagree. */
export function checkTag(tag, version) {
  checkVersion(version);
  if (tag !== `v${version}`) throw new Error(`The tag "${tag}" does not match the version in package.json (${version}); the tag must be v${version}.`);
}

/** The text under "## <version>" up to the next "## " heading. A heading may carry a note after the version ("## 1.0.0 (2026-12-20)"). */
export function notesFor(changelog, version) {
  checkVersion(version);
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((l) => {
    if (!l.startsWith('## ')) return false;
    const rest = l.slice(3).trim().replace(/^v/, '');
    return rest === version || rest.startsWith(`${version} `);
  });
  if (start < 0) throw new Error(`CHANGELOG.md has no "## ${version}" section.`);
  const next = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  const body = lines.slice(start + 1, next < 0 ? lines.length : next).join('\n').trim();
  if (!body) throw new Error(`The "## ${version}" section of CHANGELOG.md is empty.`);
  return `${body}\n`;
}

/** Two copies of every download: one with the version (for the record and the in-app update), one with a fixed name that the page's Download link uses. */
export function assetNames(version) {
  checkVersion(version);
  return { versioned: `LiveOnCam-${version}-arm64.dmg`, fixed: 'LiveOnCam-arm64.dmg' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [cmd, arg] = process.argv.slice(2);
    const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
    if (cmd === 'check-tag') { checkTag(arg ?? '', version); console.log(`Tag ${arg} matches package.json.`); }
    else if (cmd === 'notes') { checkVersion(arg ?? ''); process.stdout.write(notesFor(readFileSync('CHANGELOG.md', 'utf8'), arg)); }
    else if (cmd === 'names') { const n = assetNames(arg ?? ''); console.log(`${n.versioned} ${n.fixed}`); }
    else throw new Error('Usage: release-tools.mjs check-tag <tag> | notes <version> | names <version>');
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
