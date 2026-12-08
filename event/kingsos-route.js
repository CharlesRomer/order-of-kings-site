/* KingsOS routing rule: DOCUMENTATION + TEST MOCK. Nothing on the site calls this; the live routing lives in
 * Dylan's Typeform VoghYG9q. This file mirrors that routing so it can be reviewed and tested.
 *
 * Rule (Charles, Dec 8 2026, via Viktor): one number per applicant.
 *   - Business owners are asked business revenue only:  $0-$100k -> KingsOS; $100k-$250k and up -> booking.
 *   - Employees are asked personal income only:        Under $50K or $50K-$100K -> KingsOS; $100K-$250K and up -> booking.
 *   - Ownership is not a requirement; employees can book.
 *   - KingsOS destination: https://event.orderofkings.org/kingsos (exact path, per Charles).
 *   - Typed exactly $100,000 (not possible on the form's brackets): 'pending'. Charles said "over" books and "under" goes
 *     to KingsOS; exactly $100K isn't covered by either.
 *   - Missing applicant type, missing or invalid answer: never booking ('clarify').
 *
 * route({ applicantType, businessRevenue, personalIncome }) -> { route: 'booking'|'kingsos'|'pending'|'clarify', reason }
 * applicantType: the form's owner/employed answer (or 'owner' / 'employee').
 */
(function (root) {
  var REVENUE = { '$0-$100k': false, '$100k-$250k': true, '$250k-$1m': true, '$1m-$3m': true, '$3m-$10m': true, '$10m-$25m': true, '$25m+': true };
  var INCOME = { 'under $50k': false, '$50k-$100k': false, '$100k-$250k': true, '$250k+': true };
  var REVENUE_LABELS = ['$0-$100k/yr', '$100k-$250k/yr', '$250k-$1M/yr', '$1M-$3M/yr', '$3M-$10M/yr', '$10M-$25M/yr', '$25M+/yr'];
  var INCOME_LABELS = ['Under $50K/yr', '$50K-$100K/yr', '$100K-$250K/yr', '$250K+/yr'];
  var KINGSOS_URL = 'https://event.orderofkings.org/kingsos';

  function norm(v) { return String(v).toLowerCase().replace(/[‒-―−]/g, '-').replace(/\s*-\s*/g, '-').replace(/\s*\/\s*(yr|year)$/, '').replace(/\s+/g, ' ').trim(); }

  // 'owner' | 'employee' | null
  function typeOf(v) {
    if (v == null || v === '') return null;
    var s = String(v).toLowerCase();
    if (/employ/.test(s)) return 'employee';
    if (/own|founder|business|self/.test(s)) return 'owner';
    return null;
  }

  // true ($100K+), false (under), 'edge' (typed exactly 100000), null (missing / invalid)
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
    var t = typeOf(input.applicantType);
    if (!t) return { route: 'clarify', reason: 'Owner or employed answer is missing or not recognised.' };
    var owner = t === 'owner', what = owner ? 'Business revenue' : 'Personal income';
    var q = qualifies(owner ? input.businessRevenue : input.personalIncome, owner ? REVENUE : INCOME);
    if (q === null) return { route: 'clarify', reason: what + ' is missing or invalid.' };
    if (q === 'edge') return { route: 'pending', reason: 'Exactly $100,000 typed: not covered by "over" or "under" (cannot happen on the form brackets).' };
    if (q) return { route: 'booking', reason: (owner ? 'Owner' : 'Employee') + ': ' + what.toLowerCase() + ' is $100K+.' };
    return { route: 'kingsos', reason: (owner ? 'Owner' : 'Employee') + ': ' + what.toLowerCase() + ' is under $100K -> ' + KINGSOS_URL };
  }

  var api = { route: route, typeOf: typeOf, KINGSOS_URL: KINGSOS_URL, REVENUE_LABELS: REVENUE_LABELS, INCOME_LABELS: INCOME_LABELS };

  var OWN = 'I own a business', EMP = "I'm employed by a company";
  api.CASES = [
    // Owners: revenue only
    { name: 'Owner, revenue $0-$100k', input: { applicantType: OWN, businessRevenue: '$0-$100k/yr' }, expect: 'kingsos' },
    { name: 'Owner, revenue $100k-$250k', input: { applicantType: OWN, businessRevenue: '$100k-$250k/yr' }, expect: 'booking' },
    { name: 'Owner, revenue $25M+', input: { applicantType: OWN, businessRevenue: '$25M+/yr' }, expect: 'booking' },
    { name: 'Owner, revenue $0-$100k, a stray income answer is ignored', input: { applicantType: OWN, businessRevenue: '$0-$100k/yr', personalIncome: '$250K+/yr' }, expect: 'kingsos' },
    { name: 'Owner, revenue $1M-$3M, a stray income answer is ignored', input: { applicantType: OWN, businessRevenue: '$1M-$3M/yr', personalIncome: 'Under $50K/yr' }, expect: 'booking' },
    // Employees: income only
    { name: 'Employee, income Under $50K', input: { applicantType: EMP, personalIncome: 'Under $50K/yr' }, expect: 'kingsos' },
    { name: 'Employee, income $50K-$100K', input: { applicantType: EMP, personalIncome: '$50K-$100K/yr' }, expect: 'kingsos' },
    { name: 'Employee, income $100K-$250K (employees can book)', input: { applicantType: EMP, personalIncome: '$100K-$250K/yr' }, expect: 'booking' },
    { name: 'Employee, income $250K+', input: { applicantType: EMP, personalIncome: '$250K+/yr' }, expect: 'booking' },
    { name: 'Employee, income $50K-$100K, a stray revenue answer is ignored', input: { applicantType: EMP, personalIncome: '$50K-$100K/yr', businessRevenue: '$25M+/yr' }, expect: 'kingsos' },
    // Labels and typed amounts
    { name: 'Label variants (en dash, spaces, no /yr)', input: { applicantType: 'owner', businessRevenue: '$100k – $250k' }, expect: 'booking' },
    { name: 'Typed: owner $150,000', input: { applicantType: 'owner', businessRevenue: '$150,000' }, expect: 'booking' },
    { name: 'Typed: employee 80k', input: { applicantType: 'employee', personalIncome: '80k' }, expect: 'kingsos' },
    { name: 'Typed: exactly $100,000', input: { applicantType: 'owner', businessRevenue: 100000 }, expect: 'pending' },
    // Never booking on bad data
    { name: 'Owner, revenue missing', input: { applicantType: OWN }, expect: 'clarify' },
    { name: 'Employee, income missing (revenue given)', input: { applicantType: EMP, businessRevenue: '$25M+/yr' }, expect: 'clarify' },
    { name: 'Applicant type missing', input: { businessRevenue: '$25M+/yr', personalIncome: '$250K+/yr' }, expect: 'clarify' },
    { name: 'Unknown label', input: { applicantType: OWN, businessRevenue: 'lots' }, expect: 'clarify' },
    { name: 'Typed: negative / NaN', input: { applicantType: EMP, personalIncome: NaN }, expect: 'clarify' }
  ];

  api.runCases = function () {
    return api.CASES.map(function (c) {
      var r = route(c.input);
      return { name: c.name, expect: c.expect, got: r.route, reason: r.reason, pass: r.route === c.expect };
    });
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KingsOSRoute = api;
})(this);
