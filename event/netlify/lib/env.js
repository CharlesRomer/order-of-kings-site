// Shared environment gate for the registration functions (REVIEW BRANCH).
// ---- Environment gate (fail closed) ----
// Production = Netlify CONTEXT 'production' (or unset) AND the request is for the real event host. Anything else
// (deploy previews, branch deploys, netlify.app URLs, local) NEVER uses the live GHL webhook or the live ledger:
// it sends only to GHL_EVENT_WEBHOOK_URL_NONPROD (a separate, non-customer webhook) and uses its own Blobs store.
// If that isn't configured, or equals the live URL, nothing is sent (503 blocked_nonproduction).
const PROD_HOSTS = ['event.orderofkings.org'];
function target(event) {
  const h = (event && event.headers) || {};
  const host = String(h['x-forwarded-host'] || h.host || h.Host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  const ctx = process.env.CONTEXT;
  const production = (!ctx || ctx === 'production') && PROD_HOSTS.includes(host);
  const live = process.env.GHL_EVENT_WEBHOOK_URL || '';
  if (production) return { production: true, host, webhookUrl: live, storeName: 'db-registrations', blocked: false };
  const np = process.env.GHL_EVENT_WEBHOOK_URL_NONPROD || '';
  const blocked = !np || (live && np === live);
  return { production: false, host, webhookUrl: blocked ? '' : np, storeName: 'db-registrations-nonprod', blocked, why: !np ? 'no_nonprod_webhook' : 'nonprod_webhook_equals_live' };
}
module.exports = { target, PROD_HOSTS };
