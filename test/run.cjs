// End-to-end test: loads the extension into Chromium, cleans a deliberately
// cluttered article (test/fixture/article.html) and checks what's kept/removed,
// plus the remove / undo / reload behaviour of the print view.
//
//   npm install && npx playwright install chromium && npm test
//
// Optional: CHROME_PATH=/path/to/chromium to use another Chromium build.
// Optional: npm test -- https://example.com/some-article  (clean a real page
// and save a screenshot + PDF to test/output/ instead of running assertions)

const fs = require('fs');
const path = require('path');
const { serveFixture, launchWithExtension, openAndClean } = require('./helpers.cjs');

const OUT = path.join(__dirname, 'output');
const targetUrl = process.argv[2];

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : '  ' + detail}`);
  if (!ok) failures++;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = targetUrl ? null : await serveFixture();
  const url = targetUrl || `http://127.0.0.1:${server.address().port}/article.html`;
  const { ctx, sw } = await launchWithExtension();

  try {
    const { reader } = await openAndClean(ctx, sw, url);
    reader.on('pageerror', (e) => check('no script errors in print view', false, e.message));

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
      'Comments (312)', 'Most popular', 'Celebrity buys island', 'Copy link', 'Opens in a new window', 'Privacy', 'By Jane Rivera ·',
      '50% OFF ALL SNEAKERS', 'Get the Daily Planet app', 'Fly to Lisbon', 'HOLIDAY SALE']) {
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

    // Selecting several blocks.
    const paras = () => reader.evaluate(() => document.querySelectorAll('#content p').length);
    const selCount = () => reader.evaluate(() => (document.getElementById('select-bar').hidden ? '' : document.getElementById('sel-count').textContent));
    const p = (i) => reader.locator('#content p').nth(i);
    const P0 = await paras();

    await p(0).click();
    await p(1).click();
    check('click selects blocks', (await selCount()) === '2 selected', await selCount());
    await reader.keyboard.press('Delete');
    check('Delete removes all selected blocks', (await paras()) === P0 - 2, `paras=${await paras()}`);
    await reader.click('#btn-undo');
    check('one Undo brings the whole batch back', (await paras()) === P0, `paras=${await paras()}`);

    await p(0).click();
    await p(3).click({ modifiers: ['Shift'] });
    const ranged = parseInt(await selCount(), 10) || 0;
    check('Shift-click selects everything in between', ranged >= 4, await selCount());
    await reader.click('#sel-delete');
    check('Delete button removes the range', (await paras()) === P0 - 4, `paras=${await paras()}`);
    await reader.click('#btn-undo');
    check('Undo restores the range', (await paras()) === P0, `paras=${await paras()}`);

    await p(0).click();
    await reader.keyboard.press('Escape');
    check('Esc clears the selection', (await selCount()) === '' && (await reader.locator('#content .is-selected').count()) === 0);

    // Press and drag over blocks to select them all.
    const centre = async (loc) => { const b = await loc.boundingBox(); return [b.x + Math.min(40, b.width / 2), b.y + b.height / 2]; };
    const dragOver = async (from, to) => {
      await from.scrollIntoViewIfNeeded();
      const [x0, y0] = await centre(from);
      const [x1, y1] = await centre(to);
      await reader.mouse.move(x0, y0);
      await reader.mouse.down();
      await reader.mouse.move(x1, y1, { steps: 12 });
      await reader.mouse.up();
      await reader.waitForTimeout(100);
    };
    await dragOver(p(0), p(3));
    const dragged = parseInt(await selCount(), 10) || 0;
    check('dragging selects every block it passes over', dragged >= 4, await selCount());
    check('releasing after a drag keeps the selection', (await p(0).evaluate((el) => el.closest('.is-selected') !== null)));
    check('dragging does not select text', await reader.evaluate(() => window.getSelection().isCollapsed));
    await dragOver(p(1), p(2));
    check('dragging from a selected block unselects', (parseInt(await selCount(), 10) || 0) === dragged - 2, await selCount());
    const selParas = await reader.evaluate(() => [...document.querySelectorAll('#content p')].filter((el) => el.closest('.is-selected')).length);
    await reader.keyboard.press('Delete');
    check('Delete removes the dragged selection', selParas > 0 && (await paras()) === P0 - selParas, `paras=${await paras()} selParas=${selParas}`);
    await reader.click('#btn-undo');
    check('Undo restores the dragged blocks', (await paras()) === P0, `paras=${await paras()}`);
    await reader.keyboard.press('Escape');

    // A saved copy never contains the selection highlight.
    await p(0).click();
    const pbox = await p(2).boundingBox();
    await reader.mouse.move(pbox.x + 20, pbox.y + pbox.height / 2);
    await reader.waitForTimeout(150);
    await reader.click('#remove-btn');
    await reader.waitForTimeout(700);
    await reader.reload();
    await reader.waitForTimeout(800);
    check('selection highlight is not saved', (await reader.locator('#content .is-selected').count()) === 0 && (await paras()) === P0 - 1);

    await reader.screenshot({ path: path.join(OUT, 'fixture.png'), fullPage: true });
    await reader.pdf({ path: path.join(OUT, 'fixture.pdf'), format: 'A4', printBackground: true });

    // Paywalls are respected: a page showing a subscription prompt is left
    // alone and the reader is told to sign in or subscribe instead.
    const paywalled = url.replace('article.html', 'paywalled.html');
    const { reader: gate } = await openAndClean(ctx, sw, paywalled);
    const g = await gate.evaluate(() => ({
      notice: document.getElementById('notice').textContent,
      content: document.getElementById('content').textContent.trim(),
      headerHidden: document.getElementById('doc-header').hidden,
    }));
    check('paywalled page: explains it respects paywalls', /subscription or sign-in prompt/.test(g.notice) && /doesn't get around paywalls/.test(g.notice), g.notice);
    check('paywalled page: no article content extracted', g.content === '' && g.headerHidden, g.content.slice(0, 80));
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
