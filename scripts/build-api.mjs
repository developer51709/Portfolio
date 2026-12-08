#!/usr/bin/env node
/**
 * Bundles the `api/` handlers into `dist-api/`, one ESM file per route, so the
 * Ubuntu host can run the site's API itself instead of calling Vercel.
 *
 * Each handler is a Vercel Node function (`(req, res) => void`) with no runtime
 * `@vercel/node` import, so a bundle only needs Node's globals; `host/server.mjs`
 * supplies the small `res.status().json()` / `req.query` shim Vercel normally
 * provides.
 */
import { build } from 'esbuild';
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiDir = path.join(root, 'api');
const outDir = path.join(root, 'dist-api');

const entries = (await readdir(apiDir)).filter(
  (file) => file.endsWith('.ts') && !file.endsWith('.d.ts'),
);

if (entries.length === 0) {
  console.error(`No handlers found in ${apiDir}`);
  process.exit(1);
}

await rm(outDir, { recursive: true, force: true });

await build({
  entryPoints: entries.map((file) => path.join(apiDir, file)),
  outdir: outDir,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: false,
  logLevel: 'info',
  // The handlers are written for Vercel's Node runtime, which is Node.
  external: [],
});

console.log(`Bundled ${entries.length} API handlers into dist-api/`);
