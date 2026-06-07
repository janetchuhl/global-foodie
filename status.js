/**
 * netlify/functions/status.js
 * GET /api/status  →  config info (no secrets exposed)
 */

'use strict';

const { ANTHROPIC_MODEL } = require('./_shared/claude');

exports.handler = async () => ({
  statusCode: 200,
  headers:    { 'Content-Type': 'application/json' },
  body:       JSON.stringify({
    visionKeyConfigured:    !!process.env.GOOGLE_VISION_API_KEY,
    anthropicKeyConfigured: !!process.env.ANTHROPIC_API_KEY,
    model:                  ANTHROPIC_MODEL,
    demoMode:               !process.env.GOOGLE_VISION_API_KEY,
    aiDemoMode:             !process.env.ANTHROPIC_API_KEY,
    maxFileSizeMB:          Number(process.env.MAX_FILE_SIZE_MB) || 10,
    resizeMaxPx:            Number(process.env.RESIZE_MAX_PX)    || 2048,
    platform:               'netlify-functions',
  }),
});
