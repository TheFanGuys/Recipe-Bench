// Highlighting on the reading page: pick a color and drag over the words. An eraser and undo work the same way.
// Marks are drawn behind the text, never inside it, so the text itself is not changed. Shared by The Forgotten Library and The Focus Word.
(() => {
'use strict';
const COLORS = [['Yellow', '#f2c14e'], ['Pink', '#ec6a86'], ['Green', '#46c08a'], ['Blue', '#48b4ff']];
const el = (t, c, s) => { const e = document.createElement(t); if (c) e.className = c; if (s != null) e.textContent = s; return e; };
const ICON = {
  undo: '<path d="M8.500 5 4.500 9l4 4M5 9h9.500a5 5 0 0 1 0 10H10"/>', prev: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>'
};
// Pens and an eraser standing in the bar, drawn to look like the real thing.
let made = 0;
function pen(c) {
  const n = 'pen' + ++made;
  return `<svg viewBox="0 0 30 58" width="30" height="58" aria-hidden="true"><defs><linearGradient id="${n}b"><stop offset="0" stop-color="#17181b"/><stop offset=".22" stop-color="#6b6e75"/><stop offset=".36" stop-color="#3a3c42"/><stop offset=".75" stop-color="#1c1d21"/><stop offset="1" stop-color="#090a0b"/></linearGradient><linearGradient id="${n}t"><stop offset="0" stop-color="#000" stop-opacity=".38"/><stop offset=".3" stop-color="#fff" stop-opacity=".45"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></linearGradient></defs>
  <path d="M10.500 14.500 19.500 5v14h-9z" fill="${c}"/><path d="M10.500 14.500 19.500 5v14h-9z" fill="url(#${n}t)"/><path d="M8.500 19h13l1.500 7H7z" fill="#26282c"/><path d="M8.500 19h13l1.500 7H7z" fill="url(#${n}b)" opacity=".8"/><rect x="5.500" y="26" width="19" height="34" rx="1.500" fill="url(#${n}b)"/><rect x="5.500" y="31" width="19" height="6" fill="${c}"/><rect x="5.500" y="31" width="19" height="6" fill="url(#${n}t)"/></svg>`;
}
const RUBBER = '<svg viewBox="0 0 36 58" width="36" height="58" aria-hidden="true"><defs><linearGradient id="rubA" x1="0" y1="0" x2="1" y2=".25"><stop offset="0" stop-color="#fffdf8"/><stop offset=".6" stop-color="#e6e1d8"/><stop offset="1" stop-color="#b9b2a6"/></linearGradient><linearGradient id="rubB"><stop offset="0" stop-color="#1d3f63"/><stop offset=".3" stop-color="#3f74a8"/><stop offset="1" stop-color="#16314e"/></linearGradient></defs><path d="M4 21q0-3 3-3.600L27.500 13q4.500-.6 4.500 3.500V33H4z" fill="url(#rubA)"/><path d="M4 21q0-3 3-3.600L27.500 13q4.500-.6 4.500 3.500" fill="none" stroke="#fff" stroke-opacity=".8"/><rect x="3" y="30" width="30" height="30" fill="url(#rubB)"/><rect x="3" y="35" width="30" height="2.500" fill="#fff" opacity=".85"/></svg>';
const svg = k => '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[k] + '</svg>';

// units(): the paragraphs or verses on show, in order. key(e): the number a mark is saved under. skip: parts that are not the text.
// get()/set(list): the saved marks of this page, each {v: key, s: first letter, e: end letter, c: color, id}.
function createMarks({stage, layer, units, key, skip, get, set, turn, onTool, measure = f => f(), point = (x, y) => [x, y]}) {
  const root = document.documentElement; let tool = null, past = [], drag = null, preview = null, tray = null;
  function nodes(u) { const w = document.createTreeWalker(u, NodeFilter.SHOW_TEXT, {acceptNode: n => n.parentElement.closest(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT}), out = []; let n, at = 0; while ((n = w.nextNode())) { out.push([n, at]); at += n.length; } return out; }
  // Where letters s to e of a unit are on the screen, one box for each line.
  function boxes(list, s, e) {
    const out = [], range = document.createRange();
    for (const [n, at] of list) {
      const a = Math.max(0, s - at), b = Math.min(n.length, e - at); if (a >= b) continue;
      range.setStart(n, a); range.setEnd(n, b);
      for (const r of range.getClientRects()) {
        if (r.width < .5) continue; const p = out[out.length - 1];
        if (p && Math.abs(p.bottom - r.bottom) < r.height * .5 && r.left > p.left - 2 && r.left - p.right < 26) { p.right = Math.max(p.right, r.right); p.top = Math.min(p.top, r.top); p.bottom = Math.max(p.bottom, r.bottom); }
        else out.push({left: r.left, right: r.right, top: r.top, bottom: r.bottom});
      }
    }
    return out;
  }
  function rects() {
    const list = preview || get(); if (!list.length) return [];
    const by = new Map(units().map(u => [String(key(u)), u])), cache = new Map(), out = [];
    for (const m of list) { const u = by.get(String(m.v)); if (!u) continue; if (!cache.has(u)) cache.set(u, nodes(u)); for (const r of boxes(cache.get(u), m.s, m.e)) out.push({...r, c: m.c}); }
    return out;
  }
  const dim = () => root.dataset.theme === 'dark' || (root.classList.contains('book') ? root.dataset.paper === 'night' : root.dataset.theme !== 'light'), strength = () => dim() ? .38 : .55;
  function draw() { measure(draw_); }
  function draw_() {
    const o = layer.getBoundingClientRect(), a = strength();
    layer.replaceChildren(...rects().map(r => { const d = el('i'); d.style.cssText = `left:${r.left - o.left - 1.5}px;top:${r.top - o.top}px;width:${r.right - r.left + 3}px;height:${r.bottom - r.top}px;background:${r.c};opacity:${a}`; return d; }));
  }
  // The same marks on the picture of a page that is being turned.
  function paint(g, ox, oy, w) { g.save(); g.globalAlpha = strength(); for (const r of rects()) if (r.right > ox && r.left < ox + w) { g.fillStyle = r.c; g.beginPath(); g.roundRect(r.left - ox - 1.5, r.top - oy, r.right - r.left + 3, r.bottom - r.top, 3); g.fill(); } g.restore(); }

  // Every word on screen now, in reading order.
  function words() { return measure(words_); }
  function words_() {
    const h = (stage.querySelector('.b-window') || stage).getBoundingClientRect(), v = h.width ? h : {left: 0, right: innerWidth, top: 0, bottom: innerHeight}, out = [];
    const seen = r => r.right > v.left && r.left < v.right && r.bottom > v.top && r.top < v.bottom;
    for (const u of units()) {
      if (![...u.getClientRects()].some(seen)) continue; const list = nodes(u), text = list.map(x => x[0].data).join('');
      for (const m of text.matchAll(/\S+/g)) { const bs = boxes(list, m.index, m.index + m[0].length); if (bs.some(seen)) out.push({u: key(u), s: m.index, e: m.index + m[0].length, bs, text, starts: seen(bs[0])}); }
    }
    return out;
  }
  const near = (ws, x, y) => { let best = -1, d = 1e9; ws.forEach((w, i) => { for (const b of w.bs) { const q = Math.max(b.left - x, 0, x - b.right) + 4 * Math.max(b.top - y, 0, y - b.bottom); if (q < d) { d = q; best = i; } } }); return d < 260 ? best : -1; };
  function spans(ws, a, b) { const out = []; for (const w of ws.slice(Math.min(a, b), Math.max(a, b) + 1)) { const p = out[out.length - 1]; if (p && p.v === w.u) p.e = w.e; else out.push({v: w.u, s: w.s, e: w.e, text: w.text}); } return out; }
  function without(list, sp) { let out = list; for (const q of sp) out = out.flatMap(m => String(m.v) !== String(q.v) || m.e <= q.s || m.s >= q.e ? [m] : [m.s < q.s && {...m, e: q.s}, m.e > q.e && {...m, s: q.e}].filter(Boolean)); return out.filter(m => m.e > m.s); }
  function change(list, sp, c) {
    const out = without(list, sp); if (c === 'erase') return out;
    const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    for (const q of sp) { // marks of one color that touch become one mark
      let {s, e} = q; for (let i = out.length; i--;) { const m = out[i]; if (String(m.v) !== String(q.v) || m.c !== c) continue; if (m.e <= s && !q.text.slice(m.e, s).trim() || m.s >= e && !q.text.slice(e, m.s).trim()) { s = Math.min(s, m.s); e = Math.max(e, m.e); out.splice(i, 1); } }
      out.push({v: q.v, s, e, c, id});
    }
    return out;
  }
  function commit(sp) { const was = get(), now = change(was, sp, tool); if (JSON.stringify(was) !== JSON.stringify(now)) { past.push(was); if (past.length > 60) past.shift(); set(now); } preview = null; draw(); state(); }
  function undo() { if (!past.length) return; set(past.pop()); draw(); state(); }

  stage.addEventListener('pointerdown', e => {
    if (!tool || !e.isPrimary || e.button) return; e.stopImmediatePropagation(); e.preventDefault();
    const ws = words(), at = near(ws, ...point(e.clientX, e.clientY)); if (at < 0) return; drag = {id: e.pointerId, ws, from: at, to: at}; show();
  }, true);
  const show = () => { preview = change(get(), spans(drag.ws, drag.from, drag.to), tool); draw(); };
  // These stop the page from turning but still let the book view hear that a finger moved or left. If it does not,
  // it goes on counting that finger and takes the next touch for a pinch.
  addEventListener('pointermove', e => { if (!drag || e.pointerId !== drag.id) return; e.stopPropagation(); const at = near(drag.ws, ...point(e.clientX, e.clientY)); if (at >= 0 && at !== drag.to) { drag.to = at; show(); } }, true);
  addEventListener('pointerup', e => { if (!drag || e.pointerId !== drag.id) return; e.stopPropagation(); const d = drag; drag = null; commit(spans(d.ws, d.from, d.to)); }, true);
  addEventListener('pointercancel', e => { if (!drag || e.pointerId !== drag.id) return; drag = null; preview = null; draw(); }, true);
  stage.addEventListener('click', e => { if (tool) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);

  // Words already selected by hand take the color straight away.
  function useSelection() { const s = getSelection(); if (!s.rangeCount || s.isCollapsed) return; const r = s.getRangeAt(0), all = []; for (const u of units()) { if (!r.intersectsNode(u)) continue; const list = nodes(u), text = list.map(x => x[0].data).join(''); for (const m of text.matchAll(/\S+/g)) { const mid = m.index + (m[0].length >> 1), n = list.findLast(x => x[1] <= mid); if (n && r.isPointInRange(n[0], mid - n[1])) all.push({u: key(u), s: m.index, e: m.index + m[0].length, text}); } } s.removeAllRanges(); if (all.length) commit(spans(all, 0, all.length - 1)); }
  function pick(t) { tool = t; root.classList.toggle('marking', !!t); if (t && t !== 'erase') useSelection(); else if (t) getSelection().removeAllRanges(); state(); onTool?.(t); }
  function state() { if (!tray) return; for (const b of tray.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', b.dataset.tool === tool); tray.querySelector('.m-undo').disabled = !past.length; }
  function makeTray() {
    tray = el('div', 'm-tray'); tray.setAttribute('role', 'toolbar'); tray.setAttribute('aria-label', 'Highlighter');
    const add = (c, label, html, go) => { const b = el('button', c); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label; b.innerHTML = html; b.onclick = go; tray.append(b); return b; };
    add('m-turn', 'Page back', svg('prev'), () => turn(-1));
    for (const [name, c] of COLORS) { const b = add('m-color', name + ' highlighter', pen(c), () => pick(tool === c ? null : c)); b.dataset.tool = c; b.style.setProperty('--c', c); b.onpointerdown = e => e.preventDefault(); }
    add('m-rubber', 'Eraser', RUBBER, () => pick(tool === 'erase' ? null : 'erase')).dataset.tool = 'erase'; add('m-undo', 'Undo', svg('undo'), undo);
    add('m-turn', 'Next page', svg('next'), () => turn(1)); add('m-done', 'Done', 'Done', () => pick(null)); state(); return tray;
  }
  return {draw, paint, words, cancel() { if (drag) { drag = null; preview = null; draw(); } }, makeTray, COLORS, get on() { return !!tool; }, open() { pick(COLORS[0][1]); }, close() { pick(null); }, reset() { past = []; drag = preview = null; state(); },
    find(v, s) { const u = units().find(u => String(key(u)) === String(v)); if (!u) return null; const n = nodes(u).findLast(x => x[1] <= s); if (!n) return u; const r = document.createRange(), at = Math.min(s - n[1], n[0].length - 1); r.setStart(n[0], Math.max(0, at)); r.setEnd(n[0], Math.max(0, at) + 1); return r; },
    textOf(v, s, e) { const u = units().find(u => String(key(u)) === String(v)); return u ? nodes(u).map(x => x[0].data).join('').slice(s, e).replace(/\s+/g, ' ') : ''; }};
}

// The desk and the reading lamp. b: brightness 0 to 100. w: warmth 0 to 100. x: where the lamp stands, -100 left to 100 right.
const LAMP = {b: 80, w: 55, x: 72, style:'bronze'}, STYLES = [['bronze','Vintage','lamp-real.webp'],['green','Banker','lamp-2.webp'],['black','Modern','lamp-modern.webp'],['brass','Brass','lamp-brass.webp'],['bar','Linear','lamp-bar.webp'],['spot','Spot','lamp-spot.webp'],['shade','Arc','lamp-shade.webp'],['twin','Twin','lamp-twin.webp'],['none','Hidden',null]], LOOKS = [['Daylight', {b: 100, w: 8}], ['Evening', {b: 80, w: 55}], ['Night', {b: 42, w: 82}]];
const LEVELS = [30, 50, 65, 80, 100];
const clean = v => { const o = {}; for (const k of ['b','w','x']) { const n = Number(v?.[k]); o[k] = Number.isFinite(n) ? Math.max(k === 'x' ? -100 : 0, Math.min(100, n)) : LAMP[k]; } o.style=STYLES.some(a=>a[0]===v?.style)?v.style:LAMP.style;return o; };
function createLamp(scene) {
  const room = el('div', 'b-room'), foot = el('button', 'b-foot'), light = el('div', 'b-light'), glow = el('div', 'b-glow');
  for (const e of [room, light, glow]) e.setAttribute('aria-hidden', 'true'); room.append(glow);scene.prepend(room);scene.append(light,foot);foot.type='button';foot.title='Tap for brightness. Hold and slide to move.';
  let reach = .6; // how far the lamp travels for each step of x, in percent of the desk
  const draw = v => {
    const {b, w, x, style} = clean(v), t=b/100, h=w/100, mix=(p,q,k)=>p+(q-p)*k;
    // A reading lamp illuminates a finite area. Add neutral ambient reflection and
    // a broad, asymmetrical key-light falloff. The dark edge is deliberately not black.
    const px=50+x*.52, near=mix(.60,1,t**.28), far=mix(.24,.91,t**3.0);
    const deskNear=[mix(102,235,t),mix(103,222,t)-16*h,mix(108,204,t)-42*h],deskFar=[mix(31,76,t),mix(34,78,t),mix(37,80,t)];
    const rgb=a=>'rgb('+a.map(Math.round).join(',')+')', dist=q=>rgb(deskNear.map((a,i)=>mix(a,deskFar[i],q)));
    // Position the lamp's pool of light separately from the book; a dark desk stays dark outside that pool.
    room.style.backgroundImage=`radial-gradient(ellipse 87% 127% at ${px+Math.sign(x)*6}% -2%, ${dist(0)} 0%, ${dist(.08)} 24%, ${dist(.38)} 54%, ${dist(.81)} 88%, ${dist(1)} 100%)`;
    const c=(k,warm)=>'rgb('+[k*255,k*mix(253,232,h*warm),k*mix(250,180,h*warm)].map(n=>Math.round(n)).join(',')+')';
    light.style.background=`radial-gradient(ellipse 76% 137% at ${px}% -5%, ${c(near,1)} 0%, ${c(mix(near,far,.015),.90)} 17%, ${c(mix(near,far,.26),.65)} 38%, ${c(mix(near,far,.80),.24)} 76%, ${c(far,.08)} 100%)`;
    glow.style.background=`radial-gradient(ellipse 82% 95% at ${px}% 3%, rgba(255,${Math.round(mix(250,210,h))},${Math.round(mix(243,151,h))},${mix(.04,.18,t)}), rgba(210,177,121,${mix(.02,.08,t)}) 43%, transparent 100%)`;
    // A linear light is a broad strip, a spot is tightly focused and a twin fixture
    // blends two pools of illumination. These affect both the desk and printed pages.
    const field=(rx,ry,cx,cy,stops)=>`radial-gradient(ellipse ${rx}% ${ry}% at ${cx}% ${cy}%,${stops})`;
    const pStops=`${c(near,1)} 0%,${c(mix(near,far,.14),.72)} 35%,${c(mix(near,far,.68),.25)} 76%,${c(far,.08)} 100%`;
    const dStops=`${dist(0)} 0%,${dist(.1)} 28%,${dist(.55)} 73%,${dist(1)} 100%`;
    let anchor=50+x*.60;
    if(style==='bar'){
      anchor=50+x*.24;
      room.style.backgroundImage=field(126,90,anchor,0,`${dist(0)} 0%,${dist(.16)} 39%,${dist(.78)} 88%,${dist(1)} 100%`);
      light.style.background=field(132,116,anchor,2,pStops);
      glow.style.background=field(130,52,anchor,0,`rgba(255,${Math.round(mix(250,221,h))},${Math.round(mix(249,177,h))},${.20*t}),transparent 92%`);
    }else if(style==='spot'){
      anchor=50+x*.56; const aim=50+x*.32;
      room.style.backgroundImage=field(35,70,aim,33,`${dist(0)} 0%,${dist(.11)} 23%,${dist(.76)} 69%,${dist(1)} 100%`);
      const ambient=Math.max(.48,far),spotStops=`${c(near,1)} 0%,${c(mix(near,ambient,.16),.82)} 25%,${c(mix(near,ambient,.78),.32)} 68%,${c(ambient,.1)} 100%`;
      light.style.background=field(40,76,aim,39,spotStops);
      glow.style.background=field(34,64,aim,27,`rgba(255,${Math.round(mix(250,212,h))},${Math.round(mix(243,151,h))},${.22*t}),transparent 94%`);
    }else if(style==='shade'){
      anchor=50+x*.44;
      room.style.backgroundImage=field(108,145,anchor,5,dStops);
      light.style.background=field(120,158,anchor,4,`${c(near,.78)} 0%,${c(mix(near,far,.08),.55)} 35%,${c(mix(near,far,.48),.23)} 77%,${c(far,.08)} 100%`);
      glow.style.background=field(110,122,anchor,8,`rgba(255,${Math.round(mix(250,226,h))},${Math.round(mix(247,175,h))},${.16*t}),transparent`);
    }else if(style==='twin'){
      anchor=50+x*.18;const a=anchor-22,z=anchor+22;
      const dg=q=>field(52,98,q,8,`${dist(0)} 0%,${dist(.20)} 27%,transparent 92%`);
      room.style.backgroundImage=dg(a)+','+dg(z)+','+field(120,120,anchor,6,`${dist(.57)},${dist(1)}`);
      const translucent=(k,alpha)=>`rgba(${Math.round(k*255)},${Math.round(k*mix(253,234,h))},${Math.round(k*mix(251,188,h))},${alpha})`;
      const lp=q=>field(49,108,q,6,`${translucent(near,.96)} 0%,${translucent(mix(near,far,.18),.88)} 36%,${translucent(mix(near,far,.72),.30)} 78%,transparent`);
      light.style.background=lp(a)+','+lp(z)+','+c(Math.max(.48,far),.12);
      const gp=q=>field(44,86,q,6,`rgba(255,${Math.round(mix(250,220,h))},${Math.round(mix(244,175,h))},${.23*t}),transparent`);
      glow.style.background=gp(a)+','+gp(z);
    }
    reach={bar:.24,spot:.56,shade:.44,twin:.18}[style]||.6;foot.setAttribute('aria-label','Reading lamp, brightness '+Math.round(b)+'%. Tap to change, arrow keys to move.');
    foot.dataset.style=style;foot.hidden=style==='none';
    foot.style.left = anchor+'%'; foot.style.setProperty('--flip',x<0?-1:1);foot.style.setProperty('--lamp-lit',t.toFixed(3));
  };
  // On the lamp itself: a tap steps through five levels, dimmest again after the brightest. Touch and hold, then slide, moves it.
  // box is the lampPanel, which keeps the settings. The full menu opens from the lamp button in the top bar.
  draw.touch = box => {
    let g = null, spent = false;
    const move = x => { const most = Math.min(100, 45 / reach); box.change({x: Math.round(Math.max(-most, Math.min(most, x)))}); };
    const hold = () => { if (!g || g.held) return; g.held = true; g.from = g.x; g.at = box.value.x; spent = true; foot.classList.add('held'); };
    const end = () => { if (!g) return; clearTimeout(g.wait); g = null; foot.classList.remove('held'); document.documentElement.classList.remove('lamp-touch'); };
    foot.addEventListener('pointerdown', e => { if (!e.isPrimary || e.button) return; spent = false; g = {id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, mouse: e.pointerType === 'mouse', wait: setTimeout(hold, 320)}; document.documentElement.classList.add('lamp-touch'); try { foot.setPointerCapture(e.pointerId); } catch {} });
    foot.addEventListener('pointermove', e => {
      if (!g || e.pointerId !== g.id) return; g.x = e.clientX; g.y = e.clientY;
      if (!g.held) { if (Math.hypot(g.x - g.sx, g.y - g.sy) < 9) return; spent = true; if (!g.mouse) { end(); return; } g.x = g.sx; hold(); g.x = e.clientX; }
      move(g.at + (g.x - g.from) / scene.clientWidth * 100 / reach);
    });
    foot.addEventListener('pointerup', end); foot.addEventListener('pointercancel', () => { spent = true; end(); });
    foot.addEventListener('touchmove', e => { if (g?.held && e.cancelable) e.preventDefault(); }, {passive: false});
    foot.addEventListener('contextmenu', e => e.preventDefault());
    foot.addEventListener('click', e => { if (spent && e.detail) return; box.change({b: LEVELS.find(n => n > box.value.b) || LEVELS[0]}); });
    foot.addEventListener('keydown', e => { const d = e.key === 'ArrowLeft' ? -10 : e.key === 'ArrowRight' ? 10 : 0; if (d) { e.preventDefault(); e.stopPropagation(); move(box.value.x + d); } });
  };
  return draw;
}
function lampPanel(value, on, zoom) {
  let v = clean(value); const box = el('div', 'm-lamp'), looks = el('div', 'm-looks'), styles=el('div','m-styles'), inputs = {};
  const syncStyles=()=>{for(const b of styles.children)b.setAttribute('aria-pressed',b.dataset.style===v.style);};
  const change = p => { v = clean({...v, ...p}); for (const k in inputs) inputs[k].value = v[k]; for (const b of looks.children) b.setAttribute('aria-pressed', b.look.b === v.b && b.look.w === v.w); syncStyles();on(v); };
  box.change = change; Object.defineProperty(box, 'value', {get: () => v});
  for (const [name, look] of LOOKS) { const b = el('button', '', name); b.type = 'button'; b.look = look; b.onclick = () => change(look); looks.append(b); }
  const heading=el('div','m-style-head'), reset=el('button','m-style-reset','Reset');reset.type='button';reset.setAttribute('aria-label','Reset lamp appearance and lighting');reset.onclick=()=>{change({...LAMP});};heading.append(el('span','','Lamp style'),reset);
  styles.setAttribute('role','group');styles.setAttribute('aria-label','Lamp style');
  for(const [id,name,file] of STYLES){const b=el('button','m-style'),i=el('i');b.type='button';b.dataset.style=id;b.setAttribute('aria-label',name+' lamp');if(file){const img=new Image();img.alt='';img.src='reader-art/'+file;img.width=54;img.height=54;img.decoding='async';i.append(img);}else{i.innerHTML='<svg viewBox="0 0 40 40" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="20" cy="20" r="10"/><path d="M20 3v5m0 24v5M3 20h5m24 0h5M8 8l4 4m16 16 4 4M32 8l-4 4M12 28l-4 4"/></svg>';}b.append(i,el('span','',name));b.onclick=()=>change({style:id});styles.append(b);}
  box.append(el('b', '', zoom ? 'Lamp and desk' : 'Reading lamp'));syncStyles();
  for (const [k, name, a, z, lo] of [['b', 'Brightness', 'Dim', 'Bright', 0], ['w', 'Warmth', 'White', 'Amber', 0], ['x', 'Lamp position', 'Left', 'Right', -100]]) {
    const l = el('label', 'm-' + k), i = inputs[k] = el('input'), ends = el('span'); i.type = 'range'; i.min = lo; i.max = 100; i.step = 1; i.setAttribute('aria-label', name); i.oninput = () => change({[k]: Number(i.value)}); ends.append(el('small', '', a), el('small', '', z)); l.append(el('em', '', name), i, ends);box.append(l);if(k==='b')box.append(looks,heading,styles);
  }
  for (const k in inputs) inputs[k].value = v[k]; for (const b of looks.children) b.setAttribute('aria-pressed', b.look.b === v.b && b.look.w === v.w);
  if (zoom) { // zoom: {get, set}. The slider runs from the whole desk to up close, with the usual size in the middle.
    const l = el('label', 'm-z'), i = el('input'), ends = el('span'), out = z => z < 1 ? (z - 1) / .64 * 100 : (z - 1) / 1.6 * 100, into = n => n < 0 ? 1 + n / 100 * .64 : 1 + n / 100 * 1.6;
    i.type = 'range'; i.min = -100; i.max = 100; i.setAttribute('aria-label', 'Zoom'); ends.append(el('small', '', 'More desk'), el('small', '', 'Closer')); l.append(el('em', '', 'Zoom'), i, ends); box.append(l);
    let late; box.showZoom = () => { i.value = Math.round(out(zoom.get())); }; i.oninput = () => { clearTimeout(late); late = setTimeout(() => zoom.set(into(Math.abs(i.value) < 7 ? 0 : Number(i.value))), 60); }; box.showZoom();
  }
  return box;
}
// The first version kept one number, -100 daylight to 100 lamp.
const fromOld = n => !Number(n) ? {...LAMP} : n < 0 ? clean({b: 80 - .2 * n, w: 55 + .47 * n}) : clean({b: 80 - .4 * n, w: 55 + .35 * n});
// A small window that opens from a button and closes on a tap anywhere else.
function popover(button, panel) {
  const show = v => { panel.hidden = !v; button.setAttribute('aria-expanded', v); }; show(false);
  button.addEventListener('click', () => show(panel.hidden));
  addEventListener('pointerdown', e => { if (!panel.hidden && !panel.contains(e.target) && !button.contains(e.target)) show(false); }, true);
  addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) { show(false); button.focus(); } }); return show;
}
globalThis.ReaderMarks = {createMarks, createLamp, lampPanel, fromOld, popover};
})();
