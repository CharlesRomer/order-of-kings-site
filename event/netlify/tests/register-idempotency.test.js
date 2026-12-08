// Registration ACK / idempotency tests (REVIEW BRANCH).
//   New code:              node --test netlify/tests/register-idempotency.test.js
//   Before/after table:    sh netlify/tests/run-before-after.sh   (runs the same tests against main's register.js)
// REGISTER_IMPL=<path to a register.js> picks the implementation under test. No network: GHL is a fake fetch,
// Netlify Blobs is an in-memory store with the same conditional-write semantics (onlyIfNew / onlyIfMatch + etag).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const IMPL = process.env.REGISTER_IMPL || path.join(__dirname, '../functions/register.js');
const WEBHOOK = 'https://ghl.test/hook';
process.env.GHL_EVENT_WEBHOOK_URL = WEBHOOK;
delete process.env.META_CAPI_TOKEN;

// ---- fakes ----
const tick = () => new Promise(r => setImmediate(r));
function fakeStore() {
  const m = new Map(); let n = 0;
  return {
    map: m,
    async getWithMetadata(key) { await tick(); const v = m.get(key); return v ? { data: JSON.parse(v.data), etag: v.etag, metadata: {} } : null; },
    async setJSON(key, value, o = {}) {
      await tick();
      const cur = m.get(key);
      if (o.onlyIfNew && cur) return { modified: false };
      if (o.onlyIfMatch && (!cur || cur.etag !== o.onlyIfMatch)) return { modified: false };
      const etag = 'e' + (++n); m.set(key, { data: JSON.stringify(value), etag }); await tick();
      return { modified: true, etag };
    },
    json(key) { const v = m.get(key); return v ? JSON.parse(v.data) : null; },
    find(prefix) { return [...m.keys()].filter(k => k.startsWith(prefix)).map(k => JSON.parse(m.get(k).data)); },
  };
}
const res = (status, body) => ({ status, ok: status >= 200 && status < 300, text: async () => body });
const OK = () => res(200, '{"status":"Success: request sent to trigger execution server","id":"abc"}');
const timeoutErr = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
const refused = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });

const PROD_HOST = { host: 'event.orderofkings.org' };
function setup(responders = [OK], { headers = PROD_HOST } = {}) {
  const store = fakeStore(), nonprodStore = fakeStore();
  const calls = [];
  let i = 0;
  const urls = [];
  global.fetch = async (url, opts) => {
    urls.push(url);
    if (url !== WEBHOOK && url !== process.env.GHL_EVENT_WEBHOOK_URL_NONPROD) throw new Error('unexpected fetch ' + url);
    const body = JSON.parse(opts.body);
    const r = responders[Math.min(i++, responders.length - 1)];
    if (r === refused) throw refused();      // never reached GHL: not recorded as received
    calls.push(body);                          // GHL received this request
    await tick();
    if (r === timeoutErr) throw timeoutErr(); // ...but the response never came back
    return r();
  };
  globalThis.__REG_TEST_DEPS__ = { stores: { 'db-registrations': store, 'db-registrations-nonprod': nonprodStore }, sleep: async () => {}, now: () => Date.now(), fetch: (...a) => global.fetch(...a) };
  delete require.cache[require.resolve(IMPL)];
  for (const k of Object.keys(require.cache)) if (k.includes(`${path.sep}netlify${path.sep}lib${path.sep}`)) delete require.cache[k];
  const { handler } = require(IMPL);
  const call = async body => {
    const r = await handler({ httpMethod: 'POST', body: JSON.stringify(body), headers });
    let json = null; try { json = JSON.parse(r.body); } catch {}
    return { code: r.statusCode, json, raw: r.body };
  };
  return { store, nonprodStore, calls, urls, call, regs: () => calls.filter(c => c.event === 'Designed Backwards'), enrs: () => calls.filter(c => c.event === 'revenue_selected') };
}

const REG = (o = {}) => Object.assign({
  email: 'Test.Person@Example.com', first_name: 'Test', last_name: 'Person', full_name: 'Test Person', phone: '+15555550123',
  sms_consent: 'true', sms_consent_at: '2026-12-08T07:00:00.000Z', sms_consent_text: 'Text me reminders', page: 'https://event.orderofkings.org/',
  registered_at: '2026-12-08T07:00:00.000Z', registration_id: 'reg_11111111-aaaa-4bbb-8ccc-000000000001', meta_event_id: 'reg_x',
}, o);
const REV = (o = {}) => Object.assign({ event: 'revenue_selected', email: 'test.person@example.com', first_name: 'Test', last_name: 'Person', phone: '+15555550123', revenue_bracket: '250k_1m', placement: 'popup', registration_id: 'reg_11111111-aaaa-4bbb-8ccc-000000000001' }, o);
const regRecord = s => s.find('reg/')[0];

// ---- tests ----
test('repeated identical request: GHL receives it once', async () => {
  const t = setup();
  const a = await t.call(REG()), b = await t.call(REG());
  assert.equal(t.regs().length, 1, 'GHL calls');
  assert.equal(a.code, 200); assert.equal(a.json && a.json.state, 'accepted');
  assert.equal(b.json && b.json.duplicate, true);
});

test('concurrent duplicate requests (5 at once): GHL receives it once', async () => {
  const t = setup();
  const out = await Promise.all([1, 2, 3, 4, 5].map(() => t.call(REG())));
  assert.equal(t.regs().length, 1, 'GHL calls');
  assert.equal(out.filter(o => o.json && o.json.duplicate === false).length, 1, 'exactly one request sent');
});

test('timeout after GHL received it: not retried, state unknown, not reported as success', async () => {
  const t = setup([timeoutErr]);
  const r = await t.call(REG());
  assert.equal(t.regs().length, 1, 'GHL calls (a blind retry would duplicate the registration)');
  assert.equal(r.code, 202);
  assert.equal(r.json && r.json.state, 'unknown');
  assert.equal(regRecord(t.store).state, 'unknown');
});

test('registration retry (same registration_id) after an unknown outcome is not re-sent', async () => {
  const t = setup([timeoutErr, OK]);
  await t.call(REG());
  const r = await t.call(REG());
  assert.equal(t.regs().length, 1, 'GHL calls');
  assert.equal(r.json && r.json.state, 'unknown');
  assert.equal(r.json && r.json.duplicate, true);
});

test('5xx is uncertain: not retried, state unknown', async () => {
  const t = setup([() => res(502, 'Bad gateway'), OK]);
  const r = await t.call(REG());
  assert.equal(t.regs().length, 1, 'GHL calls');
  assert.equal(r.json && r.json.state, 'unknown');
});

test('HTTP 200 with a failure body is NOT success', async () => {
  const t = setup([() => res(200, '{"success":false,"message":"Contact could not be created"}')]);
  const r = await t.call(REG());
  assert.notEqual(r.code, 200);
  assert.equal(r.json && r.json.state, 'unknown');
  assert.equal(r.json && r.json.reason, '2xx_failure_body');
  assert.equal(t.regs().length, 1);
});

test('HTTP 200 with an empty / non-JSON body is NOT success', async () => {
  for (const body of ['', 'OK', '<html>Service</html>']) {
    const t = setup([() => res(200, body)]);
    const r = await t.call(REG());
    assert.equal(r.json && r.json.state, 'unknown', JSON.stringify(body));
  }
});

test('HTTP 200 acceptance is transport only: enrolled stays null until a receipt', async () => {
  const t = setup();
  const r = await t.call(REG());
  assert.equal(r.json && r.json.state, 'accepted');
  assert.equal(r.json.enrolled, null);
  assert.equal(regRecord(t.store).receipt, null);
});

test('GHL payload carries the stable source registration_id; ledger saves it', async () => {
  const t = setup();
  await t.call(REG());
  assert.equal(t.regs()[0].registration_id, REG().registration_id);
  const rec = regRecord(t.store);
  assert.equal(rec.registration_id, REG().registration_id);
  assert.equal(rec.rid_source, 'client');
});

test('enrichment first: held (not sent), then sent once after the registration is accepted, without identity', async () => {
  const t = setup();
  const e = await t.call(REV());
  assert.equal(t.calls.length, 0, 'nothing sent before the registration');
  assert.equal(e.json && e.json.state, 'held');
  await t.call(REG());
  assert.equal(t.regs().length, 1);
  assert.equal(t.enrs().length, 1, 'held enrichment flushed once');
  assert.equal(t.calls[0].event, 'Designed Backwards', 'registration first');
  const en = t.enrs()[0];
  assert.equal(en.enrichment_only, true);
  assert.equal(en.registration_id, REG().registration_id);
  for (const k of ['first_name', 'last_name', 'phone', 'sms_consent']) assert.equal(en[k], undefined, 'enrichment must not carry ' + k);
});

test('enrichment while the registration is unknown stays held', async () => {
  const t = setup([timeoutErr, OK]);
  await t.call(REG());
  const e = await t.call(REV());
  assert.equal(t.enrs().length, 0);
  assert.equal(e.json && e.json.state, 'held');
});

test('enrichment: identical repeat is a no-op; a changed answer is sent once', async () => {
  const t = setup();
  await t.call(REG());
  await t.call(REV()); await t.call(REV());
  assert.equal(t.enrs().length, 1);
  await t.call(REV({ revenue_bracket: '1m_5m' })); await t.call(REV({ revenue_bracket: '1m_5m' }));
  assert.equal(t.enrs().length, 2);
  assert.equal(t.enrs()[1].revenue_bracket, '1m_5m');
});

test('re-registration (same email, new id, different phone/consent): not re-sent; original identity kept', async () => {
  const t = setup();
  await t.call(REG());
  const r = await t.call(REG({ registration_id: 'reg_22222222-aaaa-4bbb-8ccc-000000000002', phone: '+15555550999', sms_consent: 'false', email: ' TEST.person@example.com ' }));
  assert.equal(t.regs().length, 1, 'GHL calls');
  assert.equal(r.json && r.json.duplicate, true);
  const rec = regRecord(t.store);
  assert.equal(rec.original.phone, '+15555550123');
  assert.equal(rec.original.sms_consent, true);
  assert.equal(rec.repeats.length, 1);
  assert.equal(rec.repeats[0].identical_identity, false);
});

test('429 is definitely not processed: retried, then accepted', async () => {
  const t = setup([() => res(429, 'slow down'), OK]);
  const r = await t.call(REG());
  assert.equal(t.regs().length, 2, 'two requests: the 429 (refused, not processed) and the accepted retry');
  assert.equal(r.json && r.json.state, 'accepted');
});

test('connection refused (never reached GHL): retried within the request, then not_sent', async () => {
  const t = setup([refused]);
  const r = await t.call(REG());
  assert.equal(t.regs().length, 0);
  assert.equal(r.code, 502);
  assert.equal(r.json && r.json.state, 'not_sent');
});

test('4xx rejected: a later submission may be sent', async () => {
  const t = setup([() => res(400, '{"error":"bad"}'), OK]);
  const a = await t.call(REG());
  assert.equal(a.json && a.json.state, 'rejected');
  const b = await t.call(REG({ registration_id: 'reg_33333333-aaaa-4bbb-8ccc-000000000003' }));
  assert.equal(b.json && b.json.state, 'accepted');
  assert.equal(t.regs().length, 2);
  assert.equal(regRecord(t.store).previous[0].state, 'rejected');
});

test('stale in-flight claim (crashed mid-send) becomes unknown, never re-sent', async () => {
  const t = setup();
  const ledger = require(path.join(path.dirname(IMPL), '../lib/ledger.js'));
  await t.store.setJSON(ledger.regKey(REG().email), { v: 1, registration_id: REG().registration_id, state: 'sending', lease_until: Date.now() - 1, attempts: [], repeats: [], previous: [], receipt: null, original: {}, original_fingerprint: '' }, { onlyIfNew: true });
  const r = await t.call(REG());
  assert.equal(t.regs().length, 0);
  assert.equal(r.json && r.json.state, 'unknown');
  assert.equal(regRecord(t.store).reason, 'lease_expired');
});

test('missing client id (old cached page): server assigns one; still de-duplicated by email', async () => {
  const t = setup();
  const a = await t.call(REG({ registration_id: undefined })); await t.call(REG({ registration_id: undefined }));
  assert.equal(t.regs().length, 1);
  assert.match(a.json.registration_id, /^srv_/);
});

test('downstream receipt is recorded separately and never changes transport state', async () => {
  const t = setup();
  process.env.REGISTRATION_RECEIPT_SECRET = 'test-secret-123';
  try {
    await t.call(REG());
    const rp = path.join(path.dirname(IMPL), 'registration-receipt.js');
    delete require.cache[require.resolve(rp)];
    const { handler } = require(rp);
    const post = (body, secret) => handler({ httpMethod: 'POST', body: JSON.stringify(body), headers: { 'x-receipt-secret': secret, host: 'event.orderofkings.org' } });
    assert.equal((await post({ registration_id: REG().registration_id, status: 'enrolled' }, 'wrong')).statusCode, 401);
    assert.equal((await post({ registration_id: 'reg_nope-0000-0000', status: 'enrolled' }, 'test-secret-123')).statusCode, 404);
    const ok = await post({ registration_id: REG().registration_id, status: 'enrolled', source: 'ghl_wf1' }, 'test-secret-123');
    assert.equal(ok.statusCode, 200);
    const rec = regRecord(t.store);
    assert.equal(rec.state, 'accepted', 'transport state unchanged');
    assert.equal(rec.receipt.status, 'enrolled');
    const again = await t.call(REG());
    assert.equal(again.json.enrolled, true);
    assert.equal(t.regs().length, 1);
  } finally { delete process.env.REGISTRATION_RECEIPT_SECRET; }
});

test('VIP click event is an unchanged pass-through', async () => {
  const t = setup();
  const r = await t.call({ event: 'vip_checkout_started', email: 'test.person@example.com', first_name: 'Test' });
  assert.equal(r.code, 200);
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].event, 'vip_checkout_started');
});

// ---- Consent / identity evidence (newest wins, nothing sticky, no outbound on re-request) ----
const R2 = 'reg_22222222-aaaa-4bbb-8ccc-000000000002';
test('consent: newest explicit SMS "false" after "true" is kept; original immutable; nothing sent', async () => {
  const t = setup();
  await t.call(REG());
  await t.call(REG({ registration_id: R2, sms_consent: 'false', sms_consent_at: '', sms_consent_text: '' }));
  assert.equal(t.regs().length, 1, 'no outbound on re-request');
  const rec = regRecord(t.store);
  assert.equal(rec.original.sms_consent, true, 'original snapshot immutable');
  assert.equal(rec.submissions.length, 2);
  assert.equal(rec.submissions[1].sms_consent, false);
  assert.equal(rec.consent_current.sms_consent, false, 'newest wins: no sticky true');
  assert.equal(rec.consent_current.registration_id, R2);
  assert.equal(rec.consent_reconciliation, 'pending');
  assert.equal(rec.consent_reconciliation_reason, 'consent_withdrawn_later');
});

test('consent: a new phone gets its own binding; earlier consent never transfers to it', async () => {
  const t = setup();
  await t.call(REG());
  await t.call(REG({ registration_id: R2, phone: '+15555550999', sms_consent: 'false' }));
  let rec = regRecord(t.store);
  assert.deepEqual([rec.consent_current.phone, rec.consent_current.sms_consent], ['+15555550999', false]);
  assert.equal(rec.original.phone, '+15555550123');
  assert.equal(rec.consent_reconciliation_reason, 'phone_changed');
  // new phone WITH consent: bound to the new phone only
  await t.call(REG({ registration_id: 'reg_44444444-aaaa-4bbb-8ccc-000000000004', phone: '+15555550888', sms_consent: 'true', sms_consent_text: 'Text me' }));
  rec = regRecord(t.store);
  assert.deepEqual([rec.consent_current.phone, rec.consent_current.sms_consent], ['+15555550888', true]);
  assert.equal(rec.submissions.filter(x => x.phone === '+15555550999')[0].sms_consent, false, 'evidence for the other phone unchanged');
  assert.equal(t.regs().length, 1);
});

test('consent: reversal while the first send is UNKNOWN is recorded, not sent', async () => {
  const t = setup([timeoutErr, OK]);
  await t.call(REG());
  const r = await t.call(REG({ registration_id: R2, sms_consent: 'false' }));
  assert.equal(t.regs().length, 1);
  assert.equal(r.json.state, 'unknown');
  const rec = regRecord(t.store);
  assert.equal(rec.consent_current.sms_consent, false);
  assert.equal(rec.consent_reconciliation, 'pending');
  assert.equal(rec.sent_consent.sms_consent, true, 'what GHL may have received is recorded separately');
});

test('consent: "true" after "false" is also newest-wins (flagged, not sent)', async () => {
  const t = setup();
  await t.call(REG({ sms_consent: 'false' }));
  await t.call(REG({ registration_id: R2, sms_consent: 'true' }));
  const rec = regRecord(t.store);
  assert.equal(rec.original.sms_consent, false);
  assert.equal(rec.consent_current.sms_consent, true);
  assert.equal(rec.consent_reconciliation_reason, 'consent_granted_later');
  assert.equal(t.regs().length, 1);
});

test('consent: identical retry of the same request adds no evidence and no flag', async () => {
  const t = setup();
  await t.call(REG()); await t.call(REG());
  const rec = regRecord(t.store);
  assert.equal(rec.submissions.length, 1);
  assert.equal(rec.consent_reconciliation, null);
});

test('enrichment never changes consent or identity', async () => {
  const t = setup();
  await t.call(REG());
  await t.call(REV({ sms_consent: 'false', phone: '+15555550777', first_name: 'Changed' }));
  const rec = regRecord(t.store);
  assert.equal(rec.consent_current.sms_consent, true);
  assert.equal(rec.submissions.length, 1);
  assert.equal(rec.original.first_name, 'Test');
  const en = t.enrs()[0];
  for (const k of ['sms_consent', 'phone', 'first_name']) assert.equal(en[k], undefined);
});

// ---- Fail closed outside production ----
const PREVIEW = { host: 'deploy-preview-58--ook-event.netlify.app' };
test('preview / non-production host: nothing sent to the live webhook; blocked without a separate webhook', async () => {
  delete process.env.GHL_EVENT_WEBHOOK_URL_NONPROD;
  const t = setup([OK], { headers: PREVIEW });
  const a = await t.call(REG());
  const b = await t.call(REV());
  const c = await t.call({ event: 'vip_checkout_started', email: 'test.person@example.com', first_name: 'Test' });
  assert.equal(t.urls.length, 0, 'no outbound request at all');
  for (const r of [a, b, c]) { assert.equal(r.code, 503); assert.equal(r.json.state, 'blocked_nonproduction'); }
  assert.equal(t.store.map.size, 0, 'live ledger untouched');
});

test('non-production webhook equal to the live one is still blocked', async () => {
  process.env.GHL_EVENT_WEBHOOK_URL_NONPROD = WEBHOOK;
  try {
    const t = setup([OK], { headers: PREVIEW });
    const r = await t.call(REG());
    assert.equal(r.json.reason, 'nonprod_webhook_equals_live');
    assert.equal(t.urls.length, 0);
  } finally { delete process.env.GHL_EVENT_WEBHOOK_URL_NONPROD; }
});

test('preview with a separate non-customer webhook: sends only there, uses the non-production ledger', async () => {
  process.env.GHL_EVENT_WEBHOOK_URL_NONPROD = 'https://sandbox-hook.test/qa';
  try {
    const t = setup([OK], { headers: PREVIEW });
    const r = await t.call(REG());
    assert.equal(r.json.state, 'accepted');
    assert.deepEqual(t.urls, ['https://sandbox-hook.test/qa']);
    assert.equal(t.store.map.size, 0, 'live ledger untouched');
    assert.ok(t.nonprodStore.map.size > 0, 'non-production ledger used');
  } finally { delete process.env.GHL_EVENT_WEBHOOK_URL_NONPROD; }
});

test('non-production Netlify context on the real host is also non-production', async () => {
  process.env.CONTEXT = 'deploy-preview';
  try {
    const t = setup([OK]);
    const r = await t.call(REG());
    assert.equal(r.code, 503);
    assert.equal(t.urls.length, 0);
  } finally { delete process.env.CONTEXT; }
});

test('missing / unknown host fails closed', async () => {
  const t = setup([OK], { headers: {} });
  const r = await t.call(REG());
  assert.equal(r.code, 503);
  assert.equal(t.urls.length, 0);
});
