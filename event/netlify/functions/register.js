// Forwards a Designed Backwards registration to a GoHighLevel inbound webhook.
// Set GHL_EVENT_WEBHOOK_URL in this Netlify site's environment variables.
// (Netlify Forms also keeps a copy of every registration, so nothing is lost if this isn't set yet.)
//
// Registrations are also sent to Meta's Conversions API (server side) when META_CAPI_TOKEN is set,
// with the same event_id as the browser pixel so Meta deduplicates the pair. Meta errors never block
// or fail a registration. Optional: META_TEST_EVENT_CODE (Events Manager -> Test events) while testing.

const crypto = require('crypto');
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

  // Registrations go to GHL and Meta CAPI at the same time; the response reflects GHL only.
  const [ghlStatus] = await Promise.all([
    forwardToGhl(payload),
    sendMeta(d, event.headers || {}, { registration: !isEvent, qualified, rb }),
  ]);
  if (ghlStatus === 'ok') return { statusCode: 200, body: 'ok' };
  if (ghlStatus === 'no-webhook') return { statusCode: 202, body: 'stored (no webhook configured)' };
  // Lead is still safe in Netlify Forms; the page logs ghl_forward_failed to PostHog.
  return { statusCode: 502, body: 'upstream error' };
};

async function forwardToGhl(payload) {
  const url = process.env.GHL_EVENT_WEBHOOK_URL;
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
