'use strict';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseISODate(str) {
  const m = ISO_DATE_RE.exec(str);
  if (!m) throw new Error(`Not an ISO date (YYYY-MM-DD): ${str}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: ${str}`);
  }
  return { year, month, day, utcMs };
}

// Returns a new {year, month, day} shifted by n days, computed purely via
// Date.UTC so it is immune to the container's local timezone setting.
function addDays({ year, month, day }, n) {
  const shifted = new Date(Date.UTC(year, month - 1, day + n));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

// YYYYMMDD, as required by RFC5545 VALUE=DATE.
function toICalDate({ year, month, day }) {
  return `${year}${pad2(month)}${pad2(day)}`;
}

function toISODate({ year, month, day }) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

module.exports = { parseISODate, addDays, toICalDate, toISODate };
