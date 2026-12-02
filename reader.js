// Read or Print Anything Nice — the editable print view.
(() => {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const docId = params.get('id');
  const KEY = 'doc:' + docId;
  const SCALES = [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5];

  const content = $('content');
  const titleEl = $('doc-title');
  const bylineEl = $('doc-byline');
  const hoverBox = $('hover-box');
  const removeBtn = $('remove-btn');
  const toast = $('toast');

  const settings = { scale: 1, showImages: true, showSource: true };
  let doc = null;
  let undoStack = [];
  let target = null;
  let saveTimer = 0;
  let toastTimer = 0;

  const store = chrome.storage;

  init();

  async function init() {
    Object.assign(settings, await store.sync.get(settings));
    applySettings();

    const err = params.get('error');
    if (err) return fatal(err, params.get('info') === '1');

    doc = (await store.local.get(KEY))[KEY];
    if (!doc) {
      return fatal('This cleaned copy is no longer available. Go back to the original page and click the Read or Print Anything Nice button again.');
    }
    render();
    wire();
  }

  // ---------- rendering ----------

  function render() {
    const ed = doc.edited || {};
    document.documentElement.lang = doc.lang || 'en';
    content.dir = doc.dir || '';

    $('doc-site').textContent = doc.siteName || '';
    const url = $('doc-url');
    url.textContent = doc.url || '';
    url.href = /^https?:/i.test(doc.url || '') ? doc.url : '#';

    const title = ed.title ?? doc.title ?? '';
    titleEl.textContent = title;
    document.title = title || 'Read or Print Anything Nice';
    bylineEl.textContent = ed.byline ?? (doc.byline ? 'By ' + doc.byline : '');

    const dates = [];
    const pub = formatDate(doc.published);
    if (pub) dates.push('Published ' + pub);
    dates.push('Printed ' + formatDate(new Date().toISOString()));
    $('doc-dates').textContent = dates.join(' · ');

    content.replaceChildren(sanitize(ed.html ?? doc.html ?? ''));

    const notice = $('notice');
    if (doc.lowConfidence && !ed.html) {
      notice.textContent = "This page didn't look like a typical article, so the cleanup may have kept too much or too little. Hover over anything you don't want and click × to remove it.";
      notice.hidden = false;
    } else {
      notice.hidden = true;
    }
  }

  function formatDate(s) {
    if (!s) return '';
    const d = new Date(s);
    if (isNaN(d)) return String(s).slice(0, 40);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  }

  // Defence in depth: the extractor already cleaned this, but never trust
  // page-derived HTML.
  function sanitize(html) {
    const d = new DOMParser().parseFromString(html, 'text/html');
    d.querySelectorAll('script,style,link,meta,base,object,embed,applet,form,input,button,textarea,select,frame,frameset,noscript,template')
      .forEach((el) => el.remove());
    for (const f of d.querySelectorAll('iframe')) {
      if (!PrintCleanShared.isChartEmbed(f.getAttribute('src') || '')) { f.remove(); continue; }
      f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups');
      f.setAttribute('loading', 'eager');
      f.setAttribute('referrerpolicy', 'no-referrer-when-downgrade');
    }
    for (const el of d.body.querySelectorAll('*')) {
      for (const a of [...el.attributes]) {
        const n = a.name.toLowerCase();
        const v = a.value.trim();
        if (n.startsWith('on')) el.removeAttribute(a.name);
        else if (/^(href|src|xlink:href|action|formaction|poster)$/.test(n) && /^(javascript|vbscript|data:text)/i.test(v)) el.removeAttribute(a.name);
      }
    }
    for (const a of d.body.querySelectorAll('a[href]')) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    const frag = document.createDocumentFragment();
    for (const n of [...d.body.childNodes]) frag.appendChild(document.adoptNode(n));
    return frag;
  }

  function fatal(msg, info = false) {
    $('doc-header').hidden = true;
    const n = $('notice');
    n.textContent = msg;
    n.className = info ? 'fatal info' : 'fatal';
    n.hidden = false;
    document.querySelectorAll('#toolbar button, #toolbar input').forEach((el) => (el.disabled = true));
    document.title = 'Read or Print Anything Nice';
  }

  // ---------- settings ----------

  function applySettings() {
    document.documentElement.style.setProperty('--scale', settings.scale);
    $('size-label').textContent = Math.round(settings.scale * 100) + '%';
    document.body.classList.toggle('no-images', !settings.showImages);
    document.body.classList.toggle('no-source', !settings.showSource);
    $('opt-images').checked = settings.showImages;
    $('opt-source').checked = settings.showSource;
    $('btn-smaller').disabled = settings.scale <= SCALES[0];
    $('btn-larger').disabled = settings.scale >= SCALES[SCALES.length - 1];
  }

  function setSetting(k, v) {
    settings[k] = v;
    applySettings();
    store.sync.set({ [k]: v });
    hideHover();
  }

  function stepScale(dir) {
    let i = SCALES.findIndex((s) => Math.abs(s - settings.scale) < 0.001);
    if (i < 0) i = SCALES.indexOf(1);
    i = Math.max(0, Math.min(SCALES.length - 1, i + dir));
    setSetting('scale', SCALES[i]);
  }

  // ---------- wiring ----------

  function wire() {
    $('btn-print').addEventListener('click', printNow);
    $('btn-smaller').addEventListener('click', () => stepScale(-1));
    $('btn-larger').addEventListener('click', () => stepScale(1));
    $('opt-images').addEventListener('change', (e) => setSetting('showImages', e.target.checked));
    $('opt-source').addEventListener('change', (e) => setSetting('showSource', e.target.checked));
    $('opt-edit').addEventListener('change', (e) => setEditing(e.target.checked));
    $('btn-undo').addEventListener('click', undo);
    $('btn-reset').addEventListener('click', reset);
    $('toast-undo').addEventListener('click', undo);

    removeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      if (!target) return;
      // × on a selected block deletes the whole selection.
      if (selected.has(target) && selected.size > 1) removeSelected();
      else removeBlocks([target]);
    });

    content.addEventListener('click', onContentClick);
    // Press and drag over blocks to select them all.
    content.addEventListener('mousedown', onDragStart);
    $('sel-delete').addEventListener('click', removeSelected);
    $('sel-clear').addEventListener('click', clearSelection);

    document.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('scroll', () => target && positionHover(target), { passive: true });
    window.addEventListener('resize', () => target && positionHover(target));
    document.addEventListener('keydown', onKey);

    for (const el of [content, titleEl, bylineEl]) el.addEventListener('input', scheduleSave);

    // Let chart embeds (Datawrapper, Flourish) tell us their real height.
    window.addEventListener('message', onEmbedMessage);
  }

  async function printNow() {
    hideHover();
    const pending = [...content.querySelectorAll('img')].filter((i) => !i.complete);
    if (pending.length) {
      await Promise.race([
        Promise.all(pending.map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }))),
        new Promise((r) => setTimeout(r, 4000)),
      ]);
    }
    window.print();
  }

  function setEditing(on) {
    if (on) clearSelection();
    document.body.classList.toggle('editing', on);
    for (const el of [content, titleEl, bylineEl]) {
      if (on) el.setAttribute('contenteditable', 'true');
      else el.removeAttribute('contenteditable');
    }
    if (on) content.focus();
  }

  function isTyping(el) {
    if (!el) return false;
    if (el.tagName === 'INPUT') return !/^(checkbox|radio|button|submit|reset|range|color)$/i.test(el.type);
    return el.isContentEditable || /^(TEXTAREA|SELECT)$/.test(el.tagName);
  }

  function onKey(e) {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'z' && !isTyping(e.target) && undoStack.length) {
      e.preventDefault();
      undo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !isTyping(e.target) && (selected.size || target)) {
      e.preventDefault();
      if (selected.size) removeSelected();
      else removeBlocks([target]);
    } else if (e.key === 'Escape') {
      hideHover();
      clearSelection();
    } else if (mod && e.key.toLowerCase() === 'p') {
      hideHover();
    }
  }

  // ---------- hover-to-remove ----------

  const BLOCKS = 'p,figure,img,svg,canvas,iframe,table,ul,ol,dl,blockquote,pre,h1,h2,h3,h4,h5,h6,hr,li,div,section,header,figcaption,aside,details';
  const CONTAINERISH = /^(DIV|SECTION|HEADER|ASIDE|DETAILS)$/;
  const VIS = 'img,svg,canvas,iframe,table';

  function pickTarget(el) {
    if (!el || !content.contains(el) || el === content) return null;
    let t = el.closest('figure') || el.closest(BLOCKS);
    if (!t || !content.contains(t) || t === content) return null;

    // A big wrapper (the pointer is in the gap between paragraphs): don't
    // offer to delete the whole section.
    if (CONTAINERISH.test(t.tagName)) {
      const hasBlocks = t.querySelector('p,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,pre,figure,section,div');
      const smallVisual = t.querySelector(VIS) && t.textContent.trim().length < 400;
      if (hasBlocks && !smallVisual) return null;
    }

    // Climb out of wrappers that hold only this one thing, so removing a
    // picture also removes its frame and caption box.
    while (t.parentElement && t.parentElement !== content &&
           t.parentElement.children.length === 1 && !ownText(t.parentElement)) {
      t = t.parentElement;
    }
    return t;
  }

  function ownText(el) {
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) return true;
    return false;
  }

  function onMouseMove(e) {
    if (drag?.active) return hideHover();
    if (e.target === removeBtn) return;
    const t = pickTarget(e.target.nodeType === 1 ? e.target : e.target.parentElement);
    if (t === target) return;
    if (!t) return hideHover();
    target = t;
    positionHover(t);
  }

  function positionHover(t) {
    if (!t.isConnected) return hideHover();
    const r = t.getBoundingClientRect();
    if (!r.width && !r.height) return hideHover();
    const x = r.left + scrollX, y = r.top + scrollY;
    Object.assign(hoverBox.style, { left: x - 4 + 'px', top: y - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px' });
    hoverBox.hidden = false;
    const bx = Math.min(x + r.width - 10, document.documentElement.clientWidth + scrollX - 36);
    const by = Math.max(y - 14, scrollY + ($('toolbar').offsetHeight || 0) + 4);
    Object.assign(removeBtn.style, { left: bx + 'px', top: by + 'px' });
    removeBtn.hidden = false;
  }

  function hideHover() {
    target = null;
    hoverBox.hidden = true;
    removeBtn.hidden = true;
  }

  // ---------- selecting several blocks ----------

  const selected = new Set();
  let anchor = null;

  function onContentClick(e) {
    if (document.body.classList.contains('editing')) return;
    const link = e.target.closest && e.target.closest('a[href]');
    if (link && (e.metaKey || e.ctrlKey)) return; // Cmd/Ctrl-click still opens links
    if (suppressClick) { // the mouse was dragged: the drag already selected
      suppressClick = false;
      e.preventDefault();
      return;
    }
    const t = pickTarget(e.target.nodeType === 1 ? e.target : e.target.parentElement);
    if (!t) return;
    e.preventDefault();
    if (e.shiftKey && anchor && anchor.isConnected && anchor !== t) selectRange(anchor, t);
    else toggleSelect(t);
    anchor = t;
    updateSelectBar();
  }

  function select(el) {
    // A block inside an already-selected block is covered by it.
    for (const s of selected) if (s !== el && s.contains(el)) return;
    for (const s of [...selected]) if (el.contains(s)) unselect(s);
    selected.add(el);
    el.classList.add('is-selected');
  }

  function unselect(el) {
    selected.delete(el);
    el.classList.remove('is-selected');
    if (!el.getAttribute('class')) el.removeAttribute('class');
  }

  function toggleSelect(el) {
    const covering = [...selected].find((s) => s === el || s.contains(el));
    if (covering) unselect(covering);
    else select(el);
  }

  // Every removable block in reading order (outermost only).
  function allBlocks() {
    const found = new Set();
    for (const el of content.querySelectorAll(BLOCKS)) {
      const t = pickTarget(el);
      if (t) found.add(t);
    }
    const list = [...found];
    return list.filter((c) => !list.some((o) => o !== c && o.contains(c)));
  }

  function selectRange(a, b) {
    const blocks = allBlocks();
    const indexOf = (x) => blocks.findIndex((c) => c === x || c.contains(x) || x.contains(c));
    let i = indexOf(a), j = indexOf(b);
    if (i < 0 || j < 0) return toggleSelect(b);
    if (i > j) [i, j] = [j, i];
    for (const el of blocks.slice(i, j + 1)) select(el);
  }

  // ---------- press and drag to select ----------

  // Hold the mouse button down on a block and move over others: every block
  // from the first to the one under the pointer is selected. Starting on a
  // block that's already selected unselects instead.
  let drag = null;
  let suppressClick = false;
  const DRAG_START_PX = 6;
  const EDGE_PX = 48;

  function onDragStart(e) {
    if (e.button !== 0 || document.body.classList.contains('editing')) return;
    if ((e.metaKey || e.ctrlKey) && e.target.closest?.('a[href]')) return;
    // Blocks are selected by dragging, so don't start a text selection or
    // drag a picture/link out of the page.
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    // preventDefault also stops the click moving focus here, so take it off
    // any toolbar control (keys like Delete then act on the page).
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    drag = {
      x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
      start: pickTarget(e.target.nodeType === 1 ? e.target : e.target.parentElement),
      last: null, active: false, blocks: null, base: null, mode: 'select', raf: 0,
    };
    document.addEventListener('mousemove', onDragMove);
    document.addEventListener('mouseup', onDragEnd);
  }

  function onDragMove(e) {
    if (!drag) return;
    if (!(e.buttons & 1)) return onDragEnd(); // button released outside the window
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < DRAG_START_PX) return;
      drag.active = true;
      drag.blocks = allBlocks();
      drag.base = new Set(selected);
      if (drag.start && [...selected].some((s) => s === drag.start || s.contains(drag.start))) drag.mode = 'unselect';
      document.body.classList.add('drag-selecting');
      hideHover();
      hideToast();
      drag.raf = requestAnimationFrame(dragTick);
    }
    updateDragSelection();
  }

  // Scroll while the pointer is near the top or bottom edge, so a drag can
  // cover more than one screen.
  function dragTick() {
    if (!drag?.active) return;
    const top = ($('toolbar').offsetHeight || 0) + EDGE_PX;
    const bottom = innerHeight - EDGE_PX;
    let dy = 0;
    if (drag.y < top) dy = -Math.ceil((top - drag.y) / 3);
    else if (drag.y > bottom) dy = Math.ceil((drag.y - bottom) / 3);
    if (dy) {
      scrollBy(0, Math.max(-30, Math.min(30, dy)));
      updateDragSelection();
    }
    drag.raf = requestAnimationFrame(dragTick);
  }

  function updateDragSelection() {
    const under = document.elementFromPoint(
      Math.min(Math.max(drag.x, 0), innerWidth - 1),
      Math.min(Math.max(drag.y, 0), innerHeight - 1));
    const cur = pickTarget(under);
    if (cur) {
      drag.last = cur;
      if (!drag.start) drag.start = cur;
    }
    if (!drag.start || !drag.last) return;

    const indexOf = (x) => drag.blocks.findIndex((c) => c === x || c.contains(x) || x.contains(c));
    let i = indexOf(drag.start), j = indexOf(drag.last);
    if (i < 0 || j < 0) return;
    if (i > j) [i, j] = [j, i];

    // Start again from what was selected before the drag, then apply the range.
    for (const el of [...selected]) if (!drag.base.has(el)) unselect(el);
    for (const el of drag.base) if (el.isConnected && !selected.has(el)) { selected.add(el); el.classList.add('is-selected'); }
    for (const el of drag.blocks.slice(i, j + 1)) {
      if (drag.mode === 'select') select(el);
      else for (const s of [...selected]) if (s === el || s.contains(el) || el.contains(s)) unselect(s);
    }
    updateSelectBar();
  }

  function onDragEnd() {
    document.removeEventListener('mousemove', onDragMove);
    document.removeEventListener('mouseup', onDragEnd);
    if (!drag) return;
    cancelAnimationFrame(drag.raf);
    if (drag.active) {
      anchor = drag.last || drag.start;
      document.body.classList.remove('drag-selecting');
      // The click that follows this mouseup belongs to the drag.
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
    }
    drag = null;
  }

  function clearSelection() {
    for (const el of [...selected]) unselect(el);
    anchor = null;
    updateSelectBar();
  }

  function updateSelectBar() {
    for (const el of [...selected]) if (!el.isConnected) selected.delete(el);
    const n = selected.size;
    $('sel-count').textContent = n === 1 ? '1 selected' : `${n} selected`;
    $('select-bar').hidden = n === 0;
    if (n) hideToast();
  }

  function removeSelected() {
    const els = [...selected].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    clearSelection();
    removeBlocks(els);
  }

  // ---------- removing and undo ----------

  // One undo step per removal, however many blocks it took out.
  function removeBlocks(els) {
    if (!els.length) return;
    const group = els.map((el) => ({ node: el, parent: el.parentNode, next: el.nextSibling }));
    for (const el of els) {
      if (selected.has(el)) unselect(el);
      el.remove();
    }
    undoStack.push(group);
    hideHover();
    updateSelectBar();
    $('btn-undo').disabled = false;
    showToast(els.length === 1 ? 'Removed.' : `Removed ${els.length} blocks.`);
    scheduleSave();
  }

  function undo() {
    const group = undoStack.pop();
    if (!group) return;
    // Put back in reverse order so each block's "next sibling" is already there.
    for (const { node, parent, next } of [...group].reverse()) {
      if (next && next.parentNode === parent) parent.insertBefore(node, next);
      else parent.appendChild(node);
    }
    $('btn-undo').disabled = undoStack.length === 0;
    if (undoStack.length) showToast('Restored.'); else hideToast();
    group[0].node.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    scheduleSave();
  }

  function showToast(msg) {
    $('toast-msg').textContent = msg;
    $('toast-undo').hidden = undoStack.length === 0;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 5000);
  }
  function hideToast() { toast.hidden = true; }

  async function reset() {
    const changed = undoStack.length || doc.edited;
    if (changed && !confirm('Go back to the page as it was first cleaned? Your removals and text edits will be lost.')) return;
    delete doc.edited;
    undoStack = [];
    clearSelection();
    $('btn-undo').disabled = true;
    hideToast();
    hideHover();
    render();
    await store.local.set({ [KEY]: doc });
  }

  // Keep removals and edits if the tab is reloaded.
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const copy = content.cloneNode(true);
      for (const el of copy.querySelectorAll('.is-selected')) {
        el.classList.remove('is-selected');
        if (!el.getAttribute('class')) el.removeAttribute('class');
      }
      doc.edited = { html: copy.innerHTML, title: titleEl.textContent, byline: bylineEl.textContent };
      document.title = titleEl.textContent || 'Read or Print Anything Nice';
      store.local.set({ [KEY]: doc });
    }, 400);
  }

  function onEmbedMessage(e) {
    const frame = [...content.querySelectorAll('iframe')].find((f) => f.contentWindow === e.source);
    if (!frame) return;
    let d = e.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
    if (!d || typeof d !== 'object') return;
    let h = 0;
    if (d['datawrapper-height']) h = Object.values(d['datawrapper-height'])[0];
    else if (d.sender === 'Flourish' && d.method === 'resize') h = d.height;
    else if (typeof d.height === 'number' && /height|resize/i.test(d.type || d.event || d.method || '')) h = d.height;
    h = parseInt(h, 10);
    if (h > 50 && h < 5000) frame.style.height = h + 'px';
  }
})();
