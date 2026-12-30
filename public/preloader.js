// A new Home document owns one intro. In-page navigation never replays it.
(() => {
  'use strict';
  if (location.pathname !== '/') return;
  const pre = document.getElementById('pre');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const key = 'troy.introDate';
  const date = new Date();
  const today = [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');
  let first = true;
  try {
    first = localStorage.getItem(key) !== today;
    localStorage.setItem(key, today);
  } catch {
    // A refresh can still use the shorter intro when storage is unavailable.
    first = performance.getEntriesByType('navigation')[0]?.type !== 'reload';
  }

  const duration = first ? 5000 : 3000;
  const gatherTime = duration - 700; // Leave the final 700 ms for the mark's crossfade.
  let start, animation, endTimer, removalTimer, dismissed = false;
  let ready = false, animated = !motion.matches, complete = false;
  let resolveIntro;
  const finished = new Promise(resolve => { resolveIntro = resolve; });
  window.troyIntro = {
    finished,
    ready() { ready = true; check(); }
  };

  const behind = document.querySelectorAll('body > :is(a, header, main, footer, #modal-root)');
  behind.forEach(el => { el.inert = true; });
  document.documentElement.classList.add('intro-playing');
  pre.hidden = false;
  document.documentElement.classList.remove('intro-pending');
  // Count from navigation, including script download and parsing time.
  const deadline = setTimeout(hide, Math.max(0, 10000 - performance.now()));
  window.addEventListener('pagehide', hide, { once: true });
  window.addEventListener('popstate', leaveHome);
  motion.addEventListener('change', still);

  function leaveHome() {
    if (location.pathname !== '/') hide();
  }
  function hide() {
    cancelAnimationFrame(animation);
    clearTimeout(endTimer);
    clearTimeout(removalTimer);
    clearTimeout(deadline);
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('popstate', leaveHome);
    motion.removeEventListener('change', still);
    pre.hidden = true;
    document.documentElement.classList.remove('intro-playing');
    behind.forEach(el => { el.inert = false; });
    resolveIntro();
  }
  function check() {
    if (!ready || !complete || dismissed || pre.hidden) return;
    dismissed = true;
    if (!animated) return hide();
    pre.classList.add('gone');
    removalTimer = setTimeout(hide, 460);
  }
  // Time the minimum from the first frame, independently of Home's load time.
  function begin(now) {
    start = now;
    endTimer = setTimeout(() => {
      complete = true;
      check();
    }, duration);
  }
  function still() {
    cancelAnimationFrame(animation);
    animated = false;
    pre.classList.add('solid', 'still');
    if (start === undefined) begin(performance.now());
    if (dismissed) hide();
  }

  // Sample only the wordmark area. Clip each path to its SVG viewport, including
  // the R and Y strokes that deliberately extend beyond the edges.
  function targets() {
    const box = pre.querySelector('.mark').getBoundingClientRect();
    const mask = document.createElement('canvas');
    mask.width = Math.ceil(box.width);
    mask.height = Math.ceil(box.height);
    const ctx = mask.getContext('2d');
    for (const part of pre.querySelectorAll('.mark > *')) {
      const rect = part.getBoundingClientRect();
      ctx.save();
      ctx.translate(rect.left - box.left, rect.top - box.top);
      if (part.matches('i')) {
        ctx.fillRect(0, 0, rect.width, rect.height);
      } else {
        ctx.beginPath();
        ctx.rect(0, 0, rect.width, rect.height);
        ctx.clip();
        ctx.scale(rect.height / 100, rect.height / 100);
        ctx.lineWidth = 15;
        const symbol = document.querySelector(part.querySelector('use').getAttribute('href'));
        const path = symbol.querySelector('path');
        if (path) ctx.stroke(new Path2D(path.getAttribute('d')));
        else {
          const o = symbol.querySelector('rect');
          const [x, y, w, h, radius] = ['x', 'y', 'width', 'height', 'rx'].map(k => Number(o.getAttribute(k)));
          ctx.beginPath();
          ctx.roundRect(x, y, w, h, radius);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    const points = [];
    const pixels = ctx.getImageData(0, 0, mask.width, mask.height).data;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] > 128) {
        const pixel = i / 4;
        points.push([box.left + pixel % mask.width, box.top + Math.floor(pixel / mask.width)]);
      }
    }
    for (let i = points.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [points[i], points[j]] = [points[j], points[i]];
    }
    return points.slice(0, 2600);
  }

  if (!animated) return still();
  try {
    const canvas = pre.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const width = pre.clientWidth, height = pre.clientHeight;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = width * scale;
    canvas.height = height * scale;
    ctx.scale(scale, scale);
    const palette = ['#f3ecdd', '#d9c7a3', '#b99b6d', '#ffffff'];
    const dust = targets().map(([x, y], i) => ({
      x: Math.random() * width, y: Math.random() * height,
      tx: x + Math.random(), ty: y + Math.random(),
      delay: .7 + Math.random() * 1.1, phase: Math.random() * 2 * Math.PI,
      drift: 14 + Math.random() * 34, size: .8 + Math.random() * 1.7, colour: palette[i % 4]
    }));
    function draw() {
      const now = performance.now();
      if (start === undefined) begin(now);
      const elapsed = now - start;
      // The last particle starts at 1.8 and takes 1.9 to reach the mark.
      const t = elapsed * 3.7 / gatherTime;
      const fade = Math.min(1, t / .8);
      ctx.clearRect(0, 0, width, height);
      for (const p of dust) {
        const progress = Math.max(0, Math.min(1, (t - p.delay) / 1.9));
        const m = progress < .5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;
        const fx = p.x + Math.sin(t * .7 + p.phase) * p.drift;
        const fy = p.y + Math.cos(t * .55 + p.phase) * p.drift - t * 9;
        const swirl = Math.sin(m * Math.PI) * p.drift * 1.4;
        const x = fx + (p.tx - fx) * m + Math.cos(p.phase) * swirl;
        const y = fy + (p.ty - fy) * m + Math.sin(p.phase) * swirl;
        ctx.globalAlpha = fade * (.6 + .4 * m);
        ctx.fillStyle = p.colour;
        const size = p.size + (1.4 - p.size) * m;
        ctx.fillRect(x, y, size, size);
      }
      ctx.fillStyle = '#d9c7a3';
      for (let j = 0; j < 260; j++) {
        const x = (j * .618 % 1) * width + Math.sin(t * .4 + j) * 20;
        const y = (j * .367 % 1) * height - t * (6 + j % 9);
        ctx.globalAlpha = fade * (.15 + .35 * Math.abs(Math.sin(t + j)));
        ctx.fillRect(x, (y % height + height) % height, 1 + j % 2, 1 + j % 2);
      }
      if (elapsed >= gatherTime && !pre.classList.contains('solid')) pre.classList.add('solid');
      if (elapsed < duration) animation = requestAnimationFrame(draw);
    }
    animation = requestAnimationFrame(draw);
  } catch { still(); }
})();
