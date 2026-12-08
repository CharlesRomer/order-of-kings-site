// =====================================================================
// DESIGNED BACKWARDS — event funnel (event.orderofkings.org)
// Everything you might need to change lives in EVENT_CONFIG below.
// =====================================================================

window.EVENT_CONFIG = {
  name: 'Designed Backwards',

  // Session start times. Always write them with the Pacific offset (-08:00 in December).
  // 10:00 AM Pacific both days. Every visitor sees these converted to their own time zone.
  day1Start: '2026-12-08T10:00:00-08:00',
  day2Start: '2026-12-09T10:00:00-08:00',
  sessionMinutes: 90,
  vipMinutesBefore: 60, // the VIP hour starts this many minutes before each main session

  // $47 VIP checkout (Whop). In Whop, set the plan's after-checkout redirect to:
  // https://event.orderofkings.org/confirmed?vip=1
  vipCheckoutUrl: 'https://whop.com/checkout/plan_5xcBNAqhnkyuj',
  vipPrice: 47,
  // VIP lifecycle (Charles, Dec 8 2026). Must match netlify/edge-functions/vip-phase.js, which gates on server time.
  // Before vipDay2OnlyAt: both live VIP hours + workbook. From then: Day 2 live hour + workbook only. From vipCloseAt: closed.
  vipDay2OnlyAt: '2026-12-08T17:00:00Z', // Tue Dec 8, 9:00 AM PT (Day 1 VIP hour starts)
  vipCloseAt: '2026-12-09T16:45:00Z',    // Wed Dec 9, 8:45 AM PT (final purchase cutoff)

  // Optional Wistia media IDs. Leave blank to show Dan's photo instead of a video.
  regVslWistiaId: 'poaqbg8ztn',      // 5–6 min registration-page VSL
  vipVslWistiaId: 'fn9m5ehp42',      // 4–5 min VIP upsell VSL

  // Scorecard link (Typeform / GHL survey). Leave blank to show "arriving by email".
  scorecardUrl: 'https://form.typeform.com/to/V52bbKdg', // Typeform: "Designed Backwards: Scorecard"

  // Where the Zoom/webinar link will be sent from, shown on the confirmation page.
  supportEmail: 'support@orderofkings.org', // TODO(Charles): confirm

  // Confirmation-page call funnel (link to the Order of Kings application). Off by default.
  showApplySection: false,
  applyUrl: 'https://orderofkings.org/#apply',
};

// ---------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------
(function () {
  const C = window.EVENT_CONFIG;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const track = (name, props) => { try { window.posthog && posthog.capture(name, Object.assign({ event_name: 'designed_backwards' }, props || {})); } catch (e) {} };
  window.ebTrack = track;
  function saveReg(r) {
    const v = JSON.stringify(r);
    try { sessionStorage.setItem('eb_reg', v); } catch (e) {}
    try { localStorage.setItem('eb_reg', v); } catch (e) {}
  }
  const b64url = str => btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  const day1 = new Date(C.day1Start);
  const day2 = new Date(C.day2Start);
  const addMin = (d, m) => new Date(d.getTime() + m * 60000);

  // ── VIP phase, on SERVER time ──
  // The edge function stamps <html data-server-now="ms">; the offset from this device's clock is kept so boundary
  // checks below use server time even if the device clock is wrong. Without the stamp, the device clock is used.
  const vipCut1 = Date.parse(C.vipDay2OnlyAt), vipCut2 = Date.parse(C.vipCloseAt);
  const htmlEl = document.documentElement;
  const serverStamp = Number(htmlEl.dataset.serverNow);
  const clockOffset = Number.isFinite(serverStamp) && serverStamp > 0 ? serverStamp - Date.now() : 0;
  const serverNow = () => Date.now() + clockOffset;
  const vipPhaseAt = t => (t < vipCut1 ? 'both' : t < vipCut2 ? 'day2' : 'closed');
  const pagePhase = htmlEl.dataset.vipPhase || vipPhaseAt(serverNow());
  window.ebVipPhase = { page: pagePhase, now: () => vipPhaseAt(serverNow()), source: htmlEl.dataset.vipPhaseSource || 'server' };
  if (/^(vip|confirmed)$/.test(document.body.dataset.page)) {
    // Reload at the next boundary so the server renders the new phase. Re-checked when the tab wakes up, since
    // background timers can be delayed.
    const recheck = () => {
      if (vipPhaseAt(serverNow()) === pagePhase) return;
      // Preview testing (?vip_now=…): carry the simulated clock forward instead of reloading the same instant.
      const u = new URL(location.href);
      if (u.searchParams.has('vip_now')) { u.searchParams.set('vip_now', new Date(serverNow()).toISOString()); location.replace(u.toString()); }
      else location.reload();
    };
    const next = [vipCut1, vipCut2].find(t => t > serverNow());
    if (next) setTimeout(recheck, Math.min(next - serverNow() + 1500, 2147483000));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck(); });
  }

  // ── Date/time text ──
  const fmt = (d, opts, tz) => d.toLocaleString('en-US', Object.assign({ timeZone: tz }, opts));
  const timeShort = (d, tz) => fmt(d, { hour: 'numeric', minute: '2-digit' }, tz).replace(':00', '');
  const ptEt = (d) => `${timeShort(d, 'America/Los_Angeles')} PT / ${timeShort(d, 'America/New_York')} ET`;
  // Visitor's own time zone (from their device). Every date and time on the page is shown in it,
  // with the Pacific time alongside so it matches emails, texts and what Dan says live.
  const rawTz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  // Devices that report UTC (some in-app browsers / misconfigured phones) get "10 AM PT / 1 PM ET" instead of a UTC time
  const tzUnknown = !rawTz || /^(UTC|GMT|Etc\/)/.test(rawTz) || rawTz === 'Etc';
  const localTz = tzUnknown ? 'America/Los_Angeles' : rawTz;
  const tzAbbr = d => { const a = fmt(d, { timeZoneName: 'short' }, localTz).split(' ').pop(); return /^(GMT|UTC)[+-]/.test(a) ? 'your time' : a; };
  const tzLong = (new Intl.DateTimeFormat('en-US', { timeZone: localTz, timeZoneName: 'long' }).formatToParts(day1).find(x => x.type === 'timeZoneName') || {}).value || localTz;
  const sameAsPacific = timeShort(day1, localTz) === timeShort(day1, 'America/Los_Angeles') && fmt(day1, { day: 'numeric' }, localTz) === fmt(day1, { day: 'numeric' }, 'America/Los_Angeles');
  const smartTime = d => sameAsPacific ? `${timeShort(d, 'America/Los_Angeles')} PT` : `${timeShort(d, localTz)} ${tzAbbr(d)} (${timeShort(d, 'America/Los_Angeles')} PT)`;
  const day = (d, o) => fmt(d, o, localTz);
  const sameMonth = day(day1, { month: 'long' }) === day(day2, { month: 'long' });

  const fills = {
    'day1-date': day(day1, { weekday: 'long', month: 'long', day: 'numeric' }),
    'day2-date': day(day2, { weekday: 'long', month: 'long', day: 'numeric' }),
    'day1-short': day(day1, { weekday: 'short', month: 'short', day: 'numeric' }),
    'day2-short': day(day2, { weekday: 'short', month: 'short', day: 'numeric' }),
    'dates-long': sameMonth ? `${day(day1, { month: 'long', day: 'numeric' })} & ${day(day2, { day: 'numeric' })}` : `${day(day1, { month: 'long', day: 'numeric' })} & ${day(day2, { month: 'long', day: 'numeric' })}`,
    'dates-short': sameMonth ? `${day(day1, { month: 'short', day: 'numeric' })} & ${day(day2, { day: 'numeric' })}` : `${day(day1, { month: 'short', day: 'numeric' })} & ${day(day2, { month: 'short', day: 'numeric' })}`,
    'session-time': tzUnknown ? ptEt(day1) : smartTime(day1),
    'pt-time-short': `${timeShort(day1, 'America/Los_Angeles')} PT`,
    'vip-time': tzUnknown ? ptEt(addMin(day1, -C.vipMinutesBefore)) : smartTime(addMin(day1, -C.vipMinutesBefore)),
    'pt-time': ptEt(day1),
    'local-time': `${timeShort(day1, localTz)} ${tzAbbr(day1)}`,
    'tz-name': sameAsPacific ? 'Pacific Time' : tzLong,
    'vip-price': `$${C.vipPrice}`,
    'vip-cutoff': ptEt(new Date(vipCut2)),
    'support-email': C.supportEmail,
  };
  $$('[data-fill]').forEach(el => { const v = fills[el.dataset.fill]; if (v) el.textContent = v; });
  $$('a[data-support-link]').forEach(a => { a.href = 'mailto:' + C.supportEmail; });

  // ── Countdowns (any number on the page): "14d 03h 44m 12s" ──
  const cds = $$('[data-countdown]');
  if (cds.length) {
    const pad = n => String(n).padStart(2, '0');
    const tick = () => {
      const now = Date.now();
      let target = day1, txt = 'Day 1 starts in';
      if (now >= day1.getTime() && now < day2.getTime()) { target = day2; txt = 'Day 2 starts in'; }
      if (now >= addMin(day2, C.sessionMinutes).getTime()) { cds.forEach(c => c.setAttribute('hidden', '')); return; }
      let s = Math.max(0, Math.floor((target.getTime() - now) / 1000));
      const d = Math.floor(s / 86400); s -= d * 86400;
      const h = Math.floor(s / 3600); s -= h * 3600;
      const m = Math.floor(s / 60); s -= m * 60;
      const out = (d ? `${d}d ` : '') + `${pad(h)}h ${pad(m)}m ${pad(s)}s`;
      cds.forEach(c => { $('[data-cd-label]', c).textContent = txt; $('[data-cd-text]', c).textContent = out; });
    };
    tick(); setInterval(tick, 1000);
  }

  // ── Video slots: show Dan's photo until a Wistia ID is set in EVENT_CONFIG ──
  $$('[data-media]').forEach(card => {
    const id = C[card.dataset.media];
    if (!id) return;
    if (!document.querySelector('script[src="https://fast.wistia.com/player.js"]')) {
      const s = document.createElement('script'); s.src = 'https://fast.wistia.com/player.js'; s.async = true; document.head.appendChild(s);
    }
    const s2 = document.createElement('script'); s2.src = `https://fast.wistia.com/embed/${id}.js`; s2.async = true; s2.type = 'module'; document.head.appendChild(s2);
    const wrap = $('.video-frame, .vsl-video-wrap', card);
    const color = document.body.dataset.page === 'vip' ? ' player-color="b8945a"' : '';
    wrap.innerHTML = `<wistia-player media-id="${id}" aspect="1.7777777777777777"${color}></wistia-player>`;
    if (!document.getElementById('wistia-swatch-' + id)) {
      const st = document.createElement('style'); st.id = 'wistia-swatch-' + id;
      st.textContent = `wistia-player[media-id='${id}']:not(:defined) { background: center / contain no-repeat url('https://fast.wistia.com/embed/medias/${id}/swatch'); display: block; filter: blur(5px); padding-top: 56.25%; }`;
      document.head.appendChild(st);
    }
    wrap.classList.add('has-video');
    card.classList.add('has-video');
    card.removeAttribute('hidden');
    customElements.whenDefined('wistia-player').then(() => {
      const p = $('wistia-player', card); if (!p) return;
      const fired = {};
      p.addEventListener('play', () => { if (!fired.play) { fired.play = 1; track('video_play', { video: card.dataset.media }); } });
      p.addEventListener('ended', () => track('video_ended', { video: card.dataset.media }));
      // Watch-depth milestones (25/50/75/95%)
      const marks = [25, 50, 75, 95], hit = {};
      p.addEventListener('timeupdate', () => {
        const d = p.duration, t = p.currentTime; if (!d) return;
        marks.forEach(m => { if (!hit[m] && t / d * 100 >= m) { hit[m] = 1; track('video_progress', { video: card.dataset.media, percent: m }); } });
      });
    });
  });

  // ── Scroll depth (25/50/75/100%) ──
  (() => {
    const hit = {};
    addEventListener('scroll', () => {
      const max = document.documentElement.scrollHeight - innerHeight; if (max <= 0) return;
      const pct = scrollY / max * 100;
      [25, 50, 75, 100].forEach(m => { if (!hit[m] && pct >= m - 1) { hit[m] = 1; track('scroll_depth', { percent: m, page: document.body.dataset.page }); } });
    }, { passive: true });
  })();

  // ── FAQ (native <details>) ──
  $$('.faq details').forEach(d => d.addEventListener('toggle', () => { if (d.open) track('faq_opened', { question: $('summary', d).textContent.trim() }); }));

  // ── Fade-up on scroll (same behaviour as the main site) ──
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('shown'); io.unobserve(e.target); } }), { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  $$('.fade-up').forEach(el => io.observe(el));

  // ── Nav background on scroll ──
  const nav = $('#nav');
  if (nav && !nav.classList.contains('scrolled')) window.addEventListener('scroll', () => nav.classList.toggle('scrolled', scrollY > 60), { passive: true });

  // ── Mobile sticky CTA: appears once the form has scrolled off the top ──
  const mCta = $('#mCta'), regEl = $('#register');
  if (mCta && regEl) new IntersectionObserver(es => { const e = es[0]; mCta.classList.toggle('show', !e.isIntersecting && e.boundingClientRect.top < 0); }).observe(regEl);

  // ── Revenue question (one tap) ──
  // Mode: 'popup' (default: pop-up after a successful registration), 'first' (on the registration form), 'post' (optional, top of /vip), 'off'. Set before paint in the page <head>
  // (default + cached value + ?rq= QA override); the live value is the PostHog feature flag "revenue_question_mode".
  const RQ_MODES = ['popup', 'first', 'post', 'off'];
  const RQ_BRACKETS = ['not_owner', 'under_100k', '100k_250k', '250k_1m', '1m_5m', '5m_plus', '1m_plus']; // 1m_plus: retired option (rev 3), kept valid for pages still open
  const RQ_QUALIFIED = ['100k_250k', '250k_1m', '1m_5m', '5m_plus', '1m_plus']; // $100K+
  let rqMode = RQ_MODES.includes(window.DB_RQ) ? window.DB_RQ : 'popup'; // popup is also the fallback when PostHog is blocked
  let rqFormTouched = false; // never move the question around under someone who has started the form
  let rqAnswer = '';
  const rqListeners = [];
  const setRqMode = m => {
    rqMode = m;
    document.documentElement.setAttribute('data-rq', m);
    try { window.posthog && posthog.register({ rq_mode: m }); } catch (e) {}
    rqListeners.forEach(fn => { try { fn(m); } catch (e) {} });
  };
  setRqMode(rqMode);
  try {
    window.posthog && posthog.onFeatureFlags && posthog.onFeatureFlags(() => {
      const v = posthog.getFeatureFlag('revenue_question_mode');
      if (!RQ_MODES.includes(v)) return;                 // flag missing/blocked: keep the default
      try { localStorage.setItem('db_rq_mode', v); } catch (e) {}
      if (window.DB_RQ_QA || v === rqMode || rqAnswer || rqFormTouched || window.__ebRegistered) return; // QA override wins; never switch under someone who already answered
      setRqMode(v);
    });
  } catch (e) {}
  // Wires one question box: tap = select (can be changed), aria-pressed shows the choice. Returns the box or null.
  const wireRq = (box, onPick, msToAnswer) => {
    if (!box) return null;
    $$('[data-rq-val]', box).forEach(b => b.addEventListener('click', () => {
      const val = b.dataset.rqVal; if (!RQ_BRACKETS.includes(val)) return;
      const changed = !!rqAnswer && rqAnswer !== val;
      const first = !rqAnswer;
      if (rqAnswer === val) return;
      rqAnswer = val;
      $$('[data-rq-val]', box).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      box.classList.remove('rq-missing');
      const qualified = RQ_QUALIFIED.includes(val);
      track('revenue_selected', Object.assign({ revenue_bracket: val, qualified, changed, placement: box.dataset.rqGroup, ms_since_load: Math.round(performance.now()), hero_variant: window.DB_HERO || null, $set: { revenue_bracket: val, qualified } }, msToAnswer ? { ms_to_answer: msToAnswer() } : {}));
      onPick(val, qualified, first);
    }));
    return box;
  };
  const rqFlash = box => { box.classList.remove('rq-flash'); void box.offsetWidth; box.classList.add('rq-flash'); };

  // ── "Save my seat" buttons scroll to the form and focus it ──
  $$('[data-to-form]').forEach(a => a.addEventListener('click', e => {
    const box = $('#register');
    if (!box) return;
    e.preventDefault();
    track('cta_clicked', { location: a.dataset.toForm });
    if (a.dataset.toForm === 'hero') track('hero_cta_clicked');
    const rqBoxEl = $('#rq');
    if (rqMode === 'first' && !rqAnswer && rqBoxEl) { // answer the question first
      rqBoxEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      rqFlash(rqBoxEl);
      return;
    }
    const nameInput = $('input[name="full_name"]', box);
    // Focus immediately inside the tap: iPhone Safari and the Facebook/Instagram in-app browsers only open the
    // keyboard when focus happens in the same user gesture. Then bring the whole form card into view.
    try { nameInput && nameInput.focus({ preventScroll: true }); } catch (err) { nameInput && nameInput.focus(); }
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }));

  // ── Registration form ──
  const form = $('#register-form');
  if (form) {
    let started = false;

    // Revenue question on the form: the answer goes into hidden inputs; on the first tap the rest of the form opens
    // (mobile) and Full name gets focus inside the same tap so the phone keyboard opens.
    const card = $('#register');
    const rqBox = wireRq($('#rq'), (val, qualified, first) => {
      form.elements.revenue_bracket.value = val;
      form.elements.qualified.value = qualified ? 'true' : 'false';
      const wasPending = card && card.classList.contains('rq-pending');
      if (card) card.classList.remove('rq-pending');
      const e = $('.form-error', form); if (e && /Pick one option/.test(e.textContent)) e.textContent = '';
      const nameEl = $('input[name="full_name"]', form);
      if (first && nameEl && !nameEl.value) {
        try { nameEl.focus({ preventScroll: true }); } catch (err) { nameEl.focus(); }
        if (wasPending || innerWidth <= 960) setTimeout(() => nameEl.scrollIntoView({ behavior: 'smooth', block: 'center' }), 30);
      }
    });
    // If the mode is switched away from 'first' (kill switch), open the form normally
    rqListeners.push(m => { if (m !== 'first' && card) card.classList.remove('rq-pending'); });
    if (rqMode !== 'first' && card) card.classList.remove('rq-pending');

    // Phone: country picker built into the field. Country guessed from the visitor's IP (our own
    // Netlify function), falling back to their device time zone, then the US.
    const phoneEl = $('#f-phone', form);
    const tzCountry = (() => {
      const tz = localTz || '';
      const map = { 'America/Toronto': 'ca', 'America/Vancouver': 'ca', 'America/Edmonton': 'ca', 'America/Winnipeg': 'ca', 'America/Halifax': 'ca', 'America/St_Johns': 'ca', 'America/Regina': 'ca',
        'America/Mexico_City': 'mx', 'America/Sao_Paulo': 'br', 'America/Bogota': 'co', 'America/Lima': 'pe', 'America/Santiago': 'cl', 'America/Argentina/Buenos_Aires': 'ar',
        'Europe/London': 'gb', 'Europe/Dublin': 'ie', 'Europe/Riga': 'lv', 'Europe/Berlin': 'de', 'Europe/Paris': 'fr', 'Europe/Amsterdam': 'nl', 'Europe/Madrid': 'es', 'Europe/Rome': 'it', 'Europe/Zurich': 'ch', 'Europe/Stockholm': 'se', 'Europe/Oslo': 'no', 'Europe/Warsaw': 'pl', 'Europe/Kiev': 'ua', 'Europe/Kyiv': 'ua',
        'Africa/Johannesburg': 'za', 'Africa/Lagos': 'ng', 'Africa/Nairobi': 'ke', 'Africa/Accra': 'gh', 'Africa/Kampala': 'ug', 'Africa/Harare': 'zw', 'Africa/Lusaka': 'zm', 'Africa/Gaborone': 'bw', 'Africa/Windhoek': 'na', 'Africa/Cairo': 'eg',
        'Pacific/Auckland': 'nz', 'Asia/Singapore': 'sg', 'Asia/Manila': 'ph', 'Asia/Kolkata': 'in', 'Asia/Dubai': 'ae', 'Asia/Jerusalem': 'il', 'Asia/Hong_Kong': 'hk', 'Asia/Tokyo': 'jp', 'Asia/Seoul': 'kr' };
      if (map[tz]) return map[tz];
      if (tz.startsWith('Australia/')) return 'au';
      if (tz.startsWith('America/') || tz.startsWith('US/')) return 'us';
      return 'us';
    })();
    const smsBoxEl = $('#f-sms', form);
    if (smsBoxEl) smsBoxEl.addEventListener('change', () => { if (smsBoxEl.checked) { smsBoxEl.closest('label').classList.remove('needs-check'); const e = $('.form-error', form); if (e && /tick the box/.test(e.textContent)) e.textContent = ''; } });
    // Phone widget (flag + dial code). Loaded after this script so the form works even while it downloads.
    let iti = null;
    const initIti = () => {
      if (iti || !phoneEl || !window.intlTelInput) return;
      iti = window.intlTelInput(phoneEl, {
        initialCountryLookup: () => Promise.race([
          fetch('/.netlify/functions/geo', { cache: 'no-store' }).then(r => r.ok ? r.json() : {}).then(j => j.country || tzCountry).catch(() => tzCountry),
          new Promise(res => setTimeout(() => res(tzCountry), 1500)), // never wait longer than 1.5s
        ]),
        countryOrder: ['us', 'ca', 'gb', 'au', 'nz', 'za'],
        separateDialCode: false, // typing "+" must not open the country search (it swallowed numbers typed in +44 / +1 format)
        countrySearch: true,
        formatAsYouType: true,
        strictMode: false, // lenient: never stop people typing their number
      });
    };
    if (phoneEl) {
      const sc = document.createElement('script');
      sc.src = 'https://cdn.jsdelivr.net/npm/intl-tel-input@29.5.12/dist/js/intlTelInputWithUtils.min.js';
      sc.async = true; sc.onload = initIti; document.head.appendChild(sc);
      // Soft, non-blocking hint when the number doesn't look valid for the selected country
      phoneEl.addEventListener('blur', () => {
        const hint = $('.phone-hint', form); if (!hint) return;
        const digits = (phoneEl.value || '').replace(/\D/g, '');
        hint.hidden = !(digits.length >= 7 && iti && !iti.isValidNumber());
      });
    }

    // Real form starts only: a trusted pointer or key press in a field (autofill and scripted focus don't count)
    const markStarted = ev => {
      if (started || !ev.isTrusted) return;
      const f = ev.target && ev.target.closest && ev.target.closest('input, textarea, select');
      if (!f || f.type === 'hidden' || f.name === 'company') return;
      started = true; rqFormTouched = true;
      track('reg_form_started', { ms_since_load: Math.round(performance.now()), trigger: ev.type, field: f.name || f.id || '' });
    };
    form.addEventListener('pointerdown', markStarted, true);
    form.addEventListener('keydown', markStarted, true);
    const submitBtn = $('button[type="submit"]', form);
    if (submitBtn) submitBtn.addEventListener('click', ev => { if (ev.isTrusted) track('reg_submit_clicked'); });
    const formError = (field, reason) => track('reg_form_error', { field, reason });

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = $('button[type="submit"]', form);
      const err = $('.form-error', form);
      err.textContent = '';
      const data = Object.fromEntries(new FormData(form).entries());
      data.full_name = (data.full_name || '').trim().replace(/\s+/g, ' ');
      const nameParts = data.full_name.split(' ');
      data.first_name = nameParts.shift() || '';
      data.last_name = nameParts.join(' ');
      data.email = (data.email || '').trim().toLowerCase();
      data.phone = (data.phone || '').trim();
      // Phone (required, lenient): accept anything with 7+ digits. GHL only gets `phone` when it's a valid
      // international number (E.164); otherwise phone is blank and the raw input goes in phone_raw.
      data.phone_raw = data.phone;
      const phoneDigits = data.phone.replace(/\D/g, '');
      const phoneOk = phoneDigits.length >= 7;
      let e164 = '';
      if (iti) {
        try { if (iti.isValidNumber()) e164 = iti.getNumber(); } catch (e) {}
        data.phone_country = (iti.getSelectedCountry() || {}).iso2 || '';
      } else if (/^\+/.test(data.phone) && phoneDigits.length >= 8 && phoneDigits.length <= 15) {
        e164 = '+' + phoneDigits; // widget not loaded yet but the number was typed in international format
      } else {
        // Widget not loaded yet (slow connection): convert local numbers for the main markets using the country
        // guessed from the device time zone, so GHL still gets a usable international number.
        const d = phoneDigits, cc = tzCountry;
        if ((cc === 'us' || cc === 'ca') && d.length === 10) e164 = '+1' + d;
        else if ((cc === 'us' || cc === 'ca') && d.length === 11 && d[0] === '1') e164 = '+' + d;
        else if (cc === 'gb' && d.length === 11 && d[0] === '0') e164 = '+44' + d.slice(1);
        else if (cc === 'au' && d.length === 10 && d[0] === '0') e164 = '+61' + d.slice(1);
        else if (cc === 'nz' && d.length >= 9 && d.length <= 11 && d[0] === '0') e164 = '+64' + d.slice(1);
        else if (cc === 'za' && d.length === 10 && d[0] === '0') e164 = '+27' + d.slice(1);
        if (e164) data.phone_country = cc;
      }
      data.phone = e164;
      // SMS consent: separate, optional, unchecked by default. Sent as true/false; GHL blocks texts when false.
      const smsBox = $('#f-sms', form);
      const smsYes = !!(smsBox && smsBox.checked);
      data.sms_consent = smsYes ? 'true' : 'false';
      data.sms_consent_at = smsYes ? new Date().toISOString() : '';
      data.sms_consent_text = smsYes ? (smsBox.closest('label').innerText || '').replace(/\s+/g, ' ').trim() : '';
      // Revenue question (mode 'first'): required, but every bracket can register
      data.rq_mode = rqMode;
      if (rqMode === 'first' && rqBox && !RQ_BRACKETS.includes(data.revenue_bracket)) {
        formError('revenue_bracket', 'missing');
        err.textContent = 'Pick one option above so we can save your seat.';
        rqBox.classList.add('rq-missing');
        if (card) card.classList.remove('rq-pending');
        rqBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (!RQ_BRACKETS.includes(data.revenue_bracket)) data.revenue_bracket = '';
      data.qualified = data.revenue_bracket ? (RQ_QUALIFIED.includes(data.revenue_bracket) ? 'true' : 'false') : '';
      const isQualified = data.qualified === 'true';
      if (!data.full_name) formError('full_name', 'missing');
      if (!/^\S+@\S+\.\S+$/.test(data.email)) formError('email', data.email ? 'invalid' : 'missing');
      if (!data.full_name || !/^\S+@\S+\.\S+$/.test(data.email)) {
        err.textContent = 'Please add your full name and a valid email.';
        return;
      }
      if (!phoneOk) {
        formError('phone', phoneDigits.length ? 'too_short' : 'missing');
        err.textContent = phoneDigits.length ? 'That mobile number looks too short. Please check it.' : 'Please add your mobile number.';
        return;
      }
      // No usable number -> we can't text them, whatever the box says
      if (!data.phone) { data.sms_consent = 'false'; data.sms_consent_at = ''; data.sms_consent_text = ''; }

      // Attribution
      const qs = new URLSearchParams(location.search);
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid'].forEach(k => { if (qs.get(k)) data[k] = qs.get(k); });
      data.page = location.href;
      data.hero_variant = window.DB_HERO || '';
      // Diagnostics: was analytics / the Meta pixel blocked (ad blockers), which in-app browser, connection
      data.ph_loaded = !!(window.posthog && window.posthog.__loaded);
      data.pixel_loaded = !!(window.fbq && window.fbq.instance);
      data.in_app = /FBAN|FBAV|FB_IAB|FBIOS/.test(navigator.userAgent) ? 'facebook' : /Instagram/.test(navigator.userAgent) ? 'instagram' : 'none';
      data.timezone = rawTz || localTz;
      data.registered_at = new Date().toISOString();
      try { data.ph_id = window.posthog && posthog.get_distinct_id ? posthog.get_distinct_id() : ''; } catch (e) {}
      // Stable source registration ID: made once per form + email and REUSED if this person submits again from this
      // page (e.g. retry after an error), so the server can recognise the same registration. Saved in Netlify Forms too.
      const uid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '_' + Math.random().toString(36).slice(2));
      if (!form.dataset.regId || form.dataset.regEmail !== data.email) { form.dataset.regId = 'reg_' + uid(); form.dataset.regEmail = data.email; }
      data.registration_id = form.dataset.regId;
      // Meta: one shared event ID for the browser pixel + server (Conversions API) event, so Meta counts it once
      data.meta_event_id = 'reg_' + (window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now() + '_' + Math.random().toString(36).slice(2));
      const ck = n => (document.cookie.match('(?:^|; )' + n + '=([^;]*)') || [])[1] || '';
      data.fbp = ck('_fbp');
      data.fbc = ck('_fbc') || (qs.get('fbclid') ? 'fb.1.' + Date.now() + '.' + qs.get('fbclid') : '');
      try { data.internal = localStorage.getItem('ook_internal') === '1' || qs.get('internal') === '1'; } catch (e) { data.internal = false; }

      btn.disabled = true; btn.classList.add('loading');

      // 1) Netlify Forms: always-on backup copy of every registration
      const nf = new URLSearchParams(Object.assign({ 'form-name': 'registration' }, data)).toString();
      const backup = fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: nf }).catch(() => null);
      // 2) Forward to GoHighLevel (tags, reminders, SMS) through the Netlify function
      const ghl = fetch('/.netlify/functions/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }).catch(() => null);

      const [b, g] = await Promise.all([backup, ghl]);
      // register replies {state}: 'accepted' = GHL's webhook took it (HTTP-level, not proof of enrollment);
      // 'unknown' / 'held' / 'no_webhook' (202) = recorded server-side, not re-sent automatically.
      let regState = '';
      try { regState = g ? ((await g.clone().json()).state || '') : ''; } catch (e) { regState = g && g.status === 200 ? 'accepted' : ''; }
      const savedBackup = !!(b && b.ok), sentToGhl = !!(g && g.status === 200 && regState === 'accepted');
      const recordedServerSide = !!(g && (g.status === 200 || g.status === 202));
      if (!savedBackup && !recordedServerSide) {
        btn.disabled = false; btn.classList.remove('loading');
        err.textContent = "We couldn't save your seat. Please try again, or email " + C.supportEmail + '.';
        track('reg_failed');
        return;
      }

      try {
        // Link this browser's activity to the person (email = the same key as the GHL contact)
        posthog.identify(data.email, {
          email: data.email, name: data.full_name, first_name: data.first_name, last_name: data.last_name,
          phone: data.phone, phone_country: data.phone_country || '', sms_consent: data.sms_consent === 'true',
          timezone: data.timezone, db_registered: true, db_registered_at: data.registered_at, hero_variant: data.hero_variant,
          ...(data.revenue_bracket ? { revenue_bracket: data.revenue_bracket, qualified: isQualified } : {}),
        }, {
          db_first_utm_source: data.utm_source || '', db_first_utm_medium: data.utm_medium || '', db_first_utm_campaign: data.utm_campaign || '',
          db_first_utm_content: data.utm_content || '', db_first_page: data.page,
        });
      } catch (e) {}
      // If GHL didn't take it (after the function's retries), the lead is still in Netlify Forms. Flag it so it can be re-sent.
      if (!sentToGhl) track('ghl_forward_failed', { email: data.email, registration_id: data.registration_id, reg_state: regState || (g ? 'http_' + g.status : 'network') });
      track('event_registered', { registration_id: data.registration_id, reg_state: regState || null, sms_consent: data.sms_consent === 'true', ghl: sentToGhl, utm_source: data.utm_source || null, utm_campaign: data.utm_campaign || null, revenue_bracket: data.revenue_bracket || null, qualified: data.revenue_bracket ? isQualified : null, rq_mode: rqMode });
      try { window.fbq && fbq('track', 'CompleteRegistration', Object.assign({ content_name: 'designed_backwards' }, data.revenue_bracket ? { revenue_bracket: data.revenue_bracket } : {}), { eventID: data.meta_event_id }); } catch (e) {}
      // $100K+ owners: a second, deduplicated signal Meta can optimise for (server copy is sent by the register function)
      if (isQualified) { try { window.fbq && fbq('trackCustom', 'QualifiedRegistration', { content_name: 'designed_backwards', revenue_bracket: data.revenue_bracket }, { eventID: 'q' + data.meta_event_id }); } catch (e) {} }

      const regInfo = { first_name: data.first_name, last_name: data.last_name, email: data.email, phone: data.phone, at: Date.now(), mid: data.meta_event_id, rid: data.registration_id, rb: data.revenue_bracket || '' };
      saveReg(regInfo);
      window.__ebRegistered = true; // lets analytics.js tell a successful exit from an abandoned form
      // 'popup' mode: the registration above is already complete (GHL, CAPI, pixel, PostHog). Now ask the one-tap
      // question; answering or skipping continues to /vip. Closing the tab here loses nothing.
      if (rqMode === 'popup' && !data.revenue_bracket && openRevenuePopup(data, regInfo)) return;
      if (window.fbq) await new Promise(r => setTimeout(r, 350)); // let the pixel request leave before redirecting
      location.href = 'vip#r=' + b64url(JSON.stringify(regInfo));
    });

    function openRevenuePopup(data, regInfo) {
      const modal = $('#rq-modal'); if (!modal) return false;
      const box = $('.rq-popup', modal);
      const shownAt = performance.now();
      let leaving = false;
      const goVip = (delay) => {
        if (leaving) return; leaving = true;
        $$('button', modal).forEach(b => { b.disabled = true; });
        setTimeout(() => { location.href = 'vip#r=' + b64url(JSON.stringify(regInfo)); }, delay);
      };
      wireRq(box, (val, qualified) => {
        if (leaving) return;
        regInfo.rb = val; saveReg(regInfo);
        try { sessionStorage.setItem('revenue_bracket', val); } catch (e) {}
        if (qualified) { try { window.fbq && fbq('trackCustom', 'QualifiedRegistration', { content_name: 'designed_backwards', revenue_bracket: val }, { eventID: 'q' + data.meta_event_id }); } catch (e) {} }
        // Same separate-answer path as 'post' mode: GHL (event: revenue_selected) + server QualifiedRegistration
        const body = JSON.stringify({ event: 'revenue_selected', registration_id: data.registration_id, email: data.email, first_name: data.first_name, last_name: data.last_name, phone: data.phone,
          revenue_bracket: val, qualified, placement: 'popup', meta_event_id: data.meta_event_id, fbp: data.fbp, fbc: data.fbc, internal: data.internal, page: data.page });
        try { fetch('/.netlify/functions/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {}); } catch (e) {}
        goVip(window.fbq ? 450 : 150); // brief pause so the pixel request and the tick can show; well under 1s
      }, () => Math.round(performance.now() - shownAt));
      const skip = $('[data-rq-popup-skip]', modal);
      if (skip) skip.addEventListener('click', () => {
        if (leaving) return;
        try { localStorage.setItem('db_rq_vip_' + (regInfo.mid || regInfo.email), 'skipped'); } catch (e) {}
        track('revenue_skipped', { placement: 'popup', ms_to_answer: Math.round(performance.now() - shownAt) });
        goVip(window.fbq ? 250 : 50);
      });
      modal.hidden = false;
      document.documentElement.classList.add('rq-modal-open');
      // Esc does nothing; keep keyboard focus inside the dialog
      modal.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); return; }
        if (e.key !== 'Tab') return;
        const f = $$('button:not([disabled])', modal); if (!f.length) return;
        const i = f.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      });
      try { document.activeElement && document.activeElement.blur(); } catch (e) {} // close the phone keyboard
      setTimeout(() => { try { $('.rq-opt', modal).focus({ preventScroll: true }); } catch (e) {} }, 50);
      track('revenue_popup_shown', { hero_variant: window.DB_HERO || null });
      return true;
    }
    // The page is ready: process a submit that was tapped before this script finished loading
    window.__ebReady = true;
    if (form.getAttribute('data-pending') === '1') { form.removeAttribute('data-pending'); form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true })); }
  }

  // ── VIP upsell ──
  // Registrant details reach /vip three ways, so one blocked/cleared store doesn't lose them:
  //   1) the URL #fragment (never sent to servers or as a referrer; stripped from the address bar right away)
  //   2) sessionStorage   3) localStorage (expires after 3 days so a shared computer doesn't reuse old details)
  const reg = (() => {
    let r = {};
    const m = location.hash.match(/(?:^#|&)r=([A-Za-z0-9_-]+)/);
    if (m) { try { r = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))))); } catch (e) { r = {}; } }
    if (!r.email) { try { r = JSON.parse(sessionStorage.getItem('eb_reg') || '{}'); } catch (e) { r = {}; } }
    if (!r.email) { try { const l = JSON.parse(localStorage.getItem('eb_reg') || '{}'); if (l.at && Date.now() - l.at < 3 * 864e5) r = l; } catch (e) {} }
    const qs = new URLSearchParams(location.search); // legacy links (?name=&email=)
    if (!r.email && qs.get('email')) r = { first_name: qs.get('name') || '', email: qs.get('email') };
    r = { first_name: r.first_name || '', last_name: r.last_name || '', email: (r.email || '').trim().toLowerCase(), phone: r.phone || '', at: r.at || Date.now(), mid: r.mid || '', rid: r.rid || '', rb: r.rb || '' };
    if (r.email) saveReg(r);
    // Clean the address bar: drop the #fragment and any legacy personal query params
    if (m || qs.has('email') || qs.has('name')) {
      ['email', 'name'].forEach(k => qs.delete(k));
      try { history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : '')); } catch (e) {}
    }
    return r;
  })();
  // Keep PostHog tied to the same person on /vip and /confirmed (in case its cookie was cleared between pages)
  if (reg.email && document.body.dataset.page !== 'register') {
    try { posthog.identify(reg.email, { email: reg.email, first_name: reg.first_name, last_name: reg.last_name, phone: reg.phone }); } catch (e) {}
  }
  $$('[data-fill="first-name"]').forEach(el => { if (reg.first_name) el.textContent = reg.first_name; else el.closest('[data-hide-if-no-name]')?.remove(); });

  // Tell GHL the VIP checkout started (so it isn't treated as a second GA registration).
  // fetch keepalive survives the redirect and isn't blocked like sendBeacon (uBlock blocks "ping"/beacon
  // requests by default). sendBeacon is only the fallback for browsers without keepalive. Sent once per page.
  let vipEventSent = false;
  function sendVipCheckoutStarted() {
    if (vipEventSent || !reg.email) return;
    vipEventSent = true;
    const body = JSON.stringify({ event: 'vip_checkout_started', email: reg.email, first_name: reg.first_name, last_name: reg.last_name, phone: reg.phone });
    const url = '/.netlify/functions/register';
    const keepaliveOk = typeof Request !== 'undefined' && 'keepalive' in Request.prototype;
    try {
      if (keepaliveOk) { fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true, credentials: 'same-origin' }).catch(() => {}); return; }
      if (navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) return;
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => {});
    } catch (e) {}
  }
  $$('[data-vip-buy]').forEach(a => {
    a.addEventListener('click', e => {
      e.preventDefault();
      // Phase changed since this page was rendered (or VIP closed): reload so the server shows the current offer.
      if (vipPhaseAt(serverNow()) !== pagePhase || pagePhase === 'closed') { location.reload(); return; }
      track('vip_checkout_clicked', { location: a.dataset.vipBuy, vip_phase: pagePhase, $set: { db_vip_checkout_started: true, db_vip_checkout_started_at: new Date().toISOString() } });
      if (!C.vipCheckoutUrl) { alert('VIP checkout link not set yet (EVENT_CONFIG.vipCheckoutUrl).'); return; }
      sendVipCheckoutStarted();
      const u = new URL(C.vipCheckoutUrl);
      if (reg.email && /whop\.com/.test(u.host)) u.searchParams.set('email', reg.email);
      if (reg.email && /stripe\.com/.test(u.host)) u.searchParams.set('prefilled_email', reg.email);
      let phId = ''; try { phId = (window.posthog && posthog.get_distinct_id && posthog.get_distinct_id()) || ''; } catch (e) {}
      if (phId && /stripe\.com/.test(u.host)) u.searchParams.set('client_reference_id', String(phId).replace(/[^\w-]/g, '').slice(0, 200));
      location.href = u.toString();
    });
  });
  $$('[data-vip-decline]').forEach(a => a.addEventListener('click', () => track('vip_declined')));

  // Revenue question, 'post' mode: optional, at the top of /vip, only for people who weren't asked on the form.
  const rqVip = $('#rq-vip');
  if (rqVip) {
    const doneKey = 'db_rq_vip_' + (reg.mid || reg.email);
    const isDone = () => { try { return !!localStorage.getItem(doneKey); } catch (e) { return false; } };
    const markDone = v => { try { localStorage.setItem(doneKey, v); } catch (e) {} };
    const popupAnswer = (() => { try { return sessionStorage.getItem('revenue_bracket') || ''; } catch (e) { return ''; } })();
    const showVipRq = () => { rqVip.hidden = !(rqMode === 'post' && reg.email && !reg.rb && !popupAnswer && !isDone()); };
    showVipRq(); rqListeners.push(showVipRq);
    wireRq(rqVip, (val, qualified) => {
      markDone(val);
      reg.rb = val; saveReg(reg);
      let internal = false; try { internal = localStorage.getItem('ook_internal') === '1'; } catch (e) {}
      const ck = n => (document.cookie.match('(?:^|; )' + n + '=([^;]*)') || [])[1] || '';
      const body = JSON.stringify({ event: 'revenue_selected', registration_id: reg.rid || undefined, email: reg.email, first_name: reg.first_name, last_name: reg.last_name, phone: reg.phone,
        revenue_bracket: val, qualified, placement: 'vip', meta_event_id: reg.mid, fbp: ck('_fbp'), fbc: ck('_fbc'), internal, page: location.origin + location.pathname });
      fetch('/.netlify/functions/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
      if (qualified && reg.mid) { try { window.fbq && fbq('trackCustom', 'QualifiedRegistration', { content_name: 'designed_backwards', revenue_bracket: val }, { eventID: 'q' + reg.mid }); } catch (e) {} }
      $('.rq-opts', rqVip).hidden = true; $('.rq-note', rqVip).hidden = true; $('.rq-title', rqVip).hidden = true; $('.rq-thanks', rqVip).hidden = false;
      setTimeout(() => { rqVip.hidden = true; }, 1600);
    });
    const skip = $('[data-rq-skip]', rqVip);
    if (skip) skip.addEventListener('click', () => { markDone('skipped'); track('revenue_skipped', { placement: 'vip' }); rqVip.hidden = true; });
  }
  if (document.body.dataset.page === 'vip') track('vip_offer_viewed', { vip_phase: pagePhase });

  // ── Confirmation page ──
  if (document.body.dataset.page === 'confirmed') {
    // VIP view ONLY when this exact URL says so (the Whop redirect adds ?vip=1).
    // Nothing is remembered between visits, so "No thanks" always shows the free confirmation.
    const isVip = new URLSearchParams(location.search).get('vip') === '1';
    try { sessionStorage.removeItem('eb_vip'); } catch (e) {} // clear the flag older versions of this page stored
    if (isVip) document.body.classList.add('is-vip');
    const LAYOUT = 'steps_top_v2'; // the 2 steps at the top (Dec 1, 2026); before: steps below the day cards
    track('confirmation_viewed', { vip: isVip, layout: LAYOUT });
    // step_viewed: first time each step card is at least half on screen. Same observer starts the example-score bars.
    if ('IntersectionObserver' in window) {
      const seenStep = {};
      const sio = new IntersectionObserver(es => es.forEach(e => {
        if (!e.isIntersecting) return;
        const n = e.target.dataset.step;
        if (!seenStep[n]) { seenStep[n] = 1; track('step_viewed', { step: Number(n), layout: LAYOUT, ms_since_load: Math.round(performance.now()) }); }
        e.target.classList.add('in-view');
        sio.unobserve(e.target);
      }), { threshold: 0.5 });
      $$('[data-step]').forEach(el => sio.observe(el));
    } else $$('[data-step]').forEach(el => el.classList.add('in-view'));
    if (isVip) {
      // One Purchase per buyer: ID = Whop receipt/payment ID from the redirect if present, else 'vip_' + email.
      // A localStorage flag stops reloads of /confirmed?vip=1 from counting the sale again (Meta + PostHog).
      const vq = new URLSearchParams(location.search);
      const whopId = vq.get('receipt_id') || vq.get('payment_id') || vq.get('membership_id') || vq.get('checkout_id') || '';
      const vipEventId = whopId ? 'vip_' + whopId : (reg.email ? 'vip_' + reg.email : '');
      let already = false;
      try { already = !!vipEventId && localStorage.getItem('ook_vip_purchase_' + vipEventId) === '1'; } catch (e) {}
      if (!already) {
        try { posthog.capture('vip_purchased', { event_name: 'designed_backwards', value: C.vipPrice, $set: { db_is_vip: true, db_vip_purchased_at: new Date().toISOString() } }); } catch (e) {}
        try { window.fbq && fbq('track', 'Purchase', { value: C.vipPrice, currency: 'USD', content_name: 'designed_backwards_vip' }, vipEventId ? { eventID: vipEventId } : undefined); } catch (e) {}
        try { if (vipEventId) localStorage.setItem('ook_vip_purchase_' + vipEventId, '1'); } catch (e) {}
      }
    }

    // Calendar links
    // Google: ONE link that adds both days (a 2-day daily repeat). VIP buyers get a second link for the VIP hours.
    const f = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const details = 'Live workshop with Dan Romer. Your join link comes by email and text before we go live.\n\nTake the scorecard before Day 1. Bring your wife on Day 2.\n\nhttps://event.orderofkings.org';
    const gcal = (title, start, mins) => 'https://calendar.google.com/calendar/render?' + new URLSearchParams({
      action: 'TEMPLATE', text: title, dates: `${f(start)}/${f(addMin(start, mins))}`, details, recur: 'RRULE:FREQ=DAILY;COUNT=2',
    }).toString();
    const g = $('[data-gcal="both"]');
    if (g) { g.href = gcal('Designed Backwards (live with Dan Romer)', day1, C.sessionMinutes); g.addEventListener('click', () => track('calendar_added', { kind: 'google', vip: false })); }
    const gv = $('[data-gcal="vip"]');
    // From the 'day2' phase on, the VIP link adds only the Day 2 hour (no elapsed Day 1 hour).
    const gcalOnce = (title, start, mins) => 'https://calendar.google.com/calendar/render?' + new URLSearchParams({
      action: 'TEMPLATE', text: title, dates: `${f(start)}/${f(addMin(start, mins))}`, details: 'Live VIP hour with Dan Romer before Day 2. Your join link comes by email and text before we go live.\n\nhttps://event.orderofkings.org',
    }).toString();
    if (gv) { gv.href = pagePhase === 'both' ? gcal('Designed Backwards: VIP hour with Dan', addMin(day1, -C.vipMinutesBefore), C.vipMinutesBefore) : gcalOnce('Designed Backwards: VIP hour with Dan (Day 2)', addMin(day2, -C.vipMinutesBefore), C.vipMinutesBefore); gv.addEventListener('click', () => track('calendar_added', { kind: 'google', vip: true })); }
    // Apple / Outlook: hosted .ics files (served as text/calendar). VIP file also has the two VIP hours.
    const ics = $('[data-ics]');
    if (ics) {
      ics.href = isVip ? 'designed-backwards-vip.ics' : 'designed-backwards.ics';
      ics.addEventListener('click', () => track('calendar_added', { kind: 'ics', vip: isVip }));
    }

    const sc = $('[data-scorecard]');
    if (sc) {
      if (C.scorecardUrl) {
        // Pass who they are into the Typeform's hidden fields so answers line up with their registration
        // Built again at click time: on page load PostHog is usually still loading, so its ID (ph_id) was often missing.
        const buildSc = () => {
          let phId = ''; try { phId = (window.posthog && posthog.__loaded && posthog.get_distinct_id && posthog.get_distinct_id()) || ''; } catch (e) {}
          const hidden = new URLSearchParams();
          if (reg.email) hidden.set('email', reg.email);
          if (reg.first_name) hidden.set('first_name', reg.first_name);
          if (phId) hidden.set('ph_id', phId);
          sc.href = C.scorecardUrl + (hidden.toString() ? '#' + hidden.toString() : '');
        };
        buildSc();
        sc.addEventListener('click', () => { buildSc(); track('scorecard_clicked', { layout: LAYOUT }); });
      }
      else { const n = Object.assign(document.createElement('p'), { textContent: 'Your scorecard link is on its way to your inbox.' }); n.style.cssText = 'font-size:14px;color:var(--white-60);margin-top:12px'; sc.replaceWith(n); }
    }

    if (C.showApplySection) $('[data-apply-section]')?.removeAttribute('hidden');
    $$('[data-apply-link]').forEach(a => { a.href = C.applyUrl; a.addEventListener('click', () => track('apply_clicked_from_event')); });
  }
})();
