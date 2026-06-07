/**
 * netlify/functions/ocr.js
 * POST /api/ocr
 *
 * Accepts: multipart/form-data { image: <file> }
 * Returns: { ok, text, meta }
 *
 * NOTE ON MULTIPART IN NETLIFY FUNCTIONS:
 * Netlify Functions receive the raw body as a base64-encoded string when
 * isBase64Encoded is true. We manually parse the multipart boundary to
 * extract the image buffer — no multer available here.
 */

'use strict';

const { processImage, toBase64, isAcceptedMimeType } = require('./_shared/image');
const { performOCR } = require('./_shared/vision');

const MAX_FILE_SIZE_BYTES = Number(process.env.MAX_FILE_SIZE_MB || 10) * 1024 * 1024;

// ── Demo OCR text — returned when GOOGLE_VISION_API_KEY is not set ────────
const DEMO_OCR_TEXT = `MENU — La Trattoria Bella Roma

ANTIPASTI
Bruschetta al Pomodoro ... €8
Carpaccio di Manzo ... €14

PRIMI PIATTI
Spaghetti alla Carbonara ... €16
Penne all'Arrabbiata ... €13
Risotto ai Funghi Porcini ... €18

SECONDI
Saltimbocca alla Romana ... €22
Branzino al Forno ... €24

DOLCI
Tiramisù della Casa ... €7
Panna Cotta con Frutti di Bosco ... €6

[DEMO] GOOGLE_VISION_API_KEY is not set — this is placeholder text.`;

// ─────────────────────────────────────────────────────────────────────────────
//  Multipart parser
//  Netlify gives us the raw body as a base64 string (event.isBase64Encoded).
//  We parse the MIME multipart boundary manually to extract the file part.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * parseMultipart
 * Parses a multipart/form-data body buffer and returns the first file part.
 *
 * @param {Buffer} bodyBuffer   Raw body bytes
 * @param {string} contentType  e.g. "multipart/form-data; boundary=----xyz"
 * @returns {{ buffer, mimetype, filename, fieldname } | null}
 */
function parseMultipart(bodyBuffer, contentType) {
  // Extract boundary from Content-Type header
  const boundaryMatch = contentType.match(/boundary=([^;]+)/i);
  if (!boundaryMatch) return null;
  const boundary = boundaryMatch[1].trim().replace(/^"(.*)"$/, '$1');

  // Split body on boundary markers
  const delimiter = Buffer.from(`--${boundary}`);
  const parts     = splitBuffer(bodyBuffer, delimiter);

  for (const part of parts) {
    // Each part: headers (text) + \r\n\r\n + body (binary)
    const headerSep = part.indexOf('\r\n\r\n');
    if (headerSep === -1) continue;

    const headerText = part.slice(0, headerSep).toString('utf8');
    const partBody   = part.slice(headerSep + 4);

    // Strip trailing \r\n-- (multipart epilogue)
    const bodyEnd = partBody.lastIndexOf('\r\n');
    const fileBuffer = bodyEnd > -1 ? partBody.slice(0, bodyEnd) : partBody;

    // Parse Content-Disposition for field name and filename
    const dispositionMatch = headerText.match(/Content-Disposition:[^\r\n]*name="([^"]+)"(?:[^\r\n]*filename="([^"]+)")?/i);
    if (!dispositionMatch) continue;

    const fieldname = dispositionMatch[1];
    const filename  = dispositionMatch[2] || 'upload';

    // Parse Content-Type for MIME type
    const mimeMatch = headerText.match(/Content-Type:\s*([^\r\n]+)/i);
    const mimetype  = mimeMatch ? mimeMatch[1].trim() : 'application/octet-stream';

    // We only want the "image" field
    if (fieldname === 'image' && fileBuffer.length > 0) {
      return { buffer: fileBuffer, mimetype, filename, fieldname };
    }
  }
  return null;
}

/**
 * splitBuffer
 * Splits a Buffer on a delimiter Buffer, returning all segments between delimiters.
 */
function splitBuffer(buf, delimiter) {
  const parts = [];
  let start   = 0;
  let pos     = buf.indexOf(delimiter, start);

  while (pos !== -1) {
    const segment = buf.slice(start, pos);
    if (segment.length > 2) parts.push(segment.slice(2)); // strip leading \r\n
    start = pos + delimiter.length;
    pos   = buf.indexOf(delimiter, start);
  }
  return parts;
}

// ── Error classification ──────────────────────────────────────────────────
function httpStatus(msg) {
  if (msg.includes('GOOGLE_VISION_API_KEY')) return 500;
  if (msg.includes('Invalid') || msg.includes('invalid')) return 401;
  if (msg.includes('not enabled') || msg.includes('orbidden')) return 403;
  if (msg.includes('quota') || msg.includes('rate limit')) return 429;
  if (msg.includes('timed out')) return 504;
  if (msg.includes('No text') || msg.includes('corrupt') || msg.includes('dimensions')) return 422;
  return 500;
}

// ── Handler ───────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ ok: false, error: 'Use POST.' }) };
  }

  const contentType = event.headers['content-type'] || event.headers['Content-Type'] || '';
  if (!contentType.includes('multipart/form-data')) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: 'Expected multipart/form-data request.', code: 'WRONG_CONTENT_TYPE' }),
    };
  }

  // Decode body — Netlify sends binary as base64
  const bodyBuffer = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64')
    : Buffer.from(event.body || '');

  // Parse multipart to extract the image file
  const filePart = parseMultipart(bodyBuffer, contentType);
  if (!filePart) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: 'No image file found in request. Send field named "image".', code: 'MISSING_FILE' }),
    };
  }

  const { buffer, mimetype, filename } = filePart;

  // Validate MIME type
  if (!isAcceptedMimeType(mimetype)) {
    return {
      statusCode: 415,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: `Unsupported file type: ${mimetype}. Use JPEG, PNG, WEBP, or TIFF.`, code: 'INVALID_FILE_TYPE' }),
    };
  }

  // Validate size
  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    return {
      statusCode: 413,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: `File too large. Maximum ${MAX_FILE_SIZE_BYTES / 1024 / 1024} MB.`, code: 'FILE_TOO_LARGE' }),
    };
  }

  const log = (msg, data) => console.log(JSON.stringify({ ts: new Date().toISOString(), msg, ...data }));
  log('OCR request received', { filename, mimetype, bytes: buffer.length });

  // Demo mode
  if (!process.env.GOOGLE_VISION_API_KEY) {
    console.warn('[ocr] No GOOGLE_VISION_API_KEY — returning demo text');
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        text: DEMO_OCR_TEXT,
        meta: { elapsedMs: 0, charCount: DEMO_OCR_TEXT.length, originalFile: filename, fileSizeBytes: buffer.length, demoMode: true },
      }),
    };
  }

  // Real OCR
  try {
    const t0 = Date.now();

    // Resize + JPEG encode
    const imgData = await processImage(buffer, mimetype);
    log('Image processed', {
      original: `${imgData.originalWidth}×${imgData.originalHeight}`,
      output:   `${imgData.width}×${imgData.height}`,
      resized:  imgData.resized,
    });

    const base64 = toBase64(imgData.buffer);
    const text   = await performOCR(base64, log);
    const elapsed = Date.now() - t0;

    log('OCR complete', { elapsed, chars: text.length });

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true, text,
        meta: { elapsedMs: elapsed, charCount: text.length, originalFile: filename, fileSizeBytes: buffer.length, demoMode: false },
      }),
    };
  } catch (err) {
    console.error('[ocr] Error:', err.message);
    return {
      statusCode: httpStatus(err.message),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: err.message, code: 'OCR_ERROR' }),
    };
  }
};
