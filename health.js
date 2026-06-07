/**
 * netlify/functions/health.js
 * GET /api/health  →  { ok, service, version, timestamp }
 */

'use strict';

exports.handler = async () => ({
  statusCode: 200,
  headers:    { 'Content-Type': 'application/json' },
  body:       JSON.stringify({
    ok:        true,
    service:   'global-foodie-netlify',
    version:   '2.0.0',
    timestamp: new Date().toISOString(),
  }),
});
