// node --test netlify/tests/vip-phase.test.mjs
// Boundary tests for the VIP lifecycle gate, run against the real vip.html / confirmed.html.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import edge, { phaseAt, transformHtml, isTestableContext, nowFor, DAY1_VIP_START, FINAL_CUTOFF, config } from '../edge-functions/vip-phase.js';

const read = f => readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
const VIP = read('vip.html'), CONF = read('confirmed.html');
const T = s => Date.parse(s);
const strip = h => h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<!--[\s\S]*?-->/g, '');
const buys = h => (h.match(/data-vip-buy=/g) || []).length;

const CASES = [
  ['well before boundary 1', '2026-12-08T06:00:00Z', 'both'],
  ['1 ms before boundary 1', '2026-12-08T16:59:59.999Z', 'both'],
  ['exactly boundary 1 (09:00 PT Dec 8)', '2026-12-08T17:00:00.000Z', 'day2'],
  ['1 ms after boundary 1', '2026-12-08T17:00:00.001Z', 'day2'],
  ['1 ms before final cutoff', '2026-12-09T16:44:59.999Z', 'day2'],
  ['exactly final cutoff (08:45 PT Dec 9)', '2026-12-09T16:45:00.000Z', 'closed'],
  ['1 ms after final cutoff', '2026-12-09T16:45:00.001Z', 'closed'],
  ['after Day 2', '2026-12-10T00:00:00Z', 'closed'],
];

test('boundary constants are the approved instants', () => {
  assert.equal(new Date(DAY1_VIP_START).toISOString(), '2026-12-08T17:00:00.000Z');
  assert.equal(new Date(FINAL_CUTOFF).toISOString(), '2026-12-09T16:45:00.000Z');
  assert.equal(new Date(DAY1_VIP_START).toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }), '12/8/2026, 9:00:00 AM');
  assert.equal(new Date(FINAL_CUTOFF).toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }), '12/9/2026, 8:45:00 AM');
});

for (const [name, iso, want] of CASES) {
  test(`phase ${name}: ${iso} -> ${want}`, () => {
    const now = T(iso);
    assert.equal(phaseAt(now), want);
    const v = transformHtml(VIP, want, now), c = transformHtml(CONF, want, now);
    assert.match(v, new RegExp(`<html lang="en" data-vip-phase="${want}" data-server-now="${now}">`));
    assert.ok(!/<!--phase:|<!--\/phase-->/.test(v + c), 'no markers left');
    const vt = strip(v), ct = strip(c);
    if (want === 'both') {
      assert.equal(buys(v), 2);
      assert.match(vt, /A live hour with Dan before Day 1/);
      assert.match(vt, /Two live hours with Dan and the workbook/);
      assert.doesNotMatch(vt, /has passed/);
    }
    if (want === 'day2') {
      assert.equal(buys(v), 2, 'Day 2 offer still purchasable');
      assert.doesNotMatch(vt, /before Day 1, at|Both hours|Two live hours|Before Day 1 and Day 2|both days already further|Come to whichever/);
      assert.match(vt, /Day 1's live VIP hour has passed and isn't part of this offer/);
      assert.match(vt, /A live hour with Dan before Day 2/);
      assert.match(vt, /VIP closes Wed, Dec 9 at/);
    }
    if (want === 'closed') {
      assert.equal(buys(v), 0, 'no purchase buttons');
      assert.doesNotMatch(v, /whop\.com|Yes, add/);
      assert.match(vt, /The VIP upgrade has closed/);
      assert.doesNotMatch(vt, /before Day 1, at|Two live hours/);
    }
    if (want !== 'both') {
      assert.doesNotMatch(ct, /Add VIP hours \(Google\)|\(VIP hour 9 AM/);
      assert.match(ct, /Day 2 hour with Dan/);
    } else assert.match(ct, /Add VIP hours \(Google\)/);
    assert.doesNotMatch(vt + ct, /recording|replay/i, 'no recording/replay promise');
    // Workbook: delivered after the session, never as an instant download (Charles, Dec 8)
    if (want !== 'closed') assert.match(vt, /The Designed Backwards workbook, shared after the VIP session/);
    assert.match(ct, /Your VIP workbook will be shared after the VIP session\./);
    assert.doesNotMatch(vt + ct, /download|instant access/i);
    // GA confirmation content untouched in every phase
    assert.match(ct, /Add both days to your calendar/);
  });
}

test('marker blocks are balanced and never nested', () => {
  for (const h of [VIP, CONF]) {
    const opens = (h.match(/<!--phase:/g) || []).length, closes = (h.match(/<!--\/phase-->/g) || []).length;
    assert.equal(opens, closes);
    assert.ok(!/<!--phase:[^>]*-->(?:(?!<!--\/phase-->)[\s\S])*<!--phase:/.test(h), 'nested block');
  }
});

test('production ignores ?vip_now; previews honour it', () => {
  const r = new Request('https://event.orderofkings.org/vip?vip_now=2026-12-01T00:00:00Z');
  assert.equal(isTestableContext({ deploy: { context: 'production' } }, new URL(r.url)), false);
  assert.equal(isTestableContext({ deploy: { context: 'deploy-preview' } }, new URL(r.url)), false, 'real domain never');
  const before = Date.now(); const n = nowFor(r, { deploy: { context: 'production' } });
  assert.ok(n >= before && n <= Date.now());
  const p = new Request('https://deploy-preview-57--ook-event.netlify.app/vip?vip_now=2026-12-09T16:45:00Z');
  assert.equal(nowFor(p, { deploy: { context: 'deploy-preview' } }), T('2026-12-09T16:45:00Z'));
  assert.notEqual(nowFor(p, { deploy: { context: 'production' } }), T('2026-12-09T16:45:00Z'));
});

const ctxFor = (html, context = 'deploy-preview') => ({ deploy: { context }, next: async () => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': '1', etag: 'x' } }) });

test('handler: HTML is rewritten, uncached, tagged', async () => {
  const res = await edge(new Request('https://x.netlify.app/vip?vip_now=2026-12-08T17:00:00Z'), ctxFor(VIP));
  assert.equal(res.headers.get('x-vip-phase'), 'day2');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('etag'), null);
  assert.match(await res.text(), /data-vip-phase="day2"/);
});

test('handler: VIP .ics -> Day 2-only file from boundary 1', async () => {
  const before = await edge(new Request('https://x.netlify.app/designed-backwards-vip.ics?vip_now=2026-12-08T16:59:59.999Z'), ctxFor(''));
  assert.equal(before, undefined, 'original file');
  const at = await edge(new Request('https://x.netlify.app/designed-backwards-vip.ics?vip_now=2026-12-08T17:00:00Z'), ctxFor(''));
  assert.ok(at instanceof URL && at.pathname === '/designed-backwards-vip-day2.ics');
  const ics = read('designed-backwards-vip-day2.ics');
  assert.doesNotMatch(ics, /DTSTART:20261208T/, 'no Dec 8 events');
  assert.deepEqual(ics.match(/DTSTART:\d{8}T\d{6}Z/g), ['DTSTART:20261209T170000Z', 'DTSTART:20261209T180000Z'], 'Day 2 VIP hour + Day 2 main session only');
  assert.match(ics, /\r\n/);
});

test('handler: non-HTML passes through', async () => {
  const res = await edge(new Request('https://x.netlify.app/vip'), { deploy: {}, next: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }) });
  assert.equal(await res.text(), '{}');
});

test('edge paths cover the VIP pages and calendar only', () => {
  assert.deepEqual(config.path.sort(), ['/confirmed', '/confirmed.html', '/designed-backwards-vip.ics', '/vip', '/vip.html']);
});
