// Durable registration ledger for the register function (REVIEW BRANCH: not deployed).
//
// One record per person per campaign (key = sha256 of the lower-cased email), stored in Netlify Blobs with strong
// consistency and conditional writes (onlyIfNew / onlyIfMatch), so concurrent requests can't both send.
//
// Transport states (what happened on the wire to the GHL webhook). None of them means "enrolled in GHL":
//   sending    claimed by one request; others treat it as in flight. If its lease expires -> unknown
//   accepted   GHL returned 2xx with a JSON body and no failure markers (HTTP-level acceptance only)
//   unknown    the request may or may not have been processed: timeout, network error after connect, 408, 5xx,
//              2xx with an empty / non-JSON / failure body. NEVER retried automatically; needs reconciliation
//   rejected   4xx (not 408/429): GHL refused it. A later submission may try again
//   not_sent   never reached GHL (connection refused / DNS) or 429. Only these are retried, within one request
//   no_webhook GHL_EVENT_WEBHOOK_URL not configured
// Downstream receipt (actual enrollment) is a SEPARATE field, written only by the authenticated receipt endpoint.
//
// Identity and consent: `original` is the first submission, never modified. EVERY submission (first, repeats,
// re-registrations) appends its own evidence to `submissions` (registration_id, time, phone, SMS consent + text,
// source page). `consent_current` is always the NEWEST submission's consent, bound to that submission's phone:
// no earlier "true" is sticky, and a consent given for one phone never carries to a new phone. Repeat submissions
// are never sent outbound; when the newest consent/phone differs from what GHL was sent, the record is flagged
// consent_reconciliation = 'pending' for an approved update route (not built here: see the PR blockers).
//
// Enrichment (revenue answer) has its own record and is never sent before the registration is accepted: it is
// held, then flushed once after acceptance. Its payload carries no name / phone / consent, so it can't change identity.

const crypto = require('crypto');

const CAMPAIGN = 'designed_backwards_2026_12';
const LEASE_MS = 15000;
const MAX_REPEATS = 20;
const RID = /^[A-Za-z0-9_-]{8,80}$/;
const RETRY_DELAYS = [0, 500, 1200]; // only for not_sent
const TIMEOUT_MS = 2500;

const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const normEmail = e => String(e || '').trim().toLowerCase();
const emailHash = e => sha(normEmail(e));
const regKey = e => `reg/${CAMPAIGN}/${emailHash(e)}`;
const ridKey = rid => `rid/${CAMPAIGN}/${rid}`;
const enrKey = (kind, e) => `enr/${CAMPAIGN}/${kind}/${emailHash(e)}`;
const validRid = rid => typeof rid === 'string' && RID.test(rid);
const newRid = () => 'srv_' + crypto.randomUUID();

// ---- One HTTP attempt -> outcome ----
const NOT_SENT_CODES = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'];
function classifyError(e) {
  const code = (e && (e.code || (e.cause && e.cause.code))) || '';
  if (NOT_SENT_CODES.includes(code)) return { outcome: 'not_sent', reason: 'network_' + code };
  if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return { outcome: 'unknown', reason: 'timeout' };
  return { outcome: 'unknown', reason: 'network_' + (code || (e && e.name) || 'error') };
}
function classifyResponse(status, bodyText) {
  if (status >= 200 && status < 300) {
    const t = String(bodyText || '').trim();
    if (!t) return { outcome: 'unknown', reason: '2xx_empty_body' };
    let j; try { j = JSON.parse(t); } catch { return { outcome: 'unknown', reason: '2xx_non_json_body' }; }
    if (!j || typeof j !== 'object') return { outcome: 'unknown', reason: '2xx_unexpected_body' };
    const txt = [j.status, j.message, j.result].filter(v => typeof v === 'string').join(' ');
    if (j.success === false || j.ok === false || j.error || j.errors || /\b(error|fail|invalid|reject)/i.test(txt)) {
      return { outcome: 'unknown', reason: '2xx_failure_body' };
    }
    return { outcome: 'accepted', reason: '2xx_json' };
  }
  if (status === 429) return { outcome: 'not_sent', reason: 'http_429' };
  if (status === 408) return { outcome: 'unknown', reason: 'http_408' };
  if (status >= 500) return { outcome: 'unknown', reason: 'http_' + status };
  if (status >= 400) return { outcome: 'rejected', reason: 'http_' + status };
  return { outcome: 'unknown', reason: 'http_' + status };
}

async function send(deps, payload) {
  const url = deps.webhookUrl;
  if (!url) return { outcome: 'no_webhook', reason: 'no_webhook', attempts: [] };
  const attempts = [];
  for (let i = 0; i < RETRY_DELAYS.length; i++) {
    if (RETRY_DELAYS[i]) await deps.sleep(RETRY_DELAYS[i]);
    let c, status = null;
    try {
      const r = await deps.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(TIMEOUT_MS) });
      status = r.status;
      c = classifyResponse(r.status, await r.text().catch(() => ''));
    } catch (e) { c = classifyError(e); }
    attempts.push({ at: new Date(deps.now()).toISOString(), status, outcome: c.outcome, reason: c.reason });
    if (c.outcome !== 'not_sent') return { ...c, attempts };
  }
  return { ...attempts[attempts.length - 1], attempts };
}

// ---- Storage helpers (conditional writes) ----
async function read(store, key) {
  const r = await store.getWithMetadata(key, { type: 'json' });
  return r ? { data: r.data, etag: r.etag } : null;
}
// Apply fn(record) -> new record (or null for no change) with optimistic concurrency.
async function update(store, key, fn, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const cur = await read(store, key);
    if (!cur) return null;
    const next = fn(structuredClone(cur.data));
    if (!next) return cur.data;
    const w = await store.setJSON(key, next, { onlyIfMatch: cur.etag });
    if (w && w.modified) return next;
  }
  throw new Error('ledger: update contention on ' + key);
}

const IDENTITY_FIELDS = ['email', 'first_name', 'last_name', 'full_name', 'phone', 'phone_raw', 'phone_country', 'sms_consent', 'sms_consent_at', 'sms_consent_text', 'sms_consent_source', 'registered_at'];
const identityOf = p => Object.fromEntries(IDENTITY_FIELDS.map(k => [k, p[k] === undefined ? '' : p[k]]));
const MAX_SUBMISSIONS = 50;
const evidenceOf = (p, rid, iso) => ({
  registration_id: rid, at: iso, phone: p.phone || '', phone_raw: p.phone_raw || '', sms_consent: p.sms_consent === true,
  sms_consent_at: p.sms_consent_at || '', sms_consent_text: p.sms_consent_text || '', source: p.sms_consent_source || p.page || '',
});
const consentOf = ev => ({ sms_consent: ev.sms_consent, phone: ev.phone, at: ev.at, registration_id: ev.registration_id });
const sameConsent = (a, b) => !!a && !!b && a.sms_consent === b.sms_consent && a.phone === b.phone;
// Append a submission's evidence; newest wins for consent_current; flag if it differs from what GHL was sent.
function withSubmission(r, ev) {
  const submissions = (r.submissions || []).concat([ev]).slice(-MAX_SUBMISSIONS);
  const consent_current = consentOf(ev);
  const reference = r.sent_consent || (r.submissions && r.submissions[0] ? consentOf(r.submissions[0]) : null);
  const changed = reference && !sameConsent(consent_current, reference);
  return { ...r, submissions, consent_current, consent_reconciliation: changed ? 'pending' : (r.consent_reconciliation === 'pending' ? 'pending' : null), consent_reconciliation_reason: changed ? (consent_current.phone !== reference.phone ? 'phone_changed' : (consent_current.sms_consent ? 'consent_granted_later' : 'consent_withdrawn_later')) : (r.consent_reconciliation_reason || null) };
}
const RETRYABLE_PRIOR = ['rejected', 'not_sent', 'no_webhook'];

// ---- Registration ----
// Returns { state, registration_id, duplicate, reason, receipt }
async function register(deps, payload, clientRid) {
  const { store } = deps;
  const now = deps.now();
  const iso = new Date(now).toISOString();
  const rid = validRid(clientRid) ? clientRid : newRid();
  const key = regKey(payload.email);
  const fingerprint = sha(JSON.stringify(identityOf(payload)));

  const fresh = {
    v: 1, campaign: CAMPAIGN, email_hash: emailHash(payload.email), registration_id: rid, rid_source: validRid(clientRid) ? 'client' : 'server',
    state: 'sending', reason: 'claimed', lease_until: now + LEASE_MS, created_at: iso, updated_at: iso,
    original: identityOf(payload), original_fingerprint: fingerprint, attempts: [], repeats: [], previous: [], receipt: null,
    submissions: [evidenceOf(payload, rid, iso)], consent_current: consentOf(evidenceOf(payload, rid, iso)), sent_consent: null, consent_reconciliation: null,
  };
  let claim = await store.setJSON(key, fresh, { onlyIfNew: true });
  let owned = !!(claim && claim.modified);
  let record = fresh;

  if (!owned) {
    // Someone already registered this email. Decide without sending.
    const cur = await read(store, key);
    let ex = cur.data;
    if (ex.state === 'sending' && ex.lease_until < now) {
      ex = await update(store, key, r => (r.state === 'sending' && r.lease_until < now ? { ...r, state: 'unknown', reason: 'lease_expired', lease_until: null, updated_at: iso } : null));
    }
    if (RETRYABLE_PRIOR.includes(ex.state)) {
      // The earlier submission definitely didn't get through: this one may be sent. Original identity is kept for audit.
      const took = await update(store, key, r => (RETRYABLE_PRIOR.includes(r.state) ? {
        ...r, previous: r.previous.concat([{ registration_id: r.registration_id, state: r.state, reason: r.reason, at: r.updated_at }]).slice(-MAX_REPEATS),
        registration_id: rid, state: 'sending', reason: 'claimed_after_' + r.state, lease_until: now + LEASE_MS, updated_at: iso, latest: identityOf(payload),
        ...(() => { const w = withSubmission(r, evidenceOf(payload, rid, iso)); return { submissions: w.submissions, consent_current: w.consent_current }; })(),
      } : null));
      if (took && took.registration_id === rid && took.state === 'sending') { owned = true; record = took; }
      else ex = took;
    }
    if (!owned) {
      const same = ex.registration_id === rid;
      try {
        await update(store, key, r => {
          const next = { ...r, repeats: r.repeats.concat([{ registration_id: rid, at: iso, same_request: same, identical_identity: fingerprint === r.original_fingerprint }]).slice(-MAX_REPEATS) };
          const last = (r.submissions || [])[(r.submissions || []).length - 1];
          const ev = evidenceOf(payload, rid, iso);
          // A byte-identical retry of the same request adds no new evidence; anything else is appended.
          if (same && last && last.registration_id === rid && sameConsent(consentOf(last), consentOf(ev)) && last.sms_consent_text === ev.sms_consent_text) return next;
          return withSubmission(next, ev);
        });
      } catch (e) { deps.log('ledger: could not record repeat', e.message); }
      return { state: ex.state, registration_id: ex.registration_id, duplicate: true, reason: ex.reason, receipt: ex.receipt || null };
    }
  }

  try { await store.setJSON(ridKey(rid), { key, at: iso }, { onlyIfNew: true }); } catch (e) { deps.log('ledger: rid index write failed', e.message); }

  const out = await send(deps, { ...payload, registration_id: rid, idempotency_key: key });
  // The request has been made: from here on, never throw (the caller must not fall back to another send).
  let done = null;
  try {
    done = await update(store, key, r => (r.registration_id === rid ? {
      ...r, state: out.outcome, reason: out.reason, lease_until: null, updated_at: new Date(deps.now()).toISOString(), attempts: r.attempts.concat(out.attempts).slice(-20),
      // What GHL was (possibly) given. Not set when it definitely wasn't delivered.
      sent_consent: ['not_sent', 'rejected', 'no_webhook'].includes(out.outcome) ? r.sent_consent : { sms_consent: payload.sms_consent === true, phone: payload.phone || '', registration_id: rid, at: new Date(deps.now()).toISOString() },
      ...(['not_sent', 'rejected', 'no_webhook'].includes(out.outcome) ? {} : (sameConsent(r.consent_current, { sms_consent: payload.sms_consent === true, phone: payload.phone || '' }) ? { consent_reconciliation: null, consent_reconciliation_reason: null } : {})),
    } : null));
  } catch (e) { deps.log('ledger: outcome write failed (lease will expire to unknown)', e.message); }
  if (out.outcome === 'accepted') await flushEnrichment(deps, payload.email).catch(e => deps.log('ledger: enrichment flush failed', e.message));
  return { state: out.outcome, registration_id: rid, duplicate: false, reason: out.reason, receipt: (done && done.receipt) || null };
}

// ---- Enrichment (revenue answer) ----
const enrPayload = (e, regRid) => ({
  event: 'revenue_selected', enrichment_only: true, email: normEmail(e.email), registration_id: regRid || '',
  revenue_bracket: e.revenue_bracket, qualified: e.qualified, high_value: e.high_value, tags: e.tags, placement: e.placement,
});

async function enrich(deps, e) {
  const { store } = deps;
  const iso = new Date(deps.now()).toISOString();
  const key = enrKey('revenue', e.email);
  const value = { revenue_bracket: e.revenue_bracket, qualified: e.qualified, high_value: e.high_value, tags: e.tags, placement: e.placement, email: normEmail(e.email) };
  const reg = await read(store, regKey(e.email));
  const regAccepted = reg && reg.data.state === 'accepted';

  // Upsert the latest answer. Decide whether this request should send it.
  let decision = null;
  const created = await store.setJSON(key, { v: 1, value, state: regAccepted ? 'sending' : 'held', sent_value: null, created_at: iso, updated_at: iso, lease_until: regAccepted ? deps.now() + LEASE_MS : null, attempts: [] }, { onlyIfNew: true });
  if (created && created.modified) decision = regAccepted ? 'send' : 'held';
  else {
    await update(store, key, r => {
      const sameAsSent = r.sent_value && r.sent_value.revenue_bracket === value.revenue_bracket;
      const busy = r.state === 'sending' && r.lease_until > deps.now();
      if (busy || (sameAsSent && ['accepted', 'unknown'].includes(r.state))) { decision = 'duplicate'; return null; }
      if (!regAccepted) { decision = 'held'; return { ...r, value, state: 'held', updated_at: iso }; }
      decision = 'send';
      return { ...r, value, state: 'sending', lease_until: deps.now() + LEASE_MS, updated_at: iso };
    });
  }
  if (decision !== 'send') {
    const cur = await read(store, key);
    return { state: decision === 'held' ? 'held' : cur.data.state, duplicate: decision === 'duplicate' };
  }
  return sendEnrichment(deps, key, value, reg.data.registration_id);
}

async function sendEnrichment(deps, key, value, regRid) {
  const out = await send(deps, enrPayload(value, regRid));
  try { await update(deps.store, key, r => ({ ...r, state: out.outcome, reason: out.reason, sent_value: out.outcome === 'not_sent' || out.outcome === 'rejected' ? r.sent_value : value, lease_until: null, updated_at: new Date(deps.now()).toISOString(), attempts: r.attempts.concat(out.attempts).slice(-20) })); }
  catch (e) { deps.log('ledger: enrichment outcome write failed', e.message); }
  return { state: out.outcome, duplicate: false, reason: out.reason };
}

async function flushEnrichment(deps, email) {
  const key = enrKey('revenue', email);
  const reg = await read(deps.store, regKey(email));
  if (!reg || reg.data.state !== 'accepted') return null;
  let value = null;
  await update(deps.store, key, r => {
    if (r.state !== 'held') return null;
    value = r.value;
    return { ...r, state: 'sending', lease_until: deps.now() + LEASE_MS, updated_at: new Date(deps.now()).toISOString() };
  });
  if (!value) return null;
  return sendEnrichment(deps, key, value, reg.data.registration_id);
}

// ---- Downstream receipt (separate from transport) ----
const RECEIPT_STATUSES = ['enrolled', 'not_enrolled'];
async function recordReceipt(deps, { registration_id, status, source, note }) {
  if (!validRid(registration_id)) return { ok: false, code: 400, error: 'invalid registration_id' };
  if (!RECEIPT_STATUSES.includes(status)) return { ok: false, code: 400, error: 'status must be enrolled or not_enrolled' };
  const ptr = await read(deps.store, ridKey(registration_id));
  if (!ptr) return { ok: false, code: 404, error: 'unknown registration_id' };
  const iso = new Date(deps.now()).toISOString();
  const rec = await update(deps.store, ptr.data.key, r => ({ ...r, receipt: { status, registration_id, source: String(source || 'ghl').slice(0, 40), note: String(note || '').slice(0, 200), received_at: iso } }));
  if (!rec) return { ok: false, code: 404, error: 'record missing' };
  return { ok: true, code: 200, transport_state: rec.state, receipt: rec.receipt, receipt_matches_current: rec.registration_id === registration_id };
}

module.exports = { CAMPAIGN, LEASE_MS, register, enrich, flushEnrichment, recordReceipt, classifyResponse, classifyError, regKey, enrKey, ridKey, emailHash, validRid };
