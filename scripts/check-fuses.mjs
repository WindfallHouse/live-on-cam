// Reads the Electron fuses back out of a packaged app and fails if any is not as scripts/fuses.mjs sets it.
//   node scripts/check-fuses.mjs "<path to Live & On Cam.app>"
import { verifyFuses } from './fuses.mjs';

const app = process.argv[2];
if (!app) { console.error('Usage: node scripts/check-fuses.mjs "<app path>"'); process.exit(1); }
try {
  await verifyFuses(app);
  console.log('Electron fuses are as set.');
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
