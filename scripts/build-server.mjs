#!/usr/bin/env node
/**
 * Bundles the TypeScript server in `server/` into `dist-server/server.mjs` and
 * the MongoDB migration script into `dist-server/migrate.mjs`.
 *
 * The result is self-contained ESM files: no `node_modules` are needed at
 * runtime, so the VM only installs dependencies to build the site. `--watch`
 * keeps rebuilding after changes.
 */
import { build, context } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');

const options = {
  entryPoints: {
    server: path.join(root, 'server/index.ts'),
    migrate: path.join(root, 'server/migrate.ts'),
  },
  outdir: path.join(root, 'dist-server'),
  outExtension: { '.js': '.mjs' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: false,
  logLevel: 'info',
  // The nyx CLI bash scripts are bundled as strings and served from /cli.
  loader: { '.sh': 'text' },
  // The MongoDB driver is CommonJS and requires Node built-ins behind the
  // scenes; give the bundle a real require so those calls work in ESM output.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);",
  },
  // Node built-ins stay external; everything we wrote is bundled.
  packages: 'bundle',
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  console.log('Watching server/ for changes');
} else {
  await build(options);
  console.log(
    'Bundled the server into dist-server/server.mjs and dist-server/migrate.mjs',
  );
}
