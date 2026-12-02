// Read or Print Anything Nice — article extractor.
// Injected into the page on demand. Finds the main article, keeps text,
// headings, figures, charts (SVG, canvas, known chart embeds), tables and
// images, and strips ads, navigation, share bars, popups and other clutter.
// Returns plain data; nothing on the live page is changed (temporary marker
// attributes are removed before returning).
(() => {
  if (globalThis.__printCleanExtract) return;

  const { isChartEmbed } = globalThis.PrintCleanShared;

  // ---------- helpers ----------

  const VISUAL_SEL = 'img,picture,svg,canvas,iframe,video,table,math';

  // Long, distinctive words: match anywhere in class/id.
  const NEG_LOOSE = /advert|sponsor|promo(?!te)|newsletter|subscri|outbrain|taboola|zergnet|related|recommend|sidebar|social|share|sharing|comments?(?:[-_\s]|$)|disqus|cookie|consent|gdpr|popup|modal|breadcrumb|masthead|navbar|menu|footer|widget|trending|most-?popular|mostread|read-?next|up-?next|more-?stories|more-?from|signup|sign-up|toolbar|skip-?link|tooltip|jump-?link|author-?bio|byline-?share|follow-?us|print-?hide|hidden-?print|no-?print|noprint|edit-?section|navbox|catlinks|jump-?link|player-?styl|video-?player|media-?player|player-?(wrapper|container|play)|jw-?player|brightcove|vjs-|video-?(block|wrapper|container|embed)|portrait-?video/i;
  // Short words: only as whole tokens (so "ad" doesn't hit "header", "load"…).
  const NEG_TOKEN = /(^|[\s_-])(ad|ads|adv|advert|dfp|gpt|nav|tags?|tagline|sr-only|visually-?hidden|screen-reader-text|offscreen)([\s_-]|$)/i;
  const NEG_CAMEL = /(^|\s)ad(Slot|Unit|Container|Wrapper|Box|Label|Banner|vert)/;
  const POS = /article|body|content|entry|hentry|main|page|post|story|text|blog|prose|markdown/i;

  const AD_LABEL = /^(advertisement|advertisements|advertising|ad|ads|sponsored|sponsored content|paid content|paid post|promoted|story continues below|article continues below|continue reading below|scroll to continue|scroll to continue with content|advertisement - scroll to continue|.{0,20}continues below advertisement)$/i;
  const RECIRC_LABEL = /^(read more|related|see also|more from|more on this|more stories|top stories|latest stories|recommended|watch|listen|also read|you may also like|you might also like|most read|most popular|popular|trending)\b/i;

  const text = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
  const classId = (el) => {
    if (!el.getAttribute) return '';
    return [el.getAttribute('class'), el.id, el.getAttribute('data-testid'), el.getAttribute('data-component')]
      .filter(Boolean).join(' ');
  };
  const isNeg = (el) => {
    const s = classId(el);
    return NEG_LOOSE.test(s) || NEG_TOKEN.test(s) || NEG_CAMEL.test(s);
  };
  const hasVisual = (el) => el.matches(VISUAL_SEL) || !!el.querySelector(VISUAL_SEL);

  function proseLength(el) {
    let n = 0;
    for (const p of el.querySelectorAll('p,pre,blockquote,li,h2,h3,h4')) {
      if (p.tagName === 'LI' && p.closest('li') !== p) continue;
      n += text(p).length;
    }
    return n;
  }

  function linkDensity(el) {
    const total = text(el).length;
    if (!total) return 0;
    let links = 0;
    for (const a of el.querySelectorAll('a')) {
      const href = a.getAttribute('href') || '';
      links += text(a).length * (href.startsWith('#') ? 0.3 : 1);
    }
    return links / total;
  }

  function absUrl(u) {
    if (!u) return '';
    try { return new URL(u.trim(), document.baseURI).href; } catch { return ''; }
  }

  // Follows the HTML spec's srcset parsing, so "a.jpg 240w,b.jpg 480w" (no
  // space after the comma) and URLs containing commas both work.
  function parseSrcset(s) {
    const out = [];
    if (!s) return out;
    let i = 0;
    const n = s.length;
    while (i < n) {
      while (i < n && /[\s,]/.test(s[i])) i++;
      if (i >= n) break;
      let j = i;
      while (j < n && !/\s/.test(s[j])) j++;
      let url = s.slice(i, j);
      let desc = '';
      i = j;
      if (/,$/.test(url)) {
        url = url.replace(/,+$/, '');
      } else {
        let k = i;
        while (k < n && s[k] !== ',') k++;
        desc = s.slice(i, k).trim();
        i = k + 1;
      }
      let w = 1;
      if (/^[\d.]+w$/i.test(desc)) w = parseFloat(desc);
      else if (/^[\d.]+x$/i.test(desc)) w = parseFloat(desc) * 1000;
      if (url && !url.startsWith('data:')) out.push({ url, w: isNaN(w) ? 1 : w });
    }
    return out;
  }

  function bestFromSrcset(s) {
    const c = parseSrcset(s).sort((a, b) => a.w - b.w);
    if (!c.length) return '';
    const fit = c.filter((x) => x.w <= 2400);
    return (fit.length ? fit[fit.length - 1] : c[0]).url;
  }

  function isPlaceholderSrc(src) {
    if (!src) return true;
    if (/^data:image\/svg/i.test(src)) return true;
    if (/^data:/i.test(src) && src.length < 500) return true;
    return /(blank|placeholder|spacer|transparent|lazy-?load|loading|pixel)\.(gif|png|svg|jpe?g|webp)/i.test(src);
  }

  const LAZY_SRC = ['data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-url', 'data-hi-res-src',
    'data-full-src', 'data-src-large', 'data-actualsrc', 'data-echo', 'data-original-src', 'data-img-src'];
  const LAZY_SRCSET = ['data-srcset', 'data-lazy-srcset', 'data-original-srcset'];

  function meta(...sels) {
    for (const s of sels) {
      const v = document.querySelector(s)?.getAttribute('content');
      if (v && v.trim()) return v.trim();
    }
    return '';
  }

  function jsonLd() {
    const out = {};
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      try { data = JSON.parse(s.textContent); } catch { continue; }
      const items = [].concat(data).flatMap((d) => (d && d['@graph'] ? d['@graph'] : [d]));
      for (const it of items) {
        if (!it || typeof it !== 'object') continue;
        const type = [].concat(it['@type'] || []).join(' ');
        if (!/Article|BlogPosting|Report|Posting|NewsArticle/i.test(type)) continue;
        out.headline ||= it.headline || it.name;
        out.date ||= it.datePublished || it.dateCreated;
        const names = [].concat(it.author || []).map((x) => (typeof x === 'string' ? x : x && x.name)).filter(Boolean);
        if (names.length) out.author ||= names.join(', ');
        if (it.publisher && it.publisher.name) out.publisher ||= it.publisher.name;
      }
    }
    return out;
  }

  const SVG_PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
    'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-family', 'font-size',
    'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'letter-spacing', 'stop-color', 'stop-opacity'];

  // Copy the live computed styles of a chart SVG onto its clone, so charts
  // styled by the site's CSS (very common with D3) keep their colours.
  function inlineSvgStyles(live, copy, w, h) {
    const liveEls = [live, ...live.querySelectorAll('*')];
    const copyEls = [copy, ...copy.querySelectorAll('*')];
    const n = Math.min(liveEls.length, copyEls.length, 6000);
    for (let i = 0; i < n; i++) {
      const cs = getComputedStyle(liveEls[i]);
      let style = copyEls[i].getAttribute('style') || '';
      if (style && !style.trim().endsWith(';')) style += ';';
      for (const p of SVG_PROPS) {
        const v = cs.getPropertyValue(p);
        if (v) style += `${p}:${v};`;
      }
      if (cs.display === 'none') style += 'display:none;';
      if (cs.visibility === 'hidden') style += 'visibility:hidden;';
      copyEls[i].setAttribute('style', style);
    }
    if (w && h) {
      if (!copy.getAttribute('viewBox')) copy.setAttribute('viewBox', `0 0 ${Math.round(w)} ${Math.round(h)}`);
      copy.setAttribute('width', Math.round(w));
      copy.setAttribute('height', Math.round(h));
    }
  }

  // ---------- step 1: look at the live page (layout info a clone can't give) ----------

  function prepass() {
    const marked = [];
    const mark = (el, k, v) => { el.setAttribute(k, v); marked.push([el, k]); };
    const canvases = [];
    const svgs = [];

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
      acceptNode(el) {
        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE') return NodeFilter.FILTER_REJECT;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || (cs.visibility === 'hidden' && tag !== 'svg')) {
          mark(el, 'data-pc-x', 'h');
          return NodeFilter.FILTER_REJECT;
        }
        if (cs.position === 'fixed') { mark(el, 'data-pc-x', 'f'); return NodeFilter.FILTER_REJECT; }
        if (cs.position === 'sticky' && !el.closest('table')) mark(el, 'data-pc-x', 's');

        if (tag.toLowerCase() === 'svg') {
          const r = el.getBoundingClientRect();
          if ((r.width < 48 && r.height < 48) || r.height < 36 || r.width < 36) {
            mark(el, 'data-pc-x', 'i'); // icon / logo
          } else {
            mark(el, 'data-pc-svg', String(svgs.length));
            svgs.push({ el, w: r.width, h: r.height });
          }
          return NodeFilter.FILTER_REJECT;
        }
        if (tag === 'IMG') {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.width < 50 && r.height < 50 && el.naturalWidth < 100) mark(el, 'data-pc-x', 't');
        } else if (tag === 'CANVAS') {
          const r = el.getBoundingClientRect();
          if (r.width >= 100 && r.height >= 60) {
            try {
              const url = el.toDataURL('image/png');
              if (url.length > 1500) {
                mark(el, 'data-pc-cv', String(canvases.length));
                canvases.push({ url, w: Math.round(r.width) });
              }
            } catch { /* cross-origin canvas: can't be copied */ }
          }
        } else if (tag === 'IFRAME') {
          const r = el.getBoundingClientRect();
          if (r.height > 0) mark(el, 'data-pc-h', String(Math.round(r.height)));
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    while (walker.nextNode()) { /* acceptNode does the work */ }
    return { marked, canvases, svgs };
  }

  // ---------- step 2: pick the main content ----------

  function findContent(root) {
    // Pages that label their article body explicitly.
    const labelled = [...root.querySelectorAll('[itemprop="articleBody"]')]
      .map((el) => ({ el, n: proseLength(el) }))
      .sort((a, b) => b.n - a.n)[0];
    if (labelled && labelled.n > 400) return { el: labelled.el, confident: true };

    // Readability-style scoring.
    const scores = new Map();
    const init = (el) => {
      if (scores.has(el)) return;
      let s = 0;
      switch (el.tagName) {
        case 'ARTICLE': s = 10; break;
        case 'DIV': case 'MAIN': s = 5; break;
        case 'SECTION': s = 3; break;
        case 'PRE': case 'TD': case 'BLOCKQUOTE': s = 3; break;
        case 'ADDRESS': case 'OL': case 'UL': case 'DL': case 'DD': case 'DT': case 'LI': case 'FORM': s = -3; break;
        case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': case 'TH': s = -5; break;
      }
      const ci = classId(el);
      if (NEG_LOOSE.test(ci) || NEG_TOKEN.test(ci)) s -= 25;
      if (POS.test(ci)) s += 25;
      scores.set(el, s);
    };

    const nodes = [...root.querySelectorAll('p,pre,td')];
    for (const d of root.querySelectorAll('div,section')) {
      let direct = 0;
      for (const c of d.childNodes) if (c.nodeType === 3) direct += c.textContent.trim().length;
      if (direct > 100) nodes.push(d);
    }

    for (const node of nodes) {
      const t = text(node);
      if (t.length < 25) continue;
      const score = 1 + (t.match(/[,，、]/g) || []).length + Math.min(Math.floor(t.length / 100), 3);
      let anc = node.parentElement;
      for (let level = 0; anc && anc !== root.parentElement && level < 5; level++, anc = anc.parentElement) {
        init(anc);
        const div = level === 0 ? 1 : level === 1 ? 2 : level * 3;
        scores.set(anc, scores.get(anc) + score / div);
      }
    }

    let ranked = [...scores.entries()]
      .map(([el, s]) => ({ el, s: s * (1 - linkDensity(el)) }))
      .sort((a, b) => b.s - a.s);
    if (!ranked.length) return { el: root, confident: false };

    let top = ranked[0].el;
    const topScore = ranked[0].s;

    // If several strong candidates share an ancestor, the article is split
    // into sections: use the ancestor.
    const alts = ranked.slice(1, 6).filter((r) => r.s >= topScore * 0.75).map((r) => r.el);
    if (alts.length >= 2) {
      for (let p = top.parentElement; p && p !== root; p = p.parentElement) {
        if (alts.filter((a) => p.contains(a)).length >= 2) { top = p; break; }
      }
    }
    while (top.parentElement && top.parentElement !== root && top.parentElement.children.length === 1) {
      top = top.parentElement;
    }

    // Pull in siblings that belong to the article: more text, and charts or
    // figures that sit next to the text instead of inside it.
    const parent = top.parentElement || root;
    const threshold = Math.max(10, topScore * 0.2);
    const topClass = top.getAttribute('class');
    const picked = [];
    for (const sib of parent.children) {
      let keep = sib === top;
      if (!keep) {
        let s = scores.has(sib) ? scores.get(sib) * (1 - linkDensity(sib)) : 0;
        if (topClass && sib.getAttribute('class') === topClass) s += topScore * 0.2;
        const t = text(sib);
        const ld = linkDensity(sib);
        if (s >= threshold) keep = true;
        else if (sib.tagName === 'P' && ((t.length > 80 && ld < 0.25) || (t.length > 0 && ld === 0 && /\.( |$)/.test(t)))) keep = true;
        else if (hasVisual(sib) && !isNeg(sib) && ld < 0.35 && t.length < 600 && sib.tagName !== 'HEADER' && sib.tagName !== 'NAV') keep = true;
      }
      if (keep) picked.push(sib);
    }

    // Prefer the enclosing <article> when it only adds a little (usually the
    // hero image, standfirst and charts around the body text).
    const pickedLen = picked.reduce((n, el) => n + proseLength(el), 0);
    const art = top.closest('article');
    if (art && art !== top && !art.querySelector('article') && proseLength(art) <= pickedLen * 1.35) {
      return { el: art, confident: true };
    }
    if (picked.length === 1) return { el: picked[0], confident: pickedLen > 300 };
    const wrap = document.createElement('div');
    for (const el of picked) wrap.appendChild(el);
    return { el: wrap, confident: pickedLen > 300 };
  }

  // ---------- step 3: clean the chosen content ----------

  function fixImages(c) {
    // <noscript><img></noscript> fallbacks used by lazy-loaders.
    for (const ns of [...c.querySelectorAll('noscript')]) {
      const html = ns.textContent || '';
      if (!/<img/i.test(html)) { ns.remove(); continue; }
      const parent = ns.parentElement;
      const sibling = parent && [...parent.querySelectorAll('img')].find((i) => !isPlaceholderSrc(realSrc(i)));
      if (sibling) { ns.remove(); continue; }
      const img = new DOMParser().parseFromString(html, 'text/html').querySelector('img');
      if (parent) for (const i of [...parent.querySelectorAll('img')]) i.remove();
      if (img) ns.replaceWith(document.importNode(img, true)); else ns.remove();
    }

    // <picture>: collapse to a single <img> with the best source.
    for (const pic of [...c.querySelectorAll('picture')]) {
      const img = pic.querySelector('img');
      if (!img) { pic.remove(); continue; }
      let best = '';
      for (const s of pic.querySelectorAll('source')) {
        best = bestFromSrcset(s.getAttribute('srcset') || s.getAttribute('data-srcset') || '') || best;
        if (best) break;
      }
      if (best && isPlaceholderSrc(realSrc(img))) img.setAttribute('src', best);
      pic.replaceWith(img);
    }

    for (const img of [...c.querySelectorAll('img')]) {
      if (img.getAttribute('data-pc-x') === 't') { img.remove(); continue; }
      const src = realSrc(img);
      if (isPlaceholderSrc(src)) { img.remove(); continue; }
      img.setAttribute('src', src);
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
      const w = parseInt(img.getAttribute('width'), 10);
      const h = parseInt(img.getAttribute('height'), 10);
      if ((w && w < 4) || (h && h < 4)) img.remove(); // tracking pixels
    }

    // Videos can't be printed; keep their poster frame if they have one.
    for (const v of [...c.querySelectorAll('video')]) {
      const poster = v.getAttribute('poster');
      if (poster) {
        const img = document.createElement('img');
        img.setAttribute('src', absUrl(poster));
        v.replaceWith(img);
      } else v.remove();
    }
  }

  function realSrc(img) {
    let src = img.getAttribute('src') || '';
    if (isPlaceholderSrc(src)) {
      for (const a of LAZY_SRC) {
        const v = img.getAttribute(a);
        if (v && !isPlaceholderSrc(v)) { src = v; break; }
      }
    }
    const lazySet = LAZY_SRCSET.map((a) => img.getAttribute(a)).find(Boolean);
    const set = bestFromSrcset(lazySet || img.getAttribute('srcset') || '');
    if (set) src = set;
    return absUrl(src);
  }

  function clean(c, title) {
    const total = Math.max(proseLength(c), 1);
    const isMajor = (el) => proseLength(el) > total * 0.4;
    const removeAll = (sel, guard) => {
      for (const el of [...c.querySelectorAll(sel)]) if (c.contains(el) && !(guard && isMajor(el))) el.remove();
    };

    // Things that never belong on paper.
    removeAll('script,style,link,meta,template,object,embed,applet,audio,input,select,textarea,option,dialog,nav,aside,' +
      '[role=navigation],[role=complementary],[role=dialog],[role=alertdialog],[role=search],[role=menu],[role=menubar],' +
      '[role=toolbar],[role=tablist],[hidden],[data-pc-x="i"]');
    removeAll('form,[data-pc-x="s"]', true);
    removeAll('ins.adsbygoogle,[id^="google_ads"],[id^="div-gpt-ad"],[data-ad],[data-ad-slot],[data-ad-unit],' +
      '[data-adunit],[data-google-query-id],[data-ad-region],[aria-label="advertisement" i],[aria-label="sponsored" i]', true);

    // Buttons: drop, unless they wrap an image (lightbox triggers).
    for (const b of [...c.querySelectorAll('button')]) {
      if (b.querySelector('img') && text(b).length < 40) b.replaceWith(...b.childNodes);
      else b.remove();
    }

    // Ad / share / related / newsletter blocks by class or id.
    for (const el of [...c.querySelectorAll('*')]) {
      if (!c.contains(el) || (el.closest('svg') !== null && el.tagName.toLowerCase() !== 'svg')) continue;
      if (el.matches('figure,figcaption,table,img,svg,canvas,iframe,p,h1,h2,h3,h4,h5,h6')) continue;
      if (isNeg(el) && !isMajor(el)) el.remove();
    }

    // Byline / dateline blocks: already shown in the page header.
    for (const el of [...c.querySelectorAll('div,p,span,section,address,time')]) {
      if (!c.contains(el) || hasVisual(el)) continue;
      const t = text(el);
      if (!t || t.length > 150) continue;
      if (/(^|[\s_-])(byline|dateline|timestamp|pubdate|publish(ed)?-?(date|time)?|article-?(date|meta|info)|post-?(date|meta)|entry-?meta|author-?(name|info)?|meta-?(data|info)?)([\s_-]|$)/i.test(classId(el)) ||
          (/^by\s/i.test(t) && t.length < 120 && el.tagName !== 'P') || el.tagName === 'TIME' && el.parentElement === c) {
        el.remove();
      }
    }

    // "Advertisement", "Story continues below", "Read more: …" labels.
    for (const el of [...c.querySelectorAll('div,span,p,section,strong,em,h2,h3,h4,h5,h6')]) {
      if (!c.contains(el) || hasVisual(el)) continue;
      const t = text(el);
      if (!t || t.length > 150) continue;
      if (AD_LABEL.test(t) || (RECIRC_LABEL.test(t) && linkDensity(el) > 0.5)) el.remove();
    }

    // Link farms: "more stories" grids, tag lists, link lists.
    for (const el of [...c.querySelectorAll('div,section,ul,ol,header,footer,span')].reverse()) {
      if (!c.contains(el) || el.querySelector('table')) continue;
      const links = el.querySelectorAll('a').length;
      if (links >= 3 && linkDensity(el) > 0.5 && !isMajor(el)) el.remove();
    }
    for (const el of [...c.querySelectorAll('footer')]) {
      if (c.contains(el) && !hasVisual(el) && !isMajor(el)) el.remove();
    }

    // "More on this story" / "Related articles" headings and the links under them.
    for (const el of [...c.querySelectorAll('h2,h3,h4,h5,h6,p,div,span,strong')]) {
      if (!c.contains(el)) continue;
      const t = text(el);
      if (!t || t.length > 60 || !RECIRC_LABEL.test(t) || el.querySelector('p,h2,h3,h4,ul,ol')) continue;
      let box = el;
      while (box.parentElement && box.parentElement !== c && text(box.parentElement).length < 700) box = box.parentElement;
      if (box !== el && linkDensity(box) > 0.35 && !isMajor(box)) { box.remove(); continue; }
      if (!/^H[2-6]$/.test(el.tagName)) continue;
      let next = el.nextElementSibling;
      let removedAny = false;
      while (next && !/^H[1-6]$/.test(next.tagName) && linkDensity(next) > 0.5) {
        const after = next.nextElementSibling;
        next.remove();
        removedAny = true;
        next = after;
      }
      if (removedAny) el.remove();
    }

    // Iframes: keep chart embeds only.
    for (const f of [...c.querySelectorAll('iframe')]) {
      const src = absUrl(f.getAttribute('src') || f.getAttribute('data-src') || '');
      if (!src || !isChartEmbed(src)) { f.remove(); continue; }
      f.setAttribute('src', src);
      const h = f.getAttribute('data-pc-h');
      if (h && parseInt(h, 10) > 50) f.setAttribute('height', h);
    }

    fixImages(c);

    // Remove the headline from the body (it's shown in the page header).
    const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const nt = norm(title || '');
    if (nt) {
      for (const h of c.querySelectorAll('h1,h2')) {
        const nh = norm(text(h));
        if (nh && (nh === nt || (nh.length > 20 && nt.includes(nh)))) { h.remove(); break; }
      }
    }
  }

  const KEEP_EMPTY = new Set(['BR', 'HR', 'IMG', 'CANVAS', 'IFRAME', 'TD', 'TH', 'TR', 'TBODY', 'THEAD', 'TFOOT', 'COL', 'COLGROUP', 'MATH']);
  const ATTRS = {
    '*': ['dir', 'lang'],
    A: ['href', 'title'],
    IMG: ['src', 'alt', 'width', 'height', 'title'],
    IFRAME: ['src', 'width', 'height', 'title'],
    TD: ['colspan', 'rowspan', 'headers'],
    TH: ['colspan', 'rowspan', 'headers', 'scope'],
    OL: ['start', 'type', 'reversed'],
    LI: ['value'],
    TIME: ['datetime'],
    ABBR: ['title'],
    BLOCKQUOTE: ['cite'],
    Q: ['cite'],
    COL: ['span'],
    COLGROUP: ['span'],
  };

  function finalize(c) {
    // Drop empty wrappers, innermost first.
    for (const el of [...c.querySelectorAll('*')].reverse()) {
      if (!c.contains(el) || KEEP_EMPTY.has(el.tagName)) continue;
      if (el.closest('svg,math')) continue;
      if (text(el)) continue;
      if (el.querySelector('img,svg,canvas,iframe,hr,table,math')) continue;
      el.remove();
    }

    // Headings left with nothing under them (their section was all links/ads).
    // Walk the content in reading order; a heading is empty if no text or
    // visual appears before the next heading of the same or higher rank.
    const seq = [];
    const tw = document.createTreeWalker(c, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 3) {
          return n.textContent.trim() && !n.parentElement.closest('h1,h2,h3,h4,h5,h6') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        }
        if (/^H[1-6]$/.test(n.tagName)) return NodeFilter.FILTER_ACCEPT;
        if (n.matches('img,svg,canvas,iframe,table,hr,math')) return NodeFilter.FILTER_ACCEPT;
        return NodeFilter.FILTER_SKIP;
      },
    });
    for (let n = tw.nextNode(); n; n = tw.nextNode()) seq.push(n);
    const lvOf = (n) => (n.nodeType === 1 && /^H[1-6]$/.test(n.tagName) ? +n.tagName[1] : 0);
    seq.forEach((n, i) => {
      const lv = lvOf(n);
      if (!lv) return;
      let content = false;
      for (let j = i + 1; j < seq.length; j++) {
        const l2 = lvOf(seq[j]);
        if (l2 && l2 <= lv) break;
        if (!l2) { content = true; break; }
      }
      if (!content) {
        let block = n;
        while (block.parentElement && block.parentElement !== c && block.parentElement.children.length === 1) block = block.parentElement;
        block.remove();
      }
    });

    // Strip attributes; keep a few harmless inline styles (table heat-map
    // colours, HTML bar-chart widths).
    for (const el of c.querySelectorAll('*')) {
      const inSvg = el.namespaceURI === 'http://www.w3.org/2000/svg' || el.closest('math');
      for (const a of [...el.attributes]) {
        const name = a.name.toLowerCase();
        if (name.startsWith('on') || /^\s*(javascript|vbscript):/i.test(a.value)) { el.removeAttribute(a.name); continue; }
        if (inSvg) { if (name.startsWith('data-pc-')) el.removeAttribute(a.name); continue; }
        if (name === 'style') continue;
        const allowed = (ATTRS[el.tagName] || []).concat(ATTRS['*']);
        if (!allowed.includes(name)) el.removeAttribute(a.name);
      }
      if (inSvg) continue;
      const st = el.style;
      if (st && el.hasAttribute('style')) {
        const keep = [];
        const bg = st.backgroundColor;
        if (bg && bg !== 'transparent') {
          keep.push(`background-color:${bg}`);
          if (st.color) keep.push(`color:${st.color}`);
        }
        if (/%$/.test(st.width)) keep.push(`width:${st.width}`);
        if (/%$/.test(st.height)) keep.push(`height:${st.height}`);
        if (/^(left|right|center|justify)$/.test(st.textAlign) && /^(TD|TH|P)$/.test(el.tagName)) keep.push(`text-align:${st.textAlign}`);
        if (keep.length) el.setAttribute('style', keep.join(';')); else el.removeAttribute('style');
      }
      if (el.tagName === 'A') {
        const href = el.getAttribute('href');
        if (href && !href.startsWith('#')) el.setAttribute('href', absUrl(href));
      }
    }
  }

  // ---------- metadata ----------

  function metadata(ld) {
    let title = meta('meta[property="og:title"]', 'meta[name="twitter:title"]') || ld.headline || '';
    if (!title) {
      const h1 = document.querySelector('article h1, main h1, h1');
      title = h1 ? text(h1) : '';
    }
    if (!title) {
      const parts = document.title.split(/\s+[|–—·•-]\s+/);
      title = parts.sort((a, b) => b.length - a.length)[0] || document.title;
    }

    let byline = ld.author || meta('meta[name="author"]', 'meta[property="article:author"]', 'meta[name="byl"]');
    if (/^https?:/i.test(byline)) byline = '';
    if (!byline) {
      const el = document.querySelector('[rel="author"], [itemprop="author"] [itemprop="name"], [itemprop="author"], .byline, .author-name');
      if (el) byline = text(el);
    }
    byline = (byline || '').replace(/^by\s+/i, '').slice(0, 200);

    const published = ld.date || meta('meta[property="article:published_time"]', 'meta[name="date"]',
      'meta[itemprop="datePublished"]', 'meta[name="pubdate"]', 'meta[name="publish-date"]', 'meta[name="dc.date"]') ||
      document.querySelector('time[datetime]')?.getAttribute('datetime') || '';

    const siteName = meta('meta[property="og:site_name"]', 'meta[name="application-name"]') || ld.publisher || location.hostname.replace(/^www\./, '');

    // "Headline | Site Name" → "Headline"
    const m = title.match(/^(.{15,}?)\s+[|–—·•-]\s+([^|–—·•]{2,40})$/);
    if (m) {
      const tail = m[2].toLowerCase().replace(/[^a-z0-9]/g, '');
      const host = location.hostname.replace(/^www\./, '').split('.').slice(-2, -1)[0] || '';
      const site = (siteName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (tail && ((site && (tail === site || site.includes(tail))) || (host.length > 2 && tail.includes(host)))) title = m[1];
    }

    return { title: title.trim(), byline, published, siteName };
  }

  // The link printed at the top: the page's canonical URL when it declares a
  // sensible one (no tracking parameters), otherwise the address bar URL.
  function cleanUrl() {
    const c = document.querySelector('link[rel="canonical"]')?.getAttribute('href') || meta('meta[property="og:url"]');
    try {
      const u = new URL(c, location.href);
      const onlyRoot = u.pathname === '/' && location.pathname !== '/';
      if (/^https?:$/.test(u.protocol) && !onlyRoot) return u.href;
    } catch { /* fall through */ }
    return location.href;
  }

  // ---------- paywalls ----------
  // This extension does not get around paywalls. If the page is showing a
  // subscription or sign-in prompt, we leave the page alone and tell the
  // reader to sign in or subscribe first. (Text a paywall hides is never
  // revealed either: only what's visible on the page is ever kept.)

  const GATE_CLASS = /paywall|pay-wall|regwall|reg-wall|subscription-?(wall|gate|modal|prompt|overlay)|subscriber-?only|premium-?(wall|gate|content-?gate)|meter-?(wall|gate)|tp-modal|tp-backdrop|tp-container-inner|piano-?(modal|offer|inline)|poool|laterpay|article-?gate|content-?gate|access-?wall|login-?wall|signin-?wall|sign-?in-?wall/i;
  // Phrases that only appear in a subscription / sign-in gate.
  const GATE_STRONG = /\b(subscribe|subscription|subscriber)\b.{0,60}\b(to (continue|keep) reading|to read (the|this)|to unlock)|\b(sign|log) in to (continue|keep) reading|\bcreate a free account to (continue|keep reading|read)|\bunlock (this|the full) (article|story)|\bthis (article|story|content) is (for|only available to) (subscribers|members)/i;
  // Phrases that also show up in ordinary headers and menus: only count them
  // inside a popup / overlay or an element the site labels as a paywall.
  const GATE_WEAK = /\balready (a |an )?(subscriber|member)\b|\bstart your free trial\b|\bfor (full|unlimited) access\b|(\$|€|£)\s?\d+(?:[.,]\d\d)?\s*(?:a|per|\/)\s*(?:week|month|wk|mo)\b.{0,200}subscri|subscri.{0,200}(\$|€|£)\s?\d+(?:[.,]\d\d)?\s*(?:a|per|\/)\s*(?:week|month|wk|mo)\b/i;

  function isShown(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05;
  }
  // A popup that sits over the page (not a thin promo bar or sticky header).
  const isOverlay = (el) => {
    const dialog = el.tagName === 'DIALOG' || el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true';
    if (!dialog && getComputedStyle(el).position !== 'fixed') return false;
    const r = el.getBoundingClientRect();
    return r.height >= 150 && r.width >= 250;
  };

  // Returns the visible subscription / sign-in prompt, or null.
  function findSubscriptionGate() {
    const body = document.body.textContent || '';
    if (!GATE_STRONG.test(body) && !GATE_WEAK.test(body)) return null; // fast path: most pages

    // Start from each visible text node that could belong to a prompt and
    // climb a few levels looking for the prompt box around it.
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const t = n.textContent;
      if (!t || t.trim().length < 4 || !/subscri|sign in|log in|free account|unlock|trial|member|access/i.test(t)) continue;
      let el = n.parentElement;
      if (!el || el.closest('script,style,noscript,template') || !isShown(el)) continue;
      for (let i = 0; i < 8 && el && el !== document.body; i++, el = el.parentElement) {
        if (seen.has(el)) break;
        seen.add(el);
        const tx = text(el);
        if (tx.length > 1500) break;
        const strong = GATE_STRONG.test(tx);
        const weak = strong || GATE_WEAK.test(tx);
        if (!weak) continue;
        const labelled = isOverlay(el) || GATE_CLASS.test(classId(el));
        // A popup / paywall box with gate wording, or a short inline prompt
        // ("Subscribe to keep reading" + button) with unmistakable wording.
        if (labelled || (strong && tx.length < 800 && el.querySelector('button,a'))) return el;
      }
    }
    return null;
  }

  // ---------- main ----------

  // Scroll through the page once so lazy images and charts that only render
  // when they come into view get loaded, then jump back to where the reader was.
  async function wakeLazyContent() {
    const se = document.scrollingElement || document.documentElement;
    const startX = scrollX, startY = scrollY;
    const height = se.scrollHeight;
    const view = innerHeight || 800;
    if (height < view * 1.5) return;
    const steps = Math.min(60, Math.ceil(height / (view * 0.9)));
    const step = Math.max(view * 0.9, height / steps);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let y = 0; y < height - view; y += step) {
      window.scrollTo({ left: 0, top: y, behavior: 'instant' });
      await wait(70);
    }
    window.scrollTo({ left: 0, top: height, behavior: 'instant' });
    await wait(500);
    window.scrollTo({ left: startX, top: startY, behavior: 'instant' });
    await wait(300);
  }

  // Our World in Data charts: use the site's own static chart image, which
  // prints far better than the interactive widget.
  function owidCharts(marked) {
    const found = [];
    for (const el of document.querySelectorAll('[data-grapher-url]')) {
      try {
        const raw = el.getAttribute('data-grapher-url');
        const u = new URL(raw.trim().startsWith('{') ? JSON.parse(raw).grapherUrl : raw, location.href);
        u.pathname = u.pathname.replace(/\/$/, '') + '.png';
        u.searchParams.set('imWidth', '1700');
        const host = el.closest('figure') || el;
        host.setAttribute('data-pc-owid', String(found.length));
        marked.push([host, 'data-pc-owid']);
        found.push(u.href);
      } catch { /* ignore malformed */ }
    }
    return found;
  }

  globalThis.__printCleanExtract = async function () {
    let pre;
    try {
      await wakeLazyContent();
      if (findSubscriptionGate()) return { blocked: 'subscription' };
      const ld = jsonLd();
      const info = metadata(ld);

      pre = prepass();
      const owid = owidCharts(pre.marked);
      const clone = document.body.cloneNode(true);

      owid.forEach((src, i) => {
        const copy = clone.querySelector(`[data-pc-owid="${i}"]`);
        if (!copy) return;
        const fig = document.createElement('figure');
        const img = document.createElement('img');
        img.setAttribute('src', src);
        img.setAttribute('alt', 'Chart');
        fig.appendChild(img);
        copy.replaceWith(fig);
      });

      // Chart SVGs: copy computed styles. Canvas charts: snapshot to images.
      pre.svgs.forEach((s, i) => {
        const copy = clone.querySelector(`svg[data-pc-svg="${i}"]`);
        if (copy) inlineSvgStyles(s.el, copy, s.w, s.h);
      });
      pre.canvases.forEach((cv, i) => {
        const copy = clone.querySelector(`canvas[data-pc-cv="${i}"]`);
        if (!copy) return;
        const img = document.createElement('img');
        img.setAttribute('src', cv.url);
        img.setAttribute('width', String(cv.w));
        img.setAttribute('alt', 'Chart');
        copy.replaceWith(img);
      });
      for (const el of clone.querySelectorAll('canvas')) el.remove();

      // Remove hidden things and fixed overlays (cookie bars, popups, sticky headers).
      const totalProse = Math.max(proseLength(clone), 1);
      for (const el of [...clone.querySelectorAll('[data-pc-x="h"],[data-pc-x="f"]')]) {
        if (!clone.contains(el)) continue;
        if (el.getAttribute('data-pc-x') === 'f' && proseLength(el) > totalProse * 0.5) continue;
        el.remove();
      }
      for (const el of [...clone.querySelectorAll('script,style,link,template,nav,aside,[role=navigation],[role=banner],[role=contentinfo]')]) {
        if (clone.contains(el) && proseLength(el) < totalProse * 0.5) el.remove();
      }
      for (const ns of clone.querySelectorAll('noscript')) {
        if (!/<img/i.test(ns.textContent || '')) ns.remove();
      }

      const found = findContent(clone);
      const content = found.el;

      // The headline printed on the page beats the social-media title.
      const h1 = content.querySelector('h1') || document.querySelector('article h1, main h1, [itemprop="headline"]');
      const h1Text = h1 ? text(h1) : '';
      if (h1Text.length >= 8 && h1Text.length <= 300) info.title = h1Text;

      clean(content, info.title);
      finalize(content);

      const bodyText = text(content);
      const visuals = content.querySelectorAll('img,svg,iframe,table').length;
      return {
        ...info,
        url: cleanUrl(),
        lang: document.documentElement.lang || '',
        dir: document.documentElement.dir || '',
        html: content.innerHTML,
        lowConfidence: !found.confident || (bodyText.length < 250 && !visuals),
        stats: { chars: bodyText.length, visuals },
      };
    } catch (e) {
      return { error: (e && e.message) || String(e) };
    } finally {
      if (pre) for (const [el, k] of pre.marked) el.removeAttribute(k);
    }
  };
})();
