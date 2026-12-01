// End-to-end test: loads the extension into Chromium, cleans a deliberately
// cluttered article (test/fixture/article.html) and checks what's kept/removed,
// plus the remove / undo / reload behaviour of the print view.
//
//   npm install && npx playwright install chromium && npm test
//
// Optional: CHROME_PATH=/path/to/chromium to use another Chromium build.
// Optional: npm test -- https://example.com/some-article  (clean a real page
// and save a screenshot + PDF to test/output/ instead of running assertions)

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, 'output');
const targetUrl = process.argv[2];

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : '  ' + detail}`);
  if (!ok) failures++;
}

function serveFixture() {
  const dir = path.join(__dirname, 'fixture');
  const types = { '.html': 'text/html', '.png': 'image/png' };
  const server = http.createServer((req, res) => {
    const file = path.join(dir, path.normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^([/\\])+/, ''));
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); return res.end();
    }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

// Copy of the extension with host access, so the test can run it without a
// real toolbar click (activeTab is only granted by a user gesture).
function prepareExtension() {
  const ext = path.join(__dirname, '.ext');
  fs.rmSync(ext, { recursive: true, force: true });
  fs.mkdirSync(ext, { recursive: true });
  for (const f of fs.readdirSync(ROOT)) {
    if (['test', 'node_modules', '.git'].includes(f)) continue;
    fs.cpSync(path.join(ROOT, f), path.join(ext, f), { recursive: true });
  }
  const m = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json')));
  m.host_permissions = ['<all_urls>'];
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(m));
  return ext;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = targetUrl ? null : await serveFixture();
  const url = targetUrl || `http://127.0.0.1:${server.address().port}/article.html`;
  const ext = prepareExtension();
  const profile = path.join(__dirname, '.profile');
  fs.rmSync(profile, { recursive: true, force: true });

  const ctx = await chromium.launchPersistentContext(profile, {
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });

  try {
    const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await page.waitForTimeout(1500);

    const readerPromise = ctx.waitForEvent('page');
    await sw.evaluate(async (u) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((t) => t.url && t.url.split('#')[0] === u.split('#')[0]);
      await cleanTab(tab); // eslint-disable-line no-undef
    }, page.url());
    const reader = await readerPromise;
    reader.on('pageerror', (e) => check('no script errors in print view', false, e.message));
    await reader.waitForLoadState('load');
    await reader.waitForTimeout(1500);

    const name = targetUrl ? new URL(targetUrl).hostname : 'fixture';
    if (targetUrl) {
      await reader.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });
      await reader.pdf({ path: path.join(OUT, name + '.pdf'), format: 'A4', printBackground: true });
      console.log(`Saved test/output/${name}.png and .pdf`);
      return;
    }

    const r = await reader.evaluate(() => {
      const c = document.getElementById('content');
      return {
        title: document.getElementById('doc-title').textContent,
        byline: document.getElementById('doc-byline').textContent,
        site: document.getElementById('doc-site').textContent,
        text: c.textContent.replace(/\s+/g, ' '),
        imgs: c.querySelectorAll('img').length,
        svgs: c.querySelectorAll('svg').length,
        tables: c.querySelectorAll('table').length,
        broken: [...c.querySelectorAll('img')].filter((i) => i.complete && !i.naturalWidth).length,
        chartFill: getComputedStyle(c.querySelector('svg rect')).fill,
      };
    });

    check('title from the page', r.title === 'Global Solar Capacity Doubled in Three Years', r.title);
    check('byline in header', r.byline === 'By Jane Rivera', r.byline);
    check('site name', r.site === 'The Daily Planet', r.site);
    check('article text kept', r.text.includes('fastest-growing source of electricity') && r.text.includes('wires and batteries'));
    check('standfirst kept', r.text.includes('New data shows installations accelerating'));
    check('SVG chart kept', r.svgs === 1, `svgs=${r.svgs}`);
    check('SVG chart keeps CSS colours', r.chartFill === 'rgb(228, 87, 46)', r.chartFill);
    check('hero photo + canvas chart kept', r.imgs === 2, `imgs=${r.imgs}`);
    check('table kept', r.tables === 1, `tables=${r.tables}`);
    check('no broken images', r.broken === 0, `broken=${r.broken}`);
    for (const junk of ['Advertisement', 'Accept all', 'We use cookies', 'Get the Climate Brief', 'Wind farms hit record',
      'Comments (312)', 'Most popular', 'Celebrity buys island', 'Copy link', 'Opens in a new window', 'Privacy', 'By Jane Rivera ·']) {
      check(`removed: "${junk}"`, !r.text.includes(junk));
    }

    // Remove / undo / persist.
    const count = () => reader.evaluate(() => document.querySelectorAll('#content img, #content svg').length);
    const before = await count();
    const box = await reader.locator('#content img').first().boundingBox();
    await reader.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await reader.waitForTimeout(150);
    check('× button appears on hover', await reader.isVisible('#remove-btn'));
    await reader.click('#remove-btn');
    check('× removes the picture', (await count()) === before - 1);
    await reader.click('#btn-undo');
    check('Undo restores it', (await count()) === before);
    await reader.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await reader.waitForTimeout(150);
    await reader.click('#remove-btn');
    await reader.waitForTimeout(700);
    await reader.reload();
    await reader.waitForTimeout(800);
    check('removal survives a reload', (await count()) === before - 1);

    await reader.click('label:has(#opt-images)');
    const visible = await reader.evaluate(() =>
      [...document.querySelectorAll('#content img, #content svg')].filter((e) => e.getBoundingClientRect().height > 0).length);
    check('Images toggle hides pictures and charts', visible === 0, `visible=${visible}`);
    await reader.click('label:has(#opt-images)');

    await reader.screenshot({ path: path.join(OUT, 'fixture.png'), fullPage: true });
    await reader.pdf({ path: path.join(OUT, 'fixture.pdf'), format: 'A4', printBackground: true });
  } finally {
    await ctx.close();
    if (server) server.close();
  }

  if (!targetUrl) {
    console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
    process.exit(failures ? 1 : 0);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
