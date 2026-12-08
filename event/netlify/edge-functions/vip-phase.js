// VIP lifecycle phase gate (Designed Backwards, Dec 2026). Runs on Netlify's edge using SERVER time (UTC).
//
//   'both'   before Tue 2026-12-08 09:00 PT (17:00Z): $47 = Day 1 + Day 2 live VIP hours + workbook (unchanged offer)
//   'day2'   from 17:00Z Dec 8 until Wed 2026-12-09 08:45 PT (16:45Z): $47 = Day 2 live VIP hour + workbook only
//   'closed' from 16:45Z Dec 9: no VIP purchase on the site (Whop-side enforcement is separate)
//
// Pages mark phase-specific blocks with  <!--phase:day2 closed--> ... <!--/phase-->  (no nesting).
// This function deletes the blocks that don't match the current phase before the HTML leaves the server, and stamps
// <html data-vip-phase="…" data-server-now="…"> so the page script can re-check boundaries against server time.
// /designed-backwards-vip.ics is rewritten to the Day 2-only file from the 'day2' phase on.
//
// Testing: ?vip_now=<ISO time> overrides the clock, but ONLY on deploy previews / branch deploys, never on production.

export const DAY1_VIP_START = Date.parse('2026-12-08T17:00:00Z'); // Tue Dec 8, 09:00 America/Los_Angeles
export const FINAL_CUTOFF = Date.parse('2026-12-09T16:45:00Z');   // Wed Dec 9, 08:45 America/Los_Angeles

export function phaseAt(ms) {
  if (!Number.isFinite(ms)) return 'both';
  if (ms < DAY1_VIP_START) return 'both';
  if (ms < FINAL_CUTOFF) return 'day2';
  return 'closed';
}

const BLOCK = /<!--phase:([a-z0-9 ]+)-->([\s\S]*?)<!--\/phase-->/g;

export function transformHtml(html, phase, nowMs) {
  let out = html.replace(BLOCK, (_, list, inner) => (list.trim().split(/\s+/).includes(phase) ? inner : ''));
  out = out.replace(/<html\b([^>]*)>/i, (m, attrs) => {
    const clean = attrs.replace(/\s+data-(vip-phase|server-now)="[^"]*"/g, '');
    return `<html${clean} data-vip-phase="${phase}" data-server-now="${nowMs}">`;
  });
  return out;
}

export function isTestableContext(context, url) {
  const ctx = context && context.deploy && context.deploy.context;
  if (ctx === 'production') return false;
  return !/(^|\.)orderofkings\.org$/i.test(url.hostname);
}

export function nowFor(request, context) {
  const url = new URL(request.url);
  const o = url.searchParams.get('vip_now');
  if (o && isTestableContext(context, url)) {
    const t = Date.parse(o);
    if (Number.isFinite(t)) return t;
  }
  return Date.now();
}

export default async (request, context) => {
  const url = new URL(request.url);
  const now = nowFor(request, context);
  const phase = phaseAt(now);

  if (url.pathname === '/designed-backwards-vip.ics') {
    // 'both': serve the original file. Later phases: rewrite to the Day 2-only calendar (no elapsed VIP hour).
    return phase === 'both' ? undefined : new URL('/designed-backwards-vip-day2.ics', url);
  }

  const res = await context.next();
  const type = res.headers.get('content-type') || '';
  if (!type.includes('text/html')) return res;
  const html = await res.text();
  const h = new Headers(res.headers);
  h.delete('content-length');
  h.delete('etag');
  h.set('Cache-Control', 'no-store');
  h.set('X-VIP-Phase', phase);
  return new Response(transformHtml(html, phase, now), { status: res.status, headers: h });
};

export const config = { path: ['/vip', '/vip.html', '/confirmed', '/confirmed.html', '/designed-backwards-vip.ics'] };
