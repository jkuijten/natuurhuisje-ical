'use strict';

const cron = require('node-cron');
const { loadConfig } = require('./config');
const { Store } = require('./store');
const { refreshAll } = require('./refresh');
const { createServer } = require('./server');

function cronExpressionForHours(hours) {
  const n = Math.max(1, Math.min(23, Math.round(hours)));
  return `0 */${n} * * *`;
}

async function main() {
  const { listings, settings } = loadConfig();
  console.log(`[boot] ${listings.length} listing(s): ${listings.map((l) => l.slug).join(', ')}`);

  const store = new Store(settings.dataDir, listings);
  store.loadFromDisk();

  // Start serving immediately (cached-from-disk data, if any, is already in
  // `store`) rather than blocking startup on a network round-trip — a slow
  // or down origin shouldn't turn into "connection refused" for a restart
  // that has perfectly good cached data on disk. See DECISIONS.md.
  const app = createServer(store, settings);
  app.listen(settings.port, () => {
    console.log(`[boot] listening on :${settings.port}`);
  });

  console.log('[boot] running initial sync...');
  await refreshAll(store, listings, settings);
  console.log('[boot] initial sync done');

  const cronExpr = cronExpressionForHours(settings.refreshIntervalHours);
  console.log(`[boot] scheduling refresh: "${cronExpr}" (requested every ${settings.refreshIntervalHours}h)`);
  cron.schedule(cronExpr, () => {
    console.log('[refresh] tick');
    refreshAll(store, listings, settings).catch((e) => console.error('[refresh] unexpected error', e));
  });
}

main().catch((e) => {
  console.error('[boot] fatal error:', e);
  process.exit(1);
});
