/* OverBoard shared ink core.
   Used two ways:
   - as an ES module by the PDF app (app/*.js imports it), and
   - inlined into the paste-in overlay (overlay/ink_overlay.html) by tools/build_overlay.py.
   So: plain ES5 function declarations only, no imports, no top-level state.
   The export line at the bottom is stripped when it is inlined.

   Stroke: { c: color, w: width, e: 1 if eraser, h: 1 if highlight, o: 1 if cover (opaque highlight), p: [x0,y0,x1,y1,...] }  */

/* mix a #rrggbb color toward white (amt 0..1) */
function tint(hex, amt){
  var n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  function m(c){ return Math.round(c + (255 - c) * amt); }
  return '#' + ((1 << 24) | (m(r) << 16) | (m(g) << 8) | m(b)).toString(16).slice(1);
}

/* SMART Board on macOS: pen tip = "pen"; palm/fist/side of hand = "pen" with the eraser button (32);
   finger and the pen's round end = "mouse". Touch screens report "touch". */
function pointerKind(e){
  if (e.pointerType === 'pen' && ((e.buttons & 32) || e.button === 5)) return 'palm';
  if (e.pointerType === 'mouse' || e.pointerType === 'touch') return 'finger';
  return 'pen';
}

function inkStyle(g, s, sc, ox, oy){
  g.setTransform(sc, 0, 0, sc, ox, oy);
  g.globalCompositeOperation = s.e ? 'destination-out' : 'source-over';
  g.strokeStyle = s.c; g.fillStyle = s.c; g.lineWidth = s.w;
  g.lineCap = 'round'; g.lineJoin = 'round';
}

/* one whole stroke onto one canvas: quadratic curves through the midpoints between samples,
   so corners come out round instead of jagged. Ink coordinates map to canvas px as x*sc+ox. */
function paintStroke(g, s, sc, ox, oy){
  if (isNote(s)) return paintNote(g, s, sc, ox, oy);
  var p = s.p; g.save(); inkStyle(g, s, sc, ox, oy);
  g.beginPath();
  if (p.length < 4) { g.arc(p[0], p[1], s.w/2, 0, 6.2832); g.fill(); }
  else {
    g.moveTo(p[0], p[1]);
    for (var i = 2; i < p.length - 2; i += 2) g.quadraticCurveTo(p[i], p[i+1], (p[i] + p[i+2]) / 2, (p[i+1] + p[i+3]) / 2);
    g.lineTo(p[p.length-2], p[p.length-1]);
    g.stroke();
  }
  g.restore();
}

/* ---- Typed notes: { t: 'the text', c: color, f: font size, w: 0, e: 0, p: [x0, y0, x1, y1] (the box around the text) }
   in the same units as the ink, so saving, undo, Clear, Select, periods and zoom treat them like any other stroke.
   An eraser that touches a note removes the whole note (notesGone). */
var NOTE_FONT = 'Arial, Helvetica, sans-serif', NOTE_LH = 1.25;
function isNote(s){ return typeof s.t === 'string'; }
var noteG = null;
function noteSize(text, f){   // [width, height] of the text at font size f
  if (!noteG) noteG = document.createElement('canvas').getContext('2d');
  noteG.font = f + 'px ' + NOTE_FONT;
  var lines = text.split('\n'), w = 0;
  for (var i = 0; i < lines.length; i++) w = Math.max(w, noteG.measureText(lines[i]).width);
  return [Math.ceil(w * 100) / 100, Math.round(lines.length * f * NOTE_LH * 100) / 100];
}
function makeNote(text, c, f, x, y){
  var r = function(v){ return Math.round(v * 100) / 100; }, wh = noteSize(text, f);
  return { t: text, c: c, f: r(f), w: 0, e: 0, p: [r(x), r(y), r(x + wh[0]), r(y + wh[1])] };
}
function paintNote(g, s, sc, ox, oy){
  g.save();
  g.setTransform(sc, 0, 0, sc, ox, oy);
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = s.c; g.font = s.f + 'px ' + NOTE_FONT; g.textBaseline = 'top';
  var lines = s.t.split('\n'), lh = s.f * NOTE_LH, pad = (lh - s.f) / 2;
  for (var i = 0; i < lines.length; i++) g.fillText(lines[i], s.p[0], s.p[1] + pad + i * lh);
  g.restore();
}
function noteTouched(s, ep, r){   // does the eraser path ep (radius r) touch note s?
  var b = s.p;
  for (var i = 0; i < ep.length; i += 2) {
    var dx = Math.max(b[0] - ep[i], 0, ep[i] - b[2]), dy = Math.max(b[1] - ep[i+1], 0, ep[i+1] - b[3]);
    if (dx * dx + dy * dy <= r * r) return true;
  }
  if (ep.length >= 4) {   // a fast swipe right across a small note: check between samples too
    for (var j = 0; j + 3 < ep.length; j += 2) {
      var n = Math.ceil(Math.hypot(ep[j+2] - ep[j], ep[j+3] - ep[j+1]) / Math.max(r, 1));
      for (var k = 1; k < n; k++) {
        var x = ep[j] + (ep[j+2] - ep[j]) * k / n, y = ep[j+1] + (ep[j+3] - ep[j+1]) * k / n;
        var ddx = Math.max(b[0] - x, 0, x - b[2]), ddy = Math.max(b[1] - y, 0, y - b[3]);
        if (ddx * ddx + ddy * ddy <= r * r) return true;
      }
    }
  }
  return false;
}
/* the notes in list (drawing order) that an eraser drawn after them touched: they are not drawn */
function notesGone(list){
  var gone = [], notes = [];
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    if (isNote(s)) notes.push(s);
    else if (s.e && notes.length) notes = notes.filter(function(n){ if (noteTouched(n, s.p, s.w / 2)) { gone.push(n); return false; } return true; });
  }
  return gone;
}

/* ---- live drawing: draws the same curve as paintStroke, piece by piece as points arrive ----
   live = { fx, fy: smoothed pen position; ex, ey: where the drawn line ends; k: points drawn so far } */
function liveStart(x, y){ return { fx: x, fy: y, ex: x, ey: y, k: 1 }; }

/* add one raw sample through the smoothing filter (level 0-8). Returns true if a point was kept. */
function liveAdd(s, live, x, y, level){
  var k = level / 10, n = s.p.length;
  live.fx = live.fx * k + x * (1 - k);
  live.fy = live.fy * k + y * (1 - k);
  var px = Math.round(live.fx * 10) / 10, py = Math.round(live.fy * 10) / 10;
  if (Math.abs(px - s.p[n-2]) + Math.abs(py - s.p[n-1]) < 0.5) return false;
  s.p.push(px, py);
  return true;
}

/* pieces not drawn yet: [x0,y0,cx,cy,x1,y1] (cx null = straight line) */
function livePieces(s, live){
  var p = s.p, n = p.length / 2, pieces = [];
  while (live.k < n) {
    var k = live.k;
    if (k >= 2) {
      var bx = p[2*k-2], by = p[2*k-1], mx = (bx + p[2*k]) / 2, my = (by + p[2*k+1]) / 2;
      pieces.push([live.ex, live.ey, bx, by, mx, my]);
      live.ex = mx; live.ey = my;
    }
    live.k++;
  }
  return pieces;
}

/* the last straight bit to where the pen lifted; call once at the end of a stroke */
function liveEndPieces(s, live){
  var p = s.p, n = p.length;
  if (n < 4) return [];
  var pieces = livePieces(s, live);
  pieces.push([live.ex, live.ey, null, null, p[n-2], p[n-1]]);
  return pieces;
}

function paintPieces(g, s, pieces, sc, ox, oy){
  if (!pieces.length) return;
  g.save(); inkStyle(g, s, sc, ox, oy);
  for (var i = 0; i < pieces.length; i++) {
    var q = pieces[i];
    g.beginPath(); g.moveTo(q[0], q[1]);
    if (q[2] === null) g.lineTo(q[4], q[5]); else g.quadraticCurveTo(q[2], q[3], q[4], q[5]);
    g.stroke();
  }
  g.restore();
}

/* finish the stroke where the pen lifted (smoothing trails slightly behind) */
function liveLift(s, x, y){
  var n = s.p.length;
  if (n >= 4 && Math.abs(x - s.p[n-2]) + Math.abs(y - s.p[n-1]) >= 0.5) s.p.push(x, y);
}

/* ---- Laser pointer: tap the color you already have selected, and what you draw fades away by itself. ----
   Marks live only on their own see-through canvas over the page, in screen px. They are never ink: no undo,
   no saving, no class period, no printing. A mark stays while the pen is down and for LASER_HOLD_MS after it
   lifts, then fades over LASER_FADE_MS. The canvas is hidden, and nothing runs, while there are no marks. */
var LASER_HOLD_MS = 2000, LASER_FADE_MS = 1000;
function makeLaser(){
  var el = null, g = null, marks = [], cur = null, raf = 0, dirty = false, sx = 0, sy = 0, d = 1, actx = null;
  function fit(){   // cover the window exactly, even when the overlay's zoom scales everything inside the page
    if (!el) {
      el = document.createElement('canvas'); el.id = 'ob-laser'; el.setAttribute('aria-hidden', 'true');
      document.body.appendChild(el); g = el.getContext('2d');
    }
    el.hidden = false; el.style.width = '100px';
    var k = el.getBoundingClientRect().width / 100 || 1;
    d = window.devicePixelRatio || 1;
    el.style.width = innerWidth / k + 'px'; el.style.height = innerHeight / k + 'px';
    var w = Math.round(innerWidth * d), h = Math.round(innerHeight * d);
    if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
  }
  function paint(now){
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, el.width, el.height);
    for (var i = 0; i < marks.length; i++) {
      var m = marks[i], a = m.end ? Math.min(1, 1 - (now - m.end - LASER_HOLD_MS) / LASER_FADE_MS) : 1;
      g.globalAlpha = a * 0.3; paintStroke(g, { c: m.c, w: m.w + 10, e: 0, p: m.p }, d, -sx * d, -sy * d);   // the soft glow
      g.globalAlpha = a * (m.soft ? 0.6 : 1); paintStroke(g, { c: m.c, w: m.w, e: 0, p: m.p }, d, -sx * d, -sy * d);
    }
    g.globalAlpha = 1;
  }
  function tick(now){
    raf = 0;
    marks = marks.filter(function(m){ return !m.end || now - m.end < LASER_HOLD_MS + LASER_FADE_MS; });
    if (!marks.length) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, el.width, el.height); el.hidden = true; return; }
    var x = window.pageXOffset, y = window.pageYOffset;
    var fading = marks.some(function(m){ return m.end && now - m.end > LASER_HOLD_MS; });
    if (dirty || fading || x !== sx || y !== sy) { sx = x; sy = y; dirty = false; paint(now); }   // marks stay on their spot when the page scrolls
    raf = requestAnimationFrame(tick);
  }
  function wake(){ dirty = true; if (!raf) raf = requestAnimationFrame(tick); }
  /* a quiet "pew" when the laser turns on: one tone sliding quickly from high to low. No sound file needed. */
  function sound(){
    var C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    try {
      if (!actx) actx = new C();
      if (actx.state === 'suspended') actx.resume();
      var t = actx.currentTime + 0.01, o = actx.createOscillator(), v = actx.createGain();
      o.type = 'square';
      o.frequency.setValueAtTime(900, t);
      o.frequency.exponentialRampToValueAtTime(110, t + 0.38);
      v.gain.setValueAtTime(0.0001, t);
      v.gain.exponentialRampToValueAtTime(0.04, t + 0.01);
      v.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      o.connect(v); v.connect(actx.destination);
      o.start(t); o.stop(t + 0.42);
    } catch(e){}   // no sound is fine: the ring and the status line still say the laser is on
  }
  return {
    sound: sound,
    /* x, y: screen px; w: line width in screen px; soft: see-through, for the highlighter */
    down: function(x, y, c, w, soft){
      fit(); sx = window.pageXOffset; sy = window.pageYOffset;
      cur = { c: c, w: Math.max(w, 4), soft: !!soft, end: 0, p: [x + sx, y + sy] };
      marks.push(cur); wake();
    },
    move: function(x, y){
      if (!cur) return;
      var p = cur.p, px = x + window.pageXOffset, py = y + window.pageYOffset;
      if (Math.abs(px - p[p.length-2]) + Math.abs(py - p[p.length-1]) < 1) return;
      p.push(px, py); wake();
    },
    up: function(){ if (cur) { cur.end = performance.now(); cur = null; wake(); } }
  };
}
/* the selected swatch shows the laser's black-red-black ring, and its tooltip says what another tap does */
function showLaser(bar, on, can, t){
  var bs = bar.querySelectorAll('#ink-colors [data-color]');
  for (var i = 0; i < bs.length; i++) {
    var b = bs[i], picked = b.classList.contains('on');
    b.classList.toggle('laser', on && picked);
    if (picked && (on || can)) b.title = t(on ? 'laser_on_tip' : 'laser_tip', { c: b.title });
  }
}

/* ---- toolbar helpers ---- */

/* - / + buttons: tap = one step; hold = keeps stepping, speeding up, until step() returns false */
function holdRepeat(b, step){
  var timer = null;
  function stop(){ clearTimeout(timer); timer = null; }
  b.addEventListener('pointerdown', function(e){
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault(); stop();
    try { b.setPointerCapture(e.pointerId); } catch(_){}
    step();
    var delay = 160, n = 0;
    timer = setTimeout(function tick(){
      if (!step()) return stop();               // stop at the end of the range
      n++; if (n === 6) delay = 80;             // speed up after a few steps
      timer = setTimeout(tick, delay);
    }, 450);                                    // hold this long before it starts repeating
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function(t){ b.addEventListener(t, stop); });
  b.addEventListener('contextmenu', function(e){ e.preventDefault(); });
}

/* first tap arms ("Sure?"), second tap within 3s does it */
function confirmTap(btn, fn, sure){
  if (!btn.classList.contains('warn')) {
    btn._label = btn.textContent; btn.classList.add('warn'); btn.textContent = sure || 'Sure?';
    btn._timer = setTimeout(function(){ btn.classList.remove('warn'); btn.textContent = btn._label; }, 3000);
    return;
  }
  clearTimeout(btn._timer); btn.classList.remove('warn'); btn.textContent = btn._label; fn();
}

/* show a result on the button itself, then put the label back */
function flashBtn(btn, text, cls){
  clearTimeout(btn._flash); btn.classList.remove('good', 'warn');
  if (!btn._label) btn._label = btn.textContent;
  btn.textContent = text; btn.classList.add(cls);
  btn._flash = setTimeout(function(){ btn.classList.remove(cls); btn.textContent = btn._label; }, 3000);
}

/* ---- Highlighter ▾ menu: Highlight (with a strength slider) or Cover ---- */

/* highlights go on the multiply layer under the ink; covers (o: 1) and pen ink go on the top layer */
function seeThrough(s){ return !!s.h && !s.o; }

/* highlight color at a strength in % (10-100): mixed toward white. It multiplies, so printed text stays black. */
function hlInk(color, strength){ return tint(color, 1 - strength / 100); }

/* The five color swatches change with the tool: pen colors you can read, highlighter colors that are light
   enough to read through, and cover colors. [color, strings.js key for its name, English name] */
function paletteColors(mode){
  if (mode === 'hl') return [['#fdd835', 'yellow', 'Yellow'], ['#2e7d32', 'green', 'Green'], ['#e0218a', 'pink', 'Barbie pink'], ['#1565c0', 'blue', 'Blue'], ['#e8441a', 'orange', 'Sunset orange']];
  if (mode === 'cover') return [['#111111', 'cover_black', 'Cover: black'], ['#a6a6a6', 'cover_light', 'Cover: light gray'], ['#ffffff', 'cover_white', 'Cover: white'], ['#fdd835', 'cover_yellow', 'Cover: yellow'], ['#e0218a', 'cover_pink', 'Cover: pink']];
  return [['#111111', 'black', 'Black'], ['#1565c0', 'blue', 'Blue'], ['#d32f2f', 'red', 'Red'], ['#e0218a', 'pink', 'Barbie pink'], ['#2e7d32', 'green', 'Green']];
}
/* show the swatches for mode ('pen', 'hl' or 'cover') in the toolbar; t (optional) is the translator */
function setPalette(bar, mode, t){
  var box = bar.querySelector('#ink-colors'); if (!box || box.dataset.mode === mode && !t) return;
  var bs = box.querySelectorAll('[data-color]'), cs = paletteColors(mode);
  box.dataset.mode = mode;
  for (var i = 0; i < bs.length && i < cs.length; i++) {
    var b = bs[i], c = cs[i], name = t ? t(c[1]) : c[2];
    b.dataset.color = c[0]; b.style.background = c[0];
    b.setAttribute('data-ta', c[1]); b.setAttribute('data-tt', c[1]);
    b.setAttribute('aria-label', name); b.title = name;
  }
}

/* put a popout beside the toolbar, next to btn (alignTop: tops line up; otherwise bottoms) */
function placeMenu(menu, btn, bar, alignTop){
  var r = btn.getBoundingClientRect(), b = bar.getBoundingClientRect(), m = menu.getBoundingClientRect();
  var k = menu.offsetWidth ? m.width / menu.offsetWidth : 1, h = m.height;   // the menu may be zoomed (fitTools): its px are k screen px
  menu.style.top = Math.max(10, Math.min(alignTop ? r.top : r.bottom - h, innerHeight - h - 10)) / k + 'px';
  if (bar.classList.contains('right')) { menu.style.left = ''; menu.style.right = (innerWidth - b.left + 8) / k + 'px'; }
  else { menu.style.right = ''; menu.style.left = (b.right + 8) / k + 'px'; }
}

/* The ▾ beside the Highlighter button opens this menu. It stays open until a choice is tapped, a tap lands
   anywhere else, or Escape; lifting the pen or finger never closes it (no long-press: nobody finds one, and
   the SMART driver holds back a finger that stays still). The slider isn't a final choice, so it keeps it open.
   S: { covering, coverColor, hlStrength, hlColor }. The menu changes S, then calls onPick() so the caller
   turns the highlighter on, saves the settings and refreshes. onOpen() closes the caller's other popouts.
   Returns { el, show(open), sync() }. */
function makeHlMenu(bar, S, onPick, onOpen){
  var btn = bar.querySelector('[data-act="hl-menu"]');
  // the last one opens the color picker (the toolbar's own), for a cover in any color
  var covers = [['#111111', 'Cover: black', 'cover_black'], ['#a6a6a6', 'Cover: light gray', 'cover_light'], ['#ffffff', 'Cover: white', 'cover_white'], ['pick', 'Cover: any color…', 'cover_any']];
  var m = document.createElement('div');
  m.id = 'ob-hlmenu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', 'Highlighter'); m.setAttribute('data-ta', 'highlighter'); m.hidden = true;
  // data-t / data-ta: words translated by obTranslate (shared/strings.js)
  var html = '<button data-mode="hl"><span class="sw hl"></span><span data-t="highlight">Highlight</span><small data-t="see_through">see-through</small></button>' +
    '<label class="strength"><span><span data-t="hl_strength">Highlight strength</span> <b id="ob-hl-pct"></b></span>' +
    '<input type="range" id="ob-hl-strength" min="10" max="100" step="5" aria-label="Highlight strength" data-ta="hl_strength"></label>';
  for (var i = 0; i < covers.length; i++)
    html += '<button data-mode="cover" data-cover="' + covers[i][0] + '"><span class="sw' + (covers[i][0] === 'pick' ? ' pick"' : '" style="background:' + covers[i][0] + '"') + '></span>' +
      '<span data-t="' + covers[i][2] + '">' + covers[i][1] + '</span><small data-t="hides_answers">hides answers</small></button>';
  m.innerHTML = html;
  document.body.appendChild(m);
  var slider = m.querySelector('input'), pct = m.querySelector('b');
  function show(open){
    m.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) { if (onOpen) onOpen(); placeMenu(m, btn, bar, true); }
  }
  function sync(){
    slider.value = S.hlStrength; pct.textContent = S.hlStrength + '%';
    slider.style.setProperty('--fill', hlInk(S.hlColor, S.hlStrength));
    var bs = m.querySelectorAll('button');
    var fixed = covers.map(function(c){ return c[0]; });
    for (var i = 0; i < bs.length; i++) {
      var c = bs[i].dataset.cover;
      bs[i].classList.toggle('on', bs[i].dataset.mode === 'cover' ? S.covering && (c === S.coverColor || (c === 'pick' && fixed.indexOf(S.coverColor) < 0)) : !S.covering);
    }
  }
  btn.addEventListener('click', function(){ show(m.hidden); });
  m.addEventListener('click', function(e){
    var b = e.target.closest('button'); if (!b) return;
    S.covering = b.dataset.mode === 'cover';
    var pick = b.dataset.cover === 'pick', picker = bar.querySelector('#ink-picker');
    if (S.covering && !pick) S.coverColor = b.dataset.cover;
    show(false); onPick();
    if (pick && picker) {   // a picked color becomes the cover's color (the toolbar's picker handles it while covering)
      picker.value = S.coverColor;
      try { if (picker.showPicker) picker.showPicker(); else picker.click(); } catch(_){ picker.click(); }
    }
  });
  slider.addEventListener('input', function(){ S.hlStrength = +slider.value; S.covering = false; onPick(); });
  document.addEventListener('pointerdown', function(e){ if (!m.hidden && !m.contains(e.target) && !btn.contains(e.target)) show(false); }, true);
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !m.hidden) show(false); });
  return { el: m, show: show, sync: sync };
}

/* A popout menu beside the toolbar (File ▸, Clear ▸), the same in the PDF app and the overlay. It opens on a
   tap of its button and stays open until a choice, a tap anywhere else, or Escape. onOpen() closes the
   caller's other popouts. Returns { el, show(open), place() }. */
function makePopMenu(menu, btn, bar, onOpen){
  function place(){ placeMenu(menu, btn, bar, false); }
  function show(open){
    menu.hidden = !open; btn.setAttribute('aria-expanded', String(open));
    if (open) { if (onOpen) onOpen(); place(); }
  }
  document.addEventListener('pointerdown', function(e){
    if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) show(false);
  }, true);
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape') show(false); });
  return { el: menu, show: show, place: place };
}

/* A word that is too wide for its button (longer languages: "Desplazar", "Défiler") gets smaller text,
   down to 10px, instead of stretching the toolbar. Call after the words or the layout change. */
function fitLabels(root){
  var bs = root.querySelectorAll('button');
  for (var i = 0; i < bs.length; i++) {
    var b = bs[i];
    b.style.fontSize = '';
    if (!b.offsetParent || !b.textContent.trim()) continue;
    var px = parseFloat(getComputedStyle(b).fontSize);
    while (b.scrollWidth > b.clientWidth && px > 10) { px -= 1; b.style.fontSize = px + 'px'; }
  }
}

/* Shrink the toolbar (and its popouts) to fit a short window, such as a laptop screen, instead of making it
   scroll. base is the zoom that shows them at normal size: 1, or 1/Z in the overlay while the page is zoomed.
   Call it after the window, the zoom or the toolbar's contents change. Returns the scale used (1 = full size). */
function fitTools(bar, popouts, base){
  var els = [bar].concat(popouts.filter(Boolean)), s = 1;
  els.forEach(function(el){ el.style.zoom = base === 1 ? '' : String(base); });
  fitLabels(bar);   // at full size, so rounding at a smaller zoom can't hide a word that's a pixel too wide
  bar.style.maxHeight = 'none';
  if (bar.hidden || bar.style.display === 'none') { bar.style.maxHeight = ''; return 1; }
  var room = Math.floor(innerHeight * 0.96) - 1;   // whole pixels, with 1px to spare: a toolbar a fraction of a pixel too tall would scroll
  for (var i = 0; i < 2; i++) {   // text doesn't shrink exactly in proportion, so check once more after scaling
    var h = bar.getBoundingClientRect().height;
    if (h <= room && i === 0) break;
    s = Math.min(1, s * room / h);
    els.forEach(function(el){ el.style.zoom = String(base * s); });
  }
  if (s >= 0.999) bar.style.maxHeight = '';
  return s;
}

/* ---- class periods and File ▸ Settings…, the same in the PDF app and the overlay ----
   Saved per browser (localStorage), so every worksheet and PDF opened in this browser shares them. */

/* tap-only name styles for n periods */
function periodPreset(style, n){
  var out = [], half = Math.ceil(n / 2);
  for (var i = 0; i < n; i++) {
    if (style === 'period') out.push('Period ' + (i + 1));
    else if (style === 'block') out.push('Block ' + String.fromCharCode(65 + i));
    else if (style === 'ab') out.push(i < half ? 'A' + (i + 1) : 'B' + (i - half + 1));   // A/B day schedules
    else out.push('P' + (i + 1));
  }
  return out;
}
function periodStyles(){ return [['p', 'P1, P2…'], ['period', 'Period 1, 2…'], ['block', 'Block A, B…'], ['ab', 'A1… B1… (A/B days)']]; }

/* trimmed, not empty, all different, at most 20 characters; null if the list can't be used */
function cleanPeriods(list){
  if (!list || !list.length || list.length > 12) return null;
  var seen = {}, out = [];
  for (var i = 0; i < list.length; i++) {
    var n = String(list[i] == null ? '' : list[i]).replace(/\s+/g, ' ').trim().slice(0, 20), k = n.toLowerCase();
    if (!n || seen[k]) return null;
    seen[k] = 1; out.push(n);
  }
  return out;
}
/* the period list new documents start with (def until the teacher sets one) */
function loadPeriods(def){
  try { return cleanPeriods(JSON.parse(localStorage.getItem('ob-periods'))) || def.slice(); } catch(e){ return def.slice(); }
}
/* the pen color each document starts with */
function startPen(def){
  var c = null; try { c = localStorage.getItem('ob-pen-color'); } catch(e){}
  return /^#[0-9a-f]{6}$/i.test(c || '') ? c : def;
}

/* Give a document a new period list. Names replace the document's periods in order, keeping their ink
   (so renaming never loses ink); periods past the end of the list are removed. Returns
   { periods, active, lost, same }: lost = removed periods that had ink; same = nothing would change. */
function remapPeriods(periods, active, names){
  var old = Object.keys(periods), out = {}, lost = [], act = names[0], i;
  for (i = 0; i < names.length; i++) {
    out[names[i]] = i < old.length ? periods[old[i]] : [];
    if (i < old.length && old[i] === active) act = names[i];
  }
  for (i = names.length; i < old.length; i++) if (periods[old[i]].length) lost.push(old[i]);
  return { periods: out, active: act, lost: lost, same: old.join('\n') === names.join('\n') };
}

/* The Class period row on the toolbar: one button per period when they fit (up to 4 short names), otherwise
   one wide "P5 ▾" button that opens a list beside the toolbar. Period buttons carry data-period, so the
   toolbar's own click handler switches; buttons in the list call onPick(name). onOpen() closes other popouts.
   t (optional) is the translator from shared/strings.js. Returns { el, render(names, active), show(open) }. */
function makePeriodPicker(bar, row, onPick, onOpen, t){
  var m = document.createElement('div'), toggle = null;
  m.id = 'ob-permenu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', 'Class period'); m.hidden = true;
  document.body.appendChild(m);
  function show(open){
    if (open && !toggle) return;
    m.hidden = !open;
    if (toggle) toggle.setAttribute('aria-expanded', String(open));
    if (open) { if (onOpen) onOpen(); placeMenu(m, toggle, bar, true); }
  }
  function periodBtn(name, on){
    var b = document.createElement('button');
    b.className = 'sm' + (on ? ' on' : ''); b.dataset.period = name; b.textContent = name; b.title = name;
    return b;
  }
  function render(names, active){
    row.textContent = ''; m.textContent = ''; toggle = null;
    var fits = names.length <= 4;
    for (var i = 0; i < names.length; i++) if (names[i].length > 4) fits = false;
    row.classList.toggle('menu', !fits);
    row.style.gridTemplateColumns = fits ? 'repeat(' + names.length + ',1fr)' : '';
    if (fits) {
      for (i = 0; i < names.length; i++) row.appendChild(periodBtn(names[i], names[i] === active));
      m.hidden = true;
      return;
    }
    toggle = document.createElement('button');
    toggle.className = 'sm'; toggle.dataset.act = 'period-menu';
    toggle.setAttribute('aria-haspopup', 'true'); toggle.setAttribute('aria-expanded', String(!m.hidden));
    toggle.textContent = active + ' ▾'; toggle.title = t ? t('period_menu_tip', { p: active }) : 'Class period: ' + active + ' (tap to change)';
    row.appendChild(toggle);
    for (i = 0; i < names.length; i++) m.appendChild(periodBtn(names[i], names[i] === active));
  }
  row.addEventListener('click', function(e){ if (toggle && toggle.contains(e.target)) show(m.hidden); });
  m.addEventListener('click', function(e){
    var b = e.target.closest('button'); if (!b) return;
    show(false); onPick(b.dataset.period);
  });
  document.addEventListener('pointerdown', function(e){ if (!m.hidden && !m.contains(e.target) && !(toggle && toggle.contains(e.target))) show(false); }, true);
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !m.hidden) show(false); });
  return { el: m, render: render, show: show };
}

/* File ▸ Settings…: class periods, the pen color at start, and the tool settings the toolbar remembers.
   Typing is only needed for custom period names; everything else is taps.
   O = { defaults: ['P1', …], colors: [[hex, name], …], pen: the pen color before one is picked here,
         periods(): the open document's period names (or null),
         applyPeriods(names): use them on the open document; return false if the teacher said no,
         tools(): { finger, width, smooth, hlColor, hlStrength }, setPen(hex), resetTools(), onOpen(),
         langs: [[code, name], …] and setLang(code) for the Language buttons, t(): the current translator,
         extra: an element to show above Toolbar settings (optional) }
   colors may carry a third item, the strings.js key for the color's name.
   Returns { el, show(open) }. */
function makeSettings(O){
  var el = document.createElement('div');
  el.id = 'ob-settings'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Settings'); el.setAttribute('data-ta', 'settings');
  var tr = function(){ return O.t ? O.t() : function(k, v){ return k; }; };   // the current translator (the language can change while open)
  var styles = periodStyles(), html = '';
  for (var i = 0; i < styles.length; i++) html += '<button data-style="' + styles[i][0] + '" dir="auto">' + styles[i][1] + '</button>';   // dir=auto: reads right in Arabic too
  var pens = '';
  for (i = 0; i < O.colors.length; i++) {
    var ck = O.colors[i][2] ? ' data-ta="' + O.colors[i][2] + '" data-tt="' + O.colors[i][2] + '"' : '';
    pens += '<button data-pen="' + O.colors[i][0] + '" style="background:' + O.colors[i][0] + '" aria-label="' + O.colors[i][1] + '" title="' + O.colors[i][1] + '"' + ck + '></button>';
  }
  var langs = '', L = O.langs || [];
  for (i = 0; i < L.length; i++) langs += '<button data-lang="' + L[i][0] + '" lang="' + L[i][0] + '">' + L[i][1] + '</button>';
  el.innerHTML = '<div class="ob-box">' +
    '<div class="ob-head"><strong data-t="settings">Settings</strong><button data-s="done" data-t="done">Done</button></div>' +
    (langs ? '<h3><span aria-hidden="true">🌐 </span><span data-t="language">Language</span></h3><div class="ob-langs">' + langs + '</div>' +
      '<p class="ob-hint" data-t="lang_hint"></p>' : '') +
    '<h3 data-t="class_periods">Class periods</h3>' +
    '<div class="ob-count"><button data-s="fewer" aria-label="Fewer periods" data-ta="fewer_periods" data-tt="fewer_periods">&minus;</button><span><b></b></span><button data-s="more" aria-label="More periods" data-ta="more_periods" data-tt="more_periods">+</button></div>' +
    '<div class="ob-styles">' + html + '</div>' +
    '<div class="ob-names"></div>' +
    '<p class="ob-hint" data-t="names_hint">Tap a name to type your own. Renaming keeps the ink. New worksheets and PDFs start with these, and Done uses them on this one too.</p>' +
    '<p class="ob-err" role="alert" hidden></p>' +
    '<h3 data-t="pen_at_start">Pen color at start</h3><div class="ob-pens">' + pens + '</div>' +
    '<h3 data-t="toolbar_settings">Toolbar settings</h3><p class="ob-tools"></p>' +
    '<p class="ob-hint" data-t="remembers_hint">The toolbar remembers these when you change them.</p>' +
    '<button data-s="reset" class="ob-reset" data-t="reset_tools">Reset tools to defaults</button>' +
    '</div>';
  if (O.extra) el.querySelector('.ob-box').insertBefore(O.extra, el.querySelector('[data-t="toolbar_settings"]'));   // e.g. the Timer sound section (makeTimer)
  document.body.appendChild(el);
  var namesEl = el.querySelector('.ob-names'), err = el.querySelector('.ob-err');
  var names = [], touched = false;
  function draw(){
    var t = tr();
    el.querySelector('.ob-count b').textContent = O.t ? t(names.length === 1 ? 'n_period' : 'n_periods', { n: names.length }) : names.length + (names.length === 1 ? ' period' : ' periods');
    el.querySelector('[data-s="fewer"]').disabled = names.length <= 1;
    el.querySelector('[data-s="more"]').disabled = names.length >= 12;
    var bs = el.querySelectorAll('[data-style]');
    for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', periodPreset(bs[i].dataset.style, names.length).join('\n') === names.join('\n'));
    namesEl.textContent = '';
    for (i = 0; i < names.length; i++) {
      var f = document.createElement('input');
      f.type = 'text'; f.value = names[i]; f.maxLength = 20; f.dataset.i = i; f.dir = 'auto';
      f.setAttribute('aria-label', O.t ? t('period_name_n', { n: i + 1 }) : 'Name of period ' + (i + 1)); f.setAttribute('enterkeyhint', 'done');
      f.autocomplete = 'off'; f.spellcheck = false;
      namesEl.appendChild(f);
    }
  }
  function drawTools(){
    var t = O.tools(), pen = startPen(O.pen), ps = el.querySelectorAll('[data-pen]');
    for (var i = 0; i < ps.length; i++) ps[i].classList.toggle('on', ps[i].dataset.pen === pen);
    var w = tr(), esc = function(x){ return String(x).replace(/[&<]/g, function(c){ return c === '&' ? '&amp;' : '&lt;'; }); };
    var ls = el.querySelectorAll('[data-lang]');
    for (i = 0; i < ls.length; i++) ls[i].classList.toggle('on', ls[i].dataset.lang === w.lang);
    el.querySelector('.ob-tools').innerHTML = O.t ?
      esc(w(t.finger ? 'finger_scrolls' : 'finger_draws')) + ' · ' + esc(w('pen_size')) + ' ' + t.width + ' · ' + esc(w('smoothing')) + ' ' + (t.smooth || esc(w('off'))) +
        ' · ' + esc(w('highlighter')) + ' <span class="ob-sw" style="background:' + t.hlColor + '"></span> ' + t.hlStrength + '%' :
      'Finger ' + (t.finger ? 'scrolls' : 'draws') + ' · Pen size ' + t.width +
      ' · Smoothing ' + (t.smooth || 'off') + ' · Highlighter <span class="ob-sw" style="background:' + t.hlColor + '"></span> ' + t.hlStrength + '%';
  }
  function show(open){
    if (open) {
      names = (O.periods && O.periods()) || loadPeriods(O.defaults);
      touched = false; err.hidden = true;
      draw(); drawTools();
      if (O.onOpen) O.onOpen();
    }
    el.hidden = !open;
  }
  function done(){
    if (touched) {
      var clean = cleanPeriods(names);
      if (!clean) { err.textContent = O.t ? tr()('name_err') : 'Each period needs a name, and no two can be the same.'; err.hidden = false; return; }
      if (O.applyPeriods(clean) === false) return;
      try { localStorage.setItem('ob-periods', JSON.stringify(clean)); } catch(e){}
    }
    if (document.activeElement && el.contains(document.activeElement)) document.activeElement.blur();
    show(false);
  }
  function change(next){ names = next; touched = true; err.hidden = true; draw(); }
  el.addEventListener('click', function(e){
    if (e.target === el) return done();   // a tap outside the box
    var b = e.target.closest('button'); if (!b) return;
    var s = b.dataset.s;
    if (s === 'done') done();
    else if (s === 'fewer' && names.length > 1) change(names.slice(0, -1));
    else if (s === 'more' && names.length < 12) {
      var style = null, bs = el.querySelectorAll('[data-style].on');
      if (bs.length) style = bs[0].dataset.style;
      if (style) change(periodPreset(style, names.length + 1));
      else { var k = names.length + 1; while (names.indexOf('P' + k) >= 0) k++; change(names.concat('P' + k)); }
    }
    else if (b.dataset.style) change(periodPreset(b.dataset.style, names.length));
    else if (b.dataset.lang) {   // language: the caller saves it and re-translates everything, this box included
      if (O.setLang) O.setLang(b.dataset.lang);
      draw(); drawTools();
    }
    else if (b.dataset.pen) {
      try { localStorage.setItem('ob-pen-color', b.dataset.pen); } catch(e2){}
      O.setPen(b.dataset.pen); drawTools();
    }
    else if (s === 'reset') confirmTap(b, function(){
      ['ink-width', 'ink-hl-width', 'ink-hl-color', 'ink-custom', 'ink-hl-mode', 'ink-hl-strength', 'ink-cover-color', 'ink-smooth', 'ink-finger', 'ob-pen-color']
        .forEach(function(k){ try { localStorage.removeItem(k); } catch(e3){} });
      O.resetTools(); drawTools();
    }, O.t ? tr()('sure') : 'Sure?');
  });
  namesEl.addEventListener('input', function(e){
    var i = +e.target.dataset.i; names = names.slice(); names[i] = e.target.value; touched = true; err.hidden = true;
    var bs = el.querySelectorAll('[data-style]');   // a typed name means none of the styles any more (redrawing would drop the keyboard)
    for (var j = 0; j < bs.length; j++) bs[j].classList.toggle('on', periodPreset(bs[j].dataset.style, names.length).join('\n') === names.join('\n'));
  });
  namesEl.addEventListener('keydown', function(e){ if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });   // closes the on-screen keyboard
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !el.hidden) done(); });
  return { el: el, show: show };
}

/* ---- the ⏱ Timer, the same in the PDF app and the overlay ----
   Setting the time is all big taps: presets and − / + minutes (hold to go faster). No typing.
   The countdown floats over the page in its own box: drag it aside, shrink it to a small box, or close it.
   It never touches the ink: drawing listens on the page itself, and a stroke that passes under the box keeps
   going (the page holds on to the pen until it lifts).
   At zero the box flashes and a sound plays: a short chime made on the spot (Web Audio, no sound file), or the
   teacher's own .wav / .mp3 from Settings ▸ Timer sound, kept in this browser's database. Browsers only allow
   sound after a tap, so tapping Start (or Test sound) switches sound on.
   O = { t(): the current translator, bar: the toolbar, btn: the toolbar's Timer button (shows the time left),
         loadSound(): Promise of { name, type, data: ArrayBuffer } or null, saveSound(rec or null): Promise of true / false }
   Returns { open(), soundEl: the section for Settings, syncSound(), refresh(), els: [setup box, timer box] }. */
function makeTimer(O){
  var PRESETS = [1, 2, 3, 5, 10, 15], MAX = 99, SOUND_MAX = 5 * 1024 * 1024;
  function tr(k, v){ return O.t ? O.t()(k, v) : k; }
  function ls(k, v){ try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch(e){} return null; }
  var mins = parseInt(ls('ob-timer-min'), 10); if (!(mins >= 1 && mins <= MAX)) mins = 5;
  var total = 0, left = 0, endAt = 0, running = false, up = false, tick = null, pos = null;
  try { pos = JSON.parse(ls('ob-timer-pos')); } catch(e){}

  /* the setup box: − / + minutes, presets, Start */
  var set = document.createElement('div'), pre = '';
  set.id = 'ob-timerset'; set.hidden = true;
  set.setAttribute('role', 'dialog'); set.setAttribute('aria-modal', 'true'); set.setAttribute('aria-label', 'Timer'); set.setAttribute('data-ta', 'timer');
  for (var i = 0; i < PRESETS.length; i++) pre += '<button data-min="' + PRESETS[i] + '"></button>';
  set.innerHTML = '<div class="ob-box"><div class="ob-head"><strong data-t="timer">Timer</strong><button data-ts="cancel" data-t="cancel">Cancel</button></div>' +
    '<div class="ob-tm-pick"><button data-ts="less" aria-label="One minute less" title="One minute less" data-ta="timer_less" data-tt="timer_less">&minus;</button>' +
    '<b class="ob-tm-val" dir="ltr"></b>' +
    '<button data-ts="more" aria-label="One minute more" title="One minute more" data-ta="timer_more" data-tt="timer_more">+</button></div>' +
    '<div class="ob-tm-presets">' + pre + '</div>' +
    '<button data-ts="start" class="ob-tm-start" data-t="timer_start">Start</button></div>';
  document.body.appendChild(set);
  var val = set.querySelector('.ob-tm-val');
  function drawSet(){
    val.textContent = mins + ':00';
    var bs = set.querySelectorAll('[data-min]');
    for (var i = 0; i < bs.length; i++) { bs[i].textContent = tr('n_min', { n: bs[i].dataset.min }); bs[i].classList.toggle('on', +bs[i].dataset.min === mins); }
    set.querySelector('[data-ts="less"]').disabled = mins <= 1;
    set.querySelector('[data-ts="more"]').disabled = mins >= MAX;
  }
  function stepMin(d){ var m = Math.min(MAX, Math.max(1, mins + d)); if (m === mins) return false; mins = m; drawSet(); return true; }
  holdRepeat(set.querySelector('[data-ts="less"]'), function(){ return stepMin(-1); });
  holdRepeat(set.querySelector('[data-ts="more"]'), function(){ return stepMin(1); });
  function showSet(open){ if (open) drawSet(); set.hidden = !open; }
  set.addEventListener('click', function(e){
    if (e.target === set) return showSet(false);   // a tap outside the box
    var b = e.target.closest('button'); if (!b) return;
    var a = b.dataset.ts;
    if (b.dataset.min) { mins = +b.dataset.min; drawSet(); }
    else if (a === 'cancel') showSet(false);
    else if (a === 'start') start();
    else if ((a === 'less' || a === 'more') && e.detail === 0) stepMin(a === 'less' ? -1 : 1);   // keyboard only; taps are handled on pointerdown
  });
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !set.hidden) showSet(false); });

  /* the countdown box */
  var box = document.createElement('div');
  box.id = 'ob-timer'; box.hidden = true;
  box.setAttribute('role', 'timer'); box.setAttribute('aria-label', 'Timer'); box.setAttribute('data-ta', 'timer');
  box.innerHTML = '<div class="ob-tm-face" title="Drag to move the timer. When it\'s small, tap to make it big." data-tt="timer_drag">' +
      '<span class="ob-tm-msg" data-t="times_up">Time\'s up!</span><b dir="ltr"></b></div>' +
    '<div class="ob-tm-btns">' +
      '<button data-tm="pause" title="Pause the countdown, or start it again" data-tt="timer_pause_tip"></button>' +
      '<button data-tm="reset" aria-label="Reset" data-ta="timer_reset" title="Back to the start time (paused)" data-tt="timer_reset_tip">&#8634;</button>' +
      '<button data-tm="plus" aria-label="Add a minute" data-ta="timer_plus" title="Add a minute" data-tt="timer_plus">+1</button>' +
      '<button data-tm="small" aria-label="Make the timer small" data-ta="timer_small" title="Shrink the timer out of the way; tap it to make it big again" data-tt="timer_small_tip">&#9601;</button>' +
      '<button data-tm="close" aria-label="Close the timer" data-ta="timer_close" title="Close the timer (tap twice while it\'s running)" data-tt="timer_close_tip">&times;</button>' +
    '</div>';
  document.body.appendChild(box);
  var face = box.querySelector('.ob-tm-face'), digits = face.querySelector('b'), pauseBtn = box.querySelector('[data-tm="pause"]');

  function fmt(ms){ var s = Math.max(0, Math.ceil(ms / 1000)), m = Math.floor(s / 60); s %= 60; return m + ':' + (s < 10 ? '0' : '') + s; }
  function remaining(){ return running ? endAt - Date.now() : left; }
  function draw(){
    var ms = remaining(), k = running ? 'timer_pause' : left < total ? 'timer_resume' : 'timer_start';
    digits.textContent = fmt(ms);
    box.classList.toggle('up', up);
    box.classList.toggle('soon', running && ms <= 10000);   // the last ten seconds turn yellow
    box.classList.toggle('paused', !running && !up);
    pauseBtn.setAttribute('data-t', k); pauseBtn.textContent = tr(k); pauseBtn.disabled = up;
    if (O.btn) O.btn.textContent = box.hidden ? tr('timer_btn') : '⏱ ' + fmt(ms);
  }
  function loop(on){
    clearInterval(tick); tick = null;
    if (on) tick = setInterval(function(){ if (endAt - Date.now() <= 0) finish(); else draw(); }, 200);
  }
  function run(){ endAt = Date.now() + left; running = true; up = false; loop(true); draw(); }
  function pause(){ left = Math.max(0, endAt - Date.now()); running = false; loop(false); draw(); }
  function finish(){ running = false; up = true; left = 0; loop(false); setSmall(false); draw(); ring(); }
  function reset(){ stopSound(); running = false; up = false; left = total; loop(false); draw(); }
  function plus(){
    stopSound();
    if (up) { up = false; left = 60000; return run(); }
    if (running) endAt = Math.min(endAt + 60000, Date.now() + MAX * 60000);
    else left = Math.min(left + 60000, MAX * 60000);
    draw();
  }
  function close(){ stopSound(); running = false; up = false; loop(false); box.hidden = true; draw(); }
  function start(){
    audio();   // this tap is what lets the page make a sound at zero
    loadBuffer();
    ls('ob-timer-min', String(mins));
    total = left = mins * 60000;
    showSet(false);
    var was = box.hidden;
    box.hidden = false; box.classList.remove('small');
    if (was) place();
    run(); fitLabels(box);
  }

  /* moving it: drag the numbers with a finger or the pen (a palm on it does nothing) */
  function moveTo(x, y){
    var w = box.offsetWidth, h = box.offsetHeight;
    x = Math.max(4, Math.min(x, innerWidth - w - 4)); y = Math.max(4, Math.min(y, innerHeight - h - 4));
    box.style.left = x + 'px'; box.style.top = y + 'px';
    pos = { x: Math.round(x), y: Math.round(y) };
  }
  function place(){   // where it was left last time, else the top corner away from the toolbar
    if (pos && typeof pos.x === 'number') return moveTo(pos.x, pos.y);
    var right = O.bar && O.bar.classList.contains('right');
    moveTo(right ? 24 : innerWidth - box.offsetWidth - 24, 24);
  }
  function setSmall(small){
    if (box.hidden || box.classList.contains('small') === small) return;
    var r = box.getBoundingClientRect(), keepRight = r.left + r.width / 2 > innerWidth / 2;   // stay against the nearer side
    box.classList.toggle('small', small);
    moveTo(keepRight ? r.right - box.offsetWidth : r.left, r.top);
    ls('ob-timer-pos', JSON.stringify(pos));
  }
  var drag = null;
  face.addEventListener('pointerdown', function(e){
    if (pointerKind(e) === 'palm' || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    var r = box.getBoundingClientRect();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, l: r.left, t: r.top, moved: false };
    try { face.setPointerCapture(e.pointerId); } catch(_){}
  });
  face.addEventListener('pointermove', function(e){
    if (!drag || e.pointerId !== drag.id) return;
    var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 8) return;   // a tap wobbles a little
    drag.moved = true; moveTo(drag.l + dx, drag.t + dy);
  });
  function endDrag(e){
    if (!drag || e.pointerId !== drag.id) return;
    var d = drag; drag = null;
    if (d.moved) return ls('ob-timer-pos', JSON.stringify(pos));
    if (e.type !== 'pointerup') return;
    if (up) reset();                                     // a tap on a flashing timer stops the alert
    else if (box.classList.contains('small')) setSmall(false);
  }
  face.addEventListener('pointerup', endDrag);
  face.addEventListener('pointercancel', endDrag);
  face.addEventListener('contextmenu', function(e){ e.preventDefault(); });
  window.addEventListener('resize', function(){ if (!box.hidden) moveTo(parseFloat(box.style.left) || 0, parseFloat(box.style.top) || 0); });
  box.addEventListener('click', function(e){
    var b = e.target.closest('button'); if (!b) return;
    audio();
    var a = b.dataset.tm;
    if (a === 'pause') { if (running) pause(); else run(); }
    else if (a === 'reset') reset();
    else if (a === 'plus') plus();
    else if (a === 'small') setSmall(true);
    else if (a === 'close') { if (running) confirmTap(b, close, tr('sure')); else close(); }
  });

  /* sound: the built-in chime, or the teacher's own file */
  var actx = null, rec, buf = null, playing = null;   // rec: { name, type, data } or null for the chime; undefined until read
  function audio(){
    var C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    try { if (!actx) actx = new C(); if (actx.state === 'suspended') actx.resume(); } catch(e){ return null; }
    return actx;
  }
  function chime(ctx){   // three bell notes, twice: each a sine tone plus a faint higher one, struck and fading out
    var t0 = ctx.currentTime + 0.05, notes = [784, 988, 1319];
    for (var r = 0; r < 2; r++) for (var i = 0; i < notes.length; i++) {
      var at = t0 + r * 1.1 + i * 0.25;
      [[notes[i], 0.3], [notes[i] * 2.76, 0.05]].forEach(function(p){
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = p[0];
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(p[1], at + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 1.4);
        o.connect(g); g.connect(ctx.destination);
        o.start(at); o.stop(at + 1.5);
      });
    }
  }
  function getRec(){
    if (rec !== undefined) return Promise.resolve(rec);
    return Promise.resolve(O.loadSound ? O.loadSound() : null).then(function(r){ rec = r && r.data ? r : null; return rec; }, function(){ rec = null; return null; });
  }
  function decode(ctx, data){
    return new Promise(function(ok, bad){
      try { var p = ctx.decodeAudioData(data.slice(0), ok, bad); if (p && p.then) p.then(ok, bad); } catch(e){ bad(e); }
    });
  }
  function loadBuffer(){   // get the teacher's sound ready to play
    var ctx = audio(); if (!ctx) return Promise.resolve(null);
    return getRec().then(function(r){
      if (!r) return null;
      if (buf && buf.rec === r) return buf.b;
      return decode(ctx, r.data).then(function(b){ buf = { rec: r, b: b }; return b; }, function(){ return null; });
    });
  }
  function stopSound(){ if (playing) { try { playing.stop(); } catch(e){} playing = null; } }
  function ring(){
    var ctx = audio(); if (!ctx) return;
    stopSound();
    var b = rec && buf && buf.rec === rec ? buf.b : null;
    if (!b) return chime(ctx);
    var s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(); playing = s;
  }

  /* Settings ▸ Timer sound */
  var snd = document.createElement('div');
  snd.className = 'ob-tm-sound';
  snd.innerHTML = '<h3 data-t="timer_sound">Timer sound</h3><p class="ob-tm-now"></p>' +
    '<div class="ob-tm-sbtns"><button data-snd="test" data-t="test_sound">&#9654; Test sound</button><button data-snd="pick" data-t="choose_sound">Choose a sound…</button></div>' +
    '<button data-snd="chime" class="ob-tm-chime" data-t="use_chime" hidden>Back to the built-in chime</button>' +
    '<p class="ob-hint" data-t="sound_hint">Your own sound: a .wav or .mp3 file, up to 5 MB. It stays in this browser.</p>' +
    '<p class="ob-snd-err" role="alert" hidden></p>' +
    '<input type="file" accept=".wav,.mp3,audio/wav,audio/x-wav,audio/wave,audio/mpeg" hidden>';
  var now = snd.querySelector('.ob-tm-now'), err = snd.querySelector('.ob-snd-err'), file = snd.querySelector('input');
  function syncSound(){
    return getRec().then(function(r){
      now.textContent = tr('sound_now', { name: r ? r.name : tr('chime') });
      snd.querySelector('[data-snd="chime"]').hidden = !r;
    });
  }
  function oops(k){ err.textContent = tr(k); err.hidden = false; }
  function keep(r){
    stopSound();
    return Promise.resolve(O.saveSound ? O.saveSound(r) : false).then(function(ok){
      if (!ok) return oops('sound_save_fail');
      rec = r; buf = null; return syncSound();
    });
  }
  snd.addEventListener('click', function(e){
    var b = e.target.closest('button'); if (!b) return;
    err.hidden = true;
    if (b.dataset.snd === 'test') { audio(); stopSound(); loadBuffer().then(ring); }
    else if (b.dataset.snd === 'pick') { file.value = ''; file.click(); }
    else if (b.dataset.snd === 'chime') keep(null);
  });
  file.addEventListener('change', function(){
    var f = file.files && file.files[0]; if (!f) return;
    err.hidden = true;
    if (!/\.(wav|mp3)$/i.test(f.name) && !/^audio\/(wav|x-wav|wave|mpeg|mp3)$/.test(f.type)) return oops('sound_bad');
    if (f.size > SOUND_MAX) return oops('sound_too_big');
    var ctx = audio();
    (f.arrayBuffer ? f.arrayBuffer() : new Response(f).arrayBuffer()).then(function(data){
      var r = { name: f.name, type: f.type, data: data };
      return (ctx ? decode(ctx, data) : Promise.resolve(null)).then(function(b){   // only keep a file this browser can play
        return keep(r).then(function(){ if (b && rec === r) buf = { rec: r, b: b }; });
      }, function(){ oops('sound_bad'); });
    });
  });

  draw();
  return {
    open: function(){ showSet(true); },
    soundEl: snd, syncSound: syncSound, els: [set, box],
    refresh: function(){ if (!set.hidden) drawSet(); draw(); if (!snd.offsetParent) return; syncSound(); },   // after the language changes
  };
}

/* ---- Erasers as shapes. Export PDF needs them (a PDF has no eraser), and so does Select: a copy shows the ink
   as it looks now, so it never erases anything where it lands. ---- */

function inkBox(p, pad){   // [x0, y0, x1, y1] around the points, grown by pad
  var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (var i = 0; i < p.length; i += 2) {
    if (p[i] < x0) x0 = p[i]; if (p[i] > x1) x1 = p[i];
    if (p[i+1] < y0) y0 = p[i+1]; if (p[i+1] > y1) y1 = p[i+1];
  }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}
function boxesMeet(a, b){ return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]; }
function distToPath(x, y, p){
  if (p.length < 4) return Math.hypot(x - p[0], y - p[1]);
  var best = Infinity;
  for (var i = 0; i + 3 < p.length; i += 2) {
    var ax = p[i], ay = p[i+1], dx = p[i+2] - ax, dy = p[i+3] - ay, L = dx * dx + dy * dy;
    var t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}
function copyStroke(s, p){ var o = {}; for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) o[k] = s[k]; o.p = p; return o; }
/* Drop the sample points of earlier strokes that an eraser passed over, and split those strokes where the gap is.
   Returns the highlight and pen strokes, in order, without the erasers. */
function applyErasers(list){
  var kept = [];
  function flush(out, k, run){ if (run.length >= 4 || (run.length === 2 && k.p.length === 2)) out.push(copyStroke(k, run)); }
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    if (!s.e) { kept.push(s); continue; }
    var r = s.w / 2, ep = s.p, box = inkBox(ep, r), next = [];
    for (var j = 0; j < kept.length; j++) {
      var k = kept[j], pad = k.w / 2, run = [];
      if (!boxesMeet(box, inkBox(k.p, pad))) { next.push(k); continue; }
      if (isNote(k)) { if (!noteTouched(k, ep, r)) next.push(k); continue; }
      for (var n = 0; n < k.p.length; n += 2) {
        if (distToPath(k.p[n], k.p[n+1], ep) <= r + pad * 0.5) { flush(next, k, run); run = []; }
        else run.push(k.p[n], k.p[n+1]);
      }
      flush(next, k, run);
    }
    kept = next;
  }
  return kept;
}

/* ---- Select: circle ink with the pen (or tap one mark), then send a copy to another class period, copy and
   paste it, drag it somewhere else, or delete it. The same in the PDF app and the overlay. ---- */

/* is (x, y) inside the loop [x0,y0,x1,y1,...]? (the loop closes itself) */
function pointInLoop(x, y, q){
  var inside = false;
  for (var i = 0, j = q.length - 2; i < q.length; j = i, i += 2)
    if ((q[i+1] > y) !== (q[j+1] > y) && x < (q[j] - q[i]) * (y - q[i+1]) / (q[j+1] - q[i+1]) + q[i]) inside = !inside;
  return inside;
}
/* what list[i] looks like now: copies of what the erasers drawn after it left (none if it was all erased) */
function seenNow(list, i){
  var s = list[i], box = inkBox(s.p, s.w / 2), l = [s];
  for (var j = i + 1; j < list.length; j++) if (list[j].e && boxesMeet(box, inkBox(list[j].p, list[j].w / 2))) l.push(list[j]);
  return applyErasers(l).map(function(k){ return k === s ? copyStroke(s, s.p.slice()) : k; });
}
/* The marks a loop picks: at least half of what's left of each (after erasing) is inside it. tap: loop is one point,
   and the top mark within tol of it is picked. list: one page's strokes in drawing order.
   Returns [{ s: the stroke in list, pieces: what it looks like now }], in drawing order. */
function lassoPick(list, loop, tap, tol){
  var lb = inkBox(loop, tap ? tol : 0), out = [];
  for (var i = list.length - 1; i >= 0; i--) {
    var s = list[i];
    if (s.e || !boxesMeet(lb, inkBox(s.p, s.w / 2))) continue;
    var pieces = seenNow(list, i), n = 0, inside = 0, k, m;
    if (!pieces.length) continue;
    if (isNote(s)) {   // a note: tap inside its box, or circle its middle
      var b = s.p;
      if (tap ? loop[0] >= b[0] - tol && loop[0] <= b[2] + tol && loop[1] >= b[1] - tol && loop[1] <= b[3] + tol : pointInLoop((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, loop)) {
        if (tap) return [{ s: s, pieces: pieces }];
        out.unshift({ s: s, pieces: pieces });
      }
      continue;
    }
    if (tap) {
      for (k = 0; k < pieces.length; k++) if (distToPath(loop[0], loop[1], pieces[k].p) <= pieces[k].w / 2 + tol) return [{ s: s, pieces: pieces }];
      continue;
    }
    for (k = 0; k < pieces.length; k++) for (m = 0; m < pieces[k].p.length; m += 2) { n++; if (pointInLoop(pieces[k].p[m], pieces[k].p[m+1], loop)) inside++; }
    if (inside * 2 >= n) out.unshift({ s: s, pieces: pieces });
  }
  return out;
}
/* a copy of s moved by (dx, dy), on page (null: no page, as in the overlay; undefined: keep s's) */
function movedCopy(s, dx, dy, page){
  var p = [];
  for (var i = 0; i < s.p.length; i += 2) p.push(Math.round((s.p[i] + dx) * 100) / 100, Math.round((s.p[i+1] + dy) * 100) / 100);
  var o = copyStroke(s, p);
  if (page === null) delete o.page; else if (page !== undefined) o.page = page;
  return o;
}
function strokesBox(list){
  var b = [Infinity, Infinity, -Infinity, -Infinity];
  for (var i = 0; i < list.length; i++) {
    var k = inkBox(list[i].p, list[i].w / 2);
    b = [Math.min(b[0], k[0]), Math.min(b[1], k[1]), Math.max(b[2], k[2]), Math.max(b[3], k[3])];
  }
  return b;
}

/* The Select tool's behavior. The caller turns the tool on and off and passes it the pen on the page, in ink
   coordinates (page: the PDF page number, or null in the overlay). A = {
     t(): the current translator, status(msg),
     pageList(page): that page's strokes of the active period, in drawing order; all(): every page's,
     replace(next): make next the active period's strokes (one Undo step), addTo(period, strokes): add to another period,
     periods(), active(): class period names,
     preview(page, hide, add): draw page without the strokes in hide and with add (null: as it is),
     host(page): [element to put the selection box in, css px per ink unit, x offset, y offset],
     pastePage(page): the page Ctrl+V pastes on (page: where it was copied), onOpen(): close other popouts }
   Returns { down, move, up, cancel, contextMenu, key, drop, layout, has(), els }. */
function makeSelect(A){
  var sel = null, clip = null, g = null, at = null, raf = 0;   // sel: { page, items, box }; clip: { list, box, page }; g: the pen's gesture; at: where a tap asked to paste
  var tr = function(k, v){ return A.t()(k, v); };
  var boxEl = document.createElement('div'); boxEl.className = 'ob-selbox';
  var lasso = document.createElement('div'); lasso.id = 'ob-lasso'; lasso.hidden = true;
  lasso.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg"><polyline points=""/></svg>';
  document.body.appendChild(lasso);
  var line = lasso.querySelector('polyline');
  var menu = document.createElement('div');
  menu.id = 'ob-selmenu'; menu.setAttribute('role', 'menu'); menu.hidden = true;
  document.body.appendChild(menu);
  var spot = null;   // where the menu is anchored: null = beside the selection box, else [clientX, clientY]

  function say(k, v){ A.status(tr(k, v)); }
  function count(n, one, many){ return tr(n === 1 ? one : many, { n: n }); }
  function alive(){   // the selection still matches the ink (Undo, a period switch or new ink drops it)
    if (!sel) return false;
    var all = A.all();
    for (var i = 0; i < sel.items.length; i++) if (all.indexOf(sel.items[i].s) < 0) { drop(); return false; }
    return true;
  }
  function pieces(){ var out = []; sel.items.forEach(function(it){ out = out.concat(it.pieces); }); return out; }
  function select(page, items){
    sel = { page: page, items: items, box: null };
    sel.box = strokesBox(pieces());
    showBox(0, 0);
  }
  function drop(){ sel = null; g = null; boxEl.remove(); hideMenu(); }
  function showBox(dx, dy){
    if (!sel) return;
    var h = A.host(sel.page); if (!h) return boxEl.remove();
    var b = sel.box, pad = 6;
    if (boxEl.parentNode !== h[0]) h[0].appendChild(boxEl);
    boxEl.style.left = (h[2] + (b[0] + dx) * h[1] - pad) + 'px';
    boxEl.style.top = (h[3] + (b[1] + dy) * h[1] - pad) + 'px';
    boxEl.style.width = ((b[2] - b[0]) * h[1] + 2 * pad) + 'px';
    boxEl.style.height = ((b[3] - b[1]) * h[1] + 2 * pad) + 'px';
  }
  function inBox(page, x, y){
    if (!sel || sel.page !== page) return false;
    var h = A.host(page), pad = h ? 12 / h[1] : 0, b = sel.box;   // a little extra room around it, for a finger
    return x >= b[0] - pad && x <= b[2] + pad && y >= b[1] - pad && y <= b[3] + pad;
  }

  /* the menu beside the selection (or where it was right-clicked, or where a tap asked to paste) */
  function esc(s){ return String(s).replace(/[&<>"]/g, function(c){ return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function btn(attr, label, tip, cls){ return '<button ' + attr + (cls ? ' class="' + cls + '"' : '') + ' title="' + esc(tip) + '">' + esc(label) + '</button>'; }
  function showMenu(mode, where){
    var html;
    if (mode === 'paste') {
      html = '<p>' + esc(count(clip.list.length, 'paste_one', 'paste_n')) + '</p>' +
        btn('data-sel="here"', tr('paste_here'), tr('paste_here_tip')) + btn('data-sel="same"', tr('paste_same'), tr('paste_same_tip'));
    } else {
      var others = A.periods().filter(function(p){ return p !== A.active(); });
      html = '<p>' + esc(count(sel.items.length, 'sel_one', 'sel_n')) + '</p>';
      if (others.length) {
        html += '<p class="lbl">' + esc(tr('send_copy_to')) + '</p><div class="ob-selto">';
        others.forEach(function(p){ html += btn('data-to="' + esc(p) + '" dir="auto"', p, tr('send_to_tip', { p: p })); });
        html += '</div>';
      }
      html += btn('data-sel="copy"', tr('sel_copy'), tr('sel_copy_tip')) + btn('data-sel="delete"', tr('sel_delete'), tr('sel_delete_tip'));
    }
    menu.innerHTML = html;
    menu.setAttribute('aria-label', tr(mode === 'paste' ? 'paste' : 'selected_ink'));
    menu.dataset.mode = mode;
    spot = where || null;
    if (menu.hidden && A.onOpen) A.onOpen();
    menu.hidden = false;
    fitLabels(menu);
    placeMenu();
  }
  function hideMenu(){ menu.hidden = true; spot = null; }
  function placeMenu(){
    if (menu.hidden) return;
    var r = spot ? { left: spot[0], right: spot[0], top: spot[1] } : boxEl.parentNode ? boxEl.getBoundingClientRect() : null;
    if (!r) return hideMenu();
    var m = menu.getBoundingClientRect(), k = menu.offsetWidth ? m.width / menu.offsetWidth : 1, gap = spot ? 4 : 12;   // the menu may be zoomed (fitTools)
    var x = r.right + gap;
    if (x + m.width > innerWidth - 10) x = r.left - gap - m.width;   // no room on the right: the left side
    x = Math.max(10, Math.min(x, innerWidth - m.width - 10));
    var y = Math.max(10, Math.min(r.top, innerHeight - m.height - 10));
    menu.style.left = x / k + 'px'; menu.style.top = y / k + 'px';
  }
  menu.addEventListener('click', function(e){
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.to) return sendTo(b.dataset.to, b);
    var a = b.dataset.sel;
    if (a === 'copy') copy();
    else if (a === 'delete') del();
    else if (a === 'here' && at && clip) { var c = clip.box; paste(at.page, at.x - (c[0] + c[2]) / 2, at.y - (c[1] + c[3]) / 2); }
    else if (a === 'same' && at && clip) paste(at.page, 0, 0);
  });
  menu.addEventListener('contextmenu', function(e){ e.preventDefault(); });
  document.addEventListener('pointerdown', function(e){ if (!menu.hidden && !menu.contains(e.target)) hideMenu(); }, true);
  window.addEventListener('scroll', function(){ if (!spot) placeMenu(); }, { passive: true });

  /* the actions */
  function sendTo(name, b){
    if (!alive()) return;
    A.addTo(name, pieces().map(function(s){ return movedCopy(s, 0, 0, sel.page); }));
    flashBtn(b, '✓', 'good');
    say('st_sent', { n: sel.items.length, p: name });
  }
  function copy(){
    if (!alive()) return;
    var list = pieces().map(function(s){ return movedCopy(s, 0, 0, null); });
    clip = { list: list, box: strokesBox(list), page: sel.page };
    hideMenu();
    say('st_copied', { n: clip.list.length });
  }
  function del(){
    if (!alive()) return;
    var gone = sel.items.map(function(it){ return it.s; }), n = gone.length;
    A.replace(A.all().filter(function(s){ return gone.indexOf(s) < 0; }));
    drop();
    say('st_sel_deleted', { n: n });
  }
  function paste(page, dx, dy){
    var add = clip.list.map(function(s){ return movedCopy(s, dx, dy, page); });
    drop();
    A.replace(A.all().concat(add));
    select(page, add.map(function(s){ return { s: s, pieces: [s] }; }));
    showMenu('sel');
    say('st_pasted', { n: add.length });
  }

  /* the pen on the page */
  function lassoPoint(cx, cy){
    var r = lasso.getBoundingClientRect(), k = lasso.offsetWidth ? r.width / lasso.offsetWidth : 1;   // the overlay's page zoom
    return Math.round((cx - r.left) / k) + ',' + Math.round((cy - r.top) / k);
  }
  function down(page, x, y, cx, cy){
    hideMenu(); alive();
    if (inBox(page, x, y)) { g = { drag: true, page: page, x0: x, y0: y, cx: cx, cy: cy, dx: 0, dy: 0, moved: false }; return; }
    var had = !!sel;   // a tap beside a selection only lets it go
    drop();
    g = { drag: false, page: page, pts: [x, y], cx: cx, cy: cy, far: 0, had: had };
    lasso.hidden = false;
    line.setAttribute('points', lassoPoint(cx, cy));
  }
  function move(x, y, cx, cy){
    if (!g) return;
    var far = Math.abs(cx - g.cx) + Math.abs(cy - g.cy);
    if (g.drag) {
      if (!g.moved && far < 8) return;   // a tap wobbles a little
      g.moved = true; g.dx = x - g.x0; g.dy = y - g.y0;
      if (!raf) raf = requestAnimationFrame(function(){
        raf = 0; if (!g || !g.drag || !sel) return;
        var gx = g.dx, gy = g.dy;
        A.preview(sel.page, sel.items.map(function(it){ return it.s; }), pieces().map(function(s){ return movedCopy(s, gx, gy); }));
        showBox(gx, gy);
      });
      return;
    }
    g.far = Math.max(g.far, far);
    var n = g.pts.length;
    if (Math.abs(x - g.pts[n-2]) + Math.abs(y - g.pts[n-1]) < 0.5) return;
    g.pts.push(Math.round(x * 100) / 100, Math.round(y * 100) / 100);
    line.setAttribute('points', line.getAttribute('points') + ' ' + lassoPoint(cx, cy));
  }
  function up(x, y, cx, cy){
    var G = g; g = null;
    if (!G) return;
    if (G.drag) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (!sel) return;
      if (!G.moved) return showMenu('sel');   // a tap on the selection opens its menu again
      var dx = x - G.x0, dy = y - G.y0, gone = sel.items.map(function(it){ return it.s; });
      var moved = pieces().map(function(s){ return movedCopy(s, dx, dy); }), page = sel.page;
      A.preview(null);
      drop();
      A.replace(A.all().filter(function(s){ return gone.indexOf(s) < 0; }).concat(moved));   // moved ink goes on top
      select(page, moved.map(function(s){ return { s: s, pieces: [s] }; }));
      return say('st_sel_moved');
    }
    lasso.hidden = true; line.setAttribute('points', '');
    var tap = G.far < 10, h = A.host(G.page), tol = h ? 10 / h[1] : 10;
    var items = lassoPick(A.pageList(G.page), tap ? [x, y] : G.pts, tap, tol);
    if (items.length) {
      select(G.page, items);
      showMenu('sel');
      say('st_sel_n', { n: items.length });
    }
    else if (tap && G.had) { /* let the selection go */ }
    else if (tap && clip) { at = { page: G.page, x: x, y: y }; showMenu('paste', [cx, cy]); }
    else say(tap ? 'st_sel_how' : 'st_sel_none');
  }
  function cancel(){
    if (!g) return;
    var G = g; g = null;
    lasso.hidden = true; line.setAttribute('points', '');
    if (G.drag) { A.preview(null); showBox(0, 0); }
  }
  function contextMenu(page, x, y, cx, cy){   // a right-click (mouse) on the selection opens its menu there
    if (!alive() || !inBox(page, x, y)) return false;
    showMenu('sel', [cx, cy]);
    return true;
  }
  function key(e){   // Ctrl/⌘+C copy, Ctrl/⌘+V paste in the same spot, Delete, Escape. Returns true if used.
    var k = (e.key || '').toLowerCase(), mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    if (mod && k === 'c' && alive()) { copy(); return true; }
    if (mod && k === 'v' && clip) { at = { page: A.pastePage(clip.page) }; paste(at.page, 0, 0); return true; }
    if ((k === 'delete' || k === 'backspace') && !mod && alive()) { del(); return true; }
    if (k === 'escape' && (sel || !menu.hidden)) { drop(); return true; }
    return false;
  }
  return {
    down: down, move: move, up: up, cancel: cancel, contextMenu: contextMenu, key: key, drop: drop,
    layout: function(){ if (sel) showBox(0, 0); placeMenu(); },
    has: function(){ return !!sel; }, active: function(){ return !!g; },
    els: [menu, lasso]
  };
}

/* ---- Type: tap the page to type a note there; tap a note to change it. The same in the PDF app and the overlay.
   A: { t, status, pageList(page), all(), replace(next), host(page) -> [element, css px per unit, x offset, y offset],
        preview(page, hide, add), style() -> { c, f }, page(s) -> a note's page (or undefined) } ---- */
function makeTyping(A){
  var ed = null;   // { box: the textarea, page, x, y, old: the note being changed (or null), c, f }
  var closedAt = 0;   // when a note was finished by losing focus: the tap that took the focus doesn't start a new one
  var tr = function(k, v){ return A.t()(k, v); };
  function hit(page, x, y, tol){   // the top note under (x, y), not erased
    var list = A.pageList(page), gone = notesGone(list);
    for (var i = list.length - 1; i >= 0; i--) {
      var s = list[i], b = s.p;
      if (isNote(s) && gone.indexOf(s) < 0 && x >= b[0] - tol && x <= b[2] + tol && y >= b[1] - tol && y <= b[3] + tol) return s;
    }
    return null;
  }
  function place(){
    if (!ed) return;
    var h = A.host(ed.page); if (!h) return close();
    var b = ed.box, k = h[1];
    if (b.parentNode !== h[0]) h[0].appendChild(b);
    b.style.left = (h[2] + ed.x * k) + 'px';
    b.style.top = (h[3] + ed.y * k) + 'px';
    b.style.fontSize = (ed.f * k) + 'px';
    b.style.color = ed.c;
    b.style.width = '1px'; b.style.height = '1px';   // then grow to fit the text
    b.style.width = Math.max(b.scrollWidth + 2, ed.f * k * 3) + 'px';
    b.style.height = b.scrollHeight + 'px';
  }
  function open(page, x, y, old){
    var st = A.style();
    var b = document.createElement('textarea');
    b.className = 'ob-note-edit'; b.dir = 'auto'; b.spellcheck = false; b.rows = 1; b.wrap = 'off';
    b.setAttribute('aria-label', tr('note_label'));
    b.addEventListener('pointerdown', function(e){ e.stopPropagation(); });   // typing in the box never draws
    b.addEventListener('input', place);
    b.addEventListener('keydown', function(e){
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); e.stopPropagation(); close(); }
    });
    b.addEventListener('blur', function(e){   // done when the focus goes elsewhere, except to the toolbar (a new color or size changes this note)
      if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('#ink-bar')) return;
      setTimeout(function(){ if (ed && ed.box === b && document.activeElement !== b) { closedAt = Date.now(); close(); } }, 0);
    });
    ed = { box: b, page: page, x: old ? old.p[0] : x, y: old ? old.p[1] : y, old: old, c: old ? old.c : st.c, f: old ? old.f : st.f };
    // a new note is lifted so the tap lands in the middle of its first line
    if (!old) ed.y = Math.round((y - ed.f * NOTE_LH / 2) * 100) / 100;
    b.value = old ? old.t : '';
    if (old) A.preview(page, [old], []);
    place();
    b.focus();
    if (old) b.setSelectionRange(b.value.length, b.value.length);
  }
  function close(){   // keep what was typed (an empty box removes the note)
    if (!ed) return;
    var E = ed; ed = null;
    var text = E.box.value.replace(/\s+$/, '');
    E.box.remove();
    if (E.old) A.preview(null);
    var all = A.all(), i = E.old ? all.indexOf(E.old) : -1;
    if (E.old && i < 0) return;   // the note went away meanwhile (Undo, a period switch)
    if (E.old && text === E.old.t && E.c === E.old.c && E.f === E.old.f) return;
    if (!text && !E.old) return;
    var next = all.slice();
    if (!text) { next.splice(i, 1); A.replace(next); return A.status(tr('st_note_deleted')); }
    var n = makeNote(text, E.c, E.f, E.x, E.y), pg = A.page(E.page);
    if (pg !== undefined) n.page = pg;
    if (E.old) next[i] = n; else next.push(n);
    A.replace(next);
    A.status(tr(E.old ? 'st_note_changed' : 'st_note_added'));
  }
  function tap(page, x, y){
    if (ed) { close(); return; }   // a tap beside an open note only finishes it
    if (Date.now() - closedAt < 600) return;   // (it may have finished already, when the box lost focus)
    var h = A.host(page), tol = h ? 8 / h[1] : 8;
    open(page, x, y, hit(page, x, y, tol));
  }
  return {
    tap: tap, close: close,
    layout: place,
    restyle: function(){ if (!ed) return; var st = A.style(); ed.c = st.c; ed.f = st.f; place(); ed.box.focus(); },
    editing: function(){ return !!ed; }
  };
}

/* Type: a drag that starts on the page's own text selects it (PDF text in the app, the worksheet's text in the overlay).
   The ink canvas sits on top, so unblock() lets the text be found under it for a moment (it returns the undo).
   textAt: the caret spot { node, off } in text under a screen point, or null when the point isn't on a letter. */
function textAt(cx, cy, unblock){
  var undo = unblock(), out = null;
  try {
    var node = null, off = 0;
    if (document.caretRangeFromPoint) { var c = document.caretRangeFromPoint(cx, cy); if (c) { node = c.startContainer; off = c.startOffset; } }
    else if (document.caretPositionFromPoint) { var p = document.caretPositionFromPoint(cx, cy); if (p) { node = p.offsetNode; off = p.offset; } }
    if (node && node.nodeType === 3) {
      for (var k = off; k >= off - 1; k--) {   // the letter after or before the caret must be under the point
        if (k < 0 || k >= node.length) continue;
        var r = document.createRange(); r.setStart(node, k); r.setEnd(node, k + 1);
        var b = r.getBoundingClientRect();
        if (cx >= b.left - 2 && cx <= b.right + 2 && cy >= b.top - 2 && cy <= b.bottom + 2) { out = { node: node, off: off }; break; }
      }
    }
  } finally { undo(); }
  return out;
}
/* stretch the selection from start to the text under the point (keeps the last one when the point is between lines) */
function selectTo(start, cx, cy, unblock){
  var f = textAt(cx, cy, unblock), sel = window.getSelection();
  if (f && sel) sel.setBaseAndExtent(start.node, start.off, f.node, f.off);
}
function clearTextSel(){ var sel = window.getSelection(); if (sel && sel.rangeCount) sel.removeAllRanges(); }
/* copy the selected text to the clipboard (Ctrl+C works too); returns true if there was text */
function copyTextSel(){
  var t = String(window.getSelection() || '').trim();
  if (!t) return false;
  try { navigator.clipboard.writeText(t).catch(function(){}); } catch(e){}
  return true;
}

/* Keyboard history keys, the same in the PDF app and the overlay:
   Ctrl/⌘+Z undo; Ctrl/⌘+Shift+Z, Ctrl/⌘+Y or Ctrl/⌘+R redo. Reloading from the keyboard (F5, Ctrl/⌘+Shift+R)
   is turned off, so a slip can't throw the page away; the browser's reload button still works.
   Returns 'undo', 'redo', 'block' or null; the caller calls preventDefault for any non-null result. */
function historyKey(e) {
  if (e.key === 'F5') return 'block';
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  var k = (e.key || '').toLowerCase();
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (k === 'y') return 'redo';
  if (k === 'r') return e.shiftKey ? 'block' : 'redo';
  return null;
}


/* ---------- Measuring tools: ruler, set square and protractor (both apps) ----------
   Vector instruments that sit on the screen over the page, like real ones held on the board's glass: they stay put
   when the page scrolls, and their scales follow the page zoom, so a centimetre on the ruler is a centimetre of the
   document (A.pxPerInch()). A pen or highlighter stroke started on or near an edge runs along it: the straight
   sides, the inside of the set square's cut-out and the protractor's curved rim. The middle of an instrument drags
   it (two fingers on it turn it too); a band along each edge lets touches through to the page, so the pen can start
   there. Ported from AllAboard's measuring tools (src/lib/measuringInstruments.ts there).

   Geometry is in screen px. Every instrument has a pose: x, y = where its local origin is, rotation = degrees
   clockwise on screen. Local shapes: ruler: origin at the 0 mark on its top edge, scale along +x, body down (+y);
   set square: origin at the right angle, one leg along +x, the other up (-y); protractor: origin at the centre of
   the baseline, scale bulging up (-y), arm angles counterclockwise from local +x like a printed protractor.

   A: { pxPerInch() (screen px per inch of the document), tr(key, vars), undoZoom() (optional: the page's CSS zoom,
        undone on the layer), canSnap(e) (would a stroke started by this hovering pointer run along an edge?),
        addInk(lines) (optional: draw lines of screen points as ink, for Draw angle), onChange() (an instrument was
        taken out or put away) }
   Returns { toggle(kind), close(kind), isOut(kind), anyOut(), refresh(), startSnap(x, y, inkWidth), snap(x, y),
             endSnap(), el } */
function makeInstruments(A) {
  var NS = 'http://www.w3.org/2000/svg', RAD = Math.PI / 180, SNAP_PX = 22, HOLE = 0.4;
  var KINDS = ['ruler', 'setSquare', 'protractor'];
  var NAMES = { ruler: 'ruler', setSquare: 'set_square', protractor: 'protractor' };
  var TICK = '#0f172a', BODY_FILL = 'rgba(186, 230, 253, 0.42)', BODY_STROKE = '#0369a1';
  var ARM_A = '#0284c7', ARM_B = '#ea580c', TICK_LENGTHS = [0.32, 0.22, 0.15, 0.11, 0.08];
  var out = {}, views = {}, snapping = null, hot = null, lastInch = 0;

  function T(k, v) { return A.tr(k, v); }
  function assign(o, extra) {
    var r = {}, k;
    for (k in o) r[k] = o[k];
    for (k in extra) r[k] = extra[k];
    return r;
  }
  function V(x, y) { return { x: x, y: y }; }

  /* ----- geometry ----- */
  function unitSize(unit) { var inch = A.pxPerInch(); return unit === 'in' ? inch : inch / 2.54; }
  function unitSteps(unit) { return unit === 'cm' ? [1, 0.5, 0.1] : [1, 0.5, 0.25, 0.125, 0.0625]; }
  function normDeg(d) { d = d % 360; return d < 0 ? d + 360 : d + 0; }
  function toWorld(p, q) {
    var c = Math.cos(p.rotation * RAD), s = Math.sin(p.rotation * RAD);
    return V(p.x + q.x * c - q.y * s, p.y + q.x * s + q.y * c);
  }
  function toLocal(p, q) {
    var c = Math.cos(p.rotation * RAD), s = Math.sin(p.rotation * RAD), dx = q.x - p.x, dy = q.y - p.y;
    return V(dx * c + dy * s, -dx * s + dy * c);
  }
  function rotateVec(v, deg) {
    var c = Math.cos(deg * RAD), s = Math.sin(deg * RAD);
    return V(v.x * c - v.y * s, v.x * s + v.y * c);
  }
  function rotateAbout(p, pivot, rotation) {   // turn to `rotation` with `pivot` staying where it is
    var off = rotateVec(V(p.x - pivot.x, p.y - pivot.y), rotation - p.rotation);
    return assign(p, { x: pivot.x + off.x, y: pivot.y + off.y, rotation: normDeg(rotation) });
  }
  function snapRotation(deg) {   // whole degrees, pulled onto 0, 15, 30, 45… when within 2.5°
    var near = Math.round(deg / 15) * 15;
    return Math.abs(deg - near) <= 2.5 ? normDeg(near) : normDeg(Math.round(deg));
  }
  function displayAngle(rotation) { return normDeg(Math.round(-rotation)); }   // counterclockwise, like a textbook
  function rulerMargin(i) { return i.width * 0.2; }
  function sqHeight(i) { return i.variant === '45' ? i.size : i.size * Math.tan(30 * RAD); }
  function sqInradius(i) { var h = sqHeight(i); return (i.size * h) / (i.size + h + Math.hypot(i.size, h)); }
  function sqHole(i, grow) {   // the cut-out, the outline scaled about the point inside it (grown by `grow` px)
    var r = sqInradius(i), k = Math.max(0, (HOLE * r + (grow || 0)) / r);
    return outline(i).map(function (p) { return V(r + (p.x - r) * k, -r + (p.y + r) * k); });
  }
  function outline(i) {
    if (i.kind === 'ruler') {
      var m = rulerMargin(i);
      return [V(-m, 0), V(i.length + m, 0), V(i.length + m, i.width), V(-m, i.width)];
    }
    if (i.kind === 'setSquare') return [V(0, 0), V(i.size, 0), V(0, -sqHeight(i))];
    var pts = [], steps = i.full ? 96 : 48, sweep = i.full ? 360 : 180;
    for (var k = 0; k <= steps; k++) {
      if (i.full && k === steps) break;
      var a = (k / steps) * sweep * RAD;
      pts.push(V(Math.cos(a) * i.radius, -Math.sin(a) * i.radius));
    }
    return pts;
  }
  function pivot(i) {   // what it turns about
    if (i.kind === 'ruler') return V(i.length / 2, i.width / 2);
    if (i.kind === 'setSquare') return V(i.size / 3, -sqHeight(i) / 3);
    return V(0, 0);
  }
  function localEdges(i) {   // straight pen edges as [a, b]: the ruler's four sides, the set square's three, the protractor's baseline
    if (i.kind === 'ruler') {
      var m = rulerMargin(i), L = i.length + m, w = i.width;
      return [[V(-m, 0), V(L, 0)], [V(-m, w), V(L, w)], [V(-m, w), V(-m, 0)], [V(L, 0), V(L, w)]];
    }
    if (i.kind === 'setSquare') {
      var h = sqHeight(i);
      return [[V(0, 0), V(i.size, 0)], [V(i.size, 0), V(0, -h)], [V(0, -h), V(0, 0)]];
    }
    return i.full ? [] : [[V(-i.radius, 0), V(i.radius, 0)]];
  }
  function centroid(pts) {
    var x = 0, y = 0;
    pts.forEach(function (p) { x += p.x; y += p.y; });
    return V(x / pts.length, y / pts.length);
  }
  function outwardNormal(a, b, inside) {
    var dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, n = V(dy / len, -dx / len);
    var mid = V((a.x + b.x) / 2, (a.y + b.y) / 2);
    if ((inside.x - mid.x) * n.x + (inside.y - mid.y) * n.y > 0) n = V(-n.x, -n.y);
    return n;
  }
  function insidePoint(i) { return i.kind === 'protractor' ? V(0, -i.radius / 2) : centroid(outline(i)); }
  /* pen edges in screen px: { line: 1, a, b, normal } (normal points away from the plastic) or
     { arc: 1, center, radius, from, sweep } (clockwise on screen from `from` degrees; the plastic is inside) */
  function edges(i) {
    var inside = insidePoint(i);
    function line(a, b, n) { return { line: 1, a: toWorld(i, a), b: toWorld(i, b), normal: rotateVec(n, i.rotation) }; }
    var list = localEdges(i).map(function (e) { return line(e[0], e[1], outwardNormal(e[0], e[1], inside)); });
    if (i.kind === 'setSquare') {   // the cut-out: ink goes into the hole
      var hole = sqHole(i), r = sqInradius(i);
      for (var k = 0; k < hole.length; k++) {
        var a = hole[k], b = hole[(k + 1) % hole.length], n = outwardNormal(a, b, V(r, -r));
        list.push(line(a, b, V(-n.x, -n.y)));
      }
    }
    if (i.kind === 'protractor')
      list.push({ arc: 1, center: V(i.x, i.y), radius: i.radius, from: i.full ? i.rotation : i.rotation - 180, sweep: i.full ? 360 : 180 });
    return list;
  }
  function arcAngle(e, p) {   // degrees along the arc (0..sweep) of the point nearest p
    var along = normDeg(Math.atan2(p.y - e.center.y, p.x - e.center.x) / RAD - e.from);
    if (e.sweep >= 360 || along <= e.sweep) return along;
    return along - e.sweep < 360 - along ? e.sweep : 0;
  }
  function arcPoint(e, along, radius) {
    var a = (e.from + along) * RAD;
    return V(e.center.x + Math.cos(a) * radius, e.center.y + Math.sin(a) * radius);
  }
  function edgeDistance(e, p) {
    if (e.arc) { var q = arcPoint(e, arcAngle(e, p), e.radius); return { d: Math.hypot(p.x - q.x, p.y - q.y) }; }
    var dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, len2 = dx * dx + dy * dy || 1;
    var t = Math.max(0, Math.min(1, ((p.x - e.a.x) * dx + (p.y - e.a.y) * dy) / len2));
    return { d: Math.hypot(p.x - (e.a.x + t * dx), p.y - (e.a.y + t * dy)), t: t };
  }
  function findEdge(p, tolerance) {
    var best = null, bestD = tolerance;
    KINDS.forEach(function (k) {
      if (!out[k]) return;
      edges(out[k]).forEach(function (e) {
        var d = edgeDistance(e, p).d;
        if (d <= bestD) { best = e; bestD = d; }
      });
    });
    return best;
  }
  function snapTo(e, p, offset) {   // the point on the edge nearest p, pushed `offset` px off the plastic
    if (e.arc) return arcPoint(e, arcAngle(e, p), e.radius + offset);
    var t = edgeDistance(e, p).t;
    return V(e.a.x + t * (e.b.x - e.a.x) + e.normal.x * offset, e.a.y + t * (e.b.y - e.a.y) + e.normal.y * offset);
  }
  function edgeBand(i) {   // how far in from each pen edge touches still reach the page
    if (i.kind === 'ruler') return Math.min(SNAP_PX, i.width * 0.3);
    if (i.kind === 'setSquare') return Math.min(SNAP_PX, (1 - HOLE) * sqInradius(i) * 0.3);
    return Math.min(SNAP_PX, i.radius * 0.18);
  }
  function lineIntersect(p1, d1, p2, d2) {
    var cross = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(cross) < 1e-9) return null;
    var t = ((p2.x - p1.x) * d2.y - (p2.y - p1.y) * d2.x) / cross;
    return V(p1.x + d1.x * t, p1.y + d1.y * t);
  }
  function dragArea(i, band) {   // the part of the body that drags it: the outline pulled in from each pen edge
    var ol = outline(i);
    if (i.kind === 'protractor') {
      var r = Math.max(i.radius - band, i.radius * 0.5), steps = i.full ? 96 : 48, pts = [], k, a;
      if (i.full) {
        for (k = 0; k < steps; k++) { a = (k / steps) * 2 * Math.PI; pts.push(V(Math.cos(a) * r, -Math.sin(a) * r)); }
        return pts;
      }
      var a0 = Math.asin(Math.min(band, r * 0.5) / r);
      for (k = 0; k <= steps; k++) { a = a0 + (k / steps) * (Math.PI - 2 * a0); pts.push(V(Math.cos(a) * r, -Math.sin(a) * r)); }
      return pts;
    }
    var pen = localEdges(i), inside = centroid(ol), n = ol.length;
    function same(p, q) { return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) < 1e-6; }
    function isPen(a, b) { return pen.some(function (e) { return (same(e[0], a) && same(e[1], b)) || (same(e[0], b) && same(e[1], a)); }); }
    var lines = ol.map(function (a, k) {
      var b = ol[(k + 1) % n], shift = isPen(a, b) ? band : 0, o = outwardNormal(a, b, inside);
      return { p: V(a.x - o.x * shift, a.y - o.y * shift), d: V(b.x - a.x, b.y - a.y) };
    });
    return ol.map(function (p, k) { return lineIntersect(lines[(k - 1 + n) % n].p, lines[(k - 1 + n) % n].d, lines[k].p, lines[k].d) || p; });
  }
  function fmt(v) { return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100); }
  function firstAtLeast(list, f) { for (var k = 0; k < list.length; k++) if (f(list[k])) return list[k]; return 1000; }
  /* ruler ticks along `length` px: finer marks only when they are 5 px apart, labels only when they have room */
  function rulerTicks(length, unit) {
    var size = unitSize(unit), all = unitSteps(unit);
    var steps = all.filter(function (s, k) { return k === 0 || s * size >= 5; });
    var nice = [1, 2, 5, 10, 20, 50, 100, 200, 500];
    var labelEvery = firstAtLeast(nice, function (n) { return n * size >= 22; });
    var majorEvery = firstAtLeast(nice, function (n) { return n * size >= 5; });
    var finest = steps.length > 1 ? steps[steps.length - 1] : majorEvery;
    var count = Math.floor(length / (finest * size) + 1e-6), ticks = [];
    function on(v, s) { return Math.abs(v / s - Math.round(v / s)) < 1e-6; }
    for (var k = 0; k <= count; k++) {
      var value = Math.round(k * finest * 1e6) / 1e6, level = -1;
      for (var j = 0; j < steps.length; j++) if (on(value, steps[j])) { level = j; break; }
      if (level < 0) level = steps.length - 1;
      if (level === 0 && !on(value, majorEvery)) continue;
      ticks.push({ pos: value * size, level: level, label: level === 0 && on(value, labelEvery) ? fmt(value) : null });
    }
    return ticks;
  }
  function protractorTicks(radius, full) {
    var perDeg = radius * RAD, levels = [10, 5, 1].filter(function (s, k) { return k === 0 || s * perDeg >= 4; });
    var labelEvery = 10 * perDeg >= 20 ? 10 : 30 * perDeg >= 20 ? 30 : 90, finest = levels[levels.length - 1], ticks = [];
    for (var d = 0; d <= (full ? 359 : 180); d += finest) {
      var level = 0;
      while (level < levels.length - 1 && d % levels[level] !== 0) level++;
      ticks.push({ pos: d, level: level, label: d % labelEvery === 0 ? String(d) : null });
    }
    return ticks;
  }
  function armAngle(i, p) {   // a screen point to an arm angle: whole degrees, kept on the scale
    var l = toLocal(i, p), deg = Math.atan2(-l.y, l.x) / RAD;
    if (i.full) return Math.round(normDeg(deg)) % 360;
    if (deg >= 0) return Math.round(deg);
    return deg > -90 ? 0 : 180;
  }
  function reading(i) { return i.full ? normDeg(i.armB - i.armA) : Math.abs(i.armB - i.armA); }
  function armPoint(i, angle, dist) { return toWorld(i, V(Math.cos(angle * RAD) * dist, -Math.sin(angle * RAD) * dist)); }
  function angleInk(i) {   // both arms and a small arc between them, as lines of screen points
    var c = V(i.x, i.y), sweep = reading(i), start = i.full ? i.armA : Math.min(i.armA, i.armB);
    var lines = [i.armA, i.armB].map(function (angle) { var tip = armPoint(i, angle, i.radius); return [c.x, c.y, tip.x, tip.y]; });
    if (sweep > 0) {
      var arc = [], steps = Math.max(2, Math.ceil(sweep / 4)), ar = Math.max(i.radius * 0.18, 12);
      for (var k = 0; k <= steps; k++) { var p = armPoint(i, start + (sweep * k) / steps, ar); arc.push(p.x, p.y); }
      lines.push(arc);
    }
    return lines;
  }
  function create(kind) {
    var W = innerWidth, H = innerHeight;
    var cx = W / 2, cy = H / 2, fit = Math.min(W, H), u = unitSize('cm');
    if (kind === 'ruler') {
      var length = Math.max(u, Math.round((W * 0.5) / u) * u);
      return { kind: kind, unit: 'cm', length: length, width: 72, x: cx - length / 2, y: cy - 36, rotation: 0 };
    }
    if (kind === 'setSquare') {
      var sq = { kind: kind, unit: 'cm', variant: '45', size: Math.max(2 * u, Math.round((fit * 0.42) / u) * u), x: 0, y: 0, rotation: 0 };
      var pv = pivot(sq);
      return assign(sq, { x: cx - pv.x, y: cy - pv.y });
    }
    var radius = Math.max(60, fit * 0.3);
    return { kind: kind, radius: radius, full: false, armA: 0, armB: 60, x: cx, y: cy + radius / 2, rotation: 0 };
  }
  function convexHull(points) {
    var pts = points.slice().sort(function (a, b) { return a.x - b.x || a.y - b.y; });
    if (pts.length < 3) return pts;
    function cross(o, a, b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); }
    var lower = [], upper = [], k;
    for (k = 0; k < pts.length; k++) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pts[k]) <= 0) lower.pop();
      lower.push(pts[k]);
    }
    for (k = pts.length - 1; k >= 0; k--) {
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pts[k]) <= 0) upper.pop();
      upper.push(pts[k]);
    }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
  }
  /* where to centre a box (half size hw × hh) just clear of the convex `hull`, as close to `from` as it can */
  function placeBeside(hull, from, hw, hh, gap, dirs, prefer) {
    var axes = [V(1, 0), V(0, 1)];
    for (var k = 0; k < hull.length; k++) {
      var a = hull[k], b = hull[(k + 1) % hull.length], len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len > 1e-9) axes.push(V((b.y - a.y) / len, -(b.x - a.x) / len));
    }
    var spans = axes.map(function (ax) {
      var lo = Infinity, hi = -Infinity;
      hull.forEach(function (p) { var v = p.x * ax.x + p.y * ax.y; lo = Math.min(lo, v); hi = Math.max(hi, v); });
      return { ax: ax, lo: lo, hi: hi, e: hw * Math.abs(ax.x) + hh * Math.abs(ax.y) };
    });
    var best = from, bestScore = Infinity;
    dirs.forEach(function (d) {
      var t = Infinity;
      for (var j = 0; j < spans.length; j++) {
        var s = spans[j], c = from.x * s.ax.x + from.y * s.ax.y, v = d.x * s.ax.x + d.y * s.ax.y;
        if (c - s.e >= s.hi + gap || c + s.e <= s.lo - gap) { t = 0; break; }
        if (v > 1e-9) t = Math.min(t, (s.hi + gap + s.e - c) / v);
        else if (v < -1e-9) t = Math.min(t, (s.lo - gap - s.e - c) / v);
      }
      if (!isFinite(t)) return;
      var score = t + prefer(d);
      if (score < bestScore) { bestScore = score; best = V(from.x + d.x * t, from.y + d.y * t); }
    });
    return best;
  }
  function handleSpots(i) {   // where the turn and resize knobs sit, local coordinates
    if (i.kind === 'ruler') return { rotate: V(i.length + rulerMargin(i) + 36, i.width / 2) };
    if (i.kind === 'setSquare') return { rotate: V(0, -sqHeight(i) - 30), resize: V(i.size + 28, 0) };
    var r = i.radius;
    return i.full ? { rotate: V(0, r * 0.45), resize: V(0, -r * 0.45) } : { rotate: V(r * 0.72, 40), resize: V(-r * 0.72, 40) };
  }

  /* ----- drawing ----- */
  function el(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function ring(pts) { return 'M ' + pts.map(function (p) { return p.x.toFixed(2) + ' ' + p.y.toFixed(2); }).join(' L ') + ' Z'; }
  function n2(v) { return Math.round(v * 100) / 100; }
  function line(x1, y1, x2, y2, extra) {
    return '<line x1="' + n2(x1) + '" y1="' + n2(y1) + '" x2="' + n2(x2) + '" y2="' + n2(y2) + '"' + (extra || '') + '/>';
  }
  function text(x, y, s, extra) { return '<text x="' + n2(x) + '" y="' + n2(y) + '"' + (extra || '') + '>' + s + '</text>'; }
  function edgePath(e) {
    if (e.line) return 'M ' + e.a.x + ' ' + e.a.y + ' L ' + e.b.x + ' ' + e.b.y;
    var r = e.radius;
    function at(deg) { return V(e.center.x + Math.cos(deg * RAD) * r, e.center.y + Math.sin(deg * RAD) * r); }
    var a = at(e.from), b;
    if (e.sweep >= 360) { b = at(e.from + 180); return 'M ' + a.x + ' ' + a.y + ' A ' + r + ' ' + r + ' 0 1 1 ' + b.x + ' ' + b.y + ' A ' + r + ' ' + r + ' 0 1 1 ' + a.x + ' ' + a.y; }
    b = at(e.from + e.sweep);
    return 'M ' + a.x + ' ' + a.y + ' A ' + r + ' ' + r + ' 0 ' + (e.sweep > 180 ? 1 : 0) + ' 1 ' + b.x + ' ' + b.y;
  }

  var layer = document.createElement('div');
  layer.id = 'ob-instruments';
  var svg = el('svg', { 'aria-hidden': 'false' }, layer);
  var hotPath = el('path', { fill: 'none', stroke: '#f59e0b', 'stroke-width': 3, 'stroke-linecap': 'round', 'pointer-events': 'none' });
  document.body.appendChild(layer);

  /* a round grab handle: a bigger see-through target for fingers, the knob, and a glyph */
  function knob(parent, r, fill, label, cursor, glyph) {
    var g = el('g', { class: 'ob-knob', 'aria-label': label, role: 'button', style: 'cursor:' + cursor }, parent);
    el('circle', { r: r + 10, fill: 'transparent', 'pointer-events': 'all' }, g);
    el('circle', { r: r, fill: fill, stroke: '#fff', 'stroke-width': 2, 'pointer-events': 'none' }, g);
    if (glyph === 'rotate')
      el('path', { d: 'M 5.5 0 A 5.5 5.5 0 1 1 0 -5.5 M -1 -8 L 1.5 -5.5 L -1 -3', fill: 'none', stroke: '#fff', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'pointer-events': 'none' }, g);
    if (glyph === 'resize')
      g._glyph = el('path', { d: 'M -5.5 0 L 5.5 0 M -3 -2.5 L -5.5 0 L -3 2.5 M 3 -2.5 L 5.5 0 L 3 2.5', fill: 'none', stroke: '#fff', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' }, g);
    return g;
  }
  function place(g, p) { g.setAttribute('transform', 'translate(' + n2(p.x) + ' ' + n2(p.y) + ')'); }

  function chipButton(chip, act) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.act = act;
    chip.appendChild(b);
    return b;
  }
  function makeView(kind) {
    var v = { kind: kind };
    v.g = el('g', { 'data-instrument': kind, role: 'group', tabindex: 0, class: 'ob-inst' }, svg);
    v.body = el('path', { 'fill-rule': 'evenodd', fill: BODY_FILL, stroke: BODY_STROKE, 'stroke-width': 1.25, 'stroke-linejoin': 'round', 'pointer-events': 'none', class: 'ob-inst-body' }, v.g);
    v.drag = el('path', { 'fill-rule': 'evenodd', fill: 'transparent', 'pointer-events': 'all', class: 'ob-inst-drag', style: 'cursor:grab' }, v.g);
    v.deco = el('g', { 'pointer-events': 'none', 'font-family': 'Inter, system-ui, sans-serif' }, v.g);
    gesture(v.drag, kind, 'move');
    if (kind === 'ruler') {
      v.stretch = el('g', { 'aria-label': T('inst_stretch'), style: 'cursor:ew-resize' }, v.g);
      v.stretchHit = el('rect', { fill: 'transparent', 'pointer-events': 'all' }, v.stretch);
      v.stretchBar = el('rect', { fill: '#0369a1', opacity: 0.7, rx: 2.5, width: 5, 'pointer-events': 'none' }, v.stretch);
      gesture(v.stretch, kind, 'length');
    }
    if (kind === 'protractor') {
      v.armLines = el('g', { 'pointer-events': 'none' }, v.g);
      v.centre = el('g', { 'aria-label': T('inst_move_centre'), style: 'cursor:move' }, v.g);
      el('circle', { r: 14, fill: 'transparent', 'pointer-events': 'all' }, v.centre);
      el('circle', { r: 3, fill: '#0f172a', 'pointer-events': 'none' }, v.centre);
      el('path', { d: 'M -9 0 L 9 0 M 0 -9 L 0 9', stroke: '#0f172a', 'stroke-width': 1, 'pointer-events': 'none' }, v.centre);
      gesture(v.centre, kind, 'move');
      v.armA = knob(v.g, 11, ARM_A, T('inst_arm_a'), 'grab');
      v.armB = knob(v.g, 11, ARM_B, T('inst_arm_b'), 'grab');
      [['armA', v.armA], ['armB', v.armB]].forEach(function (a) {
        a[1].setAttribute('role', 'slider');
        a[1].setAttribute('tabindex', 0);
        a[1].setAttribute('aria-valuemin', 0);
        gesture(a[1], kind, a[0]);
        a[1].addEventListener('keydown', function (e) { armKey(a[0], e); });
      });
    }
    if (kind !== 'ruler') {
      v.resize = knob(v.g, 11, '#0f766e', T(kind === 'setSquare' ? 'inst_resize_sq' : 'inst_resize_pr'), kind === 'setSquare' ? 'ew-resize' : 'nwse-resize', 'resize');
      gesture(v.resize, kind, kind === 'setSquare' ? 'size' : 'radius');
    }
    v.rotate = knob(v.g, 13, '#2563eb', T('inst_turn_' + NAMES[kind]), 'grab', 'rotate');
    gesture(v.rotate, kind, 'rotate');
    v.g.addEventListener('keydown', function (e) { if (e.target === v.g) instKey(kind, e); });

    // the small bar beside it: a readout, its options and a close button
    v.chip = document.createElement('div');
    v.chip.className = 'ob-inst-chip';
    v.chip.setAttribute('role', 'toolbar');
    v.readout = document.createElement('span');
    v.readout.className = 'ob-inst-read';
    v.chip.appendChild(v.readout);
    if (kind === 'protractor') {
      v.readout.setAttribute('aria-live', 'polite');
      v.fullBtn = chipButton(v.chip, 'inst-full');
      v.fullBtn.addEventListener('click', function () {
        var i = out.protractor, full = !i.full;
        function clamp(a) { return full ? a : Math.max(0, Math.min(180, a > 270 ? 0 : a)); }
        set('protractor', assign(i, { full: full, armA: clamp(i.armA), armB: clamp(i.armB) }));
      });
      if (A.addInk) {
        v.inkBtn = chipButton(v.chip, 'inst-ink');
        v.inkBtn.addEventListener('click', function () { if (out.protractor) A.addInk(angleInk(out.protractor)); });
      }
    } else {
      if (kind === 'setSquare') {
        v.variantBtn = chipButton(v.chip, 'inst-variant');
        v.variantBtn.addEventListener('click', function () {
          var i = out.setSquare;
          set('setSquare', assign(i, { variant: i.variant === '45' ? '30-60' : '45' }));
        });
      }
      v.unitBtn = chipButton(v.chip, 'inst-unit');
      v.unitBtn.addEventListener('click', function () {
        var i = out[kind], unit = i.unit === 'cm' ? 'in' : 'cm';
        if (kind === 'ruler') {
          var size = unitSize(unit), pv = toWorld(i, pivot(i));
          var next = assign(i, { unit: unit, length: Math.max(size, Math.round(i.length / size) * size) });
          var moved = toWorld(next, pivot(next));
          set(kind, assign(next, { x: next.x + pv.x - moved.x, y: next.y + pv.y - moved.y }));
        } else set(kind, assign(i, { unit: unit }));
      });
    }
    v.closeBtn = chipButton(v.chip, 'inst-close');
    v.closeBtn.textContent = '×';
    v.closeBtn.addEventListener('click', function () { close(kind); });
    v.chip.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    layer.appendChild(v.chip);
    return v;
  }

  function drawRuler(v, i) {
    var w = i.width, m = rulerMargin(i), h = '', labels = '';
    rulerTicks(i.length, i.unit).forEach(function (t) {
      var len = w * TICK_LENGTHS[t.level];
      h += line(t.pos, 0, t.pos, len, ' stroke-width="' + (t.level === 0 ? 1.2 : 0.9) + '"');
      h += line(t.pos, w, t.pos, w - len * 0.6, ' stroke-width="0.8"');
      if (t.label) labels += text(t.pos, w * TICK_LENGTHS[0] + 11.5, t.label);
    });
    v.deco.innerHTML = '<g stroke="' + TICK + '">' + h + '</g><g fill="' + TICK + '" font-size="11" font-weight="600" text-anchor="middle">' + labels +
      text(i.length + m * 0.5, w * 0.72, T('unit_' + i.unit), ' font-size="10" fill="#0369a1"') + '</g>';
    v.stretchHit.setAttribute('x', n2(i.length + m * 0.15));
    v.stretchHit.setAttribute('y', n2(w * 0.3));
    v.stretchHit.setAttribute('width', n2(m * 0.7));
    v.stretchHit.setAttribute('height', n2(w * 0.4));
    v.stretchBar.setAttribute('x', n2(i.length + m * 0.5 - 2.5));
    v.stretchBar.setAttribute('y', n2(w * 0.36));
    v.stretchBar.setAttribute('height', n2(w * 0.16));
  }
  function drawSetSquare(v, i) {
    var h = sqHeight(i), along = rulerTicks(i.size * 0.92, i.unit), up = rulerTicks(h * 0.92, i.unit), s = '', labels = '';
    function len(level) { return Math.min(i.size * 0.06, 16) * (TICK_LENGTHS[level] / TICK_LENGTHS[0]); }
    along.forEach(function (t) {
      s += line(t.pos, 0, t.pos, -len(t.level), ' stroke-width="' + (t.level === 0 ? 1.2 : 0.9) + '"');
      if (t.label && t.pos > 0) labels += text(t.pos, -len(0) - 3.7, t.label, ' text-anchor="middle"');
    });
    up.forEach(function (t) {
      s += line(0, -t.pos, len(t.level), -t.pos, ' stroke-width="' + (t.level === 0 ? 1.2 : 0.9) + '"');
      if (t.label && t.pos > 0) labels += text(len(0) + 3.2, -t.pos + 3.7, t.label);
    });
    var corner = Math.min(14, i.size * 0.06);
    s += '<polyline points="' + n2(corner) + ',0 ' + n2(corner) + ',' + n2(-corner) + ' 0,' + n2(-corner) + '" fill="none" stroke-width="1"/>';
    var far = i.variant === '45' ? '45°' : '30°', top = i.variant === '45' ? '45°' : '60°';
    labels += text(i.size * 0.78, -h * 0.06, far, ' fill="#0369a1" font-size="10"') + text(i.size * 0.035, -h * 0.8, top, ' fill="#0369a1" font-size="10"');
    if (Math.hypot(i.size, h) > 160) {   // the units, on the rim halfway between the long edge and the cut-out
      var holeTop = sqHole(i)[2];
      var at = V((i.size / 2 + holeTop.x + (i.size - holeTop.x) * 0.5) / 2, (-h / 2 + holeTop.y - holeTop.y * 0.5) / 2);
      labels += text(at.x, at.y, T('unit_' + i.unit), ' transform="rotate(' + n2(-Math.atan2(h, i.size) / RAD) + ' ' + n2(at.x) + ' ' + n2(at.y) + ')" dominant-baseline="middle" text-anchor="middle" fill="#0369a1" font-size="10"');
    }
    v.deco.innerHTML = '<g stroke="' + TICK + '">' + s + '</g><g fill="' + TICK + '" font-size="10.5" font-weight="600">' + labels + '</g>';
  }
  function drawProtractor(v, i) {
    var r = i.radius, lens = [0.11, 0.075, 0.045], s = '', labels = '', ticks = protractorTicks(r, i.full);
    function polar(deg, d) { return V(Math.cos(deg * RAD) * d, -Math.sin(deg * RAD) * d); }
    ticks.forEach(function (t) {
      var a = polar(t.pos, r), b = polar(t.pos, r * (1 - lens[t.level]));
      s += line(a.x, a.y, b.x, b.y, ' stroke-width="' + (t.level === 0 ? 1.1 : 0.8) + '"');
      if (!t.label) return;
      var p = polar(t.pos, r * (1 - lens[0]) - 9.5);
      labels += text(p.x, p.y + 3.5, t.label);
      if (!i.full && r >= 130) { var q = polar(t.pos, r * 0.62 + 9); labels += text(q.x, q.y + 3.5, String(180 - t.pos), ' fill="#64748b" font-weight="500" font-size="8.5"'); }
    });
    var ir = r * 0.62;
    s += i.full ? '<circle r="' + n2(ir) + '" stroke-width="0.8"/>' : '<path d="M ' + n2(ir) + ' 0 A ' + n2(ir) + ' ' + n2(ir) + ' 0 0 0 ' + n2(-ir) + ' 0" stroke-width="0.8"/>';
    s += line(-r, 0, r, 0, ' stroke-width="0.8"');
    var read = reading(i), start = i.full ? i.armA : Math.min(i.armA, i.armB), sr = r * 0.24, extra = '';
    if (read > 0 && read < 360) {
      var s0 = polar(start, sr), s1 = polar(start + read, sr);
      extra += '<path d="M 0 0 L ' + n2(s0.x) + ' ' + n2(s0.y) + ' A ' + n2(sr) + ' ' + n2(sr) + ' 0 ' + (read > 180 ? 1 : 0) + ' 0 ' + n2(s1.x) + ' ' + n2(s1.y) + ' Z" fill="rgba(234,88,12,0.18)" stroke="' + ARM_B + '" stroke-width="1"/>';
    }
    if (read > 0) { var la = polar(start + read / 2, r * 0.33); extra += text(la.x, la.y + 5, read + '°', ' font-size="14" font-weight="700" fill="#9a3412" text-anchor="middle"'); }
    v.deco.innerHTML = '<g stroke="' + TICK + '" fill="none">' + s + '</g><g fill="' + TICK + '" font-size="10" text-anchor="middle" font-weight="600">' + labels + '</g>' + extra;
    var arms = '';
    [['armA', ARM_A], ['armB', ARM_B]].forEach(function (a) {
      var tip = polar(i[a[0]], r + 18), k = v[a[0]];
      arms += line(0, 0, tip.x, tip.y, ' stroke="' + a[1] + '" stroke-width="2"');
      place(k, tip);
      k.setAttribute('aria-valuemax', i.full ? 359 : 180);
      k.setAttribute('aria-valuenow', i[a[0]]);
      k.setAttribute('aria-valuetext', T('inst_degrees', { n: i[a[0]] }));
    });
    v.armLines.innerHTML = arms;
  }

  function render(kind) {
    var i = out[kind], v = views[kind];
    if (!i) {
      if (v) { svg.removeChild(v.g); layer.removeChild(v.chip); delete views[kind]; }
      return;
    }
    if (!v) v = views[kind] = makeView(kind);
    var band = edgeBand(i), hole = i.kind === 'setSquare' ? sqHole(i) : null, holeArea = hole ? sqHole(i, band) : null;
    v.g.setAttribute('transform', 'translate(' + n2(i.x) + ' ' + n2(i.y) + ') rotate(' + n2(i.rotation) + ')');
    v.body.setAttribute('d', ring(outline(i)) + (hole ? ' ' + ring(hole) : ''));
    v.drag.setAttribute('d', ring(dragArea(i, band)) + (holeArea ? ' ' + ring(holeArea) : ''));
    if (kind === 'ruler') drawRuler(v, i);
    else if (kind === 'setSquare') drawSetSquare(v, i);
    else drawProtractor(v, i);
    var spots = handleSpots(i);
    place(v.rotate, spots.rotate);
    if (v.resize) {
      place(v.resize, spots.resize);
      if (kind === 'protractor') v.resize._glyph.setAttribute('transform', 'rotate(' + (i.full ? 90 : 45) + ')');
    }
    var name = T(NAMES[kind]);
    v.g.setAttribute('aria-label', kind === 'protractor' ? T('inst_label_pr', { n: reading(i) }) : T('inst_label', { name: name, n: displayAngle(i.rotation) }));
    // the bar's words
    v.chip.setAttribute('aria-label', T('inst_options', { name: name }));
    v.closeBtn.setAttribute('aria-label', T('inst_put_away', { name: name }));
    v.closeBtn.title = T('inst_put_away', { name: name });
    if (kind === 'protractor') {
      v.readout.textContent = '∠ ' + reading(i) + '°';
      v.fullBtn.textContent = i.full ? '360°' : '180°';
      v.fullBtn.title = T('inst_full_tip');
      if (v.inkBtn) { v.inkBtn.textContent = T('inst_draw_angle'); v.inkBtn.title = T('inst_draw_angle_tip'); }
    } else {
      v.readout.textContent = displayAngle(i.rotation) + '°';
      v.readout.title = T('inst_angle_tip');
      v.unitBtn.textContent = T('unit_' + i.unit);
      v.unitBtn.title = T('inst_unit_tip');
      if (v.variantBtn) { v.variantBtn.textContent = i.variant === '45' ? '45°' : '30°/60°'; v.variantBtn.title = T('inst_variant_tip'); }
    }
    placeChip(v, i);
  }
  /* sit the bar right beside the instrument, clear of its body and knobs, however it is turned */
  function placeChip(v, i) {
    var W = innerWidth, H = innerHeight;
    var shape = outline(i).map(function (p) { return toWorld(i, p); }), spots = handleSpots(i), pad = 24;
    var xs = shape.map(function (p) { return p.x; }), ys = shape.map(function (p) { return p.y; });
    if (Math.max.apply(null, xs) < 0 || Math.min.apply(null, xs) > W || Math.max.apply(null, ys) < 0 || Math.min.apply(null, ys) > H) { v.chip.hidden = true; return; }
    v.chip.hidden = false;
    [spots.rotate, spots.resize].forEach(function (s) {
      if (!s) return;
      var c = toWorld(i, s);
      shape.push(V(c.x - pad, c.y - pad), V(c.x + pad, c.y - pad), V(c.x + pad, c.y + pad), V(c.x - pad, c.y + pad));
    });
    if (i.kind === 'protractor') {   // the arm knobs ride just outside the rim, wherever the arms point
      var k = (i.radius + 32) / i.radius;
      outline(i).forEach(function (p) { shape.push(toWorld(i, V(p.x * k, p.y * k))); });
    }
    var middle = toWorld(i, i.kind === 'protractor' ? (i.full ? V(0, 0) : V(0, -i.radius / 2)) : pivot(i));
    var turn = i.rotation * RAD, dirs = [];
    for (var d = 0; d < 16; d++) dirs.push(V(Math.cos((d * Math.PI) / 8), Math.sin((d * Math.PI) / 8)));
    dirs.push(V(Math.sin(turn), -Math.cos(turn)), V(-Math.sin(turn), Math.cos(turn)));
    var w = v.chip.offsetWidth || 160, h = v.chip.offsetHeight || 40;
    var c = placeBeside(convexHull(shape), middle, w / 2, h / 2, 10, dirs, function (dir) { return dir.y > 0.3 ? 24 : 0; });
    v.chip.style.left = Math.round(Math.max(8, Math.min(W - w - 8, c.x - w / 2))) + 'px';
    v.chip.style.top = Math.round(Math.max(8, Math.min(H - h - 8, c.y - h / 2))) + 'px';
  }

  function set(kind, next) { if (out[kind]) { out[kind] = next; render(kind); } }
  /* the page zoomed: keep the scales true (a ruler of 15 cm stays 15 cm long) and redraw */
  function refresh() {
    var z = A.undoZoom ? A.undoZoom() : 1, inch = A.pxPerInch();
    layer.style.zoom = z === 1 ? '' : String(1 / z);
    svg.setAttribute('width', innerWidth);
    svg.setAttribute('height', innerHeight);
    if (lastInch && Math.abs(inch - lastInch) > 1e-6) {
      var k = inch / lastInch;
      ['ruler', 'setSquare'].forEach(function (kind) {
        var i = out[kind];
        if (!i) return;
        var pv = toWorld(i, pivot(i)), next = kind === 'ruler' ? assign(i, { length: i.length * k }) : assign(i, { size: i.size * k });
        var moved = toWorld(next, pivot(next));
        out[kind] = assign(next, { x: next.x + pv.x - moved.x, y: next.y + pv.y - moved.y });
      });
    }
    lastInch = inch;
    KINDS.forEach(render);
    layer.hidden = !anyOut();
  }
  function anyOut() { return KINDS.some(function (k) { return !!out[k]; }); }
  function toggle(kind) { if (out[kind]) close(kind); else { out[kind] = create(kind); refresh(); if (A.onChange) A.onChange(); } }
  function close(kind) {
    if (!out[kind]) return;
    delete out[kind];
    Object.keys(gestures).forEach(function (id) { if (gestures[id].kind === kind) delete gestures[id]; });
    refresh();
    showHot(null);
    if (A.onChange) A.onChange();
  }

  /* ----- dragging, turning and resizing ----- */
  var gestures = {};   // pointerId -> { kind, mode, start, at }
  var movers = {};     // kind -> { inst, ids, starts } for the body drag (one finger moves, two turn)
  function screenPt(e) { return V(e.clientX, e.clientY); }   // client px are screen px; the layer undoes the page zoom
  function rebase(kind) {
    var ids = Object.keys(gestures).filter(function (id) { return gestures[id].kind === kind && gestures[id].mode === 'move'; }).slice(0, 2);
    if (!ids.length || !out[kind]) { delete movers[kind]; return; }
    movers[kind] = { inst: out[kind], ids: ids, starts: ids.map(function (id) { return gestures[id].at; }) };
  }
  function gesture(target, kind, mode) {
    target.style.touchAction = 'none';
    target.addEventListener('pointerdown', function (e) {
      if ((e.pointerType === 'mouse' && e.button !== 0) || !out[kind]) return;
      e.preventDefault();
      e.stopPropagation();
      try { target.setPointerCapture(e.pointerId); } catch (_) {}
      gestures[e.pointerId] = { kind: kind, mode: mode, start: out[kind], from: screenPt(e), at: screenPt(e) };
      if (mode === 'move') rebase(kind);
    });
    target.addEventListener('pointermove', function (e) { var g = gestures[e.pointerId]; if (g) { g.at = screenPt(e); moveGesture(g); } });
    function end(e) {
      var g = gestures[e.pointerId];
      if (!g) return;
      delete gestures[e.pointerId];
      if (g.mode === 'move') rebase(g.kind);
    }
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  }
  function moveGesture(g) {
    var s = g.start, p = g.at, cur = out[g.kind];
    if (!cur) return;
    if (g.mode === 'rotate') {
      var pv = toWorld(s, pivot(s));
      var a0 = Math.atan2(g.from.y - pv.y, g.from.x - pv.x), a1 = Math.atan2(p.y - pv.y, p.x - pv.x);
      set(g.kind, rotateAbout(s, pv, snapRotation(s.rotation + (a1 - a0) / RAD)));
    } else if (g.mode === 'length') {
      var size = unitSize(s.unit), lx = toLocal(s, p).x - rulerMargin(s) / 2;
      set(g.kind, assign(s, { length: Math.max(size, Math.round(lx / size) * size) }));
    } else if (g.mode === 'size') {
      var u = unitSize(s.unit);
      set(g.kind, assign(s, { size: Math.max(2 * u, Math.round(toLocal(s, p).x / u) * u) }));
    } else if (g.mode === 'radius') {   // grow or shrink about the centre, in proportion to the pull
      var d0 = Math.hypot(g.from.x - s.x, g.from.y - s.y) || 1, d1 = Math.hypot(p.x - s.x, p.y - s.y);
      set(g.kind, assign(cur, { radius: Math.max(48, Math.round(s.radius * (d1 / d0))) }));
    } else if (g.mode === 'armA' || g.mode === 'armB') {
      var arm = {};
      arm[g.mode] = armAngle(cur, p);
      set(g.kind, assign(cur, arm));
    } else {
      var base = movers[g.kind];
      if (!base) return;
      var now = base.ids.map(function (id) { return gestures[id] && gestures[id].at; });
      if (now.some(function (n) { return !n; })) return;
      if (now.length === 1) { set(g.kind, assign(base.inst, { x: base.inst.x + now[0].x - base.starts[0].x, y: base.inst.y + now[0].y - base.starts[0].y })); return; }
      // two fingers: turn with them about where they started, then follow their midpoint
      var s0 = base.starts[0], s1 = base.starts[1], n0 = now[0], n1 = now[1];
      var mid0 = V((s0.x + s1.x) / 2, (s0.y + s1.y) / 2), mid1 = V((n0.x + n1.x) / 2, (n0.y + n1.y) / 2);
      var turn = (Math.atan2(n1.y - n0.y, n1.x - n0.x) - Math.atan2(s1.y - s0.y, s1.x - s0.x)) / RAD;
      var turned = rotateAbout(base.inst, mid0, snapRotation(base.inst.rotation + turn));
      set(g.kind, assign(turned, { x: turned.x + mid1.x - mid0.x, y: turned.y + mid1.y - mid0.y }));
    }
  }
  /* keyboard: arrows move (Shift: further), [ and ] turn (Shift: 15°), + and − resize, Delete puts it away */
  function instKey(kind, e) {
    var i = out[kind], step = e.shiftKey ? 20 : 2, by = e.shiftKey ? 15 : 1, next = null, k = e.key, pv;
    if (!i) return;
    if (k === 'ArrowLeft') next = assign(i, { x: i.x - step });
    else if (k === 'ArrowRight') next = assign(i, { x: i.x + step });
    else if (k === 'ArrowUp') next = assign(i, { y: i.y - step });
    else if (k === 'ArrowDown') next = assign(i, { y: i.y + step });
    else if (k === '[' || k === '{' || k === ']' || k === '}') {
      pv = toWorld(i, pivot(i));
      next = rotateAbout(i, pv, Math.round(i.rotation) + (k === '[' || k === '{' ? -1 : 1) * by);
    } else if (k === '+' || k === '=' || k === '-' || k === '_') {
      var f = k === '+' || k === '=' ? 1.1 : 1 / 1.1, u;
      pv = toWorld(i, pivot(i));
      var grown = i.kind === 'ruler' ? assign(i, { width: i.width * f })
        : i.kind === 'setSquare' ? assign(i, { size: Math.max(2 * (u = unitSize(i.unit)), Math.round((i.size * f) / u) * u) })
        : assign(i, { radius: Math.max(48, i.radius * f) });
      var moved = toWorld(grown, pivot(grown));
      next = assign(grown, { x: grown.x + pv.x - moved.x, y: grown.y + pv.y - moved.y });
    } else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); e.stopPropagation(); close(kind); return; }
    else return;
    e.preventDefault();
    e.stopPropagation();
    set(kind, next);
  }
  function armKey(arm, e) {
    var i = out.protractor, k = e.key;
    var by = (e.shiftKey ? 5 : 1) * (k === 'ArrowUp' || k === 'ArrowLeft' ? 1 : k === 'ArrowDown' || k === 'ArrowRight' ? -1 : 0);
    if (!i || !by) return;
    e.preventDefault();
    e.stopPropagation();
    var raw = i[arm] + by, next = {};
    next[arm] = i.full ? normDeg(raw) : Math.max(0, Math.min(180, raw));
    set('protractor', assign(i, next));
  }

  /* ----- the pen along an edge ----- */
  function showHot(e) {
    if (e === hot) return;
    hot = e;
    if (!e) { if (hotPath.parentNode) svg.removeChild(hotPath); return; }
    hotPath.setAttribute('d', edgePath(e));
    svg.appendChild(hotPath);
  }
  document.addEventListener('pointermove', function (e) {   // light up the edge a stroke started here would follow
    if (!anyOut() || snapping) return;
    showHot(e.buttons === 0 && (!A.canSnap || A.canSnap(e)) && !layer.contains(e.target) ? findEdge(V(e.clientX, e.clientY), SNAP_PX) : null);
  }, { passive: true });
  document.addEventListener('pointerleave', function () { showHot(null); });
  window.addEventListener('resize', function () { if (anyOut()) refresh(); });
  refresh();

  return {
    el: layer,
    toggle: toggle,
    close: close,
    isOut: function (kind) { return !!out[kind]; },
    anyOut: anyOut,
    refresh: refresh,
    /* a stroke starting at screen point (x, y): returns true if it will run along an edge */
    startSnap: function (x, y, inkWidth) {
      snapping = null;
      var e = anyOut() ? findEdge(V(x, y), SNAP_PX) : null;
      if (e) snapping = { edge: e, offset: inkWidth / 2 + 1 };
      showHot(null);
      return !!snapping;
    },
    /* where the pen tip goes: on the edge, just off the plastic (or the point itself when not snapping) */
    snap: function (x, y) {
      if (!snapping) return [x, y];
      var q = snapTo(snapping.edge, V(x, y), snapping.offset);
      return [q.x, q.y];
    },
    snapping: function () { return !!snapping; },
    endSnap: function () { snapping = null; },
  };
}

export { makeLaser, showLaser, textAt, selectTo, clearTextSel, copyTextSel, makeTyping, isNote, notesGone, makeNote, applyErasers, pointInLoop, lassoPick, makeSelect, makeTimer, paletteColors, setPalette, fitLabels, periodPreset, cleanPeriods, loadPeriods, startPen, remapPeriods, makePeriodPicker, makeSettings, fitTools, makePopMenu, historyKey, seeThrough, hlInk, placeMenu, makeHlMenu, tint, pointerKind, inkStyle, paintStroke, liveStart, liveAdd, livePieces, liveEndPieces, paintPieces, liveLift, holdRepeat, confirmTap, flashBtn, makeInstruments };   // @strip-inline
