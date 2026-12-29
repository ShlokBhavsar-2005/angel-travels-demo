/* Angel Travels — rates, About us text and photos that the owner publishes from the dashboard.
   The page always works without this: if nothing was published, or the server cannot be reached, it stays as written in the HTML. */
window.AngelSite = (() => {
  'use strict';
  const API = location.hostname === 'localhost' ? 'http://localhost:8787' : 'https://angel-travels-dashboard.cbhavsar36.workers.dev';
  const KEY = 'angel-site';
  const $ = (s) => document.querySelector(s);
  const pic = (s) => (/^[a-f0-9]{32}$/.test(s) ? `${API}/api/photo/${s}` : /^[a-z0-9-]+\.jpg$/.test(s) ? `assets/img/${s}` : '');
  let last = null;
  try { last = JSON.parse(localStorage.getItem(KEY)); } catch { /* private mode */ }

  function setPhoto(sel, src) { const i = $(sel), u = src && pic(src); if (i && u && i.getAttribute('src') !== u) i.src = u; }
  function setText(el, text) {
    if (!el || !text || (el.getAttribute('aria-label') || el.textContent).replace(/\s+/g, ' ').trim() === text.replace(/\s+/g, ' ').trim()) return;
    if (el.querySelector('.sw')) { // the heading was already split into words for its animation
      el.setAttribute('aria-label', text);
      el.replaceChildren(...text.split(/\s+/).flatMap((w, i) => { const m = document.createElement('span'), s = document.createElement('span'); m.className = 'sw-mask'; m.setAttribute('aria-hidden', 'true'); s.className = 'sw'; s.style.setProperty('--w', i); s.textContent = w; m.append(s); return [m, ' ']; }));
    } else el.textContent = text;
  }
  function apply(d) {
    if (!d || !d.about) return;
    setText($('.about .section-title'), d.about.title);
    const p = document.querySelectorAll('.about-text');
    if (p[0]) setText(p[0], d.about.p1);
    if (p[1]) { p[1].hidden = !d.about.p2; setText(p[1], d.about.p2); }
    setPhoto('.hero-arch img', d.photos?.hero);
    setPhoto('.about-img-main img', d.photos?.about1);
    setPhoto('.about-img-small img', d.photos?.about2);
  }
  // Called once by main.js, just before the photo strip starts moving.
  function gallery(track) {
    const list = (last?.gallery || []).filter((g) => pic(g.src));
    if (list.length < 3) return;
    track.replaceChildren(...list.map((g) => {
      const f = document.createElement('figure'), i = document.createElement('img');
      f.className = 'g-card'; f.dataset.caption = g.caption || 'Angel Travels';
      i.src = pic(g.src); i.alt = g.caption || 'Angel Travels'; i.loading = 'lazy'; i.draggable = false;
      f.append(i); return f;
    }));
  }
  apply(last);
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 8000);
  const fresh = fetch(API + '/api/site', { signal: stop.signal }).then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (d) { last = d.about ? d : null; try { if (last) localStorage.setItem(KEY, JSON.stringify(d)); else localStorage.removeItem(KEY); } catch { /* private mode */ } apply(last); }
    return last;
  }).catch(() => last).finally(() => clearTimeout(timer));
  return { fresh, gallery, soon: Promise.race([fresh, new Promise((r) => setTimeout(r, 2500))]), rates: () => last?.rates };
})();
