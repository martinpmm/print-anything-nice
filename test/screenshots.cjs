// Regenerates the README screenshots in docs/screenshots/ from the sample
// article in test/fixture/.   Run:  npm run screenshots

const fs = require('fs');
const path = require('path');
const { serveFixture, launchWithExtension, openAndClean } = require('./helpers.cjs');

const OUT = path.resolve(__dirname, '..', 'docs', 'screenshots');
const VIEW = { width: 1200, height: 760 };
const DSF = 2;

const dataUrl = (file) => 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
const shot = (name) => path.join(OUT, name + '.png');

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serveFixture();
  const url = `http://127.0.0.1:${server.address().port}/article.html`;
  const { ctx, sw } = await launchWithExtension({ viewport: VIEW, deviceScaleFactor: DSF });

  try {
    // 1. The original, cluttered page.
    const { reader } = await openAndClean(ctx, sw, url, {
      beforeClean: (page) => page.screenshot({ path: shot('before') }),
    });

    // 2. The clean print view.
    await reader.screenshot({ path: shot('after') });

    // 3. Hover a chart to show the remove button.
    const chart = reader.locator('#content figure:has(svg)').first();
    await chart.scrollIntoViewIfNeeded();
    await reader.evaluate(() => window.scrollBy(0, -170));
    const box = await chart.boundingBox();
    await reader.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
    await reader.waitForTimeout(250);
    await reader.screenshot({ path: shot('remove') });
    await reader.mouse.move(5, 300);

    // 3b. Several blocks selected by dragging over them, with the Delete bar.
    const from = await reader.locator('#content p').nth(2).boundingBox();
    const to = await reader.locator('#content figure:has(svg)').first().boundingBox();
    await reader.mouse.move(from.x + 40, from.y + from.height / 2);
    await reader.mouse.down();
    await reader.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 15 });
    await reader.mouse.up();
    await reader.mouse.move(5, 300);
    await reader.waitForTimeout(250);
    await reader.screenshot({ path: shot('select') });
    await reader.keyboard.press('Escape');

    // 4. What the printed page looks like (print styles, A4 width, page margins).
    await reader.evaluate(() => window.scrollTo(0, 0));
    await reader.emulateMedia({ media: 'print' });
    await reader.setViewportSize({ width: 794, height: 1123 });
    await reader.addStyleTag({ content: 'body{padding:60px 60px 0 !important;background:#fff}' });
    await reader.waitForTimeout(300);
    // Like the real printout: a picture or chart that doesn't fit moves to the
    // next page instead of being cut, so hide everything from that block on.
    await reader.evaluate(() => {
      const limit = 1123 - 68;
      const BLOCK = 'p,h2,h3,h4,figure,table,ul,ol,blockquote,pre,img,svg,iframe';
      const blocks = [...document.getElementById('content').querySelectorAll(BLOCK)]
        .filter((el) => !el.parentElement.closest(BLOCK));
      let cut = blocks.findIndex((el) => el.getBoundingClientRect().bottom > limit);
      if (cut < 0) return;
      // Headings stay with what follows them.
      while (cut > 0 && /^H\d$/.test(blocks[cut - 1].tagName)) cut--;
      blocks.slice(cut).forEach((el) => (el.style.visibility = 'hidden'));
    });
    await reader.screenshot({ path: path.join(__dirname, '.print-raw.png'), clip: { x: 0, y: 0, width: 794, height: 1123 } });
    await reader.emulateMedia({ media: 'screen' });

    // Compose: before → after, and the printed page on a "desk".
    const compose = await ctx.newPage();
    await compose.setViewportSize({ width: 1600, height: 200 });
    await compose.setContent(`
      <style>
        body{margin:0;background:#eceae6;font:600 22px -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;color:#1c1c1e}
        .wrap{display:flex;align-items:center;gap:36px;padding:40px 48px}
        figure{margin:0;flex:1}
        figcaption{margin-bottom:14px}
        img{width:100%;display:block;border-radius:10px;box-shadow:0 2px 6px rgba(0,0,0,.1),0 14px 40px rgba(0,0,0,.12)}
        .arrow{font-size:46px;color:#0f766e}
      </style>
      <div class="wrap">
        <figure><figcaption>Before: ads, popups, menus</figcaption><img src="${dataUrl(shot('before'))}"></figure>
        <div class="arrow">→</div>
        <figure><figcaption>After: just the article, charts and tables</figcaption><img src="${dataUrl(shot('after'))}"></figure>
      </div>`);
    await compose.waitForTimeout(300);
    await compose.screenshot({ path: shot('before-after'), fullPage: true });

    await compose.setViewportSize({ width: 900, height: 200 });
    await compose.setContent(`
      <style>
        body{margin:0;background:#eceae6}
        .sheet{width:640px;margin:48px auto;box-shadow:0 2px 6px rgba(0,0,0,.08),0 18px 50px rgba(0,0,0,.14)}
        img{width:100%;display:block}
      </style>
      <div class="sheet"><img src="${dataUrl(path.join(__dirname, '.print-raw.png'))}"></div>`);
    await compose.waitForTimeout(300);
    await compose.screenshot({ path: shot('printed-page'), fullPage: true });
    fs.rmSync(path.join(__dirname, '.print-raw.png'), { force: true });

    console.log('Saved to docs/screenshots/:', fs.readdirSync(OUT).join(', '));
  } finally {
    await ctx.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
