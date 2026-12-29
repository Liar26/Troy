// An optional enhancement. The overlay is hidden in HTML until setup succeeds.
(() => {
  'use strict';
  const pre = document.getElementById('pre');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const key = 'troy.introDate';
  const preview = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  let playedOn;
  let animation, solidTimer, endTimer, removalTimer;

  function finish(event) {
    if (pre.hidden || pre.classList.contains('gone')) return;
    if (event?.type === 'keydown') {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    cancelAnimationFrame(animation);
    clearTimeout(solidTimer);
    clearTimeout(endTimer);
    document.removeEventListener('keydown', finish, true);
    pre.removeEventListener('click', finish);
    motion.removeEventListener('change', finish);
    document.documentElement.classList.remove('intro-playing');
    pre.classList.add('gone');
    if (event?.type === 'keydown') document.querySelector('.skip')?.focus({ preventScroll: true });
    if (motion.matches) pre.hidden = true;
    else removalTimer = setTimeout(() => { pre.hidden = true; }, 460);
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

  function play() {
    if (location.pathname !== '/' || !pre.hidden) return;
    const date = new Date();
    const today = [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');
    // A fresh local Home load replays the intro, never an in-page return to Home.
    if (playedOn === today) return;
    try {
      if (!preview && localStorage.getItem(key) === today) return;
    } catch { /* The in-page guard also works with storage disabled. */ }
    function started() {
      playedOn = today;
      if (!preview) {
        try { localStorage.setItem(key, today); } catch { /* Storage is optional. */ }
      }
    }

    try {
      const reduced = motion.matches;
      clearTimeout(removalTimer);
      pre.classList.remove('gone', 'solid');
      pre.hidden = false;
      endTimer = setTimeout(finish, reduced ? 850 : 4550);
      document.documentElement.classList.add('intro-playing');
      document.addEventListener('keydown', finish, true);
      pre.addEventListener('click', finish);
      motion.addEventListener('change', finish);
      if (reduced) {
        pre.classList.add('solid');
        started();
        return;
      }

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
      const start = performance.now();
      function draw(now) {
        const t = (now - start) / 1000;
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
        if (t < 4.55) animation = requestAnimationFrame(draw);
      }
      animation = requestAnimationFrame(draw);
      solidTimer = setTimeout(() => pre.classList.add('solid'), 3600);
      started();
    } catch { finish(); }
  }

  window.addEventListener('pagehide', finish);
  window.addEventListener('popstate', finish);
  document.addEventListener('troy:home', play);
  play();
})();
