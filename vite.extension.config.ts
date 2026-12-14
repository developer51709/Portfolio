import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/postcss';

/**
 * Builds the Twitch panel extension on its own.
 *
 * Twitch serves the panel from its CDN, so the page must be self-contained:
 * relative asset paths, no site routing, and the site origin baked in for the
 * API call. The output is `dist-extension/`, which `scripts/build-extension.mjs`
 * zips for the Files tab.
 *
 * Set `VITE_PANEL_API_ORIGIN` to the public site when it is not nyxen.dev.
 */
const origin = (
  process.env.VITE_PANEL_API_ORIGIN ?? 'https://nyxen.dev'
).replace(/\/+$/, '');

export default defineConfig({
  root: 'extension',
  // Twitch serves the files from its CDN root, so every path stays relative.
  base: './',
  plugins: [react()],
  // The site's Tailwind setup lives in `postcss.config.js` at the repo root,
  // which Vite does not read from a different root, so it is named here.
  css: { postcss: { plugins: [tailwindcss()] } },
  define: {
    'import.meta.env.VITE_PANEL_API_ORIGIN': JSON.stringify(origin),
  },
  build: {
    outDir: '../dist-extension',
    emptyOutDir: true,
    target: 'es2020',
    // Twitch's CSP blocks `data:` fonts, so every asset stays a real file.
    assetsInlineLimit: 0,
  },
});
