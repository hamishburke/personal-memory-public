// Runs in the stage page. Nothing moves by itself: the recorder calls film.at(t) for each frame.
window.film = (({ LENGTH, PACE, FOLD, captions, camera, cursor, actions }) => {
  const $ = (id) => document.getElementById(id);
  const frame = $('app');
  const page = () => frame.contentDocument;
  function find(selector) {
    const [, before, text, after] = selector.match(/^(.*?):has-text\((.*?)\)(.*)$/) ?? [];
    if (text === undefined) return page().querySelector(selector);
    const match = [...page().querySelectorAll(before)].find((e) => e.textContent.includes(text));
    if (!match || !after) return match;
    return find.call(null, after.trim()) && [...match.querySelectorAll(after.trim().replace(/:has-text\(.*\)$/, ''))].find((e) => { const t = after.match(/:has-text\((.*)\)$/)?.[1]; return !t || e.textContent.includes(t); });
  }
  const last = new Map();
  function centre(selector) {
    const element = find(selector);
    if (element) { const r = element.getBoundingClientRect(); last.set(selector, [r.left + r.width / 2, r.top + r.height / 2]); }
    return last.get(selector) ?? [720, 420];
  }
  const ease = (x) => x < .5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
  const mix = (a, b, x) => a + (b - a) * x;
  function between(keys, t) {
    let i = keys.findLastIndex((k) => k[0] <= t);
    if (i < 0) i = 0;
    const from = keys[i], to = keys[i + 1] ?? from;
    return [from, to, to === from || t < from[0] ? 0 : ease((t - from[0]) / (to[0] - from[0]))];
  }
  // The page's longer timers, such as clearing a message, run on the film's clock.
  const timers = [], wait = frame.contentWindow.setTimeout;
  let clock = 0;
  frame.contentWindow.setTimeout = (run, ms = 0, ...rest) => ms < 1000 ? wait(run, ms, ...rest) : -timers.push({ run, at: clock + ms / 1000 / PACE / 2 });
  const clear = frame.contentWindow.clearTimeout;
  frame.contentWindow.clearTimeout = (n) => n < 0 ? void (timers[-n - 1].run = null) : clear(n);

  const started = new Map();
  function animate(t) {
    for (const a of [...page().getAnimations(), ...document.getAnimations()]) {
      if (!started.has(a)) { a.pause(); started.set(a, t); }
      const end = a.effect.getComputedTiming().endTime, at = (t - started.get(a)) * 1000 * PACE;
      if (at >= end) a.finish(); else a.currentTime = at;
    }
  }
  const done = new Set(), typing = [];
  const set = (element, value) => {
    const proto = element.tagName === 'TEXTAREA' ? frame.contentWindow.HTMLTextAreaElement : frame.contentWindow.HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(element, value);
    element.dispatchEvent(new frame.contentWindow.Event('input', { bubbles: true }));
  };
  let clicked = -9, clickedAt = [0, 0];
  const missing = [];
  return {
    missing,
    async at(t) {
      clock = t;
      for (const timer of timers) if (timer.run && timer.at <= t) { const { run } = timer; timer.run = null; run(); }
      let acted = false;
      for (const step of actions) {
        const [when, kind, selector, extra, length] = step;
        if (when > t || done.has(step)) continue;
        done.add(step); acted = true;
        const element = find(selector);
        if (!element) { missing.push(`${when} ${selector}`); continue; }
        const w = frame.contentWindow;
        if (kind === 'click') { if (extra) await fetch(extra); clickedAt = centre(selector); clicked = t; element.click(); }
        else if (kind === 'type') { element.focus({ preventScroll: true }); typing.push({ element, text: extra, from: when, length }); }
        else element.dispatchEvent(new w.PointerEvent({ enter: 'pointerenter', leave: 'pointerleave', over: 'pointerover' }[kind], { bubbles: kind === 'over' }));
      }
      for (const job of typing) if (job.element.isConnected && t <= job.from + job.length + .1) {
        const n = Math.min(job.text.length, Math.ceil((t - job.from) / job.length * job.text.length));
        const value = job.text.slice(0, n);
        if (job.element.value !== value) set(job.element, value);
      }
      if (acted) await new Promise((r) => setTimeout(r, 350)); // the page's own requests to finish
      animate(t);

      // Camera: keep the subject centred, but never show past the page's edge.
      const [a, b, x] = between(camera, t);
      const view = ([, scale, target]) => { const [cx, cy] = target ? centre(target) : [720, 420]; const hold = (v, size) => Math.min(0, Math.max(size - size * scale, v)); return [scale, hold(720 - cx * scale, 1440), hold(420 - cy * scale, 840)]; };
      const va = view(a), vb = view(b), [scale, left, top] = va.map((v, i) => mix(v, vb[i], x));
      $('camera').style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
      const put = ([px, py]) => [px * scale + left, py * scale + top];

      const [c, d, y] = between(cursor, t);
      const spot = ([, target, px, py]) => target ? centre(target) : [px, py];
      const pa = spot(c), pb = spot(d), [px, py] = put([mix(pa[0], pb[0], y), mix(pa[1], pb[1], y)]);
      const press = Math.max(0, 1 - Math.abs(t - clicked - .06) / .12);
      $('cursor').style.transform = `translate(${px - 4}px, ${py - 2}px) scale(${1.25 - press * .2})`;
      $('cursor').style.opacity = Math.min(1, Math.max(0, (t - .2) / .2));
      const ring = (t - clicked) / .35, [rx, ry] = put(clickedAt);
      $('ring').style.transform = `translate(${rx}px, ${ry}px) scale(${.4 + Math.min(1, ring) * 1.1})`;
      $('ring').style.opacity = ring >= 0 && ring < 1 ? (1 - ring) * .7 : 0;

      const words = captions.find(([from, to]) => t >= from && t < to);
      $('caption').textContent = words?.[2] ?? '';
      if (words) {
        const into = Math.min(1, (t - words[0]) / .2), out = words[1] >= LENGTH ? 1 : Math.min(1, (words[1] - t) / .1);
        $('caption').style.opacity = Math.min(into, out);
        $('caption').style.transform = `translateY(${(1 - ease(into)) * 22}px)`;
      }
      if ($('first')) $('first').style.opacity = Math.max(0, 1 - (LENGTH - t) / FOLD);
      await new Promise((r) => requestAnimationFrame(r));
    },
  };
})(window.SHOTS);
