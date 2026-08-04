'use strict';

const fs = require('fs');
const path = require('path');

const SLUG_RE = /^[a-z0-9-]+$/;
const HOUSE_ID_RE = /^\d+$/;
const RESERVED_SLUGS = new Set(['all', 'health']);

function loadListings(configPath) {
  const raw = fs.readFileSync(configPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`config.json is not valid JSON: ${e.message}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('config.json must be a non-empty array of listings');
  }

  const seenSlugs = new Set();
  const listings = parsed.map((entry, i) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`config.json[${i}] must be an object`);
    }
    const { slug, name, houseId } = entry;
    if (typeof slug !== 'string' || !SLUG_RE.test(slug)) {
      throw new Error(
        `config.json[${i}].slug invalid (must match ${SLUG_RE}): ${JSON.stringify(slug)}`
      );
    }
    if (RESERVED_SLUGS.has(slug)) {
      throw new Error(`config.json[${i}].slug "${slug}" is reserved`);
    }
    if (seenSlugs.has(slug)) {
      throw new Error(`config.json duplicate slug: ${slug}`);
    }
    seenSlugs.add(slug);
    if (typeof name !== 'string' || name.trim() === '') {
      throw new Error(`config.json[${i}].name must be a non-empty string`);
    }
    const houseIdStr = String(houseId);
    if (!HOUSE_ID_RE.test(houseIdStr)) {
      throw new Error(
        `config.json[${i}].houseId must be numeric, got: ${JSON.stringify(houseId)}`
      );
    }
    return { slug, name, houseId: houseIdStr };
  });

  return listings;
}

function loadSettings(env = process.env) {
  const port = Number(env.PORT || 3000);
  const refreshIntervalHours = Number(env.REFRESH_INTERVAL_HOURS || 6);
  const rateLimitPerMinute = Number(env.RATE_LIMIT_PER_MINUTE || 60);
  const dataDir = env.DATA_DIR || path.join(__dirname, '..', 'data');
  const userAgentContact =
    env.USER_AGENT_CONTACT || 'no-contact-configured (set USER_AGENT_CONTACT)';

  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }
  if (!Number.isFinite(refreshIntervalHours) || refreshIntervalHours <= 0) {
    throw new Error(`Invalid REFRESH_INTERVAL_HOURS: ${env.REFRESH_INTERVAL_HOURS}`);
  }
  if (!Number.isInteger(rateLimitPerMinute) || rateLimitPerMinute <= 0) {
    throw new Error(`Invalid RATE_LIMIT_PER_MINUTE: ${env.RATE_LIMIT_PER_MINUTE}`);
  }

  return {
    port,
    refreshIntervalHours,
    rateLimitPerMinute,
    dataDir,
    userAgent: `natuurhuisje-ical-bridge/1.0 (+personal calendar sync; contact: ${userAgentContact})`,
  };
}

function loadConfig({
  configPath = process.env.CONFIG_PATH || path.join(__dirname, '..', 'config.json'),
  env = process.env,
} = {}) {
  const listings = loadListings(configPath);
  const settings = loadSettings(env);
  return { listings, settings };
}

module.exports = { loadConfig, loadListings, loadSettings };
