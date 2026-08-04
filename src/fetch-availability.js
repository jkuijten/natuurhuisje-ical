'use strict';

// See DISCOVERY.md for how this endpoint and encoding were determined.

const BASE_URL = 'https://www.natuurhuisje.nl/house/availability';
const BLOCKEDPERIODS_RE = /blockedperiods="([^"]*)"/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const HTML_ENTITIES = {
  '&quot;': '"',
  '&amp;': '&',
  '&#39;': "'",
  '&apos;': "'",
  '&lt;': '<',
  '&gt;': '>',
};

function unescapeHtmlAttr(value) {
  return value.replace(/&quot;|&amp;|&#39;|&apos;|&lt;|&gt;/g, (m) => HTML_ENTITIES[m]);
}

// The site expects the numeric house ID base64-encoded twice (confirmed in
// DISCOVERY.md: single-encoded or raw numeric both 404).
function encodeHouseId(houseId) {
  const once = Buffer.from(String(houseId), 'utf8').toString('base64');
  return Buffer.from(once, 'utf8').toString('base64');
}

function buildUrl(houseId) {
  return `${BASE_URL}?id=${encodeURIComponent(encodeHouseId(houseId))}`;
}

function extractPeriods(html) {
  const match = BLOCKEDPERIODS_RE.exec(html);
  if (!match) {
    throw new Error('blockedperiods attribute not found in response (page layout may have changed)');
  }
  const jsonText = unescapeHtmlAttr(match[1]);
  let raw;
  try {
    raw = JSON.parse(jsonText);
  } catch (e) {
    throw new Error(`blockedperiods attribute is not valid JSON: ${e.message}`);
  }
  if (!Array.isArray(raw)) {
    throw new Error('blockedperiods JSON is not an array');
  }

  return raw.map((entry, i) => {
    if (!entry || typeof entry.start !== 'string' || typeof entry.end !== 'string') {
      throw new Error(`blockedperiods[${i}] missing start/end: ${JSON.stringify(entry)}`);
    }
    if (!ISO_DATE_RE.test(entry.start) || !ISO_DATE_RE.test(entry.end)) {
      throw new Error(`blockedperiods[${i}] start/end not YYYY-MM-DD: ${JSON.stringify(entry)}`);
    }
    if (entry.end < entry.start) {
      throw new Error(`blockedperiods[${i}] end before start: ${JSON.stringify(entry)}`);
    }
    // Deliberately dropping type/id/reason here — DECISIONS.md: the public
    // feed only ever exposes "this range is unavailable", never why.
    return { start: entry.start, end: entry.end };
  });
}

// fetchImpl is injectable for tests; defaults to Node's global fetch.
async function fetchAvailability(houseId, { userAgent, fetchImpl = fetch } = {}) {
  const url = buildUrl(houseId);
  const res = await fetchImpl(url, {
    headers: userAgent ? { 'User-Agent': userAgent } : {},
  });
  if (!res.ok) {
    throw new Error(`Fetch failed for house ${houseId}: HTTP ${res.status}`);
  }
  const html = await res.text();
  return extractPeriods(html);
}

module.exports = { encodeHouseId, buildUrl, extractPeriods, fetchAvailability };
