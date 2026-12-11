// Bundles the main process, preload and renderer with esbuild. Type checking is `npm run typecheck`.
import { build } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';

// Developer tools are compiled in only when LCC_DEV_TOOLS=1: the local Start/Install/Update scripts set it, the cloud build does not.
const devTools = process.env.LCC_DEV_TOOLS === '1';
const common = { bundle: true, sourcemap: true, logLevel: 'warning', target: 'es2023', define: { __DEV_TOOLS__: String(devTools) },
  // Dead code (the developer tools in a release build) is removed from the bundle. Same for both builds, so what is tested is what ships.
  minifySyntax: true };
mkdirSync('dist/renderer', { recursive: true });
await Promise.all([
  build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.js', platform: 'node', format: 'cjs', external: ['electron'] }),
  build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.js', platform: 'node', format: 'cjs', external: ['electron'] }),
  build({ ...common, entryPoints: ['src/renderer/app.ts'], outfile: 'dist/renderer/app.js', platform: 'browser', format: 'esm' }),
]);
cpSync('src/renderer/index.html', 'dist/renderer/index.html');
cpSync('src/renderer/styles.css', 'dist/renderer/styles.css');
console.log(`Built to dist/${devTools ? ' (with developer tools)' : ''}`);
