// The editing bar and clickable text for tools/edit_site.py. Never part of the public website.
(() => {
  const { token, page, pages } = window.EDIT;
  const tidy = t => t.replace(/\s+/g, ' ').trim();
  const words = [...document.querySelectorAll('[data-words]')];
  words.forEach(w => { w.was = tidy(w.textContent); w.contentEditable = 'plaintext-only'; if (w.contentEditable !== 'plaintext-only') w.contentEditable = 'true'; w.spellcheck = true; });
  document.querySelectorAll('a').forEach(a => { a.draggable = false; });

  const css = document.createElement('style');
  css.textContent = `[data-words]{cursor:text;border-radius:2px}
    [data-words]:hover{outline:2px dashed currentColor!important;outline-offset:3px}
    [data-words]:focus{outline:3px solid #2f6fed!important;outline-offset:3px;box-shadow:0 0 0 7px #fff}
    [data-words].changed{text-decoration:underline wavy #2f6fed 2px;text-underline-offset:5px}
    label:has([data-words]) input{pointer-events:none}
    body{padding-bottom:76px}`;
  document.head.append(css);

  const bar = document.createElement('div');
  const root = bar.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    div{position:fixed;inset:auto 0 0;z-index:9999;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:10px 16px;background:#fff;color:#1b1b1f;border-top:2px solid #2f6fed;font:16px/1.3 -apple-system,system-ui,sans-serif}
    p{flex:1 1 220px;margin:0}p.bad{color:#b3121d;font-weight:600}
    select,button{font:inherit;min-height:44px;padding:0 14px;border:1px solid #8a8a94;border-radius:8px;background:#fff;color:inherit}
    select{max-width:100%}button{font-weight:600;cursor:pointer}button.main{background:#2f6fed;border-color:#2f6fed;color:#fff}
    button:disabled{opacity:.45;cursor:default}:focus-visible{outline:3px solid #1b1b1f;outline-offset:2px}
  </style><div><select aria-label="Page to edit"></select><p role="status">Click any text to change it.</p>
  <button id="save" class="main" disabled>Save</button><button id="online">Put online</button></div>`;
  document.body.append(bar);
  const $ = q => root.querySelector(q), pick = $('select'), note = $('p'), saveButton = $('#save'), online = $('#online');
  pages.forEach(([path, name]) => pick.add(new Option(name, path, false, path === page)));

  const changed = () => words.filter(w => tidy(w.textContent) !== w.was);
  const say = (text, bad) => { note.textContent = text; note.className = bad ? 'bad' : ''; };
  const refresh = () => {
    const now = changed();
    words.forEach(w => w.classList.toggle('changed', now.includes(w)));
    saveButton.disabled = !now.length;
    say(now.length ? (now.length === 1 ? '1 change' : now.length + ' changes') + ' not saved yet.' : 'Click any text to change it.');
  };
  const post = async (what, body) => {
    let r;
    try { r = await fetch('/__edit/' + what, { method: 'POST', headers: { 'X-Edit-Token': token }, body: JSON.stringify(body) }); }
    catch { throw new Error('The editor has stopped. Open “Edit Website” again; copy any unsaved words first.'); }
    if (r.status === 403) throw new Error('The editor was restarted. Copy any unsaved words, then reload this page.');
    const { message } = await r.json();
    if (!r.ok) throw new Error(message);
    return message;
  };
  const save = async () => {
    const now = changed().map(w => ({ w, n: w.dataset.words, old: w.was, new: tidy(w.textContent) }));
    if (!now.length) return 'Click any text to change it.';
    const message = await post('save', { page, changes: now.map(({ w, ...c }) => c) });
    now.forEach(c => { c.w.was = c.new; });
    refresh();
    return message;
  };
  const run = async job => {
    saveButton.disabled = online.disabled = true;
    let result;
    try { result = [await job()]; } catch (e) { result = [e.message, true]; }
    online.disabled = false;
    refresh();
    say(...result);
  };

  words.forEach(w => {
    w.addEventListener('input', refresh);
    w.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); w.blur(); } });
    // Text inside links and choices should be edited, not followed.
    w.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); });
  });
  saveButton.addEventListener('click', () => run(save));
  online.addEventListener('click', () => run(async () => { await save(); return post('publish', {}); }));
  pick.addEventListener('change', () => { location.href = '/' + pick.value; });
  addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); if (!saveButton.disabled) run(save); } });
  addEventListener('beforeunload', e => { if (changed().length) e.preventDefault(); });
  addEventListener('pageshow', () => { pick.value = page; });
})();
