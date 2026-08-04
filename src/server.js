'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');

function createServer(store, settings) {
  const app = express();
  app.disable('x-powered-by');

  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      max: settings.rateLimitPerMinute,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );

  function sendIcs(res, { icsBuffer, etag, lastModified }) {
    if (!icsBuffer) {
      res.status(503).json({ error: 'not yet synced, try again shortly' });
      return;
    }
    res.set('Content-Type', 'text/calendar; charset=utf-8');
    res.set('ETag', etag);
    if (lastModified) res.set('Last-Modified', lastModified.toUTCString());

    const inm = res.req.headers['if-none-match'];
    if (inm && inm === etag) {
      res.status(304).end();
      return;
    }
    res.status(200).send(icsBuffer);
  }

  app.get('/calendar/all.ics', (req, res) => {
    sendIcs(res, store.combined);
  });

  app.get('/calendar/:slug.ics', (req, res) => {
    const state = store.get(req.params.slug);
    if (!state) {
      res.status(404).json({ error: 'unknown listing' });
      return;
    }
    sendIcs(res, state);
  });

  app.get('/health', (req, res) => {
    const report = store.healthReport();
    res.status(report.ok ? 200 : 503).json(report);
  });

  return app;
}

module.exports = { createServer };
