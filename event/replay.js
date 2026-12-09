// Designed Backwards replay page (/replay).
// Video links live in replay.html (window.REPLAY_VIDEOS). Nothing here touches registration, GHL or the signup flow.
(function () {
  'use strict';
  var APPLY_URL = 'https://qfnp9ak5e8v.typeform.com/to/VoghYG9q';
  var PASS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid'];
  var cfg = window.REPLAY_VIDEOS || {};
  var qs = new URLSearchParams(location.search);
  var utm = {}; PASS.forEach(function (k) { var v = qs.get(k); if (v) utm[k] = v.slice(0, 200); });

  function track(name, props) {
    try { window.posthog && window.posthog.capture(name, Object.assign({ page: 'replay' }, utm, props || {}), { transport: 'sendBeacon' }); } catch (e) {}
  }

  // ── Turn a pasted share link into something we can play ─────────────────────────────────────────
  // Returns { provider, embed } for YouTube/Vimeo, { provider:'zoom', open } for Zoom (Zoom can't be embedded), or null.
  function parseVideo(raw) {
    var s = String(raw || '').trim();
    if (!s) return null;
    var u; try { u = new URL(s); } catch (e) { return null; }
    if (u.protocol === 'http:') u.protocol = 'https:'; else if (u.protocol !== 'https:') return null;
    var h = u.hostname.replace(/^www\.|^m\./, '');
    var id;
    if (h === 'youtu.be') id = u.pathname.split('/')[1];
    else if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
      id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/) || [])[1];
    }
    if (h === 'youtu.be' || h === 'youtube.com' || h === 'youtube-nocookie.com') {
      if (!/^[\w-]{6,20}$/.test(id || '')) return null;
      return { provider: 'youtube', embed: 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0&modestbranding=1&playsinline=1' };
    }
    if (h === 'vimeo.com' || h === 'player.vimeo.com') {
      // vimeo.com/123456789, vimeo.com/123456789/abcdef1234 (unlisted), player.vimeo.com/video/123456789?h=abcdef1234
      var m = u.pathname.match(/(?:^|\/)(\d{6,12})(?:\/([0-9a-f]{6,20}))?/i);
      if (!m) return null;
      var hash = m[2] || u.searchParams.get('h') || '';
      return { provider: 'vimeo', embed: 'https://player.vimeo.com/video/' + m[1] + '?autoplay=1&dnt=1&title=0&byline=0&portrait=0' + (hash ? '&h=' + encodeURIComponent(hash) : '') };
    }
    if (/(^|\.)zoom\.us$/.test(h) && /^\/rec\/(share|play)\//.test(u.pathname)) return { provider: 'zoom', open: u.toString() };
    return null;
  }

  var PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';

  function setupPlayer(day) {
    var box = document.querySelector('[data-player="day' + day + '"]');
    if (!box) return;
    var raw = cfg['day' + day];
    var v = parseVideo(raw);
    if (raw && !v) console.warn('replay: Day ' + day + ' link not recognised (use a YouTube, Vimeo or Zoom recording share link):', raw);

    if (!v) {
      box.classList.add('is-soon');
      box.insertAdjacentHTML('beforeend',
        '<div class="rp-overlay"><span class="rp-soon-badge">Coming soon</span>' +
        '<p class="rp-soon-title">Day ' + day + ' replay coming soon</p>' +
        '<p class="rp-soon-sub">It&rsquo;ll appear right here as soon as it&rsquo;s uploaded.</p></div>');
      track('replay_coming_soon_seen', { day: day });
      return;
    }

    var btn = document.createElement(v.provider === 'zoom' ? 'a' : 'button');
    btn.className = 'rp-play';
    btn.setAttribute('aria-label', 'Play the Day ' + day + ' replay');
    btn.innerHTML = '<span class="rp-play-ico">' + PLAY_SVG + '</span><span class="rp-play-txt">Watch the Day ' + day + ' replay</span>';
    if (v.provider === 'zoom') {
      btn.href = v.open; btn.target = '_blank'; btn.rel = 'noopener';
      var pc = String(cfg['day' + day + 'ZoomPasscode'] || '').trim();
      if (pc) {
        var note = document.createElement('p'); note.className = 'rp-pass';
        note.textContent = 'Opens in Zoom. Passcode: ' + pc;
        box.parentNode.insertBefore(note, box.nextSibling);
      }
    } else btn.type = 'button';
    box.appendChild(btn);
    box.classList.add('is-ready');

    btn.addEventListener('click', function () {
      track('replay_play_clicked', { day: day, provider: v.provider });
      if (v.provider === 'zoom') return; // opens in a new tab
      var f = document.createElement('iframe');
      f.src = v.embed;
      f.title = 'Designed Backwards Day ' + day + ' replay';
      f.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
      f.allowFullscreen = true;
      f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      box.innerHTML = ''; box.appendChild(f); box.classList.add('is-playing');
    });
  }
  [1, 2].forEach(setupPlayer);

  // ── Apply buttons: carry UTMs through to the application and record which button was used ───────
  var applyHref = (function () {
    var u = new URL(APPLY_URL);
    Object.keys(utm).forEach(function (k) { u.searchParams.set(k, utm[k]); });
    return u.toString();
  })();
  document.querySelectorAll('[data-apply]').forEach(function (a) {
    a.href = applyHref;
    a.addEventListener('click', function () {
      track('replay_apply_clicked', { placement: a.getAttribute('data-apply'), destination: 'typeform_VoghYG9q' });
    });
  });

  // FAQ opens
  document.querySelectorAll('.faq details').forEach(function (d) {
    d.addEventListener('toggle', function () {
      if (d.open) track('replay_faq_opened', { question: (d.querySelector('summary') || {}).textContent || '' });
    });
  });

  // Mobile sticky Apply: shows once the first Apply card has scrolled away, hides at the final CTA.
  try {
    var bar = document.getElementById('mCta');
    var first = document.getElementById('apply');
    var last = document.querySelector('.cta-band');
    var pastFirst = false, atLast = false;
    var sync = function () { bar.classList.toggle('show', pastFirst && !atLast); };
    new IntersectionObserver(function (es) { es.forEach(function (e) { pastFirst = !e.isIntersecting && e.boundingClientRect.top < 0; sync(); }); }).observe(first);
    new IntersectionObserver(function (es) { es.forEach(function (e) { atLast = e.isIntersecting; sync(); }); }).observe(last);
  } catch (e) {}

  // Scroll depth (25/50/75/100) so we can see how far replay visitors read.
  var hit = {};
  addEventListener('scroll', function () {
    var max = document.documentElement.scrollHeight - innerHeight;
    if (max <= 0) return;
    var pct = scrollY / max * 100;
    [25, 50, 75, 100].forEach(function (m) { if (!hit[m] && pct >= m - 1) { hit[m] = 1; track('replay_scroll_depth', { percent: m }); } });
  }, { passive: true });

  window.__replayParse = parseVideo; // for tests
})();
