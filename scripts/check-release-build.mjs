// Builds twice and checks the developer tools are in the flagged build and absent from the release build.
// Run by CI: `node scripts/check-release-build.mjs`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const FILES = ['dist/main.js', 'dist/preload.js', 'dist/renderer/app.js'];
const MARKERS = ['dev:simulate', 'dev:resetLegal', 'dev:sampleNotice', 'devSimulate', 'Pretend a condition', 'g-developer'];
const hits = () => FILES.flatMap((f) => { const t = readFileSync(f, 'utf8'); return MARKERS.filter((m) => t.includes(m)).map((m) => `${f}: ${m}`); });
const build = (flag) => execFileSync('node', ['scripts/build.mjs'], { env: { ...process.env, LCC_DEV_TOOLS: flag }, stdio: 'ignore' });

build('');
const release = hits();
build('1');
const dev = hits();
let bad = false;
if (release.length) { bad = true; console.error('Release build still contains developer tools:\n  ' + release.join('\n  ')); }
if (dev.length < 3) { bad = true; console.error('The LCC_DEV_TOOLS=1 build is missing developer tools (found ' + dev.length + ' markers).'); }
if (bad) process.exit(1);
console.log(`Release build has no developer tools; the flagged build has ${dev.length} markers.`);
