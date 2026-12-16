/* TROY — clean three-shot opening, local artwork, once per tab. */
(() => {
  'use strict';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (motion.matches || document.hidden || document.getElementById('troy-intro')) return;
  try {
    if (sessionStorage.getItem('troy.intro.seen.v3')) return;
    sessionStorage.setItem('troy.intro.seen.v3', '1');
  } catch { /* Storage unavailable: once per document. */ }
  const start = performance.now();
  const overlay = document.createElement('div');
  overlay.id = 'troy-intro';
  overlay.setAttribute('aria-hidden', 'true');
  const fallback = document.createElement('span');
  fallback.className = 'troy-intro-fallback';
  fallback.textContent = 'TROY';
  overlay.append(fallback);
  const names = ['crown', 'lion', 'dragon'];
  const frames = names.map(name => {
    const frame = document.createElement('div');
    frame.className = 'troy-intro-frame troy-intro-' + name;
    frame.hidden = true;
    const img = document.createElement('img');
    img.alt = ''; img.decoding = 'async'; img.loading = 'eager';
    frame.append(img); overlay.append(frame);
    return {frame, img, ready: false};
  });
  let phase = 0, finished = false;
  const timers = [];
  const later = (fn, ms) => timers.push(setTimeout(fn, Math.max(0, ms - (performance.now() - start))));
  function paint() {
    if (finished || !frames[phase].ready) return;
    // Atomic cut: no simultaneous visible artwork, no per-frame opacity animation.
    frames.forEach((entry, i) => { entry.frame.hidden = i !== phase; });
    fallback.hidden = true;
  }
  function finish(immediate = false) {
    if (finished) { if (immediate) overlay.remove(); return; }
    finished = true; timers.forEach(clearTimeout);
    window.removeEventListener('keydown', onKey, true);
    document.removeEventListener('focusin', onFocus, true);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    motion.removeEventListener?.('change', onMotion);
    if (immediate || motion.matches) { overlay.remove(); return; }
    overlay.classList.add('troy-intro-leaving');
    setTimeout(() => overlay.remove(), Math.max(0, Math.min(200, 3000 - (performance.now() - start))));
  }
  function onKey(e) { if (e.key === 'Escape' || e.key === 'Tab') finish(true); }
  function onFocus() { finish(true); }
  function onVisibility() { if (document.hidden) finish(true); }
  function onPageHide() { finish(true); }
  function onMotion(e) { if (e.matches) finish(true); }
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('focusin', onFocus, true);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  motion.addEventListener?.('change', onMotion);
  document.body.append(overlay);
  frames.forEach((entry, i) => {
    entry.img.addEventListener('load', async () => {
      try { await entry.img.decode(); } catch { return; }
      entry.ready = true;
      // Never go backwards or flash a stale frame if a download arrives late.
      if (i === phase) paint();
    }, {once:true});
    entry.img.src = '/troy-intro/' + names[i] + '.webp';
  });
  later(() => { phase = 1; paint(); }, 900);
  later(() => { phase = 2; paint(); }, 1800);
  later(() => finish(), 2800);
  // Independent hard stop, even if decoding or site loading is slow.
  setTimeout(() => overlay.remove(), Math.max(0, 3000 - (performance.now() - start)));
})();
