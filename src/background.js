/*
 * Enhanced Image Viewer — background service worker (MV3)
 *
 * Responsibilities:
 *  - extension context menus ("View image in current tab" / "Open image in current tab")
 *  - message routing for the content script and the extension pages
 *  - redirecting image-page URLs to their full-size variant (Google Photos, Drive, Bilibili)
 *  - opening blob:/data: images in the extension's own viewer page
 *  - re-injecting the content script when a single-page app pushes a new history state
 *  - first-install onboarding (tutorial tab + content script injection into open tabs)
 */

'use strict';

importScripts('defaults.js');

const DEFAULT_SETTINGS = EIV_DEFAULT_SETTINGS;

const MENU_ITEM_VIEW_IN_CURRENT_TAB = 'viewInCurrentTab';
const MENU_ITEM_OPEN_IN_CURRENT_TAB = 'openInCurrentTab';

const VIEWER_PAGE = 'src/viewer/viewer.html';
const TUTORIAL_PAGE = 'src/tutorial/tutorial.html';
const CONTENT_SCRIPT = 'src/content/content.js';

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function logError(message) {
  return (error) => {
    console.error(message, error && error.message ? error.message : error);
  };
}

function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
      if (chrome.runtime.lastError) {
        console.error('Error getting data from storage', chrome.runtime.lastError.message);
        resolve({ ...DEFAULT_SETTINGS });
        return;
      }
      resolve({ ...DEFAULT_SETTINGS, ...items });
    });
  });
}

function createMenuItem(options) {
  return new Promise((resolve, reject) => {
    chrome.contextMenus.create(options, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

function removeAllMenuItems() {
  return new Promise((resolve, reject) => {
    chrome.contextMenus.removeAll(() => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

function api(call) {
  return new Promise((resolve, reject) => {
    call((result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(result);
    });
  });
}

function message(text) {
  return chrome.i18n.getMessage(text);
}

function isBrowserInternalUrl(url) {
  if (!url) return true;
  return (
    url.startsWith('chrome') ||
    url.startsWith('edge') ||
    url.startsWith('secure') ||
    url.startsWith('https://chromewebstore.google.com/') ||
    url.startsWith('https://chrome.google.com/webstore')
  );
}

/* ------------------------------------------------------------------ */
/* Context menus                                                       */
/* ------------------------------------------------------------------ */

async function createViewInCurrentTabMenuItem() {
  try {
    await removeViewInCurrentTabMenuItem();
  } catch (error) {
    /* not created yet */
  }
  return createMenuItem({
    id: MENU_ITEM_VIEW_IN_CURRENT_TAB,
    title: message('contextMenu_viewInCurrentTab'),
    contexts: ['image'],
  });
}

async function createOpenInCurrentTabMenuItem() {
  try {
    await removeOpenInCurrentTabMenuItem();
  } catch (error) {
    /* not created yet */
  }
  return createMenuItem({
    id: MENU_ITEM_OPEN_IN_CURRENT_TAB,
    title: message('contextMenu_openInCurrentTab'),
    contexts: ['image'],
  });
}

async function removeViewInCurrentTabMenuItem() {
  return api((done) => chrome.contextMenus.remove(MENU_ITEM_VIEW_IN_CURRENT_TAB, done));
}

async function removeOpenInCurrentTabMenuItem() {
  return api((done) => chrome.contextMenus.remove(MENU_ITEM_OPEN_IN_CURRENT_TAB, done));
}

async function createContextMenus() {
  const settings = await getSettings();
  try {
    await removeAllMenuItems();
    if (settings.viewInCurrentTabShown) await createViewInCurrentTabMenuItem();
    if (settings.openInCurrentTabShown) await createOpenInCurrentTabMenuItem();
  } catch (error) {
    console.error('Error creating context menu items', error.message);
  }
}

/* The options page manipulates the two menu items directly when the
 * corresponding toggles change, so it needs the same primitives. */

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!request || typeof request !== 'object') return false;

  if (request.viewInCurrentTab === true || request.viewInCurrentTab === false) {
    const action = request.viewInCurrentTab
      ? createViewInCurrentTabMenuItem()
      : removeViewInCurrentTabMenuItem();
    action.catch(logError('Error updating view in current tab menu item'));
    sendResponse(true);
    return false;
  }

  if (request.openInCurrentTab === true || request.openInCurrentTab === false) {
    const action = request.openInCurrentTab
      ? createOpenInCurrentTabMenuItem()
      : removeOpenInCurrentTabMenuItem();
    action.catch(logError('Error updating open in current tab menu item'));
    sendResponse(true);
    return false;
  }

  return false;
});

/* ------------------------------------------------------------------ */
/* Context menu clicks                                                 */
/* ------------------------------------------------------------------ */

function openImageInCurrentTab(tabId, srcUrl) {
  const isDataOrBlob = srcUrl.startsWith('data:image') || srcUrl.startsWith('blob:');
  const url = isDataOrBlob
    ? chrome.runtime.getURL(VIEWER_PAGE) + '?image-url=' + encodeURIComponent(srcUrl)
    : srcUrl;
  chrome.tabs.update(tabId, { url }, () => {
    if (chrome.runtime.lastError) {
      console.error(
        'Error updating tab url to data/blob image enhancement page url | Data/blob url: ' + srcUrl,
        chrome.runtime.lastError.message
      );
    }
  });
}

function viewImageInCurrentTab(tabId, srcUrl, retried) {
  chrome.tabs.sendMessage(tabId, { viewImageInCurrentTab: { src: srcUrl } }, () => {
    if (!chrome.runtime.lastError) return;
    const text = chrome.runtime.lastError.message || '';

    // Tabs opened before the extension was installed/reloaded have no content script.
    if (!retried && text.includes('Receiving end does not exist')) {
      injectContentScript(tabId).then(() => viewImageInCurrentTab(tabId, srcUrl, true));
      return;
    }

    // Unscriptable page: fall back to opening the image itself.
    if (text.includes('Receiving end does not exist')) {
      openImageInCurrentTab(tabId, srcUrl);
      return;
    }

    console.error('Error sending viewImageInCurrentTab message to content script', text);
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const itemId = info.menuItemId;
  const srcUrl = info.srcUrl;
  const tabId = tab && tab.id;

  if (tabId === undefined || !srcUrl || !itemId) {
    console.error(
      'Tried to view/open image in current tab, but can\'t read tab id, image src or item id' +
        ' | Tab id: ' + tabId +
        ' | Tab url: ' + (tab && tab.url) +
        ' | Src: ' + srcUrl +
        ' | Item id: ' + itemId
    );
    return;
  }

  if (itemId === MENU_ITEM_OPEN_IN_CURRENT_TAB) {
    openImageInCurrentTab(tabId, srcUrl);
    return;
  }

  if (itemId === MENU_ITEM_VIEW_IN_CURRENT_TAB) {
    viewImageInCurrentTab(tabId, srcUrl);
    return;
  }

  console.error('Received context menu click on unknown item | Item id: ' + itemId);
});

/* ------------------------------------------------------------------ */
/* Runtime messages from content scripts / pages                       */
/* ------------------------------------------------------------------ */

function openOptionsPage() {
  chrome.runtime.openOptionsPage(() => {
    if (chrome.runtime.lastError) {
      console.error('Error opening options page', chrome.runtime.lastError.message);
    }
  });
}

function openViewerForBlobOrDataUrl(tabId, url) {
  if (!url) return;
  chrome.tabs.update(tabId, { url: chrome.runtime.getURL(VIEWER_PAGE) + '?image-url=' + encodeURIComponent(url) }, () => {
    if (chrome.runtime.lastError) {
      console.error(
        'Error updating tab url to data/blob image enhancement page url | Data/blob url: ' + url,
        chrome.runtime.lastError.message
      );
    }
  });
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!request || typeof request !== 'object') return false;

  if (request.openOptionsPage) {
    openOptionsPage();
    sendResponse(true);
    return false;
  }

  if (request.enhanceSvgImage) {
    const tab = sender && sender.tab;
    const tabId = tab && tab.id;
    if (tabId !== undefined) {
      openViewerForBlobOrDataUrl(tabId, tab.url || (sender && sender.url) || '');
    }
    sendResponse(true);
    return false;
  }

  if (request.checkImageTransparency) {
    const { src, width, height } = request.checkImageTransparency;
    hasTransparentPixels(src, width, height)
      .then((transparent) => sendResponse({ transparent }))
      .catch((error) => {
        console.error('Error checking image transparency | Url: ' + src, error && error.message ? error.message : error);
        sendResponse({ transparent: false });
      });
    return true;
  }

  return false;
});

/* The content script can't read cross-origin pixels; host permissions let the worker fetch them. */
async function hasTransparentPixels(src, width, height) {
  const response = await fetch(src, { credentials: 'include' });
  if (!response.ok) return false;
  const bitmap = await createImageBitmap(await response.blob(), {
    resizeWidth: width,
    resizeHeight: height,
    resizeQuality: 'high',
  });
  const context = new OffscreenCanvas(width, height).getContext('2d');
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const data = context.getImageData(0, 0, width, height).data;
  for (let index = 3; index < data.length; index += 4) if (data[index] < 250) return true;
  return false;
}

/* ------------------------------------------------------------------ */
/* Full-size URL redirects (webNavigation)                             */
/* ------------------------------------------------------------------ */

const GOOGLE_PHOTOS_REGEX = /photos\.fife\.usercontent\.google\.com\/pw\/([A-Za-z0-9_-]+)/;
const GOOGLE_DRIVE_REGEX = /lh3\.googleusercontent\.com\/drive-storage\/([A-Za-z0-9_-]+)/;
const BILIBILI_IMAGE_REGEX = /^(https:\/\/i\d+\.hdslb\.com\/[^@]+)@/;
const BILIBILI_STATIC_REGEX = /^(https:\/\/pic\.bstarstatic\.com\/[^@]+)@/;

function updateTabUrl(tabId, url, errorMessage) {
  chrome.tabs.update(tabId, { url }, () => {
    if (chrome.runtime.lastError) {
      console.error(errorMessage + ' | Url: ' + url, chrome.runtime.lastError.message);
    }
  });
}

chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (details.frameId !== 0) return;
  const url = details.url;

  const photos = url.match(GOOGLE_PHOTOS_REGEX);
  if (photos && photos.length === 2 && !url.includes('=s0-d-I')) {
    const fullSize = 'https://photos.fife.usercontent.google.com/pw/' + photos[1] + '=s0';
    if (url !== fullSize) {
      updateTabUrl(details.tabId, fullSize, 'Error redirecting Google Photos url to its full-sized url');
    }
    return;
  }

  const drive = url.match(GOOGLE_DRIVE_REGEX);
  if (drive && drive.length === 2) {
    const fullSize = 'https://lh3.googleusercontent.com/drive-storage/' + drive[1] + '=s0';
    if (url !== fullSize) {
      updateTabUrl(details.tabId, fullSize, 'Error redirecting Google Drive url to its full-sized url');
    }
    return;
  }

  const bilibiliImage = url.match(BILIBILI_IMAGE_REGEX);
  if (bilibiliImage && bilibiliImage.length === 2) {
    updateTabUrl(details.tabId, bilibiliImage[1], 'Error redirecting Bilibili image url to its full-sized url');
    return;
  }

  const bilibiliStatic = url.match(BILIBILI_STATIC_REGEX);
  if (bilibiliStatic && bilibiliStatic.length === 2) {
    updateTabUrl(details.tabId, bilibiliStatic[1], 'Error redirecting Bilibili image url to its full-sized url');
  }
}, {
  // Without a filter every navigation in every tab wakes the service worker.
  url: [
    { hostEquals: 'photos.fife.usercontent.google.com' },
    { hostEquals: 'lh3.googleusercontent.com' },
    { hostSuffix: '.hdslb.com' },
    { hostEquals: 'pic.bstarstatic.com' },
  ],
});

/* ------------------------------------------------------------------ */
/* blob: / data: images opened as top-level navigations                */
/* ------------------------------------------------------------------ */

chrome.webNavigation.onCommitted.addListener((details) => {
  if (details.frameId !== 0) return;
  const url = details.url;

  if (url.startsWith('blob:')) {
    fetch(url)
      .then((response) => response.blob())
      .then((blob) => {
        if ((blob.type || '').startsWith('image')) {
          openViewerForBlobOrDataUrl(details.tabId, url);
        }
      })
      .catch((error) => {
        console.error('Error fetching blob url', error && error.message ? error.message : error);
      });
    return;
  }

  if (url.startsWith('data:image')) {
    openViewerForBlobOrDataUrl(details.tabId, url);
  }
}, { url: [{ schemes: ['blob', 'data'] }] });

/* ------------------------------------------------------------------ */
/* SPA history state changes                                           */
/* ------------------------------------------------------------------ */

const UNSCRIPTABLE_ERRORS = [
  'No tab with id:',
  'This page cannot be scripted due to an ExtensionsSettings policy.',
  'Frame with ID 0 was removed.',
  'The extensions gallery cannot be scripted.',
  'Cannot access a chrome:// URL',
  'Cannot access contents of the page. Extension manifest must request permission to access the respective host.',
];

function injectContentScript(tabId) {
  return new Promise((resolve) => {
    chrome.scripting.executeScript(
      { target: { tabId }, files: ['src/defaults.js', CONTENT_SCRIPT] },
      () => {
        if (chrome.runtime.lastError) {
          const text = chrome.runtime.lastError.message || '';
          if (!UNSCRIPTABLE_ERRORS.some((known) => text.includes(known))) {
            console.error('Error injecting content script | Tab id: ' + tabId, text);
          }
        }
        resolve();
      }
    );
  });
}

chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  if (details.frameId !== 0) return;
  if (isBrowserInternalUrl(details.url)) return;

  chrome.tabs.sendMessage(details.tabId, { historyStateUpdated: { wut: true } }, () => {
    if (!chrome.runtime.lastError) return;
    const text = chrome.runtime.lastError.message || '';

    if (text.includes('Could not establish connection. Receiving end does not exist.')) {
      injectContentScript(details.tabId);
      return;
    }

    if (text.includes('The page keeping the extension port is moved into back/forward cache, so the message channel is closed.')) {
      console.error('Error sending historyStateUpdated message to tab | Tab url: ' + details.url + ' | ' + text);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

const TURBO_INJECTION_DELAY = 2000;

function injectIntoAllTabs() {
  setTimeout(() => {
    chrome.tabs.query({}, (tabs) => {
      if (chrome.runtime.lastError) {
        console.error('Error querying for all tabs', chrome.runtime.lastError.message);
        return;
      }
      for (const tab of tabs) {
        if (tab.id === undefined) continue;
        if (isBrowserInternalUrl(tab.url)) continue;
        chrome.scripting.executeScript(
          { target: { tabId: tab.id }, files: ['src/defaults.js', CONTENT_SCRIPT] },
          () => {
            if (chrome.runtime.lastError) {
              console.error(
                'Error injecting script after installation | Tab url: ' + tab.url,
                chrome.runtime.lastError.message
              );
            }
          }
        );
      }
    });
  }, TURBO_INJECTION_DELAY);
}

function openTutorialPage() {
  const url = chrome.runtime.getURL(TUTORIAL_PAGE);
  chrome.tabs.create({ url }, () => {
    if (chrome.runtime.lastError) {
      console.error('Error opening tutorial tab: ' + url, chrome.runtime.lastError.message);
    }
  });
}

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    openTutorialPage();
    injectIntoAllTabs();
  }
});

chrome.action.onClicked.addListener(() => {
  openOptionsPage();
});

/* Menus are rebuilt whenever the worker starts, mirroring the original
 * behaviour (the service worker is restarted often, and storage may have
 * changed while it was asleep). */
createContextMenus();