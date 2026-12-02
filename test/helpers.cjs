// Shared by test/run.cjs and test/screenshots.cjs: serve the sample article,
// load the extension into Chromium, and clean a page the way a toolbar click does.

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function serveFixture() {
  const dir = path.join(__dirname, 'fixture');
  const types = { '.html': 'text/html', '.png': 'image/png' };
  const server = http.createServer((req, res) => {
    const file = path.join(dir, path.normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^([/\\])+/, ''));
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

// Copy of the extension with host access, so it can run without a real
// toolbar click (activeTab is only granted by a user gesture).
function prepareExtension() {
  const ext = path.join(__dirname, '.ext');
  fs.rmSync(ext, { recursive: true, force: true });
  fs.mkdirSync(ext, { recursive: true });
  for (const f of fs.readdirSync(ROOT)) {
    if (['test', 'docs', 'node_modules', '.git'].includes(f)) continue;
    fs.cpSync(path.join(ROOT, f), path.join(ext, f), { recursive: true });
  }
  const m = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json')));
  m.host_permissions = ['<all_urls>'];
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(m));
  return ext;
}

async function launchWithExtension({ viewport = { width: 1280, height: 900 }, deviceScaleFactor = 1 } = {}) {
  const ext = prepareExtension();
  const profile = path.join(__dirname, '.profile');
  fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    viewport,
    deviceScaleFactor,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  return { ctx, sw };
}

// Open `url`, optionally run `beforeClean(page)` (e.g. take a "before"
// screenshot), then trigger the extension and return the print-view page.
async function openAndClean(ctx, sw, url, { beforeClean } = {}) {
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'load', timeout: 45000 });
  await page.waitForTimeout(1500);
  if (beforeClean) await beforeClean(page);
  const readerPromise = ctx.waitForEvent('page');
  await sw.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url && t.url.split('#')[0] === u.split('#')[0]);
    await cleanTab(tab); // eslint-disable-line no-undef
  }, page.url());
  const reader = await readerPromise;
  await reader.waitForLoadState('load');
  await reader.waitForTimeout(1500);
  return { page, reader };
}

module.exports = { serveFixture, launchWithExtension, openAndClean };
