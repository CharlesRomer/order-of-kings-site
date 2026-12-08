/* KingsOS routing rule: PREVIEW / DOCUMENTATION ONLY.
 * Not wired to any live form, Typeform, webhook or booking page. Nothing on the live site calls this.
 *
 * Rule status (Dec 8 2026, via Viktor). Charles: "Anybody, whether they are employed or run a business, as long as
 * you're making over $100,000 a year, you can book with us. Anybody making under $100,000 a year, whether business,
 * employed, or personal income, will go to that $7K offer page."
 *   - Employed applicants may book. Business ownership is NOT required. The former "owner AND both" rule is retired.
 *   - How business revenue and personal income combine (mixed answers, e.g. revenue $100K+ but income under $100K)
 *     is NOT settled yet. This mock does not decide it: those cases return 'pending'.
 *   - Settled cases only: both answers $100K+ -> booking; both under $100K -> KingsOS.
 *   - Boundary (a typed amount of exactly $100,000) is also 'pending'. On the form's brackets, "$100k-$250k" and up
 *     count as $100K+ (that is how the form's endings work today).
 *   - Missing or invalid answers never reach booking ('clarify'). The form requires every answer.
 *
 * route({ businessRevenue, personalIncome }) -> { route: 'booking' | 'kingsos' | 'pending' | 'clarify', reason }
 */
(function (root) {
  // VoghYG9q bracket labels (as read by Viktor, Dec 8). true = counts as $100K+.
  // Matched loosely: case, spaces, dash style and "/yr" are ignored.
  var REVENUE = { '$0-$100k': false, '$100k-$250k': true, '$250k-$1m': true, '$1m-$3m': true, '$3m-$10m': true, '$10m-$25m': true, '$25m+': true };
  var INCOME = { 'under $50k': false, '$50k-$100k': false, '$100k-$250k': true, '$250k+': true };
  var REVENUE_LABELS = ['$0-$100k/yr', '$100k-$250k/yr', '$250k-$1M/yr', '$1M-$3M/yr', '$3M-$10M/yr', '$10M-$25M/yr', '$25M+/yr'];
  var INCOME_LABELS = ['Under $50K/yr', '$50K-$100K/yr', '$100K-$250K/yr', '$250K+/yr'];

  function norm(v) { return String(v).toLowerCase().replace(/[‒-―−]/g, '-').replace(/\s*-\s*/g, '-').replace(/\s*\/\s*(yr|year)$/, '').replace(/\s+/g, ' ').trim(); }

  // Returns true ($100K+), false (under), or null (missing / invalid).
  function qualifies(v, table) {
    if (v == null || v === '') return null;
    if (typeof v === 'string' && Object.prototype.hasOwnProperty.call(table, norm(v))) return table[norm(v)];
    var n = v;
    if (typeof v === 'string') {
      var m = v.trim().toLowerCase().replace(/[$,\s]/g, '').replace(/(usd|\/yr|\/year)$/, '').match(/^(\d+(?:\.\d+)?)([km])?$/);
      if (!m) return null;
      n = parseFloat(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1);
    }
    if (typeof n !== 'number' || !isFinite(n) || n < 0) return null;
    return n === 100000 ? 'edge' : n > 100000;
  }

  function route(input) {
    input = input || {};
    var rev = qualifies(input.businessRevenue, REVENUE), inc = qualifies(input.personalIncome, INCOME);
    if (rev === null || inc === null) {
      // A known under-$100K answer alone can't settle it while the combination rule is open, so missing data -> clarify.
      return { route: 'clarify', reason: (rev === null ? 'Business revenue' : 'Personal income') + ' is missing or invalid.' };
    }
    if (rev === 'edge' || inc === 'edge') return { route: 'pending', reason: 'Exactly $100,000: boundary pending clarification.' };
    if (rev && inc) return { route: 'booking', reason: 'Business revenue and personal income are both $100K+.' };
    if (!rev && !inc) return { route: 'kingsos', reason: 'Business revenue and personal income are both under $100K.' };
    return { route: 'pending', reason: 'Mixed answers (one $100K+, one under): routing rule pending clarification with Charles.' };
  }

  // What VoghYG9q's endings do today (per Viktor): revenue $0-$100k -> review screen; else income under $100K -> review
  // screen; else -> booking. Shown for comparison only; not a decision about mixed cases.
  function liveForm(input) {
    input = input || {};
    var r = input.businessRevenue == null ? '' : norm(input.businessRevenue), i = input.personalIncome == null ? '' : norm(input.personalIncome);
    if (!(r in REVENUE) || !(i in INCOME)) return 'review';
    return REVENUE[r] === true && INCOME[i] === true ? 'booking' : 'review';
  }

  var api = { route: route, liveForm: liveForm, REVENUE_LABELS: REVENUE_LABELS, INCOME_LABELS: INCOME_LABELS };

  api.CASES = [
    { name: 'Revenue $100k-$250k, income $100K-$250K', input: { businessRevenue: '$100k-$250k/yr', personalIncome: '$100K-$250K/yr' }, expect: 'booking' },
    { name: 'Revenue $25M+, income $250K+', input: { businessRevenue: '$25M+/yr', personalIncome: '$250K+/yr' }, expect: 'booking' },
    { name: 'Employed applicant, both $100K+ (ownership not required)', input: { owner: "I'm employed by a company", businessRevenue: '$1M-$3M/yr', personalIncome: '$250K+/yr' }, expect: 'booking' },
    { name: 'Revenue $0-$100k, income Under $50K', input: { businessRevenue: '$0-$100k/yr', personalIncome: 'Under $50K/yr' }, expect: 'kingsos' },
    { name: 'Employed applicant, both under $100K', input: { owner: "I'm employed by a company", businessRevenue: '$0-$100k/yr', personalIncome: '$50K-$100K/yr' }, expect: 'kingsos' },
    { name: 'MIXED: revenue $3M-$10M, income $50K-$100K', input: { businessRevenue: '$3M-$10M/yr', personalIncome: '$50K-$100K/yr' }, expect: 'pending' },
    { name: 'MIXED: revenue $250k-$1M, income Under $50K', input: { businessRevenue: '$250k-$1M/yr', personalIncome: 'Under $50K/yr' }, expect: 'pending' },
    { name: 'MIXED: revenue $0-$100k, income $250K+', input: { businessRevenue: '$0-$100k/yr', personalIncome: '$250K+/yr' }, expect: 'pending' },
    { name: 'Label variants (en dash, spaces, no /yr)', input: { businessRevenue: '$100k \u2013 $250k', personalIncome: '$100K\u2013$250K /yr' }, expect: 'booking' },
    { name: 'Income missing', input: { businessRevenue: '$1M-$3M/yr' }, expect: 'clarify' },
    { name: 'Revenue missing', input: { personalIncome: '$250K+/yr' }, expect: 'clarify' },
    { name: 'Both missing', input: {}, expect: 'clarify' },
    { name: 'Unknown label', input: { businessRevenue: 'lots', personalIncome: '$250K+/yr' }, expect: 'clarify' },
    { name: 'Typed: $150,000 and 120k', input: { businessRevenue: '$150,000', personalIncome: '120k' }, expect: 'booking' },
    { name: 'BOUNDARY: typed exactly $100,000', input: { businessRevenue: 100000, personalIncome: 150000 }, expect: 'pending' },
    { name: 'Typed: negative / NaN', input: { businessRevenue: -5, personalIncome: NaN }, expect: 'clarify' }
  ];

  // live: what the form does today, for cases that use the form's own bracket labels
  api.runCases = function () {
    return api.CASES.map(function (c) {
      var r = route(c.input), i = c.input;
      var labels = typeof i.businessRevenue === 'string' && typeof i.personalIncome === 'string' && /\$/.test(i.businessRevenue) && !/^Typed/.test(c.name) && i.businessRevenue !== 'lots';
      return { name: c.name, expect: c.expect, got: r.route, reason: r.reason, pass: r.route === c.expect, live: labels ? liveForm(i) : null };
    });
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KingsOSRoute = api;
})(this);
