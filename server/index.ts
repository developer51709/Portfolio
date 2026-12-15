#!/usr/bin/env node
/**
 * Nyxen host entry point.
 *
 * Serves the built SPA in `dist/`, the site's API routes under `/api/*` and
 * `/health`, all from one long-lived Node process on the VM. Routing, caching
 * and static hosting live in `server/app.ts`.
 */
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createNodeServer } from './http/node.ts';

const log = (message: string): void => {
  console.log(`${new Date().toISOString()} ${message}`);
};

const config = loadConfig();
const app = createApp(config);
const server = createNodeServer(app, log);

server.listen(config.port, config.host, () => {
  log(
    `nyxen host listening on http://${config.host}:${config.port} ` +
      `(site ${config.distDir}, data ${config.dataDir})`,
  );
  // The first visitor should not be the one who waits for the upstream.
  void app.warm();
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    log(`shutting down (${signal})`);
    app.shutdown();
    server.close(() => process.exit(0));
    // Don't wait forever on keep-alive connections.
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

process.on('unhandledRejection', (reason) => {
  log(`unhandled rejection: ${(reason as Error)?.message ?? String(reason)}`);
});
