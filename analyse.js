/**
 * netlify/functions/analyse.js
 * POST /api/analyse
 *
 * Body:    { "text": "<ocr menu text>" }
 * Returns: { ok, dishes, meta }
 */

'use strict';

const { callClaudeAnalysis, ANTHROPIC_MODEL } = require('./_shared/claude');

// ── Demo dishes — returned when ANTHROPIC_API_KEY is not set ──────────────
const DEMO_DISHES = [
  {
    dish_name: 'Spaghetti alla Carbonara', translation: null,
    description: 'A classic Roman pasta made with eggs, Pecorino Romano, guanciale, and black pepper — no cream. The silky sauce forms when the egg and cheese emulsify in residual pasta heat.',
    ingredients: ['spaghetti','guanciale','eggs','Pecorino Romano','black pepper'],
    allergens: ['Gluten','Eggs','Dairy','Pork'], dietary_tags: [],
    recommendation_score: 10, price: '€16', cuisine_origin: 'Italian (Roman)', emoji: '🍝',
  },
  {
    dish_name: "Penne all'Arrabbiata", translation: 'Angry Penne',
    description: '"Arrabbiata" means angry — named for the chilli heat. A cucina povera staple from Lazio, bold and unapologetically spicy.',
    ingredients: ['penne','tomatoes','garlic','red chilli','olive oil'],
    allergens: ['Gluten'], dietary_tags: ['vegetarian','vegan','spicy'],
    recommendation_score: 8, price: '€13', cuisine_origin: 'Italian (Roman)', emoji: '🌶️',
  },
  {
    dish_name: 'Risotto ai Funghi Porcini', translation: 'Porcini Mushroom Risotto',
    description: 'Arborio rice slowly coaxed with white wine and stock, folded with wild porcini and finished with Parmigiano-Reggiano. A northern Italian classic.',
    ingredients: ['Arborio rice','porcini mushrooms','white wine','stock','Parmigiano-Reggiano','butter'],
    allergens: ['Dairy','Gluten'], dietary_tags: ['vegetarian'],
    recommendation_score: 9, price: '€18', cuisine_origin: 'Italian (Northern)', emoji: '🍄',
  },
  {
    dish_name: 'Tiramisù della Casa', translation: 'House Tiramisù',
    description: "Savoiardi soaked in espresso and Marsala, layered with mascarpone, dusted with Valrhona cocoa. Italy's most beloved dessert.",
    ingredients: ['Savoiardi','espresso','Marsala wine','mascarpone','eggs','sugar','cocoa'],
    allergens: ['Gluten','Eggs','Dairy'], dietary_tags: ['contains-alcohol'],
    recommendation_score: 9, price: '€7', cuisine_origin: 'Italian (Veneto)', emoji: '🍮',
  },
];

// ── Error classification ──────────────────────────────────────────────────
function httpStatus(msg) {
  if (msg.includes('ANTHROPIC_API_KEY'))           return 500;
  if (msg.includes('Invalid') && msg.includes('key')) return 401;
  if (msg.includes('rate limit') || msg.includes('quota')) return 429;
  if (msg.includes('timed out'))                   return 504;
  if (msg.includes('JSON'))                        return 502;
  return 500;
}

// ── Handler ───────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  // Only accept POST
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ ok: false, error: 'Method not allowed. Use POST.' }) };
  }

  // Parse body
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch (_) {
    return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Invalid JSON body.' }) };
  }

  const { text } = body;
  if (!text || typeof text !== 'string' || text.trim().length < 3) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: 'Request body must include a non-empty "text" string.', code: 'MISSING_TEXT' }),
    };
  }

  // Demo mode if no key
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn('[analyse] No ANTHROPIC_API_KEY — returning demo dishes');
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        dishes: DEMO_DISHES,
        meta: { elapsedMs: 0, dishCount: DEMO_DISHES.length, model: ANTHROPIC_MODEL, demoMode: true },
      }),
    };
  }

  // Real Claude call
  try {
    const t0     = Date.now();
    const log    = (msg, data) => console.log(JSON.stringify({ ts: new Date().toISOString(), msg, ...data }));
    const dishes = await callClaudeAnalysis(text.trim(), log);
    const elapsed = Date.now() - t0;

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true, dishes,
        meta: { elapsedMs: elapsed, dishCount: dishes.length, model: ANTHROPIC_MODEL, demoMode: false },
      }),
    };
  } catch (err) {
    console.error('[analyse] Error:', err.message);
    return {
      statusCode: httpStatus(err.message),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: err.message, code: 'AI_ERROR' }),
    };
  }
};
