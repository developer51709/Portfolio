#!/usr/bin/env node
/**
 * Builds the Twitch panel extension and zips it for the console.
 *
 * Twitch wants the version files as a ZIP of the files themselves, not of the
 * folder that holds them, so the archive is made from inside `dist-extension`.
 * Upload it under Files, and set the Panel Viewer Path to `index.html`.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist-extension');
const zip = path.join(root, 'twitch-extension', 'panel-extension.zip');

execFileSync('npx', ['vite', 'build', '--config', 'vite.extension.config.ts'], {
  cwd: root,
  stdio: 'inherit',
});

mkdirSync(path.dirname(zip), { recursive: true });
rmSync(zip, { force: true });
execFileSync('zip', ['-r', '-q', zip, '.'], { cwd: out, stdio: 'inherit' });

console.log(`Wrote ${path.relative(root, zip)}`);
console.log('Panel Viewer Path: index.html');
