# Contributing to Read or Print Anything Nice

Thanks for helping! The most useful contributions are fixes for specific
websites where the cleanup goes wrong.

## Reporting a problem

Open an issue with:

- the link to the page,
- what was left in that shouldn't be (or what went missing),
- a screenshot of the print view if you can.

## Making a change

1. Fork the repository and create a branch.
2. Load the folder as an unpacked extension (see the README) and make your
   change. There's no build step: reload the extension in
   `chrome://extensions` to try it.
3. Run the tests:

   ```bash
   npm install
   ```

   ```bash
   npx playwright install chromium
   ```

   ```bash
   npm test
   ```

4. If you fixed a site-specific problem, consider adding a small example of
   that markup to `test/fixture/article.html` with a check in `test/run.cjs`.
5. Open a pull request describing the page you fixed and how.

## Where things live

- `extractor.js` decides what to keep. Most fixes go here:
  - `NEG_LOOSE` / `NEG_TOKEN`: class or id words that mark clutter (ads, share
    bars, related links…).
  - `findContent()`: picks the main article block.
  - `clean()` / `finalize()`: remove clutter inside the article and tidy the HTML.
- `shared.js`: the list of chart-embed websites whose iframes are kept.
- `reader.*`: the print view, its toolbar and the print layout (`@media print`
  in `reader.css`).

## Guidelines

- Keep it dependency-free and build-free for the extension itself.
- Don't add network requests, analytics or new permissions.
- Respect paywalls: no changes that remove subscription or sign-in prompts or
  reveal text a site has hidden. Pull requests that do will be closed.
- Prefer general rules over one-site hacks; when a site-specific rule is needed
  (like the Our World in Data chart images), keep it small and comment why.
