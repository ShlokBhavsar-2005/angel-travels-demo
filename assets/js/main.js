/* Angel Travels — interactions
   Vanilla JS, no dependencies. Every interactive piece lives in its own block below. */
(() => {
  'use strict';

  const root = document.documentElement;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const WA_NUMBER = '919909990520';

  // Strips move by time, not by frame, so 60 Hz and 120 Hz screens show the same speed.
  // Returns how many 1/120 s steps have passed (a long pause counts as a short one).
  const stepper = () => {
    let last = 0;
    return (now) => {
      const n = last ? Math.min(now - last, 50) * 0.12 : 0;
      last = now;
      return n;
    };
  };

  const markReady = () => root.classList.add('ready');

  /* ───────────────────────── Toast ───────────────────────── */
  const toastEl = $('#toast');
  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 2600);
  }

  /* ───────────────────────── Smooth scroll ───────────────────────── */
  let scrollAnim = null;
  function scrollToY(y) {
    const start = window.scrollY;
    const dist = y - start;
    if (reduced || Math.abs(dist) < 2) { window.scrollTo(0, y); return; }
    const dur = clamp(Math.abs(dist) * 0.45, 700, 1500);
    const t0 = performance.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    cancelAnimationFrame(scrollAnim);
    const step = (now) => {
      const t = clamp((now - t0) / dur, 0, 1);
      window.scrollTo(0, start + dist * ease(t));
      if (t < 1) scrollAnim = requestAnimationFrame(step);
    };
    scrollAnim = requestAnimationFrame(step);
    // Any manual scroll input takes over immediately.
    const cancel = () => { cancelAnimationFrame(scrollAnim); window.removeEventListener('wheel', cancel); window.removeEventListener('touchstart', cancel); };
    window.addEventListener('wheel', cancel, { passive: true, once: true });
    window.addEventListener('touchstart', cancel, { passive: true, once: true });
  }
  function scrollToId(id) {
    if (id === 'top' || id === '') { scrollToY(0); return true; }
    const el = document.getElementById(id);
    if (!el) return false;
    const y = el.getBoundingClientRect().top + window.scrollY - (id === 'contact' ? 40 : 20);
    scrollToY(Math.max(0, y));
    return true;
  }

  /* ───────────────────────── Intro ───────────────────────── */
  function runIntro() {
    const overlay = $('#intro');
    if (!root.hasAttribute('data-intro')) { if (overlay) overlay.remove(); markReady(); return; }

    const setPhase = (p) => (p ? root.setAttribute('data-intro', p) : root.removeAttribute('data-intro'));
    const backdrop = $('.intro-backdrop', overlay);
    const lockup = $('#introLockup');
    const tagline = $('#introTagline');
    const icon = $('.lk-icon', lockup);
    const angel = $('.lk-angel', lockup);
    const travels = $('.lk-travels', lockup);
    const words = $$('.tw', tagline);
    const dot = $('.tw-dot', tagline);
    const line = $('.intro-line span', overlay);
    const hint = $('.intro-hint', overlay);

    const OUT = 'cubic-bezier(0.215, 0.61, 0.355, 1)';
    const SOFT = 'cubic-bezier(0.25, 1, 0.5, 1)';
    const IO = 'cubic-bezier(0.65, 0, 0.35, 1)';
    const timers = new Set();
    let skipping = false, done = false;

    const sleep = (ms) => new Promise((r) => { const id = setTimeout(() => { timers.delete(id); r(); }, ms); timers.add(id); });
    const run = (el, frames, opts) => {
      const a = el.animate(frames, { fill: 'both', ...opts });
      const { delay = 0, duration = 0 } = opts;
      return Promise.race([a.finished, sleep(delay + duration + 300)]);
    };

    setPhase('playing');
    if (!location.hash) window.scrollTo(0, 0);

    const finish = () => {
      if (done) return;
      done = true;
      setPhase(null);
      overlay.remove();
      // From here on the browser may remember the scroll position again, for tabs it brings back.
      const remember = () => { if ('scrollRestoration' in history) history.scrollRestoration = 'auto'; };
      if (document.readyState === 'complete') remember(); else window.addEventListener('load', () => setTimeout(remember, 0), { once: true });
      events.forEach((t) => window.removeEventListener(t, skip));
    };

    function flyToHeader(duration) {
      const target = $('[data-intro-target]').getBoundingClientRect();
      const from = lockup.getBoundingClientRect();
      const dx = target.left + target.width / 2 - (from.left + from.width / 2);
      const dy = target.top + target.height / 2 - (from.top + from.height / 2);
      const s = target.width / from.width;
      return run(lockup, [{ transform: 'none' }, { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${s})` }], { duration, easing: SOFT });
    }

    // Skipping just fades the intro away where it is. The logo must not move: the visitor may be scrolling.
    function skip() {
      if (skipping || done) return;
      skipping = true;
      markReady();
      setPhase('handoff');
      run(overlay, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: 'linear' }).then(finish);
    }

    const events = ['pointerdown', 'keydown', 'wheel', 'touchmove'];
    events.forEach((t) => window.addEventListener(t, skip, { passive: true }));

    const prepare = () => Promise.all([
      // Wait for the (non-blocking) font stylesheet, then the fonts; capped by the race below.
      new Promise((r) => {
        const css = $('#fontCss');
        if (!css || css.media === 'all') r();
        else { css.addEventListener('load', r); css.addEventListener('error', r); }
      }).then(() => document.fonts && document.fonts.ready),
      ...[icon, angel, travels].map((img) => (img.decode ? img.decode().catch(() => {}) : null)),
    ]);

    (async () => {
      await Promise.race([prepare(), sleep(2500)]);
      if (skipping) return;

      // 1 — the shield and bus arrive, 2 — ANGEL rises, 3 — TRAVELS rises, 4 — the tagline, word by word
      const steps = [
        run(line, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 2600, easing: IO }),
        run(icon, [
          { opacity: 0, transform: 'translateX(-40px) scale(0.7) rotate(-18deg)' },
          { opacity: 1, transform: 'none' },
        ], { duration: 1100, easing: OUT }),
        run(angel, [{ opacity: 0, transform: 'translateY(110%)' }, { opacity: 1, transform: 'none' }], { duration: 1000, delay: 420, easing: OUT }),
        run(travels, [{ opacity: 0, transform: 'translateY(110%)' }, { opacity: 1, transform: 'none' }], { duration: 900, delay: 760, easing: OUT }),
        ...words.map((w, i) => run(w, [{ transform: 'translateY(110%)' }, { transform: 'none' }], { duration: 850, delay: 1150 + i * 190 + (i > 1 ? 120 : 0), easing: OUT })),
        run(dot, [{ opacity: 0, transform: 'scale(0)' }, { opacity: 1, transform: 'none' }], { duration: 600, delay: 1520, easing: OUT }),
      ];
      await Promise.all(steps);
      await sleep(500);
      if (skipping) return;

      // Tagline steps aside, then the logo glides into the navbar while the page fades in beneath.
      run(hint, [{ opacity: 1 }, { opacity: 0 }], { duration: 300 });
      run($('.intro-line', overlay), [{ opacity: 1 }, { opacity: 0 }], { duration: 400 });
      await run(tagline, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(10px)' }], { duration: 420, easing: OUT });
      if (skipping) return;

      setPhase('landing');
      markReady();
      await Promise.all([
        run(backdrop, [{ opacity: 1 }, { opacity: 0 }], { duration: 1500, easing: SOFT }),
        flyToHeader(1500),
      ]);
      if (skipping) return;

      setPhase('handoff');
      await run(overlay, [{ opacity: 1 }, { opacity: 0 }], { duration: 350, easing: 'linear' });
      finish();
    })().catch(() => { markReady(); finish(); });
  }

  /* ───────────────────────── Light / dark theme ───────────────────────── */
  {
    const sw = $('#themeSwitch');
    const meta = $('meta[name="theme-color"]');
    const isDark = () => root.dataset.theme === 'dark';
    const sync = () => {
      sw.setAttribute('aria-checked', String(isDark()));
      sw.title = isDark() ? 'Switch to light theme' : 'Switch to dark theme';
      // The browser bar stays white while the intro is playing.
      meta.content = isDark() && !root.hasAttribute('data-intro') ? '#0f1114' : '#ffffff';
    };
    const flip = () => {
      if (isDark()) delete root.dataset.theme; else root.dataset.theme = 'dark';
      try { localStorage.setItem('angel-theme', isDark() ? 'dark' : 'light'); } catch { /* private mode */ }
      sync();
    };
    let busy = false;
    sw.addEventListener('click', () => {
      if (busy) return;
      root.classList.add('theme-flip');
      const done = () => { busy = false; root.classList.remove('theme-flip'); };
      if (reduced || !document.startViewTransition) { flip(); setTimeout(done, 60); return; }
      busy = true;
      const r = sw.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      const vt = document.startViewTransition(flip);
      vt.ready.then(() => root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
        { duration: 750, easing: 'cubic-bezier(.65,0,.35,1)', pseudoElement: '::view-transition-new(root)' }
      )).catch(() => {});
      vt.finished.then(done, done);
    });
    new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-intro'] });
    sync();
  }

  /* ───────────────────────── Back button ───────────────────────── */
  // While the menu or a photo is open, going back (button or swipe) closes it instead of leaving the site.
  let closeOnBack = null;
  const keepScroll = (mode) => { if ('scrollRestoration' in history) history.scrollRestoration = mode; };
  function layerOpened(close) {
    if (closeOnBack) return;
    closeOnBack = close;
    keepScroll('manual'); // the page must not jump when the extra step is removed
    history.pushState({ layer: true }, '');
  }
  function layerClosed() {
    if (!closeOnBack) return;
    closeOnBack = null;
    history.back();
  }
  window.addEventListener('popstate', () => {
    const close = closeOnBack;
    closeOnBack = null;
    if (close) close();
    if (!root.hasAttribute('data-intro')) keepScroll('auto');
  });

  /* ───────────────────────── Header ───────────────────────── */
  const header = $('#header');
  const menuToggle = $('#menuToggle');
  const mobileMenu = $('#mobileMenu');
  let menuOpen = false;

  function setMenu(open) {
    if (open === menuOpen) return;
    menuOpen = open;
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    mobileMenu.classList.toggle('is-open', open);
    mobileMenu.inert = !open;
    document.body.style.overflow = open ? 'hidden' : '';
    header.classList.remove('is-hidden');
    if (open) layerOpened(() => setMenu(false)); else layerClosed();
  }
  menuToggle.addEventListener('click', () => setMenu(!menuOpen));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menuOpen) setMenu(false); });

  // Nav labels roll up and are replaced by a copy of themselves.
  $$('.nav-link').forEach((a) => {
    const t = a.textContent.trim();
    a.innerHTML = `<span class="roll"><span>${t}</span><span aria-hidden="true">${t}</span></span>`;
  });

  // Every in-page link glides instead of jumping.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href').slice(1);
    if (menuOpen) setMenu(false);
    if (scrollToId(id)) e.preventDefault();
    if (a.classList.contains('brand')) {
      const ic = $('.lk-icon', a);
      ic.animate([{ transform: 'none' }, { transform: 'rotate(-360deg) scale(.9)' }, { transform: 'none' }], { duration: 900, easing: 'cubic-bezier(.65,0,.35,1)' });
    }
  });

  const navLinks = $$('.nav-link');
  const trackedSections = ['about', 'services', 'fleet', 'reviews', 'contact'].map((id) => document.getElementById(id)).filter(Boolean);
  function updateActive() {
    if (!trackedSections.length) return; // service pages mark their own link
    const mark = window.innerHeight * 0.4;
    let active = null;
    trackedSections.forEach((s) => { if (s.getBoundingClientRect().top <= mark) active = s.id; });
    navLinks.forEach((l) => l.classList.toggle('is-active', l.getAttribute('href') === `#${active}`));
  }

  /* ───────────────────────── Scroll-driven bits ───────────────────────── */
  const progressBar = $('.scroll-progress');
  const toTop = $('#toTop');
  let lastY = window.scrollY;

  let scrollQueued = false;
  function onScroll() {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => { scrollQueued = false; updateScroll(); });
  }
  function updateScroll() {
    const y = window.scrollY;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const p = max > 0 ? y / max : 0;
    progressBar.style.transform = `scaleX(${p})`;
    toTop.style.setProperty('--p', p.toFixed(4));
    toTop.classList.toggle('is-visible', y > window.innerHeight * 0.8);

    header.classList.toggle('is-scrolled', y > 40);
    if (!menuOpen && !root.hasAttribute('data-intro')) {
      if (y > 400 && y > lastY + 4) header.classList.add('is-hidden');
      else if (y < lastY - 4 || y < 400) header.classList.remove('is-hidden');
    }
    lastY = y;
    if (navLinks[0].offsetParent) updateActive();
    if (roadEl && roadEl.offsetParent) updateRoad();
  }
  window.addEventListener('scroll', onScroll, { passive: true });

  toTop.addEventListener('click', () => scrollToY(0));

  /* ───────────────────────── Magnetic buttons ───────────────────────── */
  if (finePointer && !reduced) {
    $$('.magnetic').forEach((el) => {
      const inner = el.firstElementChild;
      el.addEventListener('mousemove', (e) => {
        const r = el.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        el.style.transition = 'transform .2s ease-out';
        el.style.transform = `translate(${dx * 0.28}px, ${dy * 0.38}px)`;
        if (inner) inner.style.transform = `translate(${dx * 0.08}px, ${dy * 0.1}px)`;
      });
      el.addEventListener('mouseleave', () => {
        el.style.transition = 'transform .8s cubic-bezier(.34,1.56,.64,1)';
        el.style.transform = '';
        if (inner) inner.style.transform = '';
      });
    });
  }

  // WhatsApp ghost button: the green fill grows from wherever the cursor enters.
  $$('.btn-ghost').forEach((b) => {
    b.addEventListener('mouseenter', (e) => {
      const r = b.getBoundingClientRect();
      b.style.setProperty('--mx', `${e.clientX - r.left}px`);
      b.style.setProperty('--my', `${e.clientY - r.top}px`);
    });
  });

  // Ripples on small tactile buttons.
  function ripple(el, e) {
    const r = el.getBoundingClientRect();
    const s = Math.max(r.width, r.height);
    const span = document.createElement('span');
    span.className = 'ripple';
    span.style.width = span.style.height = `${s}px`;
    span.style.left = `${(e.clientX || r.left + r.width / 2) - r.left - s / 2}px`;
    span.style.top = `${(e.clientY || r.top + r.height / 2) - r.top - s / 2}px`;
    el.appendChild(span);
    span.addEventListener('animationend', () => span.remove());
  }

  /* ───────────────────────── Reveals ───────────────────────── */
  // Split headings into masked words.
  $$('.split-reveal').forEach((h) => {
    const words = h.textContent.trim().split(/\s+/);
    h.setAttribute('aria-label', h.textContent.trim());
    h.innerHTML = words.map((w, i) => `<span class="sw-mask" aria-hidden="true"><span class="sw" style="--w:${i}">${w}</span></span>`).join(' ');
  });

  function countUp(el) {
    const end = parseFloat(el.dataset.count);
    const dec = parseInt(el.dataset.decimals || '0', 10);
    const suf = el.dataset.suffix || '';
    if (reduced) { el.textContent = end.toFixed(dec) + suf; return; }
    const t0 = performance.now();
    const dur = 1800;
    const step = (now) => {
      const t = clamp((now - t0) / dur, 0, 1);
      const e = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      el.textContent = (end * e).toFixed(dec) + suf;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      en.target.classList.add('is-in');
      $$('[data-count]', en.target).forEach(countUp);
      io.unobserve(en.target);
    });
  }, { threshold: 0.15, rootMargin: '0px 0px -6% 0px' });
  $$('.reveal, .split-reveal, .img-reveal').forEach((el) => io.observe(el));

  /* ───────────────────────── Marquee — steady speed, independent of scrolling ───────────────────────── */
  if ($('.marquee-track')) {
    const track = $('.marquee-track');
    let x = 0, hovering = false, onScreen = true;
    let half = track.scrollWidth / 2;
    const measure = () => { half = track.scrollWidth / 2; };
    window.addEventListener('resize', measure);
    if (document.fonts) document.fonts.ready.then(measure);
    setTimeout(measure, 3000);
    new IntersectionObserver((es) => (onScreen = es[es.length - 1].isIntersecting)).observe(track.parentElement);
    // Phones send a pretend hover after a tap and never end it, so only a real mouse slows things down.
    if (finePointer) {
      track.addEventListener('mouseenter', () => (hovering = true));
      track.addEventListener('mouseleave', () => (hovering = false));
    }
    const steps = stepper();
    (function loop(now) {
      const n = steps(now || performance.now());
      if (!reduced && onScreen) {
        x -= (hovering ? 0.375 : 1.35) * n;
        if (x <= -half) x += half;
        track.style.transform = `translate3d(${x}px,0,0)`;
      }
      requestAnimationFrame(loop);
    })();
  }

  /* ───────────────────────── Service cards — 3D tilt and a spotlight ───────────────────────── */
  if (finePointer && !reduced) {
    $$('.tilt').forEach((card) => {
      card.addEventListener('mousemove', (e) => {
        const r = card.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width;
        const py = (e.clientY - r.top) / r.height;
        card.classList.add('tilting');
        card.style.transform = `rotateX(${(0.5 - py) * 8}deg) rotateY(${(px - 0.5) * 10}deg) translateY(-6px)`;
        card.style.setProperty('--gx', `${px * 100}%`);
        card.style.setProperty('--gy', `${py * 100}%`);
      });
      card.addEventListener('mouseleave', () => {
        card.classList.remove('tilting');
        card.style.transform = '';
      });
    });
  }

  /* ───────────────────────── Fleet gallery — a straight, endless strip ───────────────────────── */
  // Waits a moment for photos the owner may have published (see site.js).
  if ($('#gallery')) (window.AngelSite ? window.AngelSite.soon : Promise.resolve()).then(() => {
    if (window.AngelSite) window.AngelSite.gallery($('#galleryTrack'));
    const gallery = $('#gallery');
    const cards = $$('.g-card', gallery);
    // A second set of cards keeps the strip full on very wide screens.
    const rail = [...cards, ...cards.map((c) => {
      const copy = c.cloneNode(true);
      copy.setAttribute('aria-hidden', 'true');
      return c.parentNode.appendChild(copy);
    })];
    {
      let x = 0, target = 0, dragging = false, startX = 0, startY = 0, startT = 0, moved = 0, lastPX = 0, vel = 0, hover = false, visible = false;
      let cardW = 300, spacing = 340, total = spacing * rail.length;
      const measure = () => {
        cardW = cards[0].offsetWidth;
        spacing = cardW + Math.max(24, cardW * 0.14);
        total = spacing * rail.length;
      };
      measure();
      window.addEventListener('resize', measure);

      function layout() {
        rail.forEach((c, i) => {
          let p = i * spacing + x;
          p = ((p % total) + total) % total;
          if (p > total / 2) p -= total;
          c.style.transform = `translate3d(${p - cardW / 2}px, 0, 0)`;
        });
      }

      if (finePointer) {
        gallery.addEventListener('mouseenter', () => (hover = true));
        gallery.addEventListener('mouseleave', () => (hover = false));
      }
      gallery.addEventListener('pointerdown', (e) => {
        dragging = true; moved = 0; startX = lastPX = e.clientX; startY = e.clientY; startT = target; vel = 0;
        gallery.classList.add('is-dragging');
        gallery.setPointerCapture(e.pointerId);
      });
      gallery.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        moved = Math.max(moved, Math.abs(dx), Math.abs(e.clientY - startY));
        vel = e.clientX - lastPX; lastPX = e.clientX;
        target = startT + dx * 1.15;
      });
      const end = (e) => {
        if (!dragging) return;
        dragging = false;
        gallery.classList.remove('is-dragging');
        target += vel * 14;
        // pointercancel means the browser took the touch over to scroll the page, so it is never a tap.
        if (e.type === 'pointerup' && moved < 6) {
          // A tap, not a drag: open the photo under the pointer.
          const hit = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.classList && el.classList.contains('g-card'));
          if (hit) openLightbox(rail.indexOf(hit) % cards.length);
        }
      };
      gallery.addEventListener('pointerup', end);
      gallery.addEventListener('pointercancel', end);
      new IntersectionObserver(([en]) => (visible = en.isIntersecting)).observe(gallery);

      layout();
      const steps = stepper();
      (function loop(now) {
        const n = steps(now || performance.now());
        if (visible) {
          if (!dragging && !reduced) target -= (hover ? 0.225 : 0.825) * n;
          x = lerp(x, target, 1 - Math.pow(1 - (dragging ? 0.25 : 0.075), n));
          layout();
        }
        requestAnimationFrame(loop);
      })();
    }

    /* ───────────────────────── Lightbox ───────────────────────── */
    const lb = $('#lightbox');
    const lbImg = $('img', lb);
    const lbCap = $('figcaption', lb);
    let lbIndex = 0;
    function showPhoto(i) {
      lbIndex = (i + cards.length) % cards.length;
      const card = cards[lbIndex];
      lbImg.classList.remove('is-shown');
      setTimeout(() => {
        lbImg.src = $('img', card).src;
        lbImg.alt = $('img', card).alt;
        lbCap.textContent = card.dataset.caption;
        const show = () => requestAnimationFrame(() => lbImg.classList.add('is-shown'));
        if (lbImg.complete) show(); else lbImg.onload = show;
      }, lb.classList.contains('is-open') ? 350 : 0);
    }
    function openLightbox(i) {
      showPhoto(i);
      lb.classList.add('is-open');
      lb.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
      layerOpened(closeLightbox);
    }
    function closeLightbox() {
      lb.classList.remove('is-open');
      lb.setAttribute('aria-hidden', 'true');
      lbImg.classList.remove('is-shown');
      document.body.style.overflow = '';
      layerClosed();
    }
    $('.lb-close', lb).addEventListener('click', closeLightbox);
    $('.lb-prev', lb).addEventListener('click', () => showPhoto(lbIndex - 1));
    $('.lb-next', lb).addEventListener('click', () => showPhoto(lbIndex + 1));
    lb.addEventListener('click', (e) => { if (e.target === lb) closeLightbox(); });
    document.addEventListener('keydown', (e) => {
      if (!lb.classList.contains('is-open')) return;
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowRight') showPhoto(lbIndex + 1);
      if (e.key === 'ArrowLeft') showPhoto(lbIndex - 1);
    });
    {
      let sx = null;
      lb.addEventListener('touchstart', (e) => (sx = e.touches[0].clientX), { passive: true });
      lb.addEventListener('touchend', (e) => {
        if (sx === null) return;
        const dx = e.changedTouches[0].clientX - sx;
        if (Math.abs(dx) > 50) showPhoto(lbIndex + (dx < 0 ? 1 : -1));
        sx = null;
      });
    }
  });

  /* ───────────────────────── Process road — the logo bus drives along as you scroll ───────────────────────── */
  const roadEl = $('.steps-road');
  function updateRoad() {
    if (!roadEl) return;
    const r = roadEl.getBoundingClientRect();
    const p = clamp((window.innerHeight * 0.92 - r.top) / (window.innerHeight * 0.55), 0, 1);
    roadEl.style.setProperty('--p', p.toFixed(4));
    roadEl.style.setProperty('--road-w', `${roadEl.offsetWidth}px`);
  }

  /* ───────────────────────── Reviews ───────────────────────── */
  if ($('.review')) {
    const slides = $$('.review');
    const now = $('#rcNow');
    $('#rcTotal').textContent = String(slides.length).padStart(2, '0');
    slides.forEach((s) => {
      const p = $('p', s);
      p.innerHTML = p.textContent.split(' ').map((w, i) => `<span class="rw" style="--w:${i}">${w}</span>`).join(' ');
    });
    const bar = $('.review-progress span');
    const stage = $('.review-stage');
    let i = 0, anim = null;
    function go(n) {
      slides[i].classList.remove('is-active');
      i = (n + slides.length) % slides.length;
      slides[i].classList.add('is-active');
      now.textContent = String(i + 1).padStart(2, '0');
      now.animate([{ transform: 'translateY(-60%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 500, easing: 'cubic-bezier(.16,1,.3,1)' });
      start();
    }
    function start() {
      if (anim) anim.cancel();
      if (reduced) return;
      anim = bar.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 6500, easing: 'linear', fill: 'forwards' });
      anim.onfinish = () => go(i + 1);
      if (finePointer && stage.matches(':hover')) anim.pause();
    }
    if (finePointer) {
      stage.addEventListener('mouseenter', () => anim && anim.pause());
      stage.addEventListener('mouseleave', () => anim && anim.play());
    }
    $('.rc-prev').addEventListener('click', () => go(i - 1));
    $('.rc-next').addEventListener('click', () => go(i + 1));
    {
      let sx = null;
      stage.addEventListener('touchstart', (e) => (sx = e.touches[0].clientX), { passive: true });
      stage.addEventListener('touchend', (e) => {
        if (sx === null) return;
        const dx = e.changedTouches[0].clientX - sx;
        if (Math.abs(dx) > 50) go(i + (dx < 0 ? 1 : -1));
        sx = null;
      });
    }
    new IntersectionObserver(([en], obs) => { if (en.isIntersecting) { start(); obs.disconnect(); } }).observe(stage);
  }

  /* ───────────────────────── Contact ───────────────────────── */
  if ($('.map-wrap')) {
    const mapWrap = $('.map-wrap');
    $('.map-veil', mapWrap).addEventListener('click', () => mapWrap.classList.add('is-live'));
    mapWrap.addEventListener('mouseleave', () => mapWrap.classList.remove('is-live'));
    // On touch screens, hand scrolling back to the page once the visitor leaves the map.
    document.addEventListener('touchstart', (e) => { if (!mapWrap.contains(e.target)) mapWrap.classList.remove('is-live'); }, { passive: true });
    new IntersectionObserver((es) => { if (!es[es.length - 1].isIntersecting) mapWrap.classList.remove('is-live'); }).observe(mapWrap);
  }

  /* ───────────────────────── Booking form ───────────────────────── */
  if ($('#bookingForm')) {
    const form = $('#bookingForm');
    const tabs = $$('.b-tab', form);
    const pill = $('.booking-pill', form);
    let bookingType;

    // Each tab shows only its own questions (data-for on the fields in index.html).
    function setType(type) {
      bookingType = type;
      tabs.forEach((t, idx) => {
        const on = t.dataset.type === type;
        t.classList.toggle('is-active', on);
        t.setAttribute('aria-selected', String(on));
        if (on) pill.style.transform = `translateX(${idx * 100}%)`;
      });
      $$('[data-for]', form).forEach((f) => { f.hidden = !f.dataset.for.split(' ').includes(type); f.classList.remove('is-error'); });
      $$(`[data-label-${type}]`, form).forEach((lab) => {
        const next = lab.getAttribute(`data-label-${type}`);
        if (lab.textContent === next) return;
        lab.textContent = next;
        lab.classList.remove('swap'); void lab.offsetWidth; lab.classList.add('swap');
      });
    }
    tabs.forEach((t) => t.addEventListener('click', (e) => { ripple(t, e); setType(t.dataset.type); }));
    setType(form.dataset.type || 'vehicle');

    $$('.field input', form).forEach((inp) => inp.addEventListener('input', () => inp.closest('.field').classList.remove('is-error')));

    // iPhones leave an empty date box blank, so it gets a hint (see .is-empty in style.css).
    const [dateBox, backBox] = $$('input[type="date"]', form);
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    dateBox.min = backBox.min = today;
    const markDates = () => {
      [dateBox, backBox].forEach((d) => d.closest('.field').classList.toggle('is-empty', !d.value));
      backBox.min = dateBox.value || today;
    };
    [dateBox, backBox].forEach((d) => ['input', 'change'].forEach((t) => d.addEventListener(t, markDates)));
    markDates();
    const niceDate = (v) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }); };

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      const bad = [];
      if (!data.name.trim()) bad.push('name');
      if (data.phone.replace(/\D/g, '').length < 10) bad.push('phone');
      ({ vehicle: [], flight: ['from', 'to', 'date'], hotel: ['place', 'date'] })[bookingType].forEach((n) => { if (!data[n].trim()) bad.push(n); });
      if (bookingType !== 'vehicle' && data.back && data.date && data.back < data.date) bad.push('back');
      if (bad.length) {
        bad.forEach((n) => {
          const f = $(`[name="${n}"]`, form).closest('.field');
          f.classList.remove('is-error'); void f.offsetWidth; f.classList.add('is-error');
        });
        toast(bad[0] === 'phone' ? 'Please enter a valid phone number' : bad[0] === 'back' ? 'The second date is before the first' : 'Please fill the marked boxes');
        return;
      }
      const when = data.date && niceDate(data.date), back = data.back && niceDate(data.back);
      const lines = [
        `Hello Angel Travels! I'd like to enquire about: *${{ vehicle: 'Car rental', flight: `${data.flight} flight booking`, hotel: 'Hotel booking' }[bookingType]}*`,
        `Name: ${data.name}`,
        `Phone: ${data.phone}`,
        ...{
          vehicle: [data.from && `Pick-up: ${data.from}`, data.to && `Destination: ${data.to}`, when && `Date: ${when}`, `Vehicle: ${data.vehicle}`],
          flight: [`From: ${data.from}`, `To: ${data.to}`, `Departure: ${when}`, back && `Return: ${back}`, `Passengers: ${data.people}`],
          hotel: [`Place: ${data.place}`, `Check-in: ${when}`, back && `Check-out: ${back}`, `Price range per night: ${data.budget}`],
        }[bookingType],
        data.note && `Note: ${data.note}`,
      ].filter(Boolean);
      const btn = $('.btn-send', form);
      btn.classList.add('is-sent');
      const url = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(lines.join('\n'))}`;
      // Opened straight from the tap: Safari blocks windows that open later.
      window.open(url, '_blank', 'noopener');
      setTimeout(() => btn.classList.remove('is-sent'), 3800);
    });
  }

  /* ───────────────────────── Footer year ───────────────────────── */
  $('#year').textContent = new Date().getFullYear();

  /* ───────────────────────── Go ───────────────────────── */
  onScroll();
  runIntro();
  window.__angelStarted = true;
})();
