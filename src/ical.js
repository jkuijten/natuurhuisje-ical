'use strict';

const crypto = require('crypto');
const icalGenerator = require('ical-generator').default || require('ical-generator');
const { parseISODate, addDays } = require('./dates');

const UID_DOMAIN = 'natuurhuisje-ical.local';
const SUMMARY = 'Bezet / Booked';

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

// Deterministic per (listing, date range) so re-generating from the same
// source data always yields the same UID -> calendar clients update events
// in place instead of duplicating them. See DECISIONS.md.
function computeUid(houseId, start, end) {
  return `${sha256Hex(`${houseId}:${start}:${end}`).slice(0, 16)}@${UID_DOMAIN}`;
}

// Normalizes + hashes a period list so callers can detect "did the source
// data actually change" without depending on source ordering. Used to decide
// whether to regenerate the .ics (and therefore bump DTSTAMP/ETag) — see
// DECISIONS.md "Change detection" section.
function periodsHash(periods) {
  const normalized = periods
    .map((p) => `${p.start}|${p.end}`)
    .sort()
    .join(',');
  return sha256Hex(normalized);
}

function toUtcDate({ year, month, day }) {
  return new Date(Date.UTC(year, month - 1, day));
}

// DTEND is exclusive for VALUE=DATE events; source ranges are inclusive on
// both ends (DISCOVERY.md). So the exclusive end = source end + 1 day.
function addEvent(cal, { houseId, start, end, summary }, now) {
  const startParts = parseISODate(start);
  const endParts = parseISODate(end);
  const exclusiveEnd = addDays(endParts, 1);

  cal.createEvent({
    id: computeUid(houseId, start, end),
    start: toUtcDate(startParts),
    end: toUtcDate(exclusiveEnd),
    allDay: true,
    summary,
    stamp: now,
  });
}

function generateListingIcal({ slug, name, houseId, periods }, now = new Date()) {
  const cal = icalGenerator({
    name: `${name} — Bezet / Booked`,
    prodId: '//natuurhuisje-ical-bridge//EN',
    timezone: 'UTC',
  });
  for (const period of periods) {
    addEvent(cal, { houseId, ...period, summary: SUMMARY }, now);
  }
  return cal.toString();
}

// listings: [{ slug, name, houseId, periods }]. SUMMARY is prefixed with the
// listing's own configured friendly name so the merged feed is usable — this
// is user-configured metadata, not scraped booking detail (DECISIONS.md).
function generateCombinedIcal(listings, now = new Date()) {
  const cal = icalGenerator({
    name: 'Natuurhuisje — Bezet / Booked (alle woningen)',
    prodId: '//natuurhuisje-ical-bridge//EN',
    timezone: 'UTC',
  });
  for (const { name, houseId, periods } of listings) {
    for (const period of periods) {
      addEvent(cal, { houseId, ...period, summary: `${SUMMARY} — ${name}` }, now);
    }
  }
  return cal.toString();
}

module.exports = { computeUid, periodsHash, generateListingIcal, generateCombinedIcal };
