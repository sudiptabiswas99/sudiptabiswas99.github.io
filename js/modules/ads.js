/* AI video ads: Show more, and the hover player.
   Each tile link (a.wc.ad) is wrapped in div.ad-cell at start-up, and the player controls (volume button with a
   pop-up volume bar, the time, the seek bar) sit in div.ad-ui next to the link, never inside it: a button or slider
   inside a link is invalid HTML and a screen-reader trap.
   Hover (mouse or pen, after the pointer rests HOVER_MS on the tile) or Tab focus plays the full ad inside the tile;
   leaving drops the video, which stops its download, and keeps the place (data-start on the link); the next hover
   starts again from there. So a mouse passing over the grid downloads nothing, and a tile only downloads while the
   pointer or keyboard focus is on it. Focus plays only when it came from the Tab key: Escape closing the lightbox hands
   focus back to the tile, and that must not restart it. A video that fails shows a short note instead of controls.
   It starts muted because browsers block sound until the visitor clicks; the volume button turns it on, and the
   volume is shared by every tile. The video is only created the first time a tile is played, so nothing loads or
   plays at rest. A click on the tile opens the full ad in the lightbox (js/modules/lightbox.js), which reads
   data-start on the link, data-vol and data-mute on the grid, and starts at the same second.
   Touch screens: no hover, a tap opens the lightbox. Reduced motion: nothing plays on hover. */
import { doc, reduce } from '../lib/dom.js';

var HOVER_MS = 200;

var SVG = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"';
var SPEAKER = '<path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z"/>';
var ICON = {
  off:  '<svg ' + SVG + '>' + SPEAKER + '<path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>',
  low:  '<svg ' + SVG + '>' + SPEAKER + '<path d="M15.5 9.5a3.5 3.5 0 0 1 0 5"/></svg>',
  high: '<svg ' + SVG + '>' + SPEAKER + '<path d="M15.5 9.5a3.5 3.5 0 0 1 0 5"/><path d="M18 7a7 7 0 0 1 0 10"/></svg>',
  none: '<svg ' + SVG + '>' + SPEAKER + '<path d="M3 3l18 18"/></svg>'
};

var fmt = function(s){
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
};

export function initAds(){
  var grid = doc.getElementById('adgrid');
  if (!grid) return;

  /* ---- shared sound state: muted until the visitor turns it on ---- */
  var S = { vol: 0.8, muted: true };
  var cells = [], active = null, raf = 0, kbd = false;

  /* focus plays a tile only when the last key was Tab (not Escape, arrows, Space or Enter) */
  doc.addEventListener('keydown', function(e){ kbd = e.key === 'Tab'; }, true);
  doc.addEventListener('pointerdown', function(){ kbd = false; }, true);

  /* ---- wrap each tile and build its controls ---- */
  [].slice.call(grid.querySelectorAll('a.ad')).forEach(function(tile){
    var cell = doc.createElement('div');
    cell.className = 'ad-cell';
    if (tile.classList.contains('extra')){ tile.classList.remove('extra'); cell.classList.add('extra'); }
    tile.parentNode.insertBefore(cell, tile);
    cell.appendChild(tile);

    var silent = tile.getAttribute('data-sound') === '0';
    var titleEl = tile.querySelector('.pt'), title = titleEl ? titleEl.textContent : 'this ad';
    var ui = doc.createElement('div');
    ui.className = 'ad-ui';
    ui.innerHTML =
      '<span class="ad-spin" aria-hidden="true"></span>' +
      '<span class="ad-note" role="status"></span>' +
      '<div class="ad-bar">' +
        '<div class="ad-vol' + (silent ? ' is-silent' : '') + '">' +
          '<button class="ad-volbtn" type="button" tabindex="-1"></button>' +
          /* after the button, so Tab goes button, then volume bar (shown while the group has focus) */
          (silent ? '' : '<div class="ad-volpop"><div class="ad-volpill"><input class="ad-range ad-volrange" type="range" min="0" max="100" step="5" value="0" tabindex="-1" aria-label="Volume" /></div></div>') +
        '</div>' +
        '<span class="ad-time" aria-hidden="true"><span class="ad-cur">0:00</span> / <span class="ad-dur">0:00</span></span>' +
      '</div>' +
      '<input class="ad-range ad-seek" type="range" min="0" max="1000" step="1" value="0" tabindex="-1" aria-label="Seek in ' + title.replace(/"/g, '&quot;') + '" />';
    cell.appendChild(ui);

    var c = {
      cell: cell, tile: tile, silent: silent, v: null, scrub: false,
      btn: ui.querySelector('.ad-volbtn'), vr: ui.querySelector('.ad-volrange'),
      seek: ui.querySelector('.ad-seek'), cur: ui.querySelector('.ad-cur'), dur: ui.querySelector('.ad-dur'),
      note: ui.querySelector('.ad-note'),
      ctl: [].slice.call(ui.querySelectorAll('button, input'))
    };
    if (silent){
      c.btn.disabled = true;
      c.btn.innerHTML = ICON.none;
      c.btn.setAttribute('aria-label', 'This ad plays without sound');
      c.btn.title = 'This ad plays without sound';
    }
    cells.push(c);
    wire(c);
  });
  syncSound();

  /* ---- Show more (the hidden class sits on the cell now) ---- */
  var btn = doc.getElementById('adsmore'), txt = doc.getElementById('adsmtext');
  var extras = [].slice.call(grid.querySelectorAll('.ad-cell.extra'));
  if (btn && txt){
    var open = false, closed = 'Show ' + extras.length + ' more ads';
    txt.textContent = closed;
    btn.addEventListener('click', function(){
      open = !open;
      btn.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      extras.forEach(function(c){ c.classList.toggle('shown', open); });
      txt.textContent = open ? 'Show fewer ads' : closed;
      if (!open) grid.scrollIntoView({behavior: reduce() ? 'auto' : 'smooth', block: 'start'});
    });
  }

  doc.addEventListener('visibilitychange', function(){ if (doc.hidden && active) cool(active); });

  /* ---- sound ---- */
  function iconFor(){ return S.muted || S.vol === 0 ? 'off' : (S.vol < 0.5 ? 'low' : 'high'); }
  function syncSound(){
    var k = iconFor(), on = !(S.muted || S.vol === 0);
    cells.forEach(function(c){
      if (c.silent) return;
      c.btn.innerHTML = ICON[k];
      c.btn.setAttribute('aria-label', on ? 'Mute' : 'Turn sound on');
      c.btn.title = on ? 'Mute' : 'Turn sound on';
      var pct = on ? Math.round(S.vol * 100) : 0;
      c.vr.value = pct;
      c.vr.style.setProperty('--p', pct + '%');
      c.vr.setAttribute('aria-valuetext', on ? pct + '%' : 'Muted');
    });
    if (active && active.v) apply(active);
  }
  function apply(c){
    c.v.volume = S.vol;
    c.v.muted = c.silent || S.muted || S.vol === 0;
  }
  /* the visitor's own choice; the lightbox reads it (unset = sound on there, as before) */
  function saveChoice(){
    grid.setAttribute('data-vol', String(S.vol));
    grid.setAttribute('data-mute', S.muted || S.vol === 0 ? '1' : '0');
  }

  /* ---- play / pause ---- */
  function video(c){
    if (c.v) return c.v;
    var v = doc.createElement('video');
    v.className = 'ad-vid';
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
    v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true');
    v.src = c.tile.getAttribute('data-video');
    v.addEventListener('loadedmetadata', function(){ c.dur.textContent = fmt(v.duration); });
    v.addEventListener('playing', function(){ c.cell.classList.add('live'); c.cell.classList.remove('wait'); });
    v.addEventListener('waiting', function(){ if (c === active) c.cell.classList.add('wait'); });
    v.addEventListener('progress', function(){ paintBuffer(c); });
    /* only the live video writes the second: a dropped one reports 0 as it empties */
    v.addEventListener('timeupdate', function(){ if (c.v === v && v.currentTime > 0) c.tile.setAttribute('data-start', v.currentTime.toFixed(2)); });
    v.addEventListener('error', function(){ if (c.v === v) fail(c); });
    c.tile.querySelector('.wc-media').appendChild(v);
    c.v = v;
    return v;
  }
  function heat(c){
    if (reduce()) return;
    if (active && active !== c) cool(active);
    active = c;
    c.cell.classList.remove('failed'); c.note.textContent = '';
    var v = video(c);
    /* carry on from the saved second (left earlier, or handed back by the lightbox) */
    var st = parseFloat(c.tile.getAttribute('data-start'));
    if (!isNaN(st) && st > 0.5){
      if (v.readyState >= 1){ if (Math.abs(v.currentTime - st) > 1 && st < v.duration - 0.5) v.currentTime = st; }
      else {
        var at = function(){ v.removeEventListener('loadedmetadata', at); if (c.v === v && st < v.duration - 0.5) v.currentTime = st; };
        v.addEventListener('loadedmetadata', at);
      }
    }
    apply(c);
    c.cell.classList.add('hot');
    if (!c.cell.classList.contains('live') || v.readyState < 3) c.cell.classList.add('wait');
    c.ctl.forEach(function(el){ el.tabIndex = 0; });
    var p = v.play();
    if (p && p.catch) p.catch(function(err){
      /* sound refused (no click on the page yet): fall back to muted, never stop the preview */
      if (err && err.name === 'NotAllowedError' && !v.muted){
        S.muted = true; syncSound(); v.muted = true;
        v.play().catch(function(){ c.cell.classList.remove('wait'); });
      } else if (err && err.name === 'NotSupportedError') fail(c);
      else if (err && err.name !== 'AbortError') c.cell.classList.remove('wait');
    });
    loop();
  }
  function cool(c){
    c.cell.classList.remove('hot', 'wait');
    c.ctl.forEach(function(el){ el.tabIndex = -1; });
    if (c.v) c.v.pause();
    c.scrub = false;
    if (active === c) active = null;
    /* a paused video keeps downloading; dropping it stops that (the second is kept on the link) */
    drop(c);
  }
  function drop(c){
    var v = c.v; if (!v) return;
    c.v = null;
    v.removeAttribute('src'); v.load(); v.remove();
    c.cell.classList.remove('live');
  }
  function fail(c){
    c.cell.classList.remove('wait');
    c.cell.classList.add('failed');
    c.note.textContent = 'This ad didn\'t load. Hover again to retry.';
    c.ctl.forEach(function(el){ el.tabIndex = -1; });
  }

  /* ---- progress: one rAF loop for the tile that is playing ---- */
  function paint(c){
    var v = c.v; if (!v || !v.duration) return;
    var f = v.currentTime / v.duration;
    if (!c.scrub){
      c.seek.value = Math.round(f * 1000);
      c.seek.style.setProperty('--p', (f * 100).toFixed(2) + '%');
    }
    c.cur.textContent = fmt(v.currentTime);
    c.seek.setAttribute('aria-valuetext', fmt(v.currentTime) + ' of ' + fmt(v.duration));
  }
  function paintBuffer(c){
    var v = c.v; if (!v || !v.duration || !v.buffered.length) return;
    var end = 0;
    for (var i = 0; i < v.buffered.length; i++){
      if (v.buffered.start(i) <= v.currentTime + 0.5) end = Math.max(end, v.buffered.end(i));
    }
    c.seek.style.setProperty('--b', (end / v.duration * 100).toFixed(2) + '%');
  }
  function loop(){
    if (raf) return;
    var tick = function(){
      if (!active){ raf = 0; return; }
      paint(active);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  /* ---- events for one tile ---- */
  function wire(c){
    var cell = c.cell, tile = c.tile, hover = false, timer = 0;
    var leave = function(){
      if (hover) return;
      /* a control the mouse clicked keeps no hold on the tile; focus on the link itself is left alone */
      var ae = doc.activeElement;
      if (ae !== tile && cell.contains(ae)){
        if (kbd) return;
        ae.blur();
      }
      cool(c);
    };
    /* a short rest before anything loads, so a pointer crossing the grid starts nothing */
    cell.addEventListener('pointerenter', function(e){
      if (e.pointerType === 'touch') return;
      hover = true; clearTimeout(timer);
      timer = setTimeout(function(){ if (hover) heat(c); }, HOVER_MS);
    });
    cell.addEventListener('pointerleave', function(e){
      if (e.pointerType === 'touch') return;
      hover = false; clearTimeout(timer); leave();
    });
    cell.addEventListener('focusin', function(){ if (kbd && active !== c) heat(c); });
    cell.addEventListener('focusout', function(e){
      if (e.relatedTarget && cell.contains(e.relatedTarget)) return;
      if (!hover) cool(c);
    });
    /* the click opens the lightbox; it starts where the tile was */
    tile.addEventListener('click', function(){
      clearTimeout(timer);
      if (c.v) tile.setAttribute('data-start', c.v.currentTime.toFixed(2));
      cool(c);
    });

    if (!c.silent){
      c.btn.addEventListener('click', function(){
        if (S.muted || S.vol === 0){ S.muted = false; if (S.vol === 0) S.vol = 0.8; }
        else S.muted = true;
        saveChoice(); syncSound();
        if (c.v && c.v.paused && c === active) c.v.play().catch(function(){});
      });
      c.vr.addEventListener('input', function(){
        S.vol = c.vr.value / 100;
        S.muted = S.vol === 0;
        saveChoice(); syncSound();
      });
    }

    var seekTo = function(val){
      var v = c.v; if (!v || !v.duration) return;
      v.currentTime = Math.min(v.duration - 0.05, Math.max(0, val / 1000 * v.duration));
      c.seek.style.setProperty('--p', (val / 10).toFixed(2) + '%');
      paint(c);
    };
    c.seek.addEventListener('pointerdown', function(){ c.scrub = true; });
    c.seek.addEventListener('input', function(){ seekTo(+c.seek.value); });
    c.seek.addEventListener('change', function(){ c.scrub = false; });
    c.seek.addEventListener('pointerup', function(){ c.scrub = false; });
    /* the native arrow step is 1/1000 of the ad; 5 s per press instead */
    c.seek.addEventListener('keydown', function(e){
      var v = c.v; if (!v || !v.duration) return;
      var d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 5 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -5 : 0;
      if (e.key === 'Home') d = -v.currentTime; else if (e.key === 'End') d = v.duration - 0.5 - v.currentTime;
      if (!d) return;
      e.preventDefault();
      seekTo((v.currentTime + d) / v.duration * 1000);
    });
  }
}
