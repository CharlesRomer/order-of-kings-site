// =====================================================================
// Designed Backwards: deep behaviour analytics (PostHog)
// Separate from event.js on purpose: nothing here can affect registration. Every block is wrapped so an
// error in tracking never breaks the page. No form VALUES are ever sent (only field names, lengths, timings).
// All events carry event_name=designed_backwards (via window.ebTrack) and hero_variant (super property).
// =====================================================================
(function () {
  'use strict';
  const safe = fn => { try { fn(); } catch (e) { /* tracking must never break the page */ } };
  const T = (name, props) => safe(() => window.ebTrack && window.ebTrack(name, props || {}));
  const ph = () => window.posthog;
  const page = (document.body && document.body.dataset.page) || location.pathname;
  const now = () => Math.round(performance.now());
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  // ── 1) Visitor context as super properties (on every event from here on) ──────────────────────
  safe(() => {
    const ua = navigator.userAgent;
    const inApp = /FBAN|FBAV|FB_IAB|FBIOS/.test(ua) ? 'facebook' : /Instagram/.test(ua) ? 'instagram'
      : /LinkedInApp/.test(ua) ? 'linkedin' : /TikTok|musical_ly/i.test(ua) ? 'tiktok' : /; wv\)/.test(ua) ? 'android_webview' : 'none';
    const c = navigator.connection || {};
    ph() && ph().register({
      in_app_browser: inApp,
      net_effective_type: c.effectiveType || 'unknown',
      net_downlink_mbps: typeof c.downlink === 'number' ? c.downlink : null,
      net_rtt_ms: typeof c.rtt === 'number' ? c.rtt : null,
      net_save_data: !!c.saveData,
      viewport_w: window.innerWidth, viewport_h: window.innerHeight,
      device_pixel_ratio: window.devicePixelRatio || 1,
      orientation: (screen.orientation && screen.orientation.type) || (window.innerWidth > window.innerHeight ? 'landscape' : 'portrait'),
      prefers_reduced_motion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      device_language: navigator.language || '',
      device_timezone: (Intl.DateTimeFormat().resolvedOptions().timeZone) || '',
      touch_device: (navigator.maxTouchPoints || 0) > 0,
      cookies_enabled: navigator.cookieEnabled,
    });
  });

  // ── 2) Engaged (active, visible) time + exit summary ────────────────────────────────────────────
  const S = { active: 0, lastTick: performance.now(), lastInput: performance.now(), maxScroll: 0, furthestSection: '', sectionsSeen: [], submitAttempts: 0, errorsSeen: 0, video: {} };
  const ACTIVE_WINDOW = 15000; // counts as engaged if they interacted in the last 15s and the tab is visible
  const markInput = () => { S.lastInput = performance.now(); };
  ['pointerdown', 'keydown', 'scroll', 'touchstart', 'wheel'].forEach(ev => addEventListener(ev, markInput, { passive: true, capture: true }));
  const milestones = [5, 10, 30, 60, 120, 300, 600]; const hitM = {};
  setInterval(() => safe(() => {
    const t = performance.now();
    if (document.visibilityState === 'visible' && t - S.lastInput < ACTIVE_WINDOW) S.active += (t - S.lastTick) / 1000;
    S.lastTick = t;
    milestones.forEach(m => { if (!hitM[m] && S.active >= m) { hitM[m] = 1; T('engaged_time', { seconds: m, page }); } });
  }), 1000);
  addEventListener('scroll', () => safe(() => {
    const max = document.documentElement.scrollHeight - innerHeight;
    if (max > 0) S.maxScroll = Math.max(S.maxScroll, Math.round(scrollY / max * 100));
  }), { passive: true });

  // ── 3) Which sections people actually see (and how deep they get) ───────────────────────────────
  safe(() => {
    const blocks = $$('header.hero, section, footer');
    const nameOf = (el, i) => {
      const l = el.querySelector('.label, .h2, h2, h1');
      const txt = l ? l.textContent.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
      return (el.id || el.className.split(' ')[0] || el.tagName.toLowerCase()) + (txt ? ': ' + txt : '') + ' #' + i;
    };
    const seen = new Set();
    const io = new IntersectionObserver(entries => entries.forEach(e => safe(() => {
      if (!e.isIntersecting || seen.has(e.target)) return;
      seen.add(e.target);
      const i = blocks.indexOf(e.target), name = nameOf(e.target, i);
      S.sectionsSeen.push(i); S.furthestSection = name;
      T('section_viewed', { section: name, section_index: i, sections_total: blocks.length, ms_since_load: now(), page });
    })), { threshold: 0.35 });
    blocks.forEach(b => io.observe(b));
  });

  // ── 4) Registration form: per-field behaviour (no values) ───────────────────────────────────────
  safe(() => {
    const form = document.getElementById('register-form');
    if (!form) return;
    const fields = ['full_name', 'email', 'phone'];
    const st = {}; let firstFocusAt = 0, lastField = '';
    const fieldOf = el => el && el.name && (fields.includes(el.name) || el.name === 'sms_consent') ? el.name : '';
    const lenBucket = n => n === 0 ? '0' : n < 3 ? '1-2' : n < 8 ? '3-7' : n < 15 ? '8-14' : '15+';
    const validity = (name, v) => name === 'email' ? /^\S+@\S+\.\S+$/.test(v.trim()) : name === 'phone' ? v.replace(/\D/g, '').length >= 7 : v.trim().length > 0;

    form.addEventListener('focusin', e => safe(() => {
      const f = fieldOf(e.target); if (!f || f === 'sms_consent') return;
      if (!firstFocusAt) firstFocusAt = performance.now();
      st[f] = st[f] || { focuses: 0, ms: 0, pastes: 0, cleared: 0, autofilled: false };
      st[f].focuses++; st[f].focusAt = performance.now(); lastField = f;
      T('field_focused', { field: f, focus_count: st[f].focuses, trusted: e.isTrusted, ms_since_load: now() });
    }));
    form.addEventListener('focusout', e => safe(() => {
      const f = fieldOf(e.target); if (!f || f === 'sms_consent' || !st[f] || !st[f].focusAt) return;
      const dur = Math.round(performance.now() - st[f].focusAt); st[f].ms += dur; st[f].focusAt = 0;
      const v = e.target.value || '';
      T('field_left', { field: f, ms_in_field: dur, filled: v.length > 0, looks_valid: validity(f, v), length_bucket: lenBucket(v.length) });
    }));
    form.addEventListener('paste', e => safe(() => { const f = fieldOf(e.target); if (f && st[f]) { st[f].pastes++; T('field_pasted', { field: f }); } }), true);
    form.addEventListener('input', e => safe(() => {
      // Only real browser events: the phone widget fires its own synthetic input events (isTrusted=false)
      if (!e.isTrusted) return;
      const f = fieldOf(e.target); if (!f || f === 'sms_consent') return;
      st[f] = st[f] || { focuses: 0, ms: 0, pastes: 0, cleared: 0, autofilled: false };
      // Autofill: browsers fire input with no inputType / insertReplacementText, or without focus
      const it = e.inputType;
      if (!st[f].autofilled && (it === undefined || it === 'insertReplacementText' || document.activeElement !== e.target)) {
        st[f].autofilled = true; T('field_autofilled', { field: f, ms_since_load: now() });
      }
      if ((e.target.value || '') === '' && st[f].hadValue) { st[f].cleared++; T('field_cleared', { field: f }); }
      st[f].hadValue = (e.target.value || '') !== '';
    }), true);
    // Chrome/Safari autofill that doesn't fire input events (CSS animation hook, see event.css)
    form.addEventListener('animationstart', e => safe(() => {
      if (e.animationName !== 'ebAutofill') return;
      const f = fieldOf(e.target); if (!f) return;
      st[f] = st[f] || { focuses: 0, ms: 0, pastes: 0, cleared: 0, autofilled: false };
      if (!st[f].autofilled) { st[f].autofilled = true; T('field_autofilled', { field: f, via: 'css', ms_since_load: now() }); }
    }), true);

    const sms = document.getElementById('f-sms');
    if (sms) sms.addEventListener('change', () => T('sms_consent_toggled', { checked: sms.checked, ms_since_load: now() }));
    const phone = document.getElementById('f-phone');
    if (phone) phone.addEventListener('countrychange', () => safe(() => {
      const iti = window.intlTelInput && window.intlTelInput.getInstance && window.intlTelInput.getInstance(phone);
      T('phone_country_changed', { country: iti && iti.getSelectedCountry() ? iti.getSelectedCountry().iso2 : '', trusted_user_change: !!S.userTouchedFlag });
    }));
    const flagBtnWatch = e => { if (e.target.closest && e.target.closest('.iti__selected-country')) { S.userTouchedFlag = true; T('phone_country_picker_opened'); } };
    form.addEventListener('pointerdown', flagBtnWatch, true);
    const hint = form.querySelector('.phone-hint');
    if (hint) new MutationObserver(() => { if (!hint.hidden) T('phone_hint_shown'); }).observe(hint, { attributes: true, attributeFilter: ['hidden'] });
    const btn = form.querySelector('button[type="submit"]');
    if (btn) btn.addEventListener('click', () => { S.submitAttempts++; });
    const errBox = form.querySelector('.form-error');
    if (errBox) new MutationObserver(() => { if (errBox.textContent.trim()) S.errorsSeen++; }).observe(errBox, { childList: true, characterData: true, subtree: true });

    S.formSummary = () => {
      const filled = fields.filter(f => (form.elements[f] && (form.elements[f].value || '').trim()));
      return {
        form_started: !!firstFocusAt, fields_filled: filled, fields_filled_count: filled.length, last_field: lastField,
        sms_checked: !!(sms && sms.checked), revenue_bracket: (form.elements.revenue_bracket && form.elements.revenue_bracket.value) || null, submit_attempts: S.submitAttempts, errors_seen: S.errorsSeen,
        ms_since_first_focus: firstFocusAt ? Math.round(performance.now() - firstFocusAt) : null,
        field_time_ms: Object.fromEntries(Object.entries(st).map(([k, v]) => [k, Math.round(v.ms + (v.focusAt ? performance.now() - v.focusAt : 0))])),
        autofilled_fields: Object.keys(st).filter(k => st[k].autofilled),
      };
    };
  });

  // ── 5) Video: watch time, pauses, seeks, completion (Wistia web component) ──────────────────────
  safe(() => {
    const hook = player => {
      if (!player || player.__ebHooked) return; player.__ebHooked = true;
      const id = player.getAttribute('media-id') || 'video';
      const v = S.video[id] = { plays: 0, pauses: 0, seeks: 0, watched: new Set(), maxPct: 0, firstPlayAt: 0, muted: null, completed: false };
      let lastT = -1;
      player.addEventListener('play', () => safe(() => { v.plays++; if (!v.firstPlayAt) { v.firstPlayAt = now(); T('video_first_play', { video: id, ms_since_load: v.firstPlayAt, page }); } else T('video_resumed', { video: id, at_s: Math.round(player.currentTime || 0) }); }));
      player.addEventListener('pause', () => safe(() => { v.pauses++; const d = player.duration || 0; T('video_paused', { video: id, at_s: Math.round(player.currentTime || 0), at_pct: d ? Math.round(player.currentTime / d * 100) : null }); }));
      player.addEventListener('seeked', () => safe(() => { v.seeks++; T('video_seeked', { video: id, to_s: Math.round(player.currentTime || 0) }); }));
      player.addEventListener('ended', () => safe(() => { v.completed = true; }));
      player.addEventListener('volumechange', () => safe(() => { if (v.muted !== player.muted) { v.muted = player.muted; T('video_mute_changed', { video: id, muted: !!player.muted }); } }));
      player.addEventListener('timeupdate', () => safe(() => {
        const t = Math.floor(player.currentTime || 0), d = player.duration || 0;
        if (t !== lastT) { v.watched.add(t); lastT = t; }
        if (d) v.maxPct = Math.max(v.maxPct, Math.round(t / d * 100));
      }));
    };
    const scan = () => $$('wistia-player').forEach(hook);
    if (window.customElements) customElements.whenDefined('wistia-player').then(scan).catch(() => {});
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
    S.videoSummary = () => Object.fromEntries(Object.entries(S.video).map(([id, v]) => [id, { plays: v.plays, pauses: v.pauses, seeks: v.seeks, watched_seconds: v.watched.size, max_pct: v.maxPct, completed: v.completed }]));
  });

  // ── 6) Clicks we care about beyond autocapture ──────────────────────────────────────────────────
  safe(() => {
    document.addEventListener('click', e => safe(() => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (/^https?:/i.test(href) && !href.includes(location.host)) T('outbound_link_clicked', { url: href.split('?')[0], text: (a.textContent || '').trim().slice(0, 60), page });
      if (/^mailto:/i.test(href)) T('email_link_clicked', { page });
    }), true);
    document.addEventListener('copy', () => safe(() => {
      const sel = String(window.getSelection ? window.getSelection() : '');
      T('text_copied', { length: sel.length, page });
    }));
    // VIP page: time-to-decision and how much of the video they saw first
    $$('[data-vip-buy], [data-vip-decline]').forEach(el => el.addEventListener('click', () => safe(() => {
      const vids = S.videoSummary ? S.videoSummary() : {}; const first = Object.values(vids)[0] || {};
      T('vip_decision', { choice: el.hasAttribute('data-vip-buy') ? 'buy' : 'decline', button: el.dataset.vipBuy || 'decline', ms_since_load: now(), engaged_seconds: Math.round(S.active), video_max_pct: first.max_pct || 0, video_watched_seconds: first.watched_seconds || 0, scroll_pct: S.maxScroll });
    })));
  });

  // ── 7) Performance + which third parties actually loaded (ad blockers, slow networks) ───────────
  addEventListener('load', () => setTimeout(() => safe(() => {
    const n = performance.getEntriesByType('navigation')[0] || {};
    const res = performance.getEntriesByType('resource');
    const pick = re => { const r = res.find(x => re.test(x.name)); return r ? Math.round(r.responseEnd) : null; };
    const paint = Object.fromEntries(performance.getEntriesByType('paint').map(p => [p.name, Math.round(p.startTime)]));
    T('page_perf', {
      page, ttfb_ms: Math.round(n.responseStart || 0), dom_ready_ms: Math.round(n.domContentLoadedEventEnd || 0), load_ms: Math.round(n.loadEventEnd || performance.now()),
      first_paint_ms: paint['first-paint'] || null, first_contentful_paint_ms: paint['first-contentful-paint'] || null,
      html_kb: Math.round((n.transferSize || 0) / 1024), resources: res.length, total_kb: Math.round(res.reduce((a, r) => a + (r.transferSize || 0), 0) / 1024),
      phone_widget_loaded_ms: pick(/intlTelInput/), wistia_loaded_ms: pick(/wistia/), meta_pixel_loaded_ms: pick(/fbevents\.js/), fonts_loaded_ms: pick(/fonts\.gstatic/),
      nav_type: n.type || '',
    });
  }), 0));
  setTimeout(() => safe(() => {
    T('third_party_status', {
      page,
      meta_pixel: !!(window.fbq && window.fbq.instance),
      wistia: !!(window.customElements && customElements.get('wistia-player')),
      phone_widget: !!window.intlTelInput,
      geo_country_lookup: !!document.querySelector('.iti'),
      internal_flag: (() => { try { return localStorage.getItem('ook_internal') === '1'; } catch (e) { return null; } })(),
    });
  }), 6000);

  // ── 8) Back/forward cache restores + tab switches ───────────────────────────────────────────────
  addEventListener('pageshow', e => { if (e.persisted) T('page_restored_from_back_button', { page }); });
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => safe(() => {
    if (document.visibilityState === 'hidden') hiddenAt = performance.now();
    else if (hiddenAt) { T('tab_returned', { page, away_seconds: Math.round((performance.now() - hiddenAt) / 1000) }); hiddenAt = 0; }
  }));

  // ── 9) Exit summary: one event when they leave, sent with sendBeacon so it survives the page closing ──
  let exitSent = false;
  const sendExit = reason => safe(() => {
    if (exitSent) return; exitSent = true;
    const form = S.formSummary ? S.formSummary() : null;
    const props = Object.assign({ event_name: 'designed_backwards', page, exit_reason: reason, engaged_seconds: Math.round(S.active), total_seconds: Math.round(performance.now() / 1000), max_scroll_pct: S.maxScroll, furthest_section: S.furthestSection, sections_seen: S.sectionsSeen.length, registered: !!window.__ebRegistered, videos: S.videoSummary ? S.videoSummary() : {} }, form ? { form } : {});
    ph() && ph().capture('page_exit_summary', props, { transport: 'sendBeacon' });
    // A started-but-not-submitted registration form = abandonment
    if (form && form.form_started && !window.__ebRegistered) ph() && ph().capture('reg_form_abandoned', Object.assign({ event_name: 'designed_backwards' }, form, { engaged_seconds: Math.round(S.active) }), { transport: 'sendBeacon' });
  });
  addEventListener('pagehide', () => sendExit('pagehide'));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && !window.__ebRegistered) setTimeout(() => { if (document.visibilityState === 'hidden') sendExit('backgrounded'); }, 30000); });
})();
