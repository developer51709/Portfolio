import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import CONFIG from './gitprofile.config.ts';

/**
 * Fills the `<%- name %>` slots in `index.html` before Vite processes it.
 *
 * This replaces `vite-plugin-html`, whose HTML parser depended on an old
 * `css-what` with three published advisories (`npm audit`). All the template
 * needs is plain text substitution, so a few lines do the job without the
 * parser, and they keep working the same way in dev and in a build.
 */
const fillHtmlTemplate = (values: Record<string, string>): Plugin => ({
  name: 'fill-html-template',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) =>
      html.replace(/<%[-=]\s*([\w.]+)\s*%>/g, (slot, key: string) =>
        key in values ? values[key] : slot,
      ),
  },
});

// https://vitejs.dev/config/
export default defineConfig({
  base: CONFIG.base || '/',
  plugins: [
    react(),
    fillHtmlTemplate({
      metaTitle: CONFIG.seo.title,
      metaDescription: CONFIG.seo.description,
      metaImageURL: CONFIG.seo.imageURL,
      googleAnalyticsScript: CONFIG.googleAnalytics.id
        ? `<!-- Global site tag (gtag.js) - Google Analytics -->
<script async src="https://www.googletagmanager.com/gtag/js?id=${CONFIG.googleAnalytics.id}"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', '${CONFIG.googleAnalytics.id}');
</script>`
        : '',
    }),
    ...(CONFIG.enablePWA
      ? [
          VitePWA({
            registerType: 'autoUpdate',
            workbox: {
              navigateFallback: undefined,
            },
            includeAssets: ['logo.png'],
            manifest: {
              name: 'Portfolio',
              short_name: 'Portfolio',
              description: 'Personal Portfolio',
              icons: [
                {
                  src: 'logo.png',
                  sizes: '64x64 32x32 24x24 16x16 192x192 512x512',
                  type: 'image/png',
                },
              ],
            },
          }),
        ]
      : []),
  ],
  // The API runs in the VM host (`npm run dev:server`); proxy to it so
  // `/api/*` stays same-origin in development, exactly as in production.
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8787',
    },
  },
  define: {
    CONFIG: CONFIG,
  },
});
