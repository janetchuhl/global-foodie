/**
 * _shared/vision.js
 * Google Cloud Vision OCR — extracted from server.js for reuse across functions.
 */

'use strict';

const axios = require('axios');

const VISION_ENDPOINT   = 'https://vision.googleapis.com/v1/images:annotate';
const VISION_TIMEOUT_MS = Number(process.env.VISION_TIMEOUT_MS) || 25_000;

/**
 * extractVisionText
 * Pulls text from the Vision API response, preferring fullTextAnnotation
 * (DOCUMENT_TEXT_DETECTION) over the simpler textAnnotations block.
 */
function extractVisionText(data) {
  const r = data?.responses?.[0];
  if (r?.error) {
    throw new Error(`Vision API error ${r.error.code}: ${r.error.message}`);
  }
  return (
    r?.fullTextAnnotation?.text?.trim() ||
    r?.textAnnotations?.[0]?.description?.trim() ||
    null
  );
}

/**
 * callVisionOCR
 * Calls the Vision API with the given base64 image and detection feature.
 * Handles timeouts, HTTP errors, and API-level errors.
 *
 * @param {string} base64   Raw base64 image (no data-URL prefix)
 * @param {string} feature  'DOCUMENT_TEXT_DETECTION' | 'TEXT_DETECTION'
 * @returns {Promise<string|null>}
 */
async function callVisionOCR(base64, feature = 'DOCUMENT_TEXT_DETECTION') {
  const apiKey = process.env.GOOGLE_VISION_API_KEY;
  if (!apiKey) throw new Error('GOOGLE_VISION_API_KEY is not set on the server.');

  const url  = `${VISION_ENDPOINT}?key=${apiKey}`;
  const body = {
    requests: [{
      image:        { content: base64 },
      features:     [{ type: feature, maxResults: 1 }],
      imageContext: { languageHints: [] },
    }],
  };

  let res;
  try {
    res = await axios.post(url, body, {
      headers:        { 'Content-Type': 'application/json' },
      timeout:        VISION_TIMEOUT_MS,
      validateStatus: null,
    });
  } catch (e) {
    if (e.code === 'ECONNABORTED') {
      throw new Error(`Vision API timed out after ${VISION_TIMEOUT_MS / 1000}s.`);
    }
    throw new Error(`Vision network error: ${e.message}`);
  }

  if (res.status !== 200) {
    const msg = res.data?.error?.message || JSON.stringify(res.data).slice(0, 200);
    const CODES = {
      400: `Bad request — ${msg}`,
      401: 'Invalid or missing GOOGLE_VISION_API_KEY.',
      403: 'Vision API not enabled for this project, or key is restricted.',
      429: 'Vision API quota exceeded. Wait and retry.',
      500: `Vision internal error — ${msg}`,
      503: 'Vision temporarily unavailable.',
    };
    throw new Error(CODES[res.status] || `Vision HTTP ${res.status}: ${msg}`);
  }

  return extractVisionText(res.data);
}

/**
 * performOCR
 * Full OCR flow: tries DOCUMENT_TEXT_DETECTION first, falls back to
 * TEXT_DETECTION if the result is empty.
 *
 * @param {Buffer} imageBuffer  Processed image buffer (already resized)
 * @param {Function} log        Logger: (msg, data?) => void
 * @returns {Promise<string>}   Extracted text
 */
async function performOCR(base64, log = console.log) {
  log('Calling Vision DOCUMENT_TEXT_DETECTION');
  let text = await callVisionOCR(base64, 'DOCUMENT_TEXT_DETECTION');

  if (!text || text.length < 5) {
    log('Falling back to TEXT_DETECTION');
    text = await callVisionOCR(base64, 'TEXT_DETECTION');
  }

  if (!text) {
    throw new Error(
      'No text detected in the image. ' +
      'Try a clearer photo with better lighting and focus on the menu text.'
    );
  }

  return text;
}

module.exports = { performOCR };
