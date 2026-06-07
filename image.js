/**
 * _shared/image.js
 * Image validation, resizing, and base64 encoding.
 * Used by the OCR function before sending to Google Vision.
 */

'use strict';

const sharp = require('sharp');

const RESIZE_MAX_PX = Number(process.env.RESIZE_MAX_PX) || 2048;
const JPEG_QUALITY  = Number(process.env.JPEG_QUALITY)  || 88;

const ACCEPTED_MIME = new Set([
  'image/jpeg', 'image/png', 'image/webp',
  'image/gif',  'image/bmp', 'image/tiff',
  'image/heic', 'image/heif',
]);

/**
 * isAcceptedMimeType
 * Returns true if the MIME type is an image format we support.
 */
function isAcceptedMimeType(mimetype) {
  return ACCEPTED_MIME.has(mimetype);
}

/**
 * processImage
 * Resizes large images to stay within RESIZE_MAX_PX on either dimension,
 * then encodes to JPEG for a consistent base64 payload.
 *
 * @param {Buffer} buffer    Raw image buffer
 * @param {string} mimetype  Original MIME type (for logging)
 * @returns {Promise<{ buffer, width, height, originalWidth, originalHeight, resized }>}
 */
async function processImage(buffer, mimetype) {
  const image = sharp(buffer);
  const meta  = await image.metadata();
  const { width: ow, height: oh } = meta;

  if (!ow || !oh) {
    throw new Error('Cannot read image dimensions — file may be corrupt.');
  }

  const needsResize = ow > RESIZE_MAX_PX || oh > RESIZE_MAX_PX;
  const pipeline    = needsResize
    ? image.resize({
        width:              RESIZE_MAX_PX,
        height:             RESIZE_MAX_PX,
        fit:                'inside',
        withoutEnlargement: true,
      })
    : image;

  const outputBuffer = await pipeline
    .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
    .toBuffer();

  const fm = await sharp(outputBuffer).metadata();

  return {
    buffer:        outputBuffer,
    width:         fm.width,
    height:        fm.height,
    originalWidth: ow,
    originalHeight: oh,
    resized:       needsResize,
  };
}

/**
 * toBase64
 * Converts a Buffer to a raw base64 string (no data-URL prefix).
 */
function toBase64(buffer) {
  return buffer.toString('base64');
}

module.exports = { isAcceptedMimeType, processImage, toBase64 };
