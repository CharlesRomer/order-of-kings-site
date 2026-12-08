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
 *            or a bracket label from application form VoghYG9q (see BRACKETS).
 */
(function (root) {
  var LIMIT = 100000;

  // Bracket labels from Dylan's application form, Typeform VoghYG9q "The Orders Of Kings (WE)" (created Dec 7, 2026;
  // labels as read by Viktor). Mapped to [min, max] in USD, inclusive. Labels are matched loosely (case, spaces,
  // dash style and "/yr" ignored). A bracket qualifies only when its minimum is > $100K; it fails only when its
  // maximum is <= $100K. "$100k-$250k" includes exactly $100K, so on its own it can't prove "more than $100K" -> clarify.
  var BRACKETS = {
    // Business revenue (/yr)
    '$0-$100k': [0, 100000],
    '$100k-$250k': [100000, 250000],
    '$250k-$1m': [250000, 1000000],
    '$1m-$3m': [1000000, 3000000],
    '$3m-$10m': [3000000, 10000000],
    '$10m-$25m': [10000000, 25000000],
    '$25m+': [25000000, Infinity],
    // Personal income (/yr)
    'under $50k': [0, 49999],
    '$50k-$100k': [50000, 100000],
    '$250k+': [250000, Infinity]
    // '$100k-$250k' (income) shares the revenue entry above
  };
  var REVENUE_LABELS = ['$0-$100k/yr', '$100k-$250k/yr', '$250k-$1M/yr', '$1M-$3M/yr', '$3M-$10M/yr', '$10M-$25M/yr', '$25M+/yr'];
  var INCOME_LABELS = ['Under $50K/yr', '$50K-$100K/yr', '$100K-$250K/yr', '$250K+/yr'];
  function normLabel(v) { return String(v).toLowerCase().replace(/[\u2012-\u2015\u2212]/g, '-').replace(/\s*-\s*/g, '-').replace(/\s*\/\s*(yr|year)$/, '').replace(/\s+/g, ' ').trim(); }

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
    var nl = normLabel(s);
    if (Object.prototype.hasOwnProperty.call(BRACKETS, nl)) { var b = BRACKETS[nl]; return { min: b[0], max: b[1] }; }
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

  // What VoghYG9q does TODAY (per Viktor, Dec 8): ownership is not checked.
  //   revenue "$0-$100k" -> review screen; else income "Under $50K" or "$50K-$100K" -> review screen; else -> booking.
  //   Missing answers can't happen there (every question is required), but we treat them as "review" here.
  function liveForm(input) {
    input = input || {};
    var rev = input.businessRevenue == null ? '' : normLabel(input.businessRevenue);
    var inc = input.personalIncome == null ? '' : normLabel(input.personalIncome);
    if (!BRACKETS[rev] || !BRACKETS[inc]) return 'review';
    if (rev === '$0-$100k') return 'review';
    if (inc === 'under $50k' || inc === '$50k-$100k') return 'review';
    return 'booking';
  }

  var api = { route: route, liveForm: liveForm, REVENUE_LABELS: REVENUE_LABELS, INCOME_LABELS: INCOME_LABELS, parseAmount: parseAmount, parseOwner: parseOwner, LIMIT: LIMIT, BRACKETS: BRACKETS };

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
    { name: 'Form: owner, $250k-$1M revenue, $250K+ income', input: { owner: 'I own a business', businessRevenue: '$250k-$1M/yr', personalIncome: '$250K+/yr' }, expect: 'harry', live: 'booking' },
    { name: 'Form: owner, $25M+ revenue, $250K+ income (extra spacing)', input: { owner: 'I own a business', businessRevenue: '$25M+ /yr', personalIncome: '$250K+/yr' }, expect: 'harry', live: 'booking' },
    { name: 'Form: EMPLOYEE, $1M-$3M revenue, $250K+ income', input: { owner: "I'm employed by a company", businessRevenue: '$1M-$3M/yr', personalIncome: '$250K+/yr' }, expect: 'self_paced', live: 'booking' },
    { name: 'Form: owner, $0-$100k revenue, $250K+ income', input: { owner: 'I own a business', businessRevenue: '$0-$100k/yr', personalIncome: '$250K+/yr' }, expect: 'self_paced', live: 'review' },
    { name: 'Form: owner, $3M-$10M revenue, $50K-$100K income', input: { owner: 'I own a business', businessRevenue: '$3M-$10M/yr', personalIncome: '$50K-$100K/yr' }, expect: 'self_paced', live: 'review' },
    { name: 'Form: owner, $250k-$1M revenue, Under $50K income', input: { owner: 'I own a business', businessRevenue: '$250k-$1M/yr', personalIncome: 'Under $50K/yr' }, expect: 'self_paced', live: 'review' },
    { name: 'Form: owner, $100k-$250k revenue (includes $100K), $250K+ income', input: { owner: 'I own a business', businessRevenue: '$100k\u2013$250k/yr', personalIncome: '$250K+/yr' }, expect: 'clarify', live: 'booking' },
    { name: 'Form: owner, $250k-$1M revenue, $100K-$250K income (includes $100K)', input: { owner: 'I own a business', businessRevenue: '$250k-$1M/yr', personalIncome: '$100K-$250K/yr' }, expect: 'clarify', live: 'booking' },
    { name: 'Owner, "$120k" and "1.2m" strings', input: { owner: 'yes', businessRevenue: '1.2m', personalIncome: '$120k' }, expect: 'harry' }
  ];

  api.runCases = function () {
    return api.CASES.map(function (c) { var r = route(c.input); return { name: c.name, expect: c.expect, got: r.route, reason: r.reason, pass: r.route === c.expect, live: c.live ? liveForm(c.input) : null, liveExpect: c.live || null }; });
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KingsOSRoute = api;
})(this);
