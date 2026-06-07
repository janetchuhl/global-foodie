/**
 * _shared/claude.js
 * Anthropic Claude dish analysis — extracted from server.js.
 */

'use strict';

const axios = require('axios');

const ANTHROPIC_ENDPOINT   = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_MODEL      = process.env.ANTHROPIC_MODEL      || 'claude-sonnet-4-5';
const ANTHROPIC_MAX_TOKENS = Number(process.env.ANTHROPIC_MAX_TOKENS) || 4096;
const ANTHROPIC_TIMEOUT_MS = Number(process.env.ANTHROPIC_TIMEOUT_MS) || 45_000;

// ─────────────────────────────────────────────────────────────────────────────
//  SYSTEM PROMPT — defines the exact JSON schema Claude must return.
// ─────────────────────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are an expert culinary translator and food critic.
Analyse menu text extracted via OCR and return a JSON array of dish objects.

RULES:
- Output ONLY a raw JSON array — no markdown fences, no prose, no explanations.
- Include every dish item you identify. Skip section headers and non-food lines.
- If a field is genuinely unknown use null (numbers) or [] (arrays) — never invent data.
- recommendation_score is an integer 1–10 based on typicality, cultural significance,
  crowd appeal, and how well-described the dish is.
- dietary_tags values must come from this set only:
  vegetarian, vegan, gluten-free, dairy-free, nut-free, halal, kosher,
  spicy, contains-alcohol, raw, low-calorie, high-protein.

SCHEMA (one object per dish):
{
  "dish_name":            "original name exactly as on menu",
  "translation":          "English translation or null if already English",
  "description":          "2-3 sentence cultural background and flavour profile",
  "ingredients":          ["list", "of", "key", "ingredients"],
  "allergens":            ["Eggs","Dairy","Gluten","Pork","Nuts","Shellfish","Fish","Soy","Sesame"],
  "dietary_tags":         ["vegetarian", "gluten-free", ...],
  "recommendation_score": 7,
  "price":                "price string or null",
  "cuisine_origin":       "country or region e.g. Italian, Thai, Cantonese",
  "emoji":                "single most relevant food emoji"
}`;

/**
 * parseClaudeResponse
 * Strips accidental markdown fences, parses JSON, validates each dish object.
 */
function parseClaudeResponse(rawText) {
  const cleaned = rawText
    .replace(/^```(?:json)?/im, '')
    .replace(/```$/im, '')
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (e) {
    throw new Error(
      `Claude returned invalid JSON: ${e.message}. ` +
      `Raw start: ${cleaned.slice(0, 200)}`
    );
  }

  if (!Array.isArray(parsed)) {
    throw new Error('Claude response is not a JSON array.');
  }

  return parsed
    .filter(d => d && typeof d === 'object' && d.dish_name)
    .map(d => ({
      dish_name:            String(d.dish_name),
      translation:          d.translation    ? String(d.translation)    : null,
      description:          d.description    ? String(d.description)    : '',
      ingredients:          Array.isArray(d.ingredients)   ? d.ingredients   : [],
      allergens:            Array.isArray(d.allergens)      ? d.allergens     : [],
      dietary_tags:         Array.isArray(d.dietary_tags)   ? d.dietary_tags  : [],
      recommendation_score: Number.isFinite(d.recommendation_score)
        ? Math.min(10, Math.max(1, Math.round(d.recommendation_score)))
        : 5,
      price:          d.price          ? String(d.price)          : null,
      cuisine_origin: d.cuisine_origin ? String(d.cuisine_origin) : null,
      emoji:          d.emoji          ? String(d.emoji)          : '🍽️',
    }));
}

/**
 * callClaudeAnalysis
 * Sends OCR text to Claude and returns a validated array of dish objects.
 *
 * @param {string}   menuText  Raw OCR text
 * @param {Function} log       Logger: (msg, data?) => void
 * @returns {Promise<Array>}   Array of normalised dish objects
 */
async function callClaudeAnalysis(menuText, log = console.log) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set on the server.');

  log(`Calling Claude ${ANTHROPIC_MODEL}`, { chars: menuText.length });

  let res;
  try {
    res = await axios.post(
      ANTHROPIC_ENDPOINT,
      {
        model:      ANTHROPIC_MODEL,
        max_tokens: ANTHROPIC_MAX_TOKENS,
        system:     SYSTEM_PROMPT,
        messages:   [{ role: 'user', content: `Analyse this menu text:\n\n${menuText}` }],
      },
      {
        headers: {
          'Content-Type':      'application/json',
          'x-api-key':         apiKey,
          'anthropic-version': '2023-06-01',
        },
        timeout:        ANTHROPIC_TIMEOUT_MS,
        validateStatus: null,
      }
    );
  } catch (e) {
    if (e.code === 'ECONNABORTED') {
      throw new Error(`Claude timed out after ${ANTHROPIC_TIMEOUT_MS / 1000}s.`);
    }
    throw new Error(`Claude network error: ${e.message}`);
  }

  if (res.status !== 200) {
    const msg = res.data?.error?.message || JSON.stringify(res.data).slice(0, 200);
    const CODES = {
      401: 'Invalid ANTHROPIC_API_KEY.',
      403: 'Key lacks permission for this model.',
      429: 'Anthropic rate limit. Wait and retry.',
      500: `Anthropic internal error — ${msg}`,
      529: 'Anthropic overloaded. Retry shortly.',
    };
    throw new Error(CODES[res.status] || `Claude HTTP ${res.status}: ${msg}`);
  }

  const rawText = res.data?.content?.[0]?.text;
  if (!rawText) throw new Error('Claude returned an empty response.');

  log('Claude responded', { outputChars: rawText.length });
  return parseClaudeResponse(rawText);
}

module.exports = { callClaudeAnalysis, ANTHROPIC_MODEL };
