'use strict';

const { fetchAvailability } = require('./fetch-availability');
const { generateListingIcal, generateCombinedIcal, periodsHash } = require('./ical');

async function refreshListing(store, listing, settings, now) {
  try {
    const periods = await fetchAvailability(listing.houseId, { userAgent: settings.userAgent });
    const hash = periodsHash(periods);
    const state = store.get(listing.slug);

    if (state.periodsHash !== hash) {
      const icsBuffer = Buffer.from(
        generateListingIcal({ ...listing, periods }, now),
        'utf8'
      );
      store.setListingResult(listing.slug, { periods, periodsHash: hash, icsBuffer, now });
    }
    store.setListingSyncOutcome(listing.slug, { now, error: null });
    return true;
  } catch (e) {
    console.error(`[refresh] ${listing.slug}: ${e.message}`);
    store.setListingSyncOutcome(listing.slug, { now, error: e.message });
    return false;
  }
}

function maybeRegenerateCombined(store, listings, now) {
  const withPeriods = listings
    .map((l) => ({ ...l, periods: store.get(l.slug).periods }))
    .filter((l) => l.periods !== null);

  if (withPeriods.length === 0) return;

  const hash = periodsHash(
    withPeriods.flatMap((l) => l.periods.map((p) => ({ start: `${l.slug}:${p.start}`, end: p.end })))
  );
  if (store.combined.periodsHash === hash) return;

  const icsBuffer = Buffer.from(generateCombinedIcal(withPeriods, now), 'utf8');
  store.setCombined({ icsBuffer, periodsHash: hash, now });
}

async function refreshAll(store, listings, settings) {
  const now = new Date();
  await Promise.all(listings.map((l) => refreshListing(store, l, settings, now)));
  maybeRegenerateCombined(store, listings, now);
  store.persistToDisk();
}

module.exports = { refreshListing, refreshAll };
