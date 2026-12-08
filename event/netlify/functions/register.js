// Forwards a Designed Backwards registration to a GoHighLevel inbound webhook.
// Set GHL_EVENT_WEBHOOK_URL in this Netlify site's environment variables.
// (Netlify Forms also keeps a copy of every registration, so nothing is lost if this isn't set yet.)
//
// Registrations are also sent to Meta's Conversions API (server side) when META_CAPI_TOKEN is set,
// with the same event_id as the browser pixel so Meta deduplicates the pair. Meta errors never block
// or fail a registration. Optional: META_TEST_EVENT_CODE (Events Manager -> Test events) while testing.

//
// REVIEW BRANCH (registration ACK / idempotency): registrations and revenue answers go through a durable ledger
// (netlify/lib/ledger.js, Netlify Blobs). A 200 here means GHL's webhook ACCEPTED the request on the wire
// (2xx + JSON body without failure markers); it does NOT mean the contact was enrolled. Enrollment is recorded
// separately by registration-receipt.js. Timeouts / 5xx / odd 2xx bodies become state 'unknown' and are never
// re-sent automatically.

const crypto = require('crypto');
const ledger = require('../lib/ledger');

const { target } = require('../lib/env');
exports._target = target;
const META_DATASET_ID = '1624105552195579';
const sha256 = v => crypto.createHash('sha256').update(v).digest('hex');

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method Not Allowed' };

  let d;
  try { d = JSON.parse(event.body || '{}'); } catch { return { statusCode: 400, body: 'Invalid JSON' }; }
  if (d.company) return { statusCode: 200, body: 'ok' }; // honeypot

  // Non-registration events (VIP click). Forwarded to GHL with the event field unchanged so GHL
  // doesn't treat them as a second GA registration. Only known event names are accepted.
  const ALLOWED_EVENTS = ['vip_checkout_started', 'revenue_selected'];
  const isEvent = typeof d.event === 'string' && d.event !== '' && d.event !== 'Designed Backwards';
  if (isEvent && !ALLOWED_EVENTS.includes(d.event)) return { statusCode: 400, body: 'Unknown event' };
  if (isEvent && !/^\S+@\S+\.\S+$/.test(String(d.email || ''))) return { statusCode: 400, body: 'Missing email' };
  if (!isEvent && (!d.email || !d.first_name)) return { statusCode: 400, body: 'Missing fields' };

  // Revenue question (one tap). Codes are fixed; "qualified" ($100K+) is recomputed here, never trusted from the browser.
  const BRACKETS = ['not_owner', 'under_100k', '100k_250k', '250k_1m', '1m_5m', '5m_plus', '1m_plus']; // 1m_plus retired Dec 1 (still accepted from old open pages)
  const rb = BRACKETS.includes(d.revenue_bracket) ? d.revenue_bracket : '';
  const qualified = ['100k_250k', '250k_1m', '1m_5m', '5m_plus', '1m_plus'].includes(rb);
  const highValue = ['250k_1m', '1m_5m', '5m_plus', '1m_plus'].includes(rb);
  const revTags = rb ? ['db_rev_' + rb].concat(qualified ? ['db_qualified'] : [], highValue ? ['db_high_value'] : []) : [];
  if (d.event === 'revenue_selected' && !rb) return { statusCode: 400, body: 'Unknown revenue bracket' };

  // Phone safety for GHL: only send `phone` when it is a valid international number (E.164). Anything else goes
  // to phone_raw, so a malformed number can never make GHL's contact step fail.
  const E164 = /^\+[1-9]\d{7,14}$/;
  const cleanPhone = E164.test(String(d.phone || '').trim()) ? String(d.phone).trim() : '';
  const rawPhone = String(d.phone_raw || (cleanPhone ? '' : d.phone) || '').slice(0, 40);
  const smsOk = (d.sms_consent === true || d.sms_consent === 'true') && !!cleanPhone; // can't text without a usable number

  const payload = isEvent ? {
    event: d.event,
    email: String(d.email).trim().toLowerCase().slice(0, 200),
    first_name: String(d.first_name || '').slice(0, 80),
    last_name: String(d.last_name || '').slice(0, 120),
    phone: cleanPhone,
    ...(d.event === 'revenue_selected' ? { revenue_bracket: rb, qualified, high_value: highValue, tags: revTags, placement: String(d.placement || '').slice(0, 20) } : {}),
  } : {
    first_name: String(d.first_name).slice(0, 80),
    last_name: String(d.last_name || '').slice(0, 120),
    full_name: String(d.full_name || d.first_name).slice(0, 200),
    phone_country: String(d.phone_country || '').slice(0, 2),
    email: String(d.email).slice(0, 200),
    phone: cleanPhone,
    phone_raw: cleanPhone ? '' : rawPhone,
    hero_variant: String(d.hero_variant || '').slice(0, 20),
    // SMS consent (checkbox on the form, unchecked by default). Boolean for GHL; texts go only to sms_consent === true.
    sms_consent: smsOk,
    sms_consent_at: smsOk ? String(d.sms_consent_at || new Date().toISOString()) : '',
    sms_consent_text: smsOk ? String(d.sms_consent_text || '').slice(0, 600) : '',
    sms_consent_source: d.page || 'event.orderofkings.org',
    tags: ['designed-backwards', 'designed-backwards-ga'].concat(smsOk ? ['sms-opt-in'] : [], revTags),
    // Revenue question -> GHL custom field "Business revenue (12 mo)" (bracket code; blank if not asked)
    revenue_bracket: rb,
    qualified: rb ? qualified : '',
    high_value: rb ? highValue : '',
    event: 'Designed Backwards',
    source: 'event.orderofkings.org',
    utm_source: d.utm_source || '', utm_medium: d.utm_medium || '', utm_campaign: d.utm_campaign || '',
    utm_content: d.utm_content || '', utm_term: d.utm_term || '', fbclid: d.fbclid || '',
    page: d.page || '', timezone: String(d.timezone || '').slice(0, 60), registered_at: d.registered_at || new Date().toISOString(), ph_id: d.ph_id || '',
  };

  const tgt = target(event);
  if (tgt.blocked) {
    console.warn('register: non-production request blocked (' + tgt.why + '), host=' + tgt.host);
    return reply(503, { state: 'blocked_nonproduction', reason: tgt.why });
  }

  // VIP click: unchanged pass-through (not a registration, no ledger).
  if (d.event === 'vip_checkout_started') {
    const st = await forwardToGhl(payload, tgt.webhookUrl);
    return st === 'ok' ? { statusCode: 200, body: 'ok' } : st === 'no-webhook' ? { statusCode: 202, body: 'stored (no webhook configured)' } : { statusCode: 502, body: 'upstream error' };
  }

  const deps = await ledgerDeps(event, tgt);
  if (!deps.store) return legacySingleAttempt(payload, d, event, isEvent, { qualified, rb }, tgt);

  let res;
  try {
    res = isEvent
      ? await ledger.enrich(deps, payload)
      : await ledger.register(deps, payload, d.registration_id);
  } catch (e) {
    // The ledger only throws BEFORE anything is sent (post-send write failures are caught inside it), so one
    // un-deduplicated attempt is the safest way not to drop the lead.
    console.error('register: ledger error before send, falling back to a single attempt', e.message);
    return legacySingleAttempt(payload, d, event, isEvent, { qualified, rb }, tgt);
  }
  // Meta only for a first, non-duplicate request (repeats would count as new registrations otherwise)
  if (!res.duplicate && tgt.production) await sendMeta(d, event.headers || {}, { registration: !isEvent, qualified, rb });
  const code = res.state === 'accepted' ? 200 : ['unknown', 'held', 'no_webhook', 'sending'].includes(res.state) ? 202 : 502;
  return reply(code, { state: res.state, duplicate: !!res.duplicate, registration_id: res.registration_id || undefined, reason: res.reason || undefined, enrolled: res.receipt ? res.receipt.status === 'enrolled' : null });
};

const reply = (statusCode, obj) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(obj) });

async function ledgerDeps(event, tgt) {
  const base = { webhookUrl: tgt.webhookUrl, storeName: tgt.storeName, fetch: (...a) => fetch(...a), now: () => Date.now(), sleep: ms => new Promise(r => setTimeout(r, ms)), log: (...a) => console.error(...a) };
  if (globalThis.__REG_TEST_DEPS__) {
    const t = globalThis.__REG_TEST_DEPS__;
    return Object.assign(base, t, { store: t.stores ? t.stores[tgt.storeName] : t.store });
  }
  try {
    const { getStore, connectLambda } = require('@netlify/blobs');
    connectLambda(event);
    return Object.assign(base, { store: getStore({ name: tgt.storeName, consistency: 'strong' }) });
  } catch (e) {
    console.error('register: ledger unavailable', e.message);
    return base;
  }
}

// Ledger unavailable: ONE attempt, no automatic retry (a retry after an uncertain ACK could duplicate).
async function legacySingleAttempt(payload, d, event, isEvent, meta, tgt) {
  const url = tgt.webhookUrl;
  if (!url) return reply(202, { state: 'no_webhook', ledger: false });
  let c;
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({}, payload, d.registration_id && ledger.validRid(d.registration_id) ? { registration_id: d.registration_id } : {})), signal: AbortSignal.timeout(2500) });
    c = ledger.classifyResponse(r.status, await r.text().catch(() => ''));
  } catch (e) { c = ledger.classifyError(e); }
  if (tgt.production) await sendMeta(d, event.headers || {}, { registration: !isEvent, qualified: meta.qualified, rb: meta.rb });
  return reply(c.outcome === 'accepted' ? 200 : c.outcome === 'unknown' ? 202 : 502, { state: c.outcome, reason: c.reason, ledger: false });
}

async function forwardToGhl(payload, url) {
  if (!url) { console.warn('register: GHL_EVENT_WEBHOOK_URL not set, skipping forward for', payload.email); return 'no-webhook'; }
  // Up to 3 attempts (0s, 0.5s, 1.2s back-off), each capped at 2.5s, so a GHL blip doesn't drop the lead
  // and the whole function stays inside Netlify's ~10s limit.
  const delays = [0, 500, 1200];
  for (let i = 0; i < delays.length; i++) {
    if (delays[i]) await new Promise(r => setTimeout(r, delays[i]));
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(2500) });
      if (r.ok) return 'ok';
      console.error(`register: GHL responded ${r.status} (attempt ${i + 1})`, (await r.text()).slice(0, 300));
      if (r.status >= 400 && r.status < 500 && r.status !== 429) break; // bad request: retrying won't help
    } catch (e) {
      console.error(`register: forward failed (attempt ${i + 1})`, e.message);
    }
  }
  console.error('register: GIVING UP forwarding to GHL for', payload.email);
  return 'failed';
}

// Registration: CompleteRegistration (+ QualifiedRegistration for $100K+). Revenue answered later on /vip ('post' mode):
// QualifiedRegistration only. Each event shares its event_id with the browser pixel copy, so Meta counts it once.
async function sendMeta(d, headers, { registration, qualified, rb }) {
  if (!registration && !(d.event === 'revenue_selected' && qualified)) return;
  const token = process.env.META_CAPI_TOKEN;
  if (!token) return;                                                   // not configured yet
  if (d.internal === true || d.internal === 'true') return;            // team/test browser (?internal=1)
  if (!d.meta_event_id) return;                                         // no shared ID -> can't deduplicate
  try {
    const h = k => headers[k] || headers[k.toLowerCase()] || '';
    const email = String(d.email || '').trim().toLowerCase();
    const phone = /^\+[1-9]\d{7,14}$/.test(String(d.phone || '').trim()) ? String(d.phone).replace(/\D/g, '') : ''; // valid E.164 only; digits incl. country code, no +
    const fn = String(d.first_name || '').trim().toLowerCase();
    const ln = String(d.last_name || '').trim().toLowerCase();
    const user_data = {
      client_ip_address: h('x-nf-client-connection-ip') || String(h('x-forwarded-for')).split(',')[0].trim() || undefined,
      client_user_agent: h('user-agent') || undefined,
    };
    if (email) user_data.em = [sha256(email)];
    if (phone) user_data.ph = [sha256(phone)];
    if (fn) user_data.fn = [sha256(fn)];
    if (ln) user_data.ln = [sha256(ln)];
    if (d.fbp) user_data.fbp = String(d.fbp);
    if (d.fbc) user_data.fbc = String(d.fbc);
    const base = {
      event_time: Math.floor(Date.now() / 1000),
      action_source: 'website',
      event_source_url: String(d.page || 'https://event.orderofkings.org/').slice(0, 1000),
      user_data,
    };
    const id = String(d.meta_event_id).slice(0, 99);
    const data = [];
    if (registration) data.push(Object.assign({ event_name: 'CompleteRegistration', event_id: id, custom_data: Object.assign({ content_name: 'designed_backwards' }, rb ? { revenue_bracket: rb } : {}) }, base));
    if (qualified) data.push(Object.assign({ event_name: 'QualifiedRegistration', event_id: 'q' + id, custom_data: { content_name: 'designed_backwards', revenue_bracket: rb } }, base));
    const body = { data };
    if (process.env.META_TEST_EVENT_CODE) body.test_event_code = process.env.META_TEST_EVENT_CODE;
    const r = await fetch(`https://graph.facebook.com/v21.0/${META_DATASET_ID}/events?access_token=${encodeURIComponent(token)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(4000),
    });
    const text = await r.text();
    if (r.ok) console.log('register: Meta CAPI', r.status, text.slice(0, 200));     // expect {"events_received":1 or 2,...}
    else console.error('register: Meta CAPI error', r.status, text.slice(0, 400));
  } catch (e) {
    console.error('register: Meta CAPI failed', e.message);
  }
}
