// Downstream receipt for a registration (REVIEW BRANCH: not deployed).
//
// GHL (a workflow webhook action, after the contact is actually enrolled) calls:
//   POST /.netlify/functions/registration-receipt
//   Header  x-receipt-secret: <REGISTRATION_RECEIPT_SECRET>
//   Body    { "registration_id": "<the registration_id register.js sent to GHL>", "status": "enrolled" | "not_enrolled", "source": "ghl_wf1" }
//
// It records the receipt on the ledger record WITHOUT changing the transport state. This is the only way a
// registration is ever marked enrolled. Disabled (404) unless REGISTRATION_RECEIPT_SECRET is set.

const crypto = require('crypto');
const ledger = require('../lib/ledger');
const { target } = require('../lib/env');

const reply = (statusCode, obj) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(obj) });
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

exports.handler = async function (event) {
  const secret = process.env.REGISTRATION_RECEIPT_SECRET;
  if (!secret) return reply(404, { error: 'not enabled' });
  if (event.httpMethod !== 'POST') return reply(405, { error: 'method not allowed' });
  const h = event.headers || {};
  if (!safeEqual(h['x-receipt-secret'] || h['X-Receipt-Secret'] || '', secret)) return reply(401, { error: 'unauthorized' });
  let b; try { b = JSON.parse(event.body || '{}'); } catch { return reply(400, { error: 'invalid JSON' }); }

  // Same environment gate as register.js: previews / non-production hosts only ever touch the non-production ledger.
  const tgt = target(event);
  let store;
  if (globalThis.__REG_TEST_DEPS__) { const t = globalThis.__REG_TEST_DEPS__; store = t.stores ? t.stores[tgt.storeName] : t.store; }
  else {
    const { getStore, connectLambda } = require('@netlify/blobs');
    connectLambda(event);
    store = getStore({ name: tgt.storeName, consistency: 'strong' });
  }
  const r = await ledger.recordReceipt({ store, now: () => Date.now() }, b);
  return reply(r.code, r);
};
