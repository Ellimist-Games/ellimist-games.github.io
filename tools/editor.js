// The editing bar and clickable text for tools/edit_site.py. Never part of the public website.
//
// Every change is a step that edit_site.py can replay on the page's code. This script shows the
// same steps on screen, and undoes them last-first.
(() => {
  const { token, page, pages, base, fonts } = window.EDIT;
  const bar = document.createElement('div');
  const root = bar.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    [hidden]{display:none!important}
    #bar{position:fixed;inset:auto 0 0;z-index:9999;background:#fff;color:#1b1b1f;border-top:2px solid #2f6fed;font:16px/1.3 -apple-system,system-ui,sans-serif}
    .row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 16px}
    .row+.row{border-top:1px solid #d5d5dc}
    p{flex:1 1 220px;margin:0}p.bad{color:#b3121d;font-weight:600}
    #what{font-weight:600;min-width:9ch}
    .group{display:flex;align-items:center;gap:4px;margin-right:12px}
    select,button,.color{font:inherit;min-height:40px;padding:0 12px;border:1px solid #8a8a94;border-radius:8px;background:#fff;color:inherit}
    select{max-width:100%}button{cursor:pointer}button:hover:enabled:not(.main,[aria-pressed=true]){background:#eef3ff}
    .icon{width:40px;padding:0;font-size:18px}
    button.main,button[aria-pressed=true]{background:#2f6fed;border-color:#2f6fed;color:#fff}
    #delete{color:#b3121d}
    .color{display:inline-flex;align-items:center;gap:8px;cursor:pointer}input[type=color]{width:24px;height:24px;padding:0;border:0;background:none}
    output{min-width:5ch;text-align:center}
    button:disabled{opacity:.45;cursor:default}:focus-visible{outline:3px solid #1b1b1f;outline-offset:2px}
    #box,#spot{position:fixed;z-index:9998;pointer-events:none}
    #box{border:3px solid #2f6fed;border-radius:4px;box-shadow:0 0 0 2px #fff,inset 0 0 0 1px #fff}
    #spot{background:#2f6fed;border-radius:4px;box-shadow:0 0 0 2px #fff}
  </style><div id="box" hidden></div><div id="spot" hidden></div>
  <div id="bar"><div class="row" id="tools" hidden>
    <div class="group"><span id="what"></span><button id="more" title="Select the bigger part of the page around this">Select more</button></div>
    <div class="group"><button id="copy">Duplicate</button><button id="move">Move</button><button id="delete">Delete</button></div>
    <div class="group"><select id="font" aria-label="Font"></select>
      <button class="icon" id="smaller" aria-label="Smaller text">−</button><output id="size" aria-label="Text size"></output><button class="icon" id="bigger" aria-label="Bigger text">+</button>
      <button class="icon" id="bold" aria-label="Bold"><b>B</b></button><button class="icon" id="italic" aria-label="Italic"><i>I</i></button><button class="icon" id="underline" aria-label="Underline"><u>U</u></button>
      <label class="color"><input type="color" id="color">Color</label><button id="plain">Original style</button></div>
  </div><div class="row"><select id="page" aria-label="Page to edit"></select><p role="status"></p>
  <button id="undo" disabled>Undo</button><button id="redo" disabled>Redo</button>
  <button id="save" class="main" disabled>Save</button><button id="online">Put online</button></div></div>`;
  document.body.append(bar);
  const $ = id => root.getElementById(id), note = root.querySelector('p'), pick = $('page');
  const say = (text, bad) => { note.textContent = text; note.className = bad ? 'bad' : ''; };
  pages.forEach(([path, name]) => pick.add(new Option(name, path, false, path === page)));
  if (!base) {  // the program behind this page was started before the editor was updated
    $('online').hidden = $('undo').hidden = $('redo').hidden = $('save').hidden = pick.hidden = true;
    return say('The editor was updated. Close its Terminal window, then open “Edit Website” again.', true);
  }

  const css = document.createElement('style');
  css.textContent = `[data-words]{cursor:text;caret-color:currentColor;border-radius:2px;outline:none!important}
    [data-words]:hover:not(:focus){outline:2px dashed currentColor!important;outline-offset:3px}
    .edit-moving *{cursor:pointer!important}
    label:has([data-words]) input{pointer-events:none}`;
  document.head.append(css);
  const HINT = 'Click any text to change it. Drag across words to style only those.';

  // ---- Words and their looks -------------------------------------------------------------------
  const ids = new Map();  // every part and stretch of text, also the ones deleted for now
  const learn = el => [el, ...el.querySelectorAll('[data-e],[data-words]')].forEach(e => {
    if (e.dataset.e) ids.set(e.dataset.e, e);
    if (!e.dataset.words) return;
    ids.set(e.dataset.words, e);
    e.contentEditable = 'plaintext-only';
    if (e.contentEditable !== 'plaintext-only') e.contentEditable = 'true';
    e.spellcheck = true;
    e.runs = read(e);
  });
  const read = w => {
    const runs = [], walk = document.createTreeWalker(w, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const holder = walk.currentNode.parentElement.closest('[data-look],[data-words]');
      runs.push([walk.currentNode.data, holder.dataset.look ? JSON.parse(holder.dataset.look) : {}]);
    }
    return runs;
  };
  const show = (w, runs) => w.replaceChildren(...runs.filter(r => r[0]).map(([text, look]) => {
    if (!Object.keys(look).length) return document.createTextNode(text);
    const s = document.createElement('span');
    s.dataset.look = JSON.stringify(look);
    if (look.font) s.style.fontFamily = fonts[look.font];
    if (look.size) s.style.fontSize = look.size / 100 + 'em';
    if ('bold' in look) s.style.fontWeight = look.bold ? 800 : 400;
    if ('italic' in look) s.style.fontStyle = look.italic ? 'italic' : 'normal';
    if (look.underline) s.style.textDecoration = 'underline';
    if (look.color) s.style.color = look.color;
    s.textContent = text;
    return s;
  }));
  const text = runs => runs.map(r => r[0]).join('');

  // ---- Steps, undo and redo --------------------------------------------------------------------
  const done = [], undone = [];  // each entry is one thing the person did: a list of steps
  let saved = '[]', disk = base, copies = 0;
  const steps = () => JSON.stringify(done.flatMap(d => d.steps));
  const play = s => {
    const el = ids.get(s.id);
    if (s.do === 'words') {
      const was = s.was;
      if (JSON.stringify(read(el)) !== JSON.stringify(s.runs)) show(el, s.runs);
      el.runs = s.runs;
      return () => { show(el, was); el.runs = was; };
    }
    if (s.do === 'copy') {
      const twin = el.cloneNode(true);
      [twin, ...twin.querySelectorAll('*')].forEach(e => {
        e.removeAttribute('id');
        if (e.dataset.e) e.dataset.e = s.as + '-' + e.dataset.e;
        if (e.dataset.words) e.dataset.words = s.as + '-' + e.dataset.words;
      });
      el.after(...(/^\s+$/.test(el.previousSibling?.data || '') ? [' '] : []), twin);
      learn(twin);
      return () => twin.remove();
    }
    const parent = el.parentNode, next = el.nextSibling;
    if (s.do === 'delete') el.remove(); else ids.get(s.by)[s.side](el);
    return () => parent.insertBefore(el, next);
  };
  const act = (list, extra) => { done.push({ steps: list, undo: list.map(play), ...extra }); undone.length = 0; refresh(); };
  const back = () => {
    const d = done.pop();
    if (!d) return;
    d.undo.reverse().forEach(f => f());
    undone.push(d);
    settle();
  };
  const again = () => {
    const d = undone.pop();
    if (!d) return;
    done.push({ steps: d.steps, undo: d.steps.map(play) });
    settle();
  };
  const settle = () => { stopMoving(); if (!unit().every(e => e.isConnected)) choose(null); refresh(); };

  // ---- What is selected ------------------------------------------------------------------------
  // `piece` is the text that was clicked; `level` counts outward from it to the parts around it.
  let piece = null, level = 0, range = null;
  const PARTS = 'p,h1,h2,h3,h4,h5,h6,ul,ol,dl,li,dt,dd,article,section,footer,.actions,a:not(.home),span[data-e],div';
  const isPart = e => e.matches(PARTS) && !e.closest('form') &&
    (e.tagName !== 'DIV' || e.matches('.actions') || [...e.parentElement.children].some(o => o !== e && o.matches('div[data-e]:not(.actions)')));
  const parts = () => {
    const out = [];
    if (piece?.closest('form')) return out;  // these choices run the picture, so only their words and style change
    for (let e = piece?.parentElement; e && !e.matches('main,header,body'); e = e.parentElement) if (isPart(e)) out.push(e);
    return out;
  };
  // A name and its fact, like "Players" and "One", go everywhere together.
  const whole = e => e.tagName === 'DT' ? [e, e.nextElementSibling].filter(o => o === e || o?.tagName === 'DD')
    : e.tagName === 'DD' ? [e.previousElementSibling, e].filter(o => o === e || o?.tagName === 'DT') : [e];
  const unit = () => { const p = parts()[level]; return p ? whole(p) : []; };
  const kind = e => e.matches('dt,dd') ? 'fact' : e.matches('li') ? 'item' : e.matches('article') ? 'card' : e.matches('section') ? 'section'
    : e.matches('footer') ? 'footer' : e.matches('a,span') ? 'link' : e.matches('div:not(.actions)') ? 'column' : 'block';
  const name = e => e.matches('.button') ? 'Button' : e.matches('.actions') ? 'Row of buttons' : e.matches('h1,h2,h3,h4,h5,h6') ? 'Heading' : e.matches('p') ? 'Paragraph'
    : e.matches('ul,ol,dl') ? 'List' : e.matches('span') ? 'Note' : { fact: 'Fact', item: 'List item', card: 'Card', section: 'Whole section', footer: 'Bottom of page', link: 'Link', column: 'Column' }[kind(e)];
  const choose = (w, at = 0) => { if (w !== piece) range = null; piece = w; level = at; };

  // ---- Styling ---------------------------------------------------------------------------------
  // The dragged-over words, or else all the text in the blue box.
  const targets = () => {
    if (!piece) return [];
    if (range && range[1] > range[0]) return [[piece, ...range]];
    const all = level ? unit().flatMap(e => [...e.querySelectorAll('[data-words]')]) : [piece];
    return all.map(w => [w, 0, Infinity]);
  };
  const split = (runs, a, b) => {
    let at = 0;
    return runs.flatMap(([t, look]) => {
      const from = at; at += t.length;
      const cut = [0, Math.min(Math.max(a - from, 0), t.length), Math.min(Math.max(b - from, 0), t.length), t.length];
      return [0, 1, 2].map(i => ({ text: t.slice(cut[i], cut[i + 1]), look, inside: i === 1 })).filter(r => r.text);
    });
  };
  const current = () => {
    const [w, a, b] = targets()[0];
    const look = split(read(w), a, b).find(r => r.inside)?.look || {}, plain = getComputedStyle(w);
    const hex = c => '#' + (c.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(n => Math.round(n).toString(16).padStart(2, '0')).join('');
    return { look, bold: look.bold ?? plain.fontWeight >= 600, italic: look.italic ?? plain.fontStyle === 'italic', underline: !!look.underline,
      size: look.size || 100, font: look.font || '', color: look.color || hex(plain.color) };
  };
  const style = change => {
    const list = targets().map(([w, a, b]) => {
      const plain = getComputedStyle(w), runs = [];
      split(read(w), a, b).forEach(r => {
        const look = { ...r.look, ...(r.inside && change ? change(r.look) : {}) };
        if (r.inside && !change) Object.keys(look).forEach(k => delete look[k]);
        // Drop anything that only repeats the original style.
        if (!look.font) delete look.font;
        if (!look.underline) delete look.underline;
        if (look.size === 100) delete look.size;
        if (look.bold === plain.fontWeight >= 600) delete look.bold;
        if (look.italic === (plain.fontStyle === 'italic')) delete look.italic;
        const last = runs.at(-1), key = JSON.stringify(Object.entries(look).sort());
        if (last && last[2] === key) last[0] += r.text; else runs.push([r.text, look, key]);
      });
      return { do: 'words', id: w.dataset.words, runs: runs.map(r => r.slice(0, 2)), was: w.runs };
    }).filter(s => JSON.stringify(s.runs) !== JSON.stringify(s.was));
    if (list.length) act(list);
    reselect();
  };
  const reselect = () => {
    if (!piece || !range) return;
    const spots = range.map(n => {
      const walk = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT);
      let last = [piece, 0];
      while (walk.nextNode()) {
        const node = walk.currentNode;
        if (n <= node.length) return [node, n];
        n -= node.length; last = [node, node.length];
      }
      return last;
    });
    piece.focus({ preventScroll: true });
    getSelection().setBaseAndExtent(...spots[0], ...spots[1]);
  };
  const toggle = what => { if (piece) { const on = !current()[what]; style(() => ({ [what]: on })); } };
  const grow = by => style(look => ({ size: Math.min(300, Math.max(50, (look.size || 100) + by)) }));

  // ---- Delete, duplicate, move -----------------------------------------------------------------
  const remove = () => {
    const list = unit().map(e => ({ do: 'delete', id: e.dataset.e }));
    const what = name(unit()[0]);
    choose(null);
    act(list);
    say(what + ' deleted. Click Undo to bring it back.');
  };
  const duplicate = () => {
    document.activeElement.blur();
    getSelection().removeAllRanges();
    range = null;
    const now = unit(), list = [], twins = [];
    now.forEach(e => {
      const as = 'c' + ++copies;
      list.push({ do: 'copy', id: e.dataset.e, as });
      twins.push(as + '-' + e.dataset.e);
    });
    const mine = piece.dataset.words, prefix = list[now.findIndex(e => e.contains(piece))].as;
    if (now.length === 2) list.push({ do: 'move', id: twins[0], by: twins[1], side: 'before' });
    const at = level;
    act(list);
    choose(ids.get(prefix + '-' + mine), at);
    refresh();
    unit()[0].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    say('Copy added right after the first one. Click its words to change them, or Move to put it somewhere else.');
  };
  let moving = null, drop = null;
  const places = () => {
    const now = unit(), k = kind(now[0]);
    return [...document.querySelectorAll('[data-e]')].filter(e => isPart(e) && kind(e) === k && !now.some(n => n.contains(e)));
  };
  const startMoving = () => {
    moving = places();
    if (!moving.length) { moving = null; return say('There is nowhere else on this page for this to go.', true); }
    document.activeElement.blur();
    document.documentElement.classList.add('edit-moving');
    $('move').textContent = 'Cancel move';
    say('Click where it should go. A blue line shows the spot. Press Escape to cancel.');
  };
  const stopMoving = () => {
    if (!moving) return;
    moving = drop = null;
    document.documentElement.classList.remove('edit-moving');
    $('move').textContent = 'Move';
    $('spot').hidden = true;
    say(HINT);
  };
  const aim = ev => {
    drop = null;
    let best = Infinity;
    moving.forEach(e => {
      const r = e.getBoundingClientRect();
      if (!r.width) return;
      const far = Math.hypot(Math.max(r.left - ev.clientX, 0, ev.clientX - r.right), Math.max(r.top - ev.clientY, 0, ev.clientY - r.bottom));
      if (far >= best) return;
      best = far;
      const beside = kind(e) !== 'fact' && [e.previousElementSibling, e.nextElementSibling].some(o => {
        const q = o?.getBoundingClientRect();
        return q?.width && kind(o) === kind(e) && Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > r.height / 2;
      });
      const side = (beside ? ev.clientX < r.left + r.width / 2 : ev.clientY < r.top + r.height / 2) ? 'before' : 'after';
      const pair = whole(e);
      drop = { by: (side === 'before' ? pair[0] : pair.at(-1)).dataset.e, side,
        line: beside ? [side === 'before' ? r.left - 6 : r.right + 1, r.top, 5, r.height] : [r.left, side === 'before' ? r.top - 6 : r.bottom + 1, r.width, 5] };
    });
    $('spot').hidden = !drop;
    if (drop) place($('spot'), drop.line);
  };
  const land = () => {
    const now = unit(), { by, side } = drop, at = level, w = piece;
    const list = [{ do: 'move', id: now[0].dataset.e, by, side }];
    if (now[1]) list.push({ do: 'move', id: now[1].dataset.e, by: now[0].dataset.e, side: 'after' });
    stopMoving();
    act(list);
    choose(w, Math.min(at, parts().length - 1));
    refresh();
    now[0].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    say('Moved. Click Undo to put it back.');
  };

  // ---- The bar ---------------------------------------------------------------------------------
  const place = (el, [x, y, w, h]) => Object.assign(el.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
  const frame = () => {
    const around = unit().length ? unit() : piece ? [piece] : [];
    $('box').hidden = !around.length;
    if (!around.length) return;
    const all = around.map(e => e.getBoundingClientRect()), min = Math.min, max = Math.max;
    const x = max(2, min(...all.map(r => r.left)) - 7), y = min(...all.map(r => r.top)) - 7;
    place($('box'), [x, y, min(innerWidth - 2, max(...all.map(r => r.right)) + 7) - x - 6, max(...all.map(r => r.bottom)) + 7 - y - 6]);
  };
  let busy = false;
  const refresh = () => {
    const now = unit()[0], dirty = steps() !== saved;
    $('tools').hidden = !piece;
    if (piece) {
      $('what').textContent = now ? name(now) : 'Words';
      $('more').disabled = level >= parts().length - 1;
      $('delete').disabled = !now;
      $('copy').disabled = !now || kind(now) === 'footer' || !!now.querySelector('form');
      $('move').disabled = !now || kind(now) === 'footer';
      const c = current();
      $('font').value = c.font; $('size').textContent = c.size + '%'; $('color').value = c.color;
      $('smaller').disabled = c.size <= 50; $('bigger').disabled = c.size >= 300;
      ['bold', 'italic', 'underline'].forEach(k => $(k).setAttribute('aria-pressed', c[k]));
      $('plain').disabled = !targets().some(([w, a, b]) => split(read(w), a, b).some(r => r.inside && Object.keys(r.look).length));
    }
    $('undo').disabled = busy || !done.length; $('redo').disabled = busy || !undone.length;
    $('save').disabled = busy || !dirty; $('online').disabled = busy;
    if (!moving) say(dirty ? 'Not saved yet.' : HINT);
    document.body.style.paddingBottom = $('bar').offsetHeight + 'px';
    frame();
  };
  const post = async (what, body) => {
    let r;
    try { r = await fetch('/__edit/' + what, { method: 'POST', headers: { 'X-Edit-Token': token }, body: JSON.stringify(body) }); }
    catch { throw new Error('The editor has stopped. Open “Edit Website” again; copy any unsaved words first.'); }
    if (r.status === 403) throw new Error('The editor was restarted. Copy any unsaved words, then reload this page.');
    const answer = await r.json();
    if (!r.ok) throw new Error(answer.message);
    return answer;
  };
  const save = async () => {
    const now = steps();
    if (now === saved) return HINT;
    const answer = await post('save', { page, base, disk, steps: JSON.parse(now) });
    saved = now; disk = answer.disk;
    return answer.message;
  };
  const run = async job => {
    if (busy) return;
    leave(); stopMoving();
    busy = true; refresh();
    let result;
    try { result = [await job()]; } catch (e) { result = [e.message, true]; }
    busy = false; refresh();
    say(...result);
  };

  // ---- Listening -------------------------------------------------------------------------------
  // Text that was emptied means "delete this", when nothing else is in the same part.
  const leave = () => {
    const last = done.at(-1);
    if (last?.typing) last.typing = null;
    const w = piece;
    if (!w?.isConnected || w.textContent.trim()) return;
    const part = parts()[0];
    if (last?.steps[0].id === w.dataset.words && last.steps.length === 1) { back(); undone.length = 0; }
    if (part && ![...part.querySelectorAll('[data-words]')].some(o => o !== w)) { choose(w); if (w.textContent.trim()) remove(); }
    else say('These words can’t be left empty, so they were put back.', true);
  };
  addEventListener('input', e => {
    const w = e.target.closest?.('[data-words]');
    if (!w) return;
    const now = read(w), last = done.at(-1);
    if (last?.typing === w) {
      last.steps[0].runs = w.runs = now;
      undone.length = 0;
      if (JSON.stringify(now) === JSON.stringify(last.steps[0].was)) done.pop();
    } else {
      const was = w.runs;
      w.runs = now;
      done.push({ steps: [{ do: 'words', id: w.dataset.words, runs: now, was }], undo: [() => { show(w, was); w.runs = was; }], typing: w });
      undone.length = 0;
    }
    refresh();
  });
  document.addEventListener('focusout', e => { if (e.target.dataset?.words && !moving) leave(); });
  const track = () => {
    const s = getSelection(), at = s.anchorNode, w = (at?.nodeType === 3 ? at.parentElement : at)?.closest?.('[data-words]');
    if (moving || !w || document.activeElement !== w || !w.contains(s.focusNode)) return false;
    if (w !== piece) choose(w);
    const count = (node, n) => { const r = document.createRange(); r.setStart(w, 0); r.setEnd(node, n); return r.toString().length; };
    range = [count(at, s.anchorOffset), count(s.focusNode, s.focusOffset)].sort((a, b) => a - b);
    if (range[1] > range[0]) level = 0;
    return true;
  };
  document.addEventListener('selectionchange', () => {
    if (!track()) return;
    const message = [note.textContent, note.className === 'bad'];
    refresh();
    if (done.length) say(...message);
  });
  document.addEventListener('mousedown', e => { if (moving && !e.composedPath().includes(bar)) e.preventDefault(); }, true);
  document.addEventListener('mousemove', e => { if (moving) aim(e); });
  document.addEventListener('click', e => {
    if (e.composedPath().includes(bar)) return;
    if (moving) { e.preventDefault(); e.stopPropagation(); aim(e); if (drop) land(); return; }
    const w = e.target.closest('[data-words]'), link = e.target.closest('a');
    if (w || link) e.preventDefault();  // links and choices are edited here, not followed
    const words = w || link?.querySelector('[data-words]');
    if (words) { if (!w) words.focus(); choose(words); track(); }
    else if (!e.target.closest('label')) choose(null);
    refresh();
  }, true);
  addEventListener('keydown', e => {
    const key = e.key.toLowerCase(), command = e.metaKey || e.ctrlKey;
    if (key === 'escape') { if (moving) { stopMoving(); refresh(); } else { document.activeElement.blur(); choose(null); refresh(); } }
    else if (key === 'enter' && e.target.closest?.('[data-words]')) { e.preventDefault(); e.target.blur(); }
    else if (command && key === 's') { e.preventDefault(); if (!$('save').disabled) run(save); }
    else if (command && key === 'z') { e.preventDefault(); if (!busy) e.shiftKey ? again() : back(); }
    else if (command && { b: 1, i: 1, u: 1 }[key] && piece) { e.preventDefault(); toggle({ b: 'bold', i: 'italic', u: 'underline' }[key]); }
  }, true);
  addEventListener('beforeinput', e => { if (/^history/.test(e.inputType)) { e.preventDefault(); e.inputType === 'historyUndo' ? back() : again(); } });
  // Buttons leave the cursor and the dragged-over words where they are.
  $('bar').addEventListener('mousedown', e => { track(); if (e.target.closest('button')) e.preventDefault(); });
  const on = (id, f, type = 'click') => $(id).addEventListener(type, f);
  $('font').add(new Option('Original font', ''));
  Object.keys(fonts).forEach(f => $('font').add(new Option(f, f)));
  on('more', () => { range = null; level++; document.activeElement.blur(); getSelection().removeAllRanges(); refresh(); });
  on('copy', duplicate); on('delete', remove);
  on('move', () => { if (moving) { stopMoving(); refresh(); } else startMoving(); });
  on('font', () => { const font = $('font').value; style(() => ({ font })); }, 'change');
  on('smaller', () => grow(-10)); on('bigger', () => grow(10));
  ['bold', 'italic', 'underline'].forEach(k => on(k, () => toggle(k)));
  on('color', () => { const color = $('color').value; style(() => ({ color })); }, 'change');
  on('plain', () => style(null));
  on('undo', back); on('redo', again);
  on('save', () => run(save));
  on('online', () => run(async () => { await save(); return (await post('publish', {})).message; }));
  pick.addEventListener('change', () => { location.href = '/' + pick.value; });
  addEventListener('beforeunload', e => { if (steps() !== saved) e.preventDefault(); });
  addEventListener('pageshow', () => { pick.value = page; });
  addEventListener('scroll', frame, { passive: true });
  addEventListener('resize', () => refresh());
  new ResizeObserver(frame).observe(document.body);
  document.querySelectorAll('a').forEach(a => { a.draggable = false; });
  learn(document.body);
  refresh();
})();
