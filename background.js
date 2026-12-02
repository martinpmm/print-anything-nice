// Read or Print Anything Nice — service worker.
// Clicking the toolbar button (or Alt+Shift+P) extracts the article from the
// current tab, stores it, and opens the editable print view in a new tab.

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // keep cleaned copies for a week

chrome.action.onClicked.addListener((tab) => cleanTab(tab));

async function cleanTab(tab) {
  let url;
  const badge = (text) => chrome.action.setBadgeText({ tabId: tab.id, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: '#0f766e' }).catch(() => {});
  badge('…');
  try {
    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({ target, files: ['shared.js', 'extractor.js'] });
    const [res] = await chrome.scripting.executeScript({
      target,
      func: () => globalThis.__printCleanExtract(),
    });
    const result = res && res.result;
    if (!result) throw new Error('Nothing could be read from this page.');
    if (result.error) throw new Error(result.error);
    if (result.blocked === 'subscription') {
      // Paywalls are respected: nothing is extracted.
      badge('');
      const msg = 'This page is showing a subscription or sign-in prompt, so Read or Print Anything Nice left it as it is. ' +
        "It doesn't get around paywalls. If you have access, sign in or subscribe on the site, close any prompt, " +
        'and click the button again.';
      await chrome.tabs.create({
        url: chrome.runtime.getURL('reader.html?info=1&error=' + encodeURIComponent(msg)),
        index: tab.index + 1,
        openerTabId: tab.id,
      });
      return;
    }

    const id = crypto.randomUUID();
    await chrome.storage.local.set({ ['doc:' + id]: { ...result, savedAt: Date.now() } });
    url = chrome.runtime.getURL('reader.html?id=' + id);
  } catch (e) {
    url = chrome.runtime.getURL('reader.html?error=' + encodeURIComponent(friendlyError(e, tab)));
  }

  badge('');
  await chrome.tabs.create({ url, index: tab.index + 1, openerTabId: tab.id });
  pruneOldDocs();
}

function friendlyError(e, tab) {
  const msg = (e && e.message) || String(e);
  const u = tab.url || '';
  if (u.startsWith('file:')) {
    return 'To clean local files, open chrome://extensions, click Details on Read or Print Anything Nice, and turn on "Allow access to file URLs".';
  }
  if (/Cannot access|cannot be scripted|chrome:\/\/|extensions gallery|Missing host permission/i.test(msg) || !u) {
    return "Chrome doesn't let extensions read this page (for example chrome:// pages, the Chrome Web Store, or the built-in PDF viewer). Try it on a regular web page.";
  }
  return 'Something went wrong while cleaning this page: ' + msg;
}

async function pruneOldDocs() {
  const all = await chrome.storage.local.get(null);
  const now = Date.now();
  const stale = Object.keys(all).filter(
    (k) => k.startsWith('doc:') && (!all[k].savedAt || now - all[k].savedAt > MAX_AGE_MS)
  );
  if (stale.length) await chrome.storage.local.remove(stale);
}
