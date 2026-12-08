#!/usr/bin/env node
/**
 * Bundles the TypeScript server in `server/` into `dist-server/server.mjs`.
 *
 * The result is one self-contained ESM file: no `node_modules` are needed at
 * runtime, so the VM only installs dependencies to build the site. `--watch`
 * keeps rebuilding after changes.
 */
import { build, context } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');

const options = {
  entryPoints: [path.join(root, 'server/index.ts')],
  outfile: path.join(root, 'dist-server/server.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: false,
  logLevel: 'info',
  // Node built-ins stay external; everything we wrote is bundled.
  packages: 'bundle',
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  console.log('Watching server/ for changes');
} else {
  await build(options);
  console.log('Bundled the server into dist-server/server.mjs');
}
