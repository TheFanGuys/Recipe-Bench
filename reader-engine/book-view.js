// The open-book view: turns the reading page into paper pages that curl over with a finger, a tap or an arrow key.
// The words on screen are always the real page text, so selecting, search marks, notes and screen readers keep working.
// Only while a page is in the air is it drawn as a picture, bent and lit with WebGL.
const root = document.documentElement, PI = Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), smooth = t => t * t * (3 - 2 * t);
const make = c => { const e = document.createElement('canvas'); e.className = c || ''; e.setAttribute('aria-hidden', 'true'); return e; };
const PAPER = {
  aged:  {page: '#f5ebd7', ink: '#28251f', faint: 'rgba(70,55,34,.68)', edge: [239,227,204], stain: '120,72,20', grain: 1},
  white: {page: '#fcfaf4', ink: '#211d17', faint: 'rgba(50,42,30,.6)', edge: [240,234,220], stain: '120,95,55', grain: .5},
  night: {page: '#1d1a16', ink: '#cfc5b3', faint: 'rgba(207,197,179,.55)', edge: [78,70,58], stain: '0,0,0', grain: .55}
};

// ---- paper grain, made once
let grainTile;
function grain() {
  if (grainTile) return grainTile;
  const n = 256, c = make(), g = c.getContext('2d'); c.width = c.height = n;
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const d = g.createImageData(n, n);
  for (let i = 0; i < d.data.length; i += 4) { const v = rnd(); d.data[i] = d.data[i + 1] = d.data[i + 2] = v > .5 ? 255 : 50; d.data[i + 3] = Math.abs(v - .5) * 26; }
  g.putImageData(d, 0, 0);
  for (let i = 0; i < 150; i++) { const x = rnd() * n, y = rnd() * n, a = rnd() * PI, l = 4 + rnd() * 13; g.strokeStyle = rnd() > .45 ? 'rgba(75,45,15,.075)' : 'rgba(255,255,255,.13)'; g.lineWidth = .6; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l, y + Math.sin(a) * l, x + Math.cos(a + .6) * l * 1.6, y + Math.sin(a + .6) * l * 1.6); g.stroke(); }
  return grainTile = c;
}

export function createBook({main, stage, body, head, go, onLeaf, layer, onLayout, paint, art, onZoom, onPinch, folio, canTurn}) {
  const win = stage.querySelector('.b-window'), flow = stage.querySelector('.b-flow');
  const desk = make('b-desk'), left = make('b-paper'), right = make('b-paper'), hold = make('b-hold'), air = make('b-air');
  stage.prepend(desk); win.prepend(left, right); if (layer) flow.before(layer); win.append(hold); stage.append(air);
  let stamp = 0, on = false, G = null, leaf = 0, leaves = 1, meta = {page: 1, total: 1, title: ''}, cloth = '#5b2028', spot = 0, landing = '', busy = null, held = null, aim = null; // aim: the verse or spot asked for, kept until the reader turns a page
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  // The book lies tilted on the desk. Places are always measured with it laid flat for a moment, which never reaches the screen.
  let level = 0;
  const flat = fn => { if (!on || level) return fn(); level++; stage.style.transform = 'none'; try { return fn(); } finally { level--; stage.style.transform = on && G ? G.tilt : ''; } };
  // A spot on the glass, moved to where it would be with the book lying flat.
  function point(x, y) {
    if (!on || !G) return [x, y];
    const r = main.getBoundingClientRect(), vx = (x - r.left - panX) / zoom, vy = (y - r.top - panY) / zoom; if (!G.deg) return [r.left + vx, r.top + vy];
    const cx = G.x + G.bw / 2, cy = G.y + G.ph / 2, a = G.deg * PI / 180, Y = vy - cy, v = Y / (Math.cos(a) + Y * Math.sin(a) / G.far);
    return [r.left + cx + (vx - cx) * (1 - v * Math.sin(a) / G.far), r.top + cy + v];
  }
  let fibres = null;
  if (art) { const t = new Image(); t.onload = () => { fibres=t; if(on&&G&&!busy)dress(); }; t.src=art+'paper-real.webp'; }
  let weave = null; if (art) { const i = new Image(); i.onload = () => { weave = i; if (on && G && !busy) drawDesk(); }; i.src = art + 'cloth.png'; }
  const paper = () => PAPER[root.dataset.paper] || PAPER.aged;

  // ---- the size of the book
  // zoom: 1 fills the window. Smaller shows more of the desk and lamp, larger comes closer. The words on each page stay the same.
  let zoom = 1, pair = false, panX = 0, panY = 0; // pair: a phone zoomed out far enough to show both pages
  const FAR = .36, NEAR = 2.6;
  function measure() {
    const W = main.clientWidth, H = main.clientHeight, facing = W >= 700 && W > H * 1.12, wide = W >= 600, cs = getComputedStyle(stage), T = parseFloat(cs.paddingTop) || 0, D = parseFloat(cs.paddingBottom) || 0;
    const m = facing ? {l: 42, r: 42, t: T + 6, b: D + 24} : wide ? {l: 44, r: 40, t: T + 8, b: D + 24} : {l: 9, r: 17, t: T + 4, b: D + 16}, grow = facing ? 1.055 : wide ? 1.03 : 1;
    const ph = Math.floor(Math.max(160,H - m.t - m.b)), pw = facing ? Math.floor(Math.min((W - m.l - m.r) / 2 / grow, W * .39, Math.max(ph * .71, 265))) : Math.floor((W - m.l - m.r) / grow);
    const both = W / (pw * 2.11 + 64), two = facing || pair, z = zoom, vw = z < 1 ? W / z : W, vh = z < 1 ? H / z : H, more = vw - W; // the desk in view, in the book's own measure
    const deg = two ? 11 : wide ? 8 : Math.min(8, Math.max(0, 1 - z) * 30), far = Math.round(ph * 2.1);
    const px = Math.round(clamp(pw * .10, 20, 64)), pt = Math.round(clamp(ph * .06, 30, 54)), pb = Math.round(clamp(ph * .06, 32, 54)), bw = two ? pw * 2 : pw;
    const x = Math.round(two ? (vw - bw) / 2 : (W - bw + m.l - m.r) / 2 + more * .62), over = z < 1 ? (vh - (T + D) / z - ph - 34) : 0, y = Math.round(z < 1 ? Math.max(T / z + 4, T / z + (m.t - T) + over * .62) : m.t);
    const cx = x + bw / 2, cy = y + ph / 2, tilt = 'translate(' + panX + 'px,' + panY + 'px) scale(' + z + ')' + (deg ? ' translate(' + cx + 'px,' + cy + 'px) perspective(' + far + 'px) rotateX(' + deg + 'deg) translate(' + -cx + 'px,' + -cy + 'px)' : '');
    const sharp = Math.min(devicePixelRatio || 1, pw * ph > 420000 ? 2 : 3);
    return {W: vw, H: vh, sw: W, sh: H, facing, both, two, wide, deg, far, tilt, pw, ph, px, pt, pb, bw, x, y, tw: pw - 2 * px, th: ph - pt - pb, dpr: Math.max(.75, sharp * (z < 1 ? Math.max(z, .5) : Math.min(z, 3 / sharp)))};
  }
  // Puts the stage and the page window where measure() said, and tells the room how much desk is free above the book.
  function seat() {
    Object.assign(stage.style, {right: 'auto', bottom: 'auto', width: G.W + 'px', height: G.H + 'px', transformOrigin: '0 0', touchAction: zoom > 1 ? 'none' : ''});
    Object.assign(win.style, {left: G.x + 'px', top: G.y + 'px', width: G.bw + 'px', height: G.ph + 'px'});
    const a = G.deg * PI / 180, up = G.ph / 2 * Math.cos(a) / (1 + G.ph / 2 * Math.sin(a) / G.far);
    main.style.setProperty('--free', Math.round((G.y + G.ph / 2 - up - 12) * zoom + panY) + 'px'); main.style.setProperty('--z', zoom.toFixed(3));
  }
  const step = () => G.two ? 2 : 1;
  function size(c, w, h) { const W = Math.round(w * G.dpr), H = Math.round(h * G.dpr); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } c.style.width = w + 'px'; c.style.height = h + 'px'; }
  function layout() {
    G = measure(); ghosts.clear(); seat();
    const s = stage.style, set = (k, v) => s.setProperty(k, v + 'px');
    set('--pw', G.pw); set('--ph', G.ph); set('--px', G.px); set('--pt', G.pt); set('--tw', G.tw); set('--th', G.th);
    // A table keeps its columns lined up, so its type shrinks to fit the page. A very wide one scrolls sideways instead.
    for (const t of body.querySelectorAll('.table')) {
      const wide = Math.max(...t.textContent.split('\n').map(l => l.length)), fit = (G.tw - 4) / (wide * .605), most = parseFloat(getComputedStyle(body).fontSize) * .68;
      t.style.fontSize = Math.max(6, Math.min(most, fit)) + 'px'; t.classList.toggle('wide', fit < 6);
    }
    // Pictures get their final size before they arrive, so the pages never reshuffle.
    for (const i of body.querySelectorAll('img')) { const w = +i.getAttribute('width'), h = +i.getAttribute('height'); i.loading = 'eager'; if (!w || !h) continue; const k = Math.min(1, G.tw / w, Math.max(80, G.th - 2 * parseFloat(getComputedStyle(body).fontSize)) / h); i.style.width = Math.floor(w * k) + 'px'; i.style.height = Math.floor(h * k) + 'px'; }
    flow.style.transform = 'none'; if (layer) layer.style.transform = '';
    const at = win.getBoundingClientRect().left; let last = 0;
    const count = r => { if(r.width > .5 && r.height > .5) last = Math.max(last, Math.floor((r.left - at + 1) / G.pw)); };
    const nodes=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);let n;const range=document.createRange();
    while((n=nodes.nextNode())){if(!n.data.trim())continue;range.selectNodeContents(n);for(const r of range.getClientRects())count(r)}
    for(const e of body.querySelectorAll('img,svg,canvas,hr'))for(const r of e.getClientRects())count(r);
    if(!head.hidden)for(const r of head.getClientRects())count(r);
    leaves = last + 1; stamp++; onLayout?.();
  }
  function place(k) { leaf = clamp(G.two ? k - k % 2 : k, 0, Math.max(0, G.two ? (leaves - 1) - (leaves - 1) % 2 : leaves - 1)); flow.style.transform = 'translate3d(' + -leaf * G.pw + 'px,0,0)'; if (layer) layer.style.transform = flow.style.transform; }
  const pageOf = r => Math.floor((r.left + 1 - win.getBoundingClientRect().left) / G.pw) + leaf;

  // ---- remembering the place by its letter in the text, so it survives a new text size or a turned phone
  function letters() { const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT), out = []; let n, at = 0; while ((n = w.nextNode())) { out.push([n, at]); at += n.length; } return out; }
  function charPage(n, i) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, Math.min(n.length, i + 1)); const b = r.getClientRects()[0]; return b ? pageOf(b) : null; }
  function findSpot() {
    if (!leaf) return 0;
    for (const [n, at] of letters()) {
      if (!n.data.trim()) continue;
      const e = n.parentElement.getClientRects(); if (!e.length || pageOf(e[e.length - 1]) < leaf) continue;
      let a = 0, b = n.length - 1; const end = charPage(n, b); if (end != null && end < leaf) continue;
      while (a < b) { const m = (a + b) >> 1, p = charPage(n, m); if (p != null && p < leaf) a = m + 1; else b = m; }
      return at + a + 1;
    }
    return 0;
  }
  function pageOfSpot(s) { if (!s) return 0; for (const [n, at] of letters()) if (s <= at + n.length) return charPage(n, Math.max(0, s - at - 1)) ?? 0; return leaves - 1; }

  // ---- drawing paper, page edges and the cover board
  function sheet(g, side, i) { // side: which edge is at the spine. i: the page, so the print on its other side shows through
    const {pw, ph} = G, p = paper(), night = p === PAPER.night;
    g.clearRect(0, 0, pw, ph); g.save();
    // At the binding a relaxed sheet dips softly, then flattens towards the fore-edge.
    // The clip only touches the outer paper margin; live text stays in the same columns.
    const inner = side === 'l' ? pw : 0, sign = side === 'l' ? -1 : 1, bend = Math.min(10, ph * .015);
    g.beginPath(); g.moveTo(inner, bend); g.bezierCurveTo(inner+sign*pw*.036,bend,inner+sign*pw*.095,-1,inner+sign*pw*.23,0);
    g.lineTo(inner+sign*(pw-1.5),0); g.quadraticCurveTo(inner+sign*pw,0,inner+sign*pw,1.5);
    g.lineTo(inner+sign*pw,ph-1.5); g.quadraticCurveTo(inner+sign*pw,ph,inner+sign*(pw-1.5),ph);
    g.lineTo(inner+sign*pw*.23,ph); g.bezierCurveTo(inner+sign*pw*.10,ph,inner+sign*pw*.055,ph-bend*.4,inner,ph-bend*.4); g.closePath(); g.clip();
    g.fillStyle = p.page; g.fillRect(0, 0, pw, ph);
    const tint = (x0, y0, x1, y1, stops) => { const q = g.createLinearGradient(x0, y0, x1, y1); for (const [o, c] of stops) q.addColorStop(o, c); g.fillStyle = q; g.fillRect(0, 0, pw, ph); };
    if(fibres&&!night){g.save();g.globalCompositeOperation='multiply';g.globalAlpha=.18*p.grain;g.drawImage(fibres,0,0,pw,ph);g.restore();}
    const st = a => 'rgba(' + p.stain + ',' + a * p.grain + ')', S = side === 'l' ? pw : 0, E = pw - S;
    // age: soft clouds, browner edges, a few specks. Every page has its own.
    let seed = ((i ?? 0) + 3) * 7919 % 2147483647; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647; rnd();
    for (let k = 0; k < 7; k++) { const x = rnd() * pw, y = rnd() * ph, r = (.16 + rnd() * .3) * ph, q = g.createRadialGradient(x, y, 0, x, y, r), a = k % 2 ? 'rgba(255,250,232,' + .065 * p.grain * (night ? .12 : 1) : null; q.addColorStop(0, a ? a + ')' : st(.03)); q.addColorStop(1, a ? 'rgba(255,250,232,0)' : st(0)); g.fillStyle = q; g.fillRect(0, 0, pw, ph); }
    tint(0, 0, 0, ph, [[0, st(.06)], [.025, st(.025)], [.1, st(0)], [.9, st(0)], [.975, st(.035)], [1, st(.1)]]);
    tint(E, 0, S, 0, [[0, st(.13)], [.03, st(.035)], [.13, st(0)], [1, st(0)]]);
    if (!night) for (let k = 0; k < 9 * p.grain; k++) { const x = rnd() * pw, y = rnd() * ph; g.fillStyle = st(.05 + rnd() * .12); g.beginPath(); g.arc(x, y, .5 + rnd() * rnd() * 2.2, 0, 7); g.fill(); }
    g.globalAlpha = p.grain * .30; g.fillStyle = g.createPattern(grain(), 'repeat'); g.fillRect(0, 0, pw, ph); g.globalAlpha = 1;
    const behind = ghosts.get(side === 'l' ? i - 1 : i + 1);
    if (behind) { g.save(); g.globalAlpha = night ? .018 : G.wide ? .045 : .022; g.translate(pw, 0); g.scale(-1, 1); g.drawImage(behind, 0, 0, pw, ph); g.restore(); }
    // A deep narrow crease and broad, gentle ambient occlusion at the gutter. The
    // right leaf catches the desk lamp; the opposite one rolls into softer light.
    const k = night ? 1.15 : 1, ink = night ? 'rgba(0,0,0,' : 'rgba(45,38,27,';
    tint(S, 0, E, 0, [[0, ink + .70 * k + ')'], [.004, ink + .60 * k + ')'], [.012, ink + .35 * k + ')'], [.032, ink + .24 * k + ')'], [.067, ink + .13 * k + ')'], [.15, ink + .04 * k + ')'], [.25, ink + '0)'], [.90, ink + '0)'], [1, ink + .085 * k + ')']]);
    tint(S, 0, E, 0, [[0, 'rgba(255,255,255,0)'], [.046, 'rgba(255,255,255,0)'], [.12, 'rgba(255,253,244,' + (night ? .02 : .16) + ')'], [.34, 'rgba(255,253,244,' + (night ? .01 : .045) + ')'], [.64, 'rgba(255,255,255,0)'], [1, 'rgba(255,255,255,0)']]);
    // Almost invisible edge-light from the thin cut sheet, not an artificial outline.
    g.strokeStyle = night ? 'rgba(255,255,255,.03)' : 'rgba(255,255,245,.18)'; g.lineWidth = .7;
    g.beginPath(); g.moveTo(E + (side==='l'?.4:-.4), 2); g.lineTo(E + (side==='l'?.4:-.4), ph-2); g.stroke(); g.restore();
  }
  // The print of a page on its own, small and soft, for showing through from behind.
  const ghosts = new Map(); let idle;
  function haunt() {
    clearTimeout(idle); if (!on || !G || calm.matches && !G || body.querySelectorAll('img').length>12) return;
    const want = [1, 2, -1, 0, 3, -2, 4, -3].map(d => leaf + d).filter(i => i >= 0 && i < leaves && !ghosts.has(i)), near = G.two ? [leaf - 1, leaf + 2] : [leaf + 1];
    if (!want.length) return;
    idle = setTimeout(() => {
      if (!on) return; if (canTurn && !canTurn()) { idle=setTimeout(haunt,350);return; } if (busy || grab) { haunt(); return; }
      const i = want[0], c = make(), k = G.dpr; try { G.dpr = 1; flat(() => snap(c, i, 'r', true)); } catch (e) { console.warn(e); } finally { G.dpr = k; }
      ghosts.set(i, c); for (const n of ghosts.keys()) if (Math.abs(n - leaf) > 8) ghosts.delete(n);
      if (near.includes(i)) dress(); haunt();
    }, want[0] === near[0] || near.includes(want[0]) ? 40 : 160);
  }
  function drawPaper(c, side, i) { size(c, G.pw, G.ph); const g = c.getContext('2d'); g.setTransform(G.dpr, 0, 0, G.dpr, 0, 0); sheet(g, side, i); }
  function furniture(g, i, side) {
    const p = paper(), y = G.ph - G.pb * .42; g.fillStyle = p.faint; g.textBaseline = 'middle'; g.textAlign = 'center';
    const serif = getComputedStyle(body).fontFamily;
    if (i < 0 || i >= leaves) return;
    if (i || meta.page > 1) {
      g.font = 'italic 11px ' + serif; let t = meta.title; const most = G.tw;
      if (g.measureText(t).width > most) { while (t && g.measureText(t + '…').width > most) t = t.slice(0, -1); t = t.trimEnd() + '…'; }
      g.fillText(t, G.pw / 2, G.pt * .5);
    }
    g.font = '11px ' + serif; g.fillText(folio ? folio(i) : String(i + 1), G.pw / 2, y);
  }
  function drawDesk() {
    const O = Math.max(80, G.W);
    size(desk, G.W, G.H); const g = desk.getContext('2d'), p = paper(), {x,y,bw,ph,two,wide,pw} = G;
    g.setTransform(G.dpr,0,0,G.dpr,0,0); g.clearRect(0,0,G.W,G.H);
    const mid = two ? x+bw/2 : x, right = x+bw;
    const done = clamp((meta.page-1+leaf/leaves)/meta.total,0,1), most = two?12:wide?10:5;
    const L = two?3+(most-3)*done:0, R=3+(most-3)*(1-done), B=two?11:wide?8:5, lip=wide?6:3;
    const leftEdge=two?x-L:-O, bx=leftEdge-lip, br=right+R+lip, by=y-lip*.65, bottom=y+ph+B+lip;
    const curve = Math.min(10,ph*.015), thick=wide?4:3;
    const board = d => { g.beginPath(); g.roundRect(bx,by+d,br-bx,bottom-by,wide?4:2.5); };
    // Contact shadow hugs the cover; much softer and shorter bounce shadow below it.
    for(const [blur,dx,dy,a] of [[26,-15,16,.23],[12,-7,6,.42],[3,-2,2,.68]]){
      g.save();g.shadowColor='rgba(16,12,8,'+a+')';g.shadowBlur=blur*G.dpr;g.shadowOffsetX=dx*G.dpr;g.shadowOffsetY=dy*G.dpr;g.fillStyle='#191613';board(thick*.75);g.fill();g.restore();
    }
    // Cloth-bound board with narrow bevel; no thick border or rounded tablet silhouette.
    board(thick);g.fillStyle='#0b0c0c';g.fill();board(0);g.save();g.fillStyle='#181a19';g.fill();g.clip();
    if(weave){const w=g.createPattern(weave,'repeat');w.setTransform?.(new DOMMatrix().scale(.42));g.globalCompositeOperation='multiply';g.globalAlpha=.24;g.fillStyle=w;g.fillRect(bx,by,br-bx,bottom-by);g.globalCompositeOperation='source-over';g.globalAlpha=1;}
    const b=g.createLinearGradient(0,by,0,bottom);b.addColorStop(0,'rgba(255,255,255,.14)');b.addColorStop(.05,'rgba(255,255,255,.01)');b.addColorStop(.88,'rgba(0,0,0,.06)');b.addColorStop(1,'rgba(0,0,0,.5)');g.fillStyle=b;g.fillRect(bx,by,br-bx,bottom-by);g.restore();
    board(.3);g.strokeStyle='rgba(255,255,255,.13)';g.lineWidth=.8;g.stroke();
    // Fine, individually layered signatures. Each slightly curved edge falls into the spine.
    let seed=3123;const rnd=()=> (seed=seed*16807%2147483647)/2147483647;
    const col=(f,k=.0)=>{const v=(.89+.10*rnd())*(1-.14*f-k),[a,b,c]=p.edge;return 'rgb('+[(a*v)|0,(b*v)|0,(c*v)|0]+')';};
    const side=(from,w,dir)=>{
      for(let i=w;i>=0;i-=.6){const f=i/w,j=(rnd()-.5)*.5;g.fillStyle=col(f);g.fillRect(dir>0?from+i:from-i-.75,y+f*B*.20+j,.82,ph+f*B*.8);}
      const q=g.createLinearGradient(from,0,from+dir*w,0);q.addColorStop(0,'rgba(35,28,17,.33)');q.addColorStop(.2,'rgba(35,28,17,.06)');q.addColorStop(.8,'rgba(35,28,17,.04)');q.addColorStop(1,'rgba(35,28,17,.28)');g.fillStyle=q;g.fillRect(dir>0?from:from-w,y,w,ph+B);
    };side(right,R,1);if(two)side(x,L,-1);
    // Exposed bottom edges: each sheet travels down the shallow center crease.
    const front=(left,outer,inner,dir)=>{
      for(let i=B;i>=0;i-=.58){const f=i/B,j=(rnd()-.5)*.35, edge=left+dir*outer*f;g.strokeStyle=col(f);g.lineWidth=.99;
        g.beginPath();g.moveTo(edge,y+ph+i+j);g.bezierCurveTo(edge-dir*pw*.46,y+ph+i+j,inner+dir*pw*.10,y+ph+i+j,inner,y+ph+i-curve*.4+j);g.stroke();}
    };
    if(two)front(x,L,mid,-1);else{g.fillStyle=p.page;g.fillRect(-O,y,x+O,ph+B);}
    front(right,R,mid,1);
    const sh=g.createLinearGradient(mid-26,0,mid+26,0);sh.addColorStop(0,'rgba(22,18,12,0)');sh.addColorStop(.48,'rgba(22,18,12,.55)');sh.addColorStop(.5,'rgba(22,18,12,.72)');sh.addColorStop(.54,'rgba(22,18,12,.36)');sh.addColorStop(1,'rgba(22,18,12,0)');g.fillStyle=sh;g.fillRect(mid-26,y+ph-curve*.4,52,B+curve*.4+1);
    // Under the tiny curved paper margin, show the binding, not the desk beneath it.
    const spine=g.createLinearGradient(mid-18,0,mid+18,0);spine.addColorStop(0,'#9b9078');spine.addColorStop(.46,'#493e30');spine.addColorStop(.5,'#322c23');spine.addColorStop(.54,'#534839');spine.addColorStop(1,'#b4a68b');g.fillStyle=spine;
    g.beginPath();g.moveTo(mid-(two?pw*.23:2),y);g.lineTo(mid+(two?pw*.23:2),y);g.quadraticCurveTo(mid+pw*.06,y+curve,mid,y+curve+1);if(two)g.quadraticCurveTo(mid-pw*.06,y+curve,mid-pw*.23,y);g.closePath();g.fill();
    if(!two){const q=g.createLinearGradient(x,0,x-46,0);q.addColorStop(0,'rgba(44,34,19,.63)');q.addColorStop(.14,'rgba(44,34,19,.33)');q.addColorStop(.62,'rgba(44,34,19,.10)');q.addColorStop(1,'rgba(44,34,19,0)');g.fillStyle=q;g.fillRect(-O,y,x+O,ph);}
  }
  function dress() {
    const lab = (c, i, s) => { drawPaper(c, s, i); furniture(c.getContext('2d'), i, s); };
    if (G.two) { left.hidden = false; lab(left, leaf, 'l'); lab(right, leaf + 1, 'r'); right.style.left = G.pw + 'px'; } else { left.hidden = true; lab(right, leaf, 'r'); right.style.left = '0'; }
    drawDesk();
  }

  // ---- a picture of page i, word by word from where the browser put each one
  function snap(c, i, side, bare) {
    size(c, G.pw, G.ph); const g = c.getContext('2d'); g.setTransform(G.dpr, 0, 0, G.dpr, 0, 0); if (bare) g.clearRect(0, 0, G.pw, G.ph); else { sheet(g, side, i); furniture(g, i, side); }
    if (i < 0 || i >= leaves) return c;
    const w = win.getBoundingClientRect(), ox = w.left + (i - leaf) * G.pw, oy = w.top, here = r => r.width > 0 && r.right > ox && r.left < ox + G.pw;
    if (!bare) paint?.(g, ox, oy, G.pw);
    const range = document.createRange(), clear = /^(?:transparent|rgba\(.*, 0\))$/;
    const word = (n, a, b, st, A, D) => {
      range.setStart(n, a); range.setEnd(n, b); const rs = range.getClientRects(); if (!rs.length) return;
      let t = n.data.slice(a, b); if (st.textTransform === 'uppercase') t = t.toUpperCase();
      const put = (s, r) => { if (here(r)) g.fillText(s, r.left - ox, r.top - oy + (r.height - A - D) / 2 + A); };
      if (rs.length === 1) { put(t, rs[0]); return; }
      // Split over two lines by a hyphen.
      let from = 0, prev = null;
      for (let j = 0; j <= t.length; j++) {
        let r = null; if (j < t.length) { range.setStart(n, a + j); range.setEnd(n, a + j + 1); r = [...range.getClientRects()].filter(q => q.width > 0).pop(); if (!r) continue; }
        if (prev && (!r || Math.abs(r.top - prev.top) > 3 || r.left < prev.left - 3)) { const s = t.slice(from, j); put(r && !/[-—–\/]$/.test(s) ? s + '-' : s, prev.first); from = j; prev = null; }
        if (r) prev = {top: r.top, left: r.left, first: prev?.first || r};
      }
    };
    const visit = e => {
      const rs = [...e.getClientRects()]; if (rs.length && !rs.some(here)) return;
      const st = getComputedStyle(e); if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return;
      for (const r of rs) if (here(r)) {
        const X = r.left - ox, Y = r.top - oy;
        if (!clear.test(st.backgroundColor) && !bare && e.tagName !== 'IMG') { g.fillStyle = st.backgroundColor; g.beginPath(); g.roundRect(X, Y, r.width, r.height, Math.min(parseFloat(st.borderTopLeftRadius) || 0, r.height / 2)); g.fill(); }
        const bl = parseFloat(st.borderLeftWidth), bt = parseFloat(st.borderTopWidth), bb = parseFloat(st.borderBottomWidth);
        if (bl && bt) { g.strokeStyle = st.borderTopColor; g.lineWidth = bt; g.beginPath(); g.roundRect(X + bt / 2, Y + bt / 2, r.width - bt, r.height - bt, Math.min(parseFloat(st.borderTopLeftRadius) || 0, r.height / 2)); g.stroke(); }
        else if (bl) { g.fillStyle = st.borderLeftColor; g.fillRect(X, Y, bl, r.height); }
        else if (bb) { g.fillStyle = st.borderBottomColor; g.fillRect(X, Y + r.height - bb, r.width, bb); }
      }
      if (e.tagName === 'IMG') { if (bare) return;
        const r = rs[0]; if (!r || !e.complete || !e.naturalWidth) return;
        let own = false; try { own = new URL(e.currentSrc || e.src).origin === location.origin; } catch {}
        const pad = parseFloat(st.paddingLeft) || 0, W = r.width - 2 * pad, H = r.height - 2 * pad, k = Math.min(W / e.naturalWidth, H / e.naturalHeight), iw = e.naturalWidth * k, ih = e.naturalHeight * k, X = r.left - ox + pad + (W - iw) / 2, Y = r.top - oy + pad + (H - ih) / 2;
        // A picture from another site would lock the drawing, so it stays a plain box while the page is moving.
        if (own) { if (paper() !== PAPER.night) g.globalCompositeOperation = 'multiply'; g.drawImage(e, X, Y, iw, ih); g.globalCompositeOperation = 'source-over'; } else { g.fillStyle = 'rgba(120,100,70,.25)'; g.fillRect(X, Y, iw, ih); }
        return;
      }
      if (e.tagName === 'svg') return;
      let ready = false, A = 0, D = 0;
      for (const n of e.childNodes) {
        if (n.nodeType === 1) { visit(n); ready = false; continue; }
        if (n.nodeType !== 3 || !n.data.trim()) continue;
        if (!ready) { g.font = st.fontStyle + ' ' + st.fontWeight + ' ' + st.fontSize + ' ' + st.fontFamily; if ('letterSpacing' in g) g.letterSpacing = st.letterSpacing === 'normal' ? '0px' : st.letterSpacing; g.fillStyle = st.color; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; const m = g.measureText('Hg'); A = m.fontBoundingBoxAscent; D = m.fontBoundingBoxDescent; ready = true; }
        for (const m of n.data.matchAll(/\S+/g)) word(n, m.index, m.index + m[0].length, st, A, D);
      }
    };
    for (const box of [head, body]) if (!box.hidden) for (const e of box === body ? body.children : [head]) visit(e);
    if ('letterSpacing' in g) g.letterSpacing = '0px';
    return c;
  }

  // ---- the page in the air
  const COLS = 44, ROWS = 14, A1 = make(), A2 = make(), A3 = make();
  let gl = null, dead = false, prog, buf, tex, loc, mesh;
  function start() {
    if (gl || dead) return gl;
    try {
      gl = air.getContext('webgl', {alpha: true, antialias: true, stencil: true, premultipliedAlpha: true}); if (!gl) throw 0;
      air.addEventListener('webglcontextlost', e => { e.preventDefault(); gl = null; dead = true; finish(); });
      const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(o)); return o; };
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, `attribute vec3 p;attribute vec2 n;attribute vec2 t;uniform vec2 size,mid;uniform vec3 off;uniform float dist;varying vec2 vt,vn;varying float vz;
        void main(){vec3 q=p;q.xy+=off.xy*p.z;q.z*=off.z;float w=(dist-q.z)/dist;vec2 s=mid+(q.xy-mid)/w;vec2 c=vec2(s.x/size.x*2.-1.,1.-s.y/size.y*2.);gl_Position=vec4(c*w,-q.z/dist*w,w);vt=t;vn=n;vz=p.z;}`));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `precision mediump float;varying vec2 vt,vn;varying float vz;uniform sampler2D front,back;uniform float shade,dim;
        void main(){if(shade>0.){gl_FragColor=vec4(.09*shade,.05*shade,.01*shade,shade);return;}
        bool f=gl_FrontFacing;vec3 c=f?texture2D(front,vt).rgb:texture2D(back,vec2(1.-vt.x,vt.y)).rgb;vec2 n=normalize(vn)*(f?1.:-1.);
        vec2 L=vec2(-.5,.866);float d=max(dot(n,L),0.)-.866;float g=pow(max(dot(n,normalize(vec2(-.27,.96))),0.),26.)-.36;
        float k=1.+d*.4+g*.07*step(.001,abs(n.x));gl_FragColor=vec4(c*mix(1.,k,dim),1.);}`));
      gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog)); gl.useProgram(prog);
      loc = Object.fromEntries(['size', 'mid', 'off', 'dist', 'front', 'back', 'shade', 'dim'].map(k => [k, gl.getUniformLocation(prog, k)]));
      const idx = []; for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { const a = r * (COLS + 1) + c, b = a + COLS + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
      mesh = new Float32Array((COLS + 1) * (ROWS + 1) * 7); mesh.count = idx.length;
      buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, mesh.byteLength, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
      for (const [k, n, o] of [['p', 3, 0], ['n', 2, 12], ['t', 2, 20]]) { const a = gl.getAttribLocation(prog, k); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, n, gl.FLOAT, false, 28, o); }
      tex = [0, 1].map(i => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; });
      gl.uniform1i(loc.front, 0); gl.uniform1i(loc.back, 1); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } catch (e) { console.warn('Page curl is off:', e); gl = null; dead = true; }
    return gl;
  }
  // How far each strip of the page has swung over. The outer edge leads, and the corner nearest the finger leads a little more.
  const LEAD = .62;
  const swing = (s, v, t, skew) => PI * smooth(clamp(t * (1 + LEAD) - LEAD * (1 - s) + skew * (v - .5) * s * 4 * t * (1 - t), 0, 1));
  function edge(t) { let x = 0; for (let i = 0; i < COLS; i++) x += Math.cos(swing((i + .5) / COLS, .5, t, 0)); return x / COLS; }
  const timeFor = x => { let a = 0, b = 1; for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (edge(m) > x) a = m; else b = m; } return (a + b) / 2; };
  function bend(t, skew) {
    const spine = G.x + (G.two ? G.pw : 0), ds = G.pw / COLS; let o = 0;
    for (let r = 0; r <= ROWS; r++) {
      const v = r / ROWS; let x = spine, z = 0;
      for (let c = 0; c <= COLS; c++) {
        const s = c / COLS, a = swing(s, v, t, skew);
        if (c) { const m = swing(s - .5 / COLS, v, t, skew); x += Math.cos(m) * ds; z += Math.sin(m) * ds; }
        mesh.set([x, G.y + v * G.ph, z, -Math.sin(a), Math.cos(a), s, v], o); o += 7;
      }
    }
  }
  function draw(t, skew) {
    bend(t, skew); gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh);
    gl.viewport(0, 0, air.width, air.height); gl.clearColor(0, 0, 0, 0); gl.clearStencil(0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    const up = smooth(clamp(Math.sin(PI * t) * 2.2, 0, 1)), go = () => gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
    gl.uniform2f(loc.size, G.W, G.H); gl.uniform2f(loc.mid, G.x + G.bw / 2, G.y + G.ph / 2); gl.uniform1f(loc.dist, 2.5 * Math.max(G.bw, G.ph));
    // A soft shadow: the page flattened onto the book several times, each a little farther from the light.
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.enable(gl.STENCIL_TEST); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    for (let i = 0; i < 26; i++) { gl.stencilFunc(gl.NOTEQUAL, i + 1, 255); gl.uniform3f(loc.off, 0.03 + i * .017, .01 + i * .008, 0); gl.uniform1f(loc.shade, .0165 * up + .0001); go(); }
    gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST);
    gl.uniform3f(loc.off, 0, 0, 1); gl.uniform1f(loc.shade, 0); gl.uniform1f(loc.dim, up); go();
  }

  // ---- turning
  const pages = () => G.two ? [leaf, leaf + 1] : [null, leaf];
  // Picture the page that is about to be lifted, before the text under it changes.
  function before(dir) { flat(() => before_(dir)); }
  function before_(dir) {
    finish(); held = null; if (!on || !G || calm.matches || document.hidden || body.querySelectorAll('img').length>12 || !start()) return;
    try { const [l, r] = pages(); if (dir > 0) { snap(A1, r, 'r'); if (l != null) snap(A3, l, 'l'); } else { if (l != null) snap(A2, l, 'l'); snap(A3, r, 'r'); } held = dir; } catch (e) { console.warn(e); }
  }
  function lift(back) { // the text underneath is already the new page
    const dir = held; held = null; if (!dir) return false;
    try {
      const [l, r] = pages(); if (dir > 0) { if (l != null) snap(A2, l, 'l'); } else snap(A1, r, 'r');
      if (!G.two) { size(A2, G.pw, G.ph); const g = A2.getContext('2d'); g.setTransform(G.dpr, 0, 0, G.dpr, 0, 0); sheet(g, 'l', leaf + 1); }
      size(air, G.W, G.H);
      [A1, A2].forEach((c, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex[i]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c); });
      // The page on the other side keeps its old words until the turning page covers it.
      const cover = dir < 0 || G.two; hold.hidden = !cover;
      if (cover) { size(hold, G.pw, G.ph); hold.getContext('2d').drawImage(A3, 0, 0); hold.style.left = (dir < 0 && G.two ? G.pw : 0) + 'px'; }
    } catch (e) { console.warn(e); hold.hidden = true; return false; }
    busy = {dir, t: dir > 0 ? 0 : 1, skew: .3, raf: 0, back}; draw(busy.t, busy.skew); air.classList.add('on'); return true;
  }
  function finish() { if (!busy) return; const b = busy; busy = null; cancelAnimationFrame(b.raf); if (b.undo) b.back?.(); air.classList.remove('on'); hold.hidden = true; }
  function run(to, ms) {
    const b = busy, from = b.t, time = Math.max(160, ms * Math.abs(to - from));
    // Time only counts in small steps, so a phone that stutters slows the turn down instead of skipping it.
    let was = 0, spent = 0;
    const tick = now => { if (busy !== b) return; spent += was ? Math.min(34, now - was) : 0; was = now; const k = clamp(spent / time, 0, 1); b.t = from + (to - from) * (b.drag ? 1 - (1 - k) ** 2 : smooth(k)); if (k < 1) { draw(b.t, b.skew); b.raf = requestAnimationFrame(tick); } else finish(); };
    b.raf = requestAnimationFrame(tick);
  }
  function said() { haunt(); spot = findSpot(); onLeaf({leaf, last: Math.min(leaves, leaf + step()), leaves, two: G.two, spot}); }
  function settle() { aim = null; dress(); said(); }
  const edgeOf = dir => dir > 0 ? leaf + step() >= leaves : leaf === 0;
  function turn(dir, drag) { return flat(() => turn_(dir, drag)); }
  function turn_(dir, drag) {
    if (!on || !G || (canTurn && !canTurn())) return false; finish();
    if (edgeOf(dir)) { if (drag) return false; const n = meta.page + dir; if (n < 1 || n > meta.total) return false; landing = dir < 0 ? 'end' : ''; go(n); return true; }
    const was = leaf; before(dir); place(leaf + dir * step()); settle();
    if (!lift(() => flat(() => { place(was); settle(); }))) return !drag;
    busy.drag = !!drag; if (!drag) run(dir > 0 ? 1 : 0, 780);
    return true;
  }
  function show(m) { flat(() => show_(m)); }
  function show_(m) {
    meta = m; layout(); leaf = 0; let k = 0;
    if (landing === 'end') k = leaves - 1; else if (m.spot) k = pageOfSpot(m.spot);
    if (m.at) k = pageOf(m.at.getClientRects()[0] || win.getBoundingClientRect());
    const end = landing === 'end'; landing = ''; place(k); settle(); if (m.at && (r => r && pageOf(r) === k)(m.at.getClientRects()[0])) aim = () => { const r = m.at.getClientRects()[0]; return r ? pageOf(r) : null; }; else if (m.spot && !m.at && !end) aim = () => pageOfSpot(m.spot);
    if (lift()) run(busy.dir > 0 ? 1 : 0, 780);
  }
  function reveal(e) { flat(() => reveal_(e)); }
  function reveal_(e) { if (!on || !G) return; const r = e.getClientRects()[0]; if (!r) return; const k = pageOf(r); if (k < leaf || k >= leaf + step()) { finish(); place(k); settle(); aim = () => { const r = e.getClientRects()[0]; return r ? pageOf(r) : null; }; } }
  function refresh() { flat(refresh_); }
  function refresh_() { if (!on || !meta.title || !body.childNodes.length) return; finish(); held = null; const s = spot; layout(); leaf = 0; place(aim?.() ?? pageOfSpot(s)); dress(); haunt(); onLeaf({leaf, last: Math.min(leaves, leaf + step()), leaves, two: G.two, spot}); }
  let later; const soon = () => { if (!on) return; clearTimeout(later); later = setTimeout(refresh, 60); };
  new ResizeObserver(() => { if (on && G && (main.clientWidth !== G.sw || main.clientHeight !== G.sh)) soon(); }).observe(main);
  new MutationObserver(soon).observe(root, {attributes: true, attributeFilter: ['data-size', 'data-paper']});
  new MutationObserver(l => { if (l.some(m => m.target !== body)) soon(); }).observe(flow, {childList: true, subtree: true});
  // Moving through links with a keyboard can scroll the page box sideways. Turn to that page instead.
  flow.addEventListener('focusin', e => { if (on && e.target !== body) { win.scrollLeft = win.scrollTop = 0; reveal(e.target); } });
  win.addEventListener('scroll', () => { win.scrollLeft = win.scrollTop = 0; });

  // ---- zoom
  let grab = null, slid = false;
  const holdPan = () => { const w = main.clientWidth, h = main.clientHeight; panX = zoom > 1 ? clamp(panX, w * (1 - zoom), 0) : 0; panY = zoom > 1 ? clamp(panY, h * (1 - zoom), 0) : 0; };
  // While fingers move only the desk is drawn again, roughly. The page itself keeps its picture and its words.
  function glide(z, cx, cy) {
    const was = zoom; zoom = clamp(z, FAR, NEAR); if (cx == null) { cx = main.clientWidth / 2; cy = main.clientHeight / 2; }
    if (zoom > 1) { const k = zoom / Math.max(1, was); panX = cx - (cx - panX) * k; panY = cy - (cy - panY) * k; } holdPan();
    const mode = G.two, l = leaf; G = measure(); if (G.two !== mode) { zoom = was; G = measure(); return; } const d = G.dpr; seat(); stage.style.transform = G.tilt; G.dpr = Math.min(1, d); drawDesk(); G.dpr = d; leaf = l;
  }
  // Where a zoom comes to rest. A phone shows one page, or steps back far enough to show the whole open book.
  function rest(z) {
    if (Math.abs(z - 1) < .05) z = 1; if (G.facing) return [z, false];
    if (pair ? z < G.both * 1.18 : z < .74) return [Math.min(z, G.both), true]; return [Math.max(z, .74), false];
  }
  function settleZoom() { const [z, p] = rest(zoom); zoom = z; pair = p; holdPan(); refresh(); if (layer) onLayout?.(); onZoom?.(zoom); }
  let gliding = 0;
  function zoomTo(z, now) {
    z = clamp(Number(z) || 1, FAR, NEAR); if (!on || !G || now) { zoom = z; const p = main.clientWidth >= 700 && main.clientWidth > main.clientHeight * 1.12; pair = !p && z < .74; if (on && G) settleZoom(); return; }
    finish(); cancelAnimationFrame(gliding); const [to, p] = rest(z); if (p !== pair || calm.matches) { zoom = to; pair = p; holdPan(); refresh(); onLayout?.(); onZoom?.(zoom); return; }
    const from = zoom; let n = 0; const tick = () => { n++; glide(from + (to - from) * smooth(n / 9)); if (n < 9) gliding = requestAnimationFrame(tick); else { zoom = to; settleZoom(); } }; gliding = requestAnimationFrame(tick);
  }
  const fingers = new Map(); let pinch = null;
  const spread = () => { const [a, b] = [...fingers.values()], r = main.getBoundingClientRect(); return {d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, x: (a[0] + b[0]) / 2 - r.left, y: (a[1] + b[1]) / 2 - r.top}; };
  main.addEventListener('pointerdown', e => {
    if (!on || !G || e.pointerType === 'mouse' || !stage.contains(e.target)) return; if (e.isPrimary) { fingers.clear(); pinch = null; } fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2) { if (busy?.drag) busy.undo = true; finish(); grab = null; sweep = null; onPinch?.(); getSelection()?.removeAllRanges(); cancelAnimationFrame(gliding); pinch = {...spread(), z: zoom, raf: 0}; slid = true; }
    if (fingers.size > 1) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  addEventListener('pointermove', e => {
    if (!fingers.has(e.pointerId)) return; fingers.set(e.pointerId, [e.clientX, e.clientY]); if (!pinch || fingers.size < 2) return; e.stopPropagation();
    if (!pinch.raf) pinch.raf = requestAnimationFrame(() => { if (!pinch) return; pinch.raf = 0; if (fingers.size < 2) return; const s = spread(), z = pinch.z * s.d / pinch.d; if (zoom > 1) { panX += s.x - pinch.x; panY += s.y - pinch.y; } pinch.x = s.x; pinch.y = s.y; glide(z, s.x, s.y); });
  }, true);
  const lifted = e => { if (!fingers.delete(e.pointerId) || !pinch || fingers.size > 1) return; cancelAnimationFrame(pinch.raf); pinch = null; grab = null; slid = true; setTimeout(() => { slid = false; }, 350); settleZoom(); };
  addEventListener('pointerup', lifted, true); addEventListener('pointercancel', lifted, true);
  // The browser's own page zoom stays out of the way over the book.
  main.addEventListener('touchmove', e => { if (on && e.touches.length > 1 && e.cancelable) e.preventDefault(); }, {passive: false});
  main.addEventListener('gesturestart', e => { if (on) e.preventDefault(); });
  let wheel; main.addEventListener('wheel', e => {
    if (!on || !G || !stage.contains(e.target)) return;
    if (e.ctrlKey) { e.preventDefault(); finish(); const r = main.getBoundingClientRect(); glide(zoom * Math.exp(-clamp(e.deltaY, -60, 60) * .008), e.clientX - r.left, e.clientY - r.top); clearTimeout(wheel); wheel = setTimeout(settleZoom, 180); }
    else if (zoom > 1) { e.preventDefault(); panX -= e.deltaX; panY -= e.deltaY; slide(); }
  }, {passive: false});
  const slide = () => { holdPan(); G.tilt = measure().tilt; seat(); if (!level) stage.style.transform = G.tilt; };
  // Up close, one finger moves the book about and the arrows turn the page.
  let sweep = null;
  stage.addEventListener('pointerdown', e => { if (on && zoom > 1 && e.isPrimary && e.pointerType !== 'mouse' && fingers.size < 2) { sweep = {id: e.pointerId, x: e.clientX, y: e.clientY, far: 0}; slid = false; e.stopImmediatePropagation(); } });
  addEventListener('pointermove', e => { if (!sweep || sweep.id !== e.pointerId || pinch) return; const dx = e.clientX - sweep.x, dy = e.clientY - sweep.y; sweep.far += Math.hypot(dx, dy); sweep.x = e.clientX; sweep.y = e.clientY; if (sweep.far > 8) slid = true; panX += dx; panY += dy; slide(); });
  for (const k of ['pointerup', 'pointercancel']) addEventListener(k, e => { if (sweep?.id === e.pointerId) sweep = null; });

  // ---- fingers and mouse
  stage.addEventListener('pointerdown', e => {
    slid = false; grab = null; if (pinch || !on || !G || !e.isPrimary || e.button) return;
    const o = main.getBoundingClientRect(), [fx, fy] = point(e.clientX, e.clientY), x = fx - o.left - G.x, wide = e.target.closest('.table.wide');
    // A mouse drag in the text selects words, so it only takes hold of a page near its outer edge.
    if (wide || (e.pointerType === 'mouse' && x > G.px && x < G.bw - G.px)) return;
    grab = {id: e.pointerId, x: e.clientX, y: e.clientY, live: false, moves: [], v: (fy - o.top - G.y) / G.ph};
  });
  addEventListener('pointermove', e => {
    if (!grab || e.pointerId !== grab.id) return; const dx = e.clientX - grab.x, dy = e.clientY - grab.y;
    if (!grab.live) {
      if (String(getSelection())) { grab = null; return; }
      if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) { grab = null; return; } if (Math.abs(dx) < 9) return;
      slid = true; const dir = dx < 0 ? 1 : -1;
      if (edgeOf(dir)) { if (Math.abs(dx) > 34) { grab = null; turn(dir); } return; }
      if (!turn(dir, true)) { grab = null; turn(dir); return; }
      grab.live = true; grab.dir = dir; busy.skew = (grab.v > .5 ? 1 : -1) * .42;
    }
    if (!busy?.drag) { grab = null; return; }
    grab.moves.push([e.timeStamp, e.clientX]); if (grab.moves.length > 6) grab.moves.shift();
    const reach = clamp(Math.abs(dx) * (Math.sign(-dx) === grab.dir ? 1 : 0) * (G.two ? 1.3 : 2.1) / G.pw, 0, 1.96);
    busy.t = timeFor(grab.dir > 0 ? 1 - reach : -1 + reach); draw(busy.t, busy.skew);
  });
  const release = e => {
    if (!grab || e.pointerId !== grab.id) return; const g = grab; grab = null; if (!g.live || !busy) return;
    const [a, b] = [g.moves[0], g.moves[g.moves.length - 1]], speed = a && b && b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) * -g.dir : 0;
    const part = g.dir > 0 ? busy.t : 1 - busy.t, yes = e.type !== 'pointercancel' && (speed > .25 || (part > .42 && speed > -.25));
    busy.undo = !yes; run((g.dir > 0) === yes ? 1 : 0, yes ? 620 : 480);
  };
  addEventListener('pointerup', release); addEventListener('pointercancel', release);
  stage.addEventListener('click', e => {
    if (!on || !G) return; if (slid) { slid = false; e.preventDefault(); e.stopPropagation(); return; }
    if (e.target.closest('a,button,.table.wide') || String(getSelection())) return;
    const x = (point(e.clientX, e.clientY)[0] - main.getBoundingClientRect().left - G.x) / G.bw; if (x < .3) turn(-1); else if (x > .7) turn(1);
  }, true);

  return {
    get on() { return on; }, turn, before, show, reveal, refresh, pause(){finish();held=null;grab=null;clearTimeout(idle);},
    use(v) { on = v; root.classList.toggle('book', v); if (!v) { finish(); held = null; clearTimeout(idle); for (const k of ['transform', 'width', 'height', 'right', 'bottom', 'transformOrigin', 'touchAction']) stage.style[k] = ''; flow.style.transform = ''; if (layer) layer.style.transform = ''; for (const t of body.querySelectorAll('.table')) t.style.fontSize = ''; for (const i of body.querySelectorAll('img')) i.style.width = i.style.height = ''; } },
    get stamp() { return stamp; }, get leaves() { return leaves; }, leavesOf(e) { return flat(() => { const r = e.getClientRects(); return r.length ? [pageOf(r[0]), pageOf(r[r.length - 1])] : null; }); },
    zoomTo, get zoom() { return zoom; }, flat, point, get two() { return !!G?.two; }, shows(r) { return flat(() => this.shows_(r)); }, shows_(r) { const q = r?.getClientRects()[0]; if (!q || !G) return false; const k = pageOf(q); return k >= leaf && k < leaf + step(); },
    cloth(c) { if (c && c !== cloth) { cloth = c; if (on && G) drawDesk(); } },
    can(dir) { return !on || !G || !edgeOf(dir) || (dir > 0 ? meta.page < meta.total : meta.page > 1); }
  };
}
