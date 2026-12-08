/* KingsOS routing rule: PREVIEW / DOCUMENTATION ONLY.
 * Not wired to any live form, Typeform, webhook or booking page. Nothing on the live site calls this.
 *
 * Rule (Charles, Dec 2026): only a BUSINESS OWNER with BOTH business revenue > $100,000 AND personal income
 * > $100,000 may see Harry's scheduler. Everyone else belongs on the self-paced KingsOS path.
 *   - Exactly $100,000 does NOT qualify (strictly greater than).
 *   - Non-owners go to self-paced, whatever their amounts.
 *   - Missing, ambiguous or invalid answers never unlock the scheduler: the result is "clarify"
 *     (ask again), unless another valid answer already settles it as self-paced.
 *   - Personal income is never inferred from business revenue (or the reverse).
 *
 * route({ owner, businessRevenue, personalIncome }) -> { route: 'harry' | 'self_paced' | 'clarify', reason }
 *   owner:   true/false, 'yes'/'no', or the live application labels ('I own a business' / "I'm employed by a company")
 *   amounts: a number (USD), a numeric string ('120000', '$120,000', '120k', '1.5m'),
 *            or a bracket label from the live application form (see BRACKETS).
 */
(function (root) {
  var LIMIT = 100000;

  // Live application-form bracket labels (seen in PostHog, Dec 2026) mapped to [min, max] in USD, inclusive.
  // A bracket qualifies only when its minimum is > $100K; it fails only when its maximum is <= $100K.
  // A bracket that straddles the line (e.g. "$100k-$250k" includes exactly $100K) is ambiguous -> clarify.
  var BRACKETS = {
    '$0-$100k/yr': [0, 100000],
    '$100k-$250k/yr': [100000, 250000],
    '$250k-$500k/yr': [250000, 500000],
    '$500k – $1m/yr': [500000, 1000000],
    '$1m – $3m/yr': [1000000, 3000000],
    '$3m – $5m/yr': [3000000, 5000000],
    '$5m+/yr': [5000000, Infinity],
    'under $50k/yr': [0, 49999],
    '$50k - $100k/yr': [50000, 100000],
    '$100k – $250k/yr': [100000, 250000],
    '$250k+/yr': [250000, Infinity]
  };

  function parseOwner(v) {
    if (v === true || v === false) return v;
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (s === 'yes' || s === 'true' || s === 'i own a business') return true;
    if (s === 'no' || s === 'false' || s === "i'm employed by a company" || s === 'i’m employed by a company') return false;
    return null;
  }

  // Returns { min, max } (inclusive) or null if missing/invalid.
  function parseAmount(v) {
    if (typeof v === 'number') return isFinite(v) && v >= 0 ? { min: v, max: v } : null;
    if (typeof v !== 'string') return null;
    var s = v.trim().toLowerCase();
    if (!s) return null;
    if (Object.prototype.hasOwnProperty.call(BRACKETS, s)) { var b = BRACKETS[s]; return { min: b[0], max: b[1] }; }
    var m = s.replace(/[$,\s]/g, '').replace(/(usd|\/yr|\/year|peryear)$/, '').match(/^(\d+(?:\.\d+)?)([km])?$/);
    if (!m) return null;
    var n = parseFloat(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1);
    return isFinite(n) ? { min: n, max: n } : null;
  }

  function route(input) {
    input = input || {};
    var owner = parseOwner(input.owner);
    if (owner === null) return { route: 'clarify', reason: 'Business ownership is missing or unclear.' };
    if (owner === false) return { route: 'self_paced', reason: 'Not a business owner (amounts are not considered).' };

    var rev = parseAmount(input.businessRevenue), inc = parseAmount(input.personalIncome);
    // A valid answer at or below the line settles it, even if the other answer is missing.
    if (rev && rev.max <= LIMIT) return { route: 'self_paced', reason: 'Business revenue is $100K or less.' };
    if (inc && inc.max <= LIMIT) return { route: 'self_paced', reason: 'Personal income is $100K or less.' };
    if (!rev) return { route: 'clarify', reason: 'Business revenue is missing or invalid.' };
    if (!inc) return { route: 'clarify', reason: 'Personal income is missing or invalid.' };
    if (rev.min <= LIMIT) return { route: 'clarify', reason: 'Business revenue answer includes $100K, so it can’t show "more than $100K".' };
    if (inc.min <= LIMIT) return { route: 'clarify', reason: 'Personal income answer includes $100K, so it can’t show "more than $100K".' };
    return { route: 'harry', reason: 'Business owner with business revenue and personal income both above $100K.' };
  }

  var api = { route: route, parseAmount: parseAmount, parseOwner: parseOwner, LIMIT: LIMIT, BRACKETS: BRACKETS };

  // Test cases required by the brief (plus edge cases). Used by kingsos-review.html and by Node.
  api.CASES = [
    { name: 'Owner, both above $100K', input: { owner: true, businessRevenue: 150000, personalIncome: 150000 }, expect: 'harry' },
    { name: 'Owner, both $100,001', input: { owner: true, businessRevenue: 100001, personalIncome: 100001 }, expect: 'harry' },
    { name: 'Owner, revenue above, income below', input: { owner: true, businessRevenue: 500000, personalIncome: 50000 }, expect: 'self_paced' },
    { name: 'Owner, income above, revenue below', input: { owner: true, businessRevenue: 50000, personalIncome: 500000 }, expect: 'self_paced' },
    { name: 'Owner, revenue exactly $100K', input: { owner: true, businessRevenue: 100000, personalIncome: 150000 }, expect: 'self_paced' },
    { name: 'Owner, income exactly $100K', input: { owner: true, businessRevenue: 150000, personalIncome: 100000 }, expect: 'self_paced' },
    { name: 'Owner, both exactly $100K', input: { owner: true, businessRevenue: '$100,000', personalIncome: '100k' }, expect: 'self_paced' },
    { name: 'Non-owner, both above $100K', input: { owner: false, businessRevenue: 900000, personalIncome: 400000 }, expect: 'self_paced' },
    { name: 'Non-owner (live label), no amounts', input: { owner: "I'm employed by a company" }, expect: 'self_paced' },
    { name: 'Ownership missing, both above', input: { businessRevenue: 500000, personalIncome: 500000 }, expect: 'clarify' },
    { name: 'Ownership unclear text', input: { owner: 'sort of', businessRevenue: 500000, personalIncome: 500000 }, expect: 'clarify' },
    { name: 'Owner, income missing', input: { owner: true, businessRevenue: 500000 }, expect: 'clarify' },
    { name: 'Owner, revenue missing', input: { owner: true, personalIncome: 500000 }, expect: 'clarify' },
    { name: 'Owner, both missing', input: { owner: true }, expect: 'clarify' },
    { name: 'Owner, income text "abc"', input: { owner: true, businessRevenue: 500000, personalIncome: 'abc' }, expect: 'clarify' },
    { name: 'Owner, negative revenue', input: { owner: true, businessRevenue: -5, personalIncome: 500000 }, expect: 'clarify' },
    { name: 'Owner, NaN / Infinity', input: { owner: true, businessRevenue: NaN, personalIncome: Infinity }, expect: 'clarify' },
    { name: 'Owner, revenue missing, income $60K', input: { owner: true, personalIncome: 60000 }, expect: 'self_paced' },
    { name: 'Live bracket "$100k-$250k/yr" (includes $100K)', input: { owner: 'I own a business', businessRevenue: '$100k-$250k/yr', personalIncome: 300000 }, expect: 'clarify' },
    { name: 'Live brackets both clearly above', input: { owner: 'I own a business', businessRevenue: '$250k-$500k/yr', personalIncome: '$250K+/yr' }, expect: 'harry' },
    { name: 'Live bracket "$0-$100k/yr"', input: { owner: 'I own a business', businessRevenue: '$0-$100k/yr', personalIncome: 500000 }, expect: 'self_paced' },
    { name: 'Owner, "$120k" and "1.2m" strings', input: { owner: 'yes', businessRevenue: '1.2m', personalIncome: '$120k' }, expect: 'harry' }
  ];

  api.runCases = function () {
    return api.CASES.map(function (c) { var r = route(c.input); return { name: c.name, expect: c.expect, got: r.route, reason: r.reason, pass: r.route === c.expect }; });
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KingsOSRoute = api;
})(this);
