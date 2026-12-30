#!/usr/bin/env node
/**
 * Nyxen host entry point.
 *
 * Serves the built SPA in `dist/`, the site's API routes under `/api/*` and
 * `/health`, all from one long-lived Node process on the VM. Routing, caching
 * and static hosting live in `server/app.ts`; all persistent data lives in
 * MongoDB and the connection is opened before the port starts listening.
 */
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { purgeExpiredTrash } from './email-service.ts';
import { createNodeServer } from './http/node.ts';
import { connectMongo, closeMongo, databaseNameFromUri } from './mongo.ts';

const log = (message: string): void => {
  console.log(`${new Date().toISOString()} ${message}`);
};

const config = loadConfig();
if (!config.mongoUri) {
  console.error(
    `${new Date().toISOString()} MONGODB_URI is not set; add your MongoDB connection string to the .env file`,
  );
  process.exit(1);
}
try {
  await connectMongo(config.mongoUri, config.mongoDb ?? undefined);
} catch (error) {
  console.error(
    `${new Date().toISOString()} could not connect to MongoDB: ${(error as Error).message}`,
  );
  process.exit(1);
}
const database = config.mongoDb || databaseNameFromUri(config.mongoUri);
const app = createApp(config);
const server = createNodeServer(app, log);

/** Remove messages that have stayed in Trash for 30 days. */
const runTrashCleanup = (): void => {
  void purgeExpiredTrash(config).catch((error: unknown) =>
    log(`trash cleanup failed: ${(error as Error)?.message ?? String(error)}`),
  );
};
runTrashCleanup();
const trashCleanupTimer = setInterval(runTrashCleanup, 60 * 60 * 1000);
trashCleanupTimer.unref();

server.listen(config.port, config.host, () => {
  log(
    `nyxen host listening on http://${config.host}:${config.port} ` +
      `(site ${config.distDir}, MongoDB database ${database})`,
  );
  // The first visitor should not be the one who waits for the upstream.
  void app.warm();
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    log(`shutting down (${signal})`);
    clearInterval(trashCleanupTimer);
    app.shutdown();
    void closeMongo();
    server.close(() => process.exit(0));
    // Don't wait forever on keep-alive connections.
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

process.on('unhandledRejection', (reason) => {
  log(`unhandled rejection: ${(reason as Error)?.message ?? String(reason)}`);
});
