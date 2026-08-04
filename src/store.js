'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function etagOf(buffer) {
  return `"${crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 32)}"`;
}

function stateFilePath(dataDir) {
  return path.join(dataDir, 'state.json');
}

function icsFilePath(dataDir, slug) {
  return path.join(dataDir, `${slug}.ics`);
}

// In-memory listing/feed state, with best-effort disk persistence so a
// restart can serve last-known-good immediately (DECISIONS.md, Docker
// section) instead of an empty feed until the first refresh completes.
class Store {
  constructor(dataDir, listings) {
    this.dataDir = dataDir;
    this.listings = listings; // [{slug, name, houseId}]
    this.byListing = new Map(); // slug -> state
    this.combined = { icsBuffer: null, etag: null, lastModified: null, periodsHash: null };
    for (const l of listings) {
      this.byListing.set(l.slug, {
        ...l,
        periods: null,
        periodsHash: null,
        icsBuffer: null,
        etag: null,
        lastModified: null,
        lastSyncAttempt: null,
        lastSuccess: null,
        lastError: null,
      });
    }
  }

  loadFromDisk() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const statePath = stateFilePath(this.dataDir);
    if (!fs.existsSync(statePath)) return;

    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    } catch (e) {
      console.error(`[store] could not parse ${statePath}, ignoring cached state: ${e.message}`);
      return;
    }

    for (const l of this.listings) {
      const saved = meta.listings && meta.listings[l.slug];
      const icsPath = icsFilePath(this.dataDir, l.slug);
      if (!saved || !fs.existsSync(icsPath)) continue;
      const icsBuffer = fs.readFileSync(icsPath);
      const state = this.byListing.get(l.slug);
      Object.assign(state, {
        periods: saved.periods || null,
        periodsHash: saved.periodsHash || null,
        icsBuffer,
        etag: etagOf(icsBuffer),
        lastModified: saved.lastModified ? new Date(saved.lastModified) : null,
        lastSuccess: saved.lastSuccess ? new Date(saved.lastSuccess) : null,
      });
    }

    const allPath = icsFilePath(this.dataDir, 'all');
    if (meta.combined && fs.existsSync(allPath)) {
      const icsBuffer = fs.readFileSync(allPath);
      this.combined = {
        icsBuffer,
        etag: etagOf(icsBuffer),
        lastModified: meta.combined.lastModified ? new Date(meta.combined.lastModified) : null,
        periodsHash: meta.combined.periodsHash || null,
      };
    }
  }

  persistToDisk() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const meta = { listings: {}, combined: null };
    for (const [slug, state] of this.byListing) {
      if (state.icsBuffer) {
        fs.writeFileSync(icsFilePath(this.dataDir, slug), state.icsBuffer);
      }
      meta.listings[slug] = {
        periods: state.periods,
        periodsHash: state.periodsHash,
        lastModified: state.lastModified ? state.lastModified.toISOString() : null,
        lastSuccess: state.lastSuccess ? state.lastSuccess.toISOString() : null,
      };
    }
    if (this.combined.icsBuffer) {
      fs.writeFileSync(icsFilePath(this.dataDir, 'all'), this.combined.icsBuffer);
      meta.combined = {
        periodsHash: this.combined.periodsHash,
        lastModified: this.combined.lastModified ? this.combined.lastModified.toISOString() : null,
      };
    }
    fs.writeFileSync(stateFilePath(this.dataDir), JSON.stringify(meta, null, 2));
  }

  get(slug) {
    return this.byListing.get(slug);
  }

  setListingResult(slug, { periods, periodsHash, icsBuffer, now }) {
    const state = this.byListing.get(slug);
    state.periods = periods;
    state.periodsHash = periodsHash;
    state.icsBuffer = icsBuffer;
    state.etag = etagOf(icsBuffer);
    state.lastModified = now;
  }

  setListingSyncOutcome(slug, { now, error }) {
    const state = this.byListing.get(slug);
    state.lastSyncAttempt = now;
    if (error) {
      state.lastError = error;
    } else {
      state.lastSuccess = now;
      state.lastError = null;
    }
  }

  setCombined({ icsBuffer, periodsHash, now }) {
    this.combined = { icsBuffer, etag: etagOf(icsBuffer), lastModified: now, periodsHash };
  }

  healthReport() {
    const listings = [...this.byListing.values()].map((s) => ({
      slug: s.slug,
      name: s.name,
      lastSyncAttempt: s.lastSyncAttempt,
      lastSuccess: s.lastSuccess,
      lastError: s.lastError,
    }));
    const ok = listings.every((l) => l.lastSuccess !== null);
    return { ok, listings };
  }
}

module.exports = { Store, etagOf };
