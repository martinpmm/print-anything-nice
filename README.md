# PDFtoPrint

A free, open-source Chrome extension that turns any article into a clean,
printable page (or PDF). It keeps the text, charts, graphs, tables and
pictures, and drops the ads, menus, sidebars, cookie banners, share buttons,
newsletter boxes, comments and "more stories" links. Before printing you can
remove anything it missed with one click, or edit the text.

No account, no tracking, no network requests of its own: everything happens in
your browser.

## Install (takes a minute)

1. Download this project: click **Code → Download ZIP** on GitHub and unzip it,
   or run `git clone` on the repository.
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right switch).
4. Click **Load unpacked** and pick the downloaded folder (the one that contains
   `manifest.json`).
5. Optional: click the puzzle-piece icon in the toolbar and pin **PDFtoPrint**.

Works in Chrome and other Chromium browsers (Edge, Brave, Arc, Opera).

## Use

1. On any article, click the **PDFtoPrint** button (or press **Alt+Shift+P**).
   The page scrolls through quickly so that charts and pictures that only load
   when you scroll to them are included, then jumps back.
2. A new tab opens with the cleaned version. There you can:
   - **Remove anything**: hover over a paragraph, picture, chart or table and
     click the red **×** (or press Delete). **Undo** (or Cmd/Ctrl+Z) brings it back.
   - **Edit text**: tick *Edit text* and type straight into the page, including
     the title.
   - **A− / A+**: smaller or larger text.
   - **Images**: hide every picture and chart to save ink.
   - **Source & date**: show or hide the website, link, published date and
     printed date at the top.
   - **Reset**: go back to the page as it was first cleaned.
3. Click **Print / Save PDF**. In Chrome's print dialog choose your printer, or
   "Save as PDF".

Your removals and edits are kept if you reload the tab. Cleaned copies are stored
only on your computer and deleted automatically after 7 days.

## What it handles

- Charts drawn as SVG (including ones coloured by the site's CSS, like most D3
  charts), canvas charts (copied as images), and embedded charts from
  Datawrapper, Flourish, Infogram, Tableau Public, Plotly, Observable, Our World
  in Data, Google Sheets/Looker Studio, Power BI and similar.
- Our World in Data charts are swapped for the site's own static chart image,
  which prints much better than the interactive version.
- Lazy-loaded images, `<picture>` and responsive images (the sharpest version
  is used).
- Long tables break across pages with the header row repeated; charts and
  pictures are never split across pages.

## Limits

- Chrome doesn't let extensions run on `chrome://` pages, the Chrome Web Store
  or its built-in PDF viewer.
- Local files (`file://`) need "Allow access to file URLs" turned on in the
  extension's Details page.
- Paywalled text that isn't on the page can't be printed.
- Videos can't be printed; a video's still image is kept when the site
  provides one.
- Some interactive charts built from plain HTML boxes (not SVG/canvas/an embed)
  may lose their layout. Remove them with × if they look wrong.

## Privacy

PDFtoPrint only reads a page when you click its button (Chrome's `activeTab`
permission), never in the background. The cleaned copy is saved in the
extension's local storage on your computer and deleted after 7 days. Nothing is
sent anywhere. The print view loads the article's own pictures and chart embeds
from the original websites, just like the original page did.

## Development

The extension is plain JavaScript with no build step. Edit the files, then click
the reload icon on the extension's card in `chrome://extensions`.

Run the end-to-end test (loads the extension into Chromium and cleans a
deliberately cluttered article in `test/fixture/`):

```bash
npm install
```

```bash
npx playwright install chromium
```

```bash
npm test
```

To check how a real page comes out, pass its URL. A screenshot and PDF are saved
to `test/output/`:

```bash
npm test -- https://en.wikipedia.org/wiki/Solar_power
```

Build a zip for the Chrome Web Store with `npm run zip`.

## Contributing

Found a site where it keeps junk or drops something it shouldn't? Please open
an issue with the link. Pull requests are welcome; see
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)

## Files

| File | What it does |
| --- | --- |
| `manifest.json` | Extension setup (permissions: active tab only when you click, storage) |
| `background.js` | Handles the button click, runs the extractor, opens the print tab |
| `extractor.js` | Runs on the page: finds the article, keeps charts/tables/images, strips clutter |
| `shared.js` | List of chart-embed websites that are kept |
| `reader.html` / `reader.css` / `reader.js` | The editable print view and its print layout |
| `icons/` | Toolbar icons |
| `test/` | End-to-end test and the cluttered sample article it cleans |
