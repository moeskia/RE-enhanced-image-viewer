/*
 * Enhanced Image Viewer — content script (v6.21 parity).
 *
 * Runs at document_start on every page. Responsibilities:
 *  - the interactive image viewer (image pages, the extension's own pages and
 *    in-page lightboxes): zoom / pan / rotate / flip / pixelate / checkerboard /
 *    keyboard shortcuts / clipboard copy / Escape & background close,
 *  - embedded enhancement for Reddit, X, Instagram, Pinterest, Pixiv, Fandom,
 *    Bilibili and 35 generic image-hosting sites,
 *  - the site-support notifications and the optional review modal.
 *
 * Transform state lives in `image.style.transform`, exactly like the original
 * engine; all actions animate linearly over 100 ms unless smooth actions are off.
 */

'use strict';

(() => {
  if (window.eivHasRun) return;
  window.eivHasRun = true;

  /* ================================================================ */
  /* Settings                                                         */
  /* ================================================================ */

  const DEFAULT_SETTINGS = globalThis.EIV_DEFAULT_SETTINGS;

  const ANIMATION_DURATION_MS = 100;
  const ZOOM_FACTOR = 1.1;
  const WHEEL_ROTATION_DEGREES = 5;
  const FINE_ROTATION_DEGREES = 0.5;
  const KEY_MOVE_STEP = 50;
  const PAN_START_EVENTS = 3;
  const FITTED_TOLERANCE = 5;
  const MIDDLE_PAN_VELOCITY_MS = 500;
  const MIDDLE_PAN_STOP_DISTANCE = 10;
  const EMBEDDED_POLL_INTERVAL = 100;
  const TURBO_TIMEOUT_MS = 1000;
  const REVIEW_MODAL_THRESHOLD = 49;

  const OVERLAY_CLASS = 'eiv-enhanced-container';
  const EMBEDDED_CLASS = 'eiv-embedded-container';
  const ORIGINAL_IMAGE_CLASS = 'eiv-original-image';
  const BLURRED_CLASS = 'eiv-blurred-bg';
  const BLUR_STYLE_ID = 'eiv-blur-style';

  const BLUR_STYLE = `
                <style id="eiv-blur-style">
                .eiv-blurred-bg { position: relative; overflow: hidden; }
                .eiv-blurred-bg::before {
                    content: '';
                    position: absolute;
                    inset: -100px;
                    background: inherit;
                    filter: blur(30px) brightness(0.3);
                }
                </style>`;

  const CHECKERED_IMAGE = 'repeating-conic-gradient(#808080 0 25%, #fff 0 50%)';
  const CHECKER_SIZE = 20;

  const OVERLAY_BACKGROUND = 'rgb(0 0 0 / 85%)';

  const OVERLAY_STYLE =
    '\n        width: 100vw;\n        height: 100vh;\n        position: fixed;\n        top: 0;\n' +
    '        left: 0;\n        overflow: hidden;\n        background: ' + OVERLAY_BACKGROUND + ';\n' +
    '        z-index: 1000000;\n    ';

  const CLOSE_BUTTON_STYLE =
    '\n        width: 30px;\n        height: 30px;\n        border: 0;\n        border-radius: 7px;\n' +
    '        background: hsl(0 0% 30% / 1);\n        color: white;\n        font-size: 20px;\n' +
    '        font-weight: 400;\n        font-family: system-ui, sans-serif;\n        line-height: 1;\n' +
    '        padding: 0 0 3px;\n        display: flex;\n' +
    '        align-items: center;\n        justify-content: center;\n        position: fixed;\n' +
    '        top: 20px;\n        right: 20px;\n        cursor: pointer;\n    ';

  // transition: none overrides site CSS that would animate every transform write during panning.
  // The box resets stop site `img` rules from resizing the image away from the intrinsic size the
  // centering math assumes. Not !important, so the SVG path can still set width/height inline.
  const VIEWER_IMAGE_STYLE =
    'display: block; margin: 0; padding: 0; border: 0; box-sizing: content-box; ' +
    'width: auto; height: auto; min-width: 0; min-height: 0; max-width: none; max-height: none; ' +
    'top: 0; left: 0; transform-origin: 50% 50%; position: absolute; transition: none !important;';
  const EMBEDDED_IMAGE_STYLE = 'margin: 0; max-width: unset; position: absolute; transition: none !important;';
  const EMBEDDED_IMAGE_STYLE_MAX =
    'margin: 0; max-width: unset; max-height: unset; position: absolute; transition: none !important;';

  const EMBEDDED_BOX_100VW =
    'width: 100vw; height: 100vh; position: absolute; color-scheme: light dark; ' +
    'overflow: hidden; background: transparent;';
  const EMBEDDED_BOX_100VW_TOP =
    'width: 100vw; height: 100vh; position: absolute; top: 0; color-scheme: light dark; ' +
    'overflow: hidden; background: transparent;';
  const EMBEDDED_BOX_100 =
    'width: 100%; height: 100%; position: absolute; color-scheme: light dark; ' +
    'overflow: hidden; background: transparent;';

  const IMAGE_PAGE_CONTAINER_STYLE =
    '\n            width: 100vw;\n            height: 100vh;\n            position: relative;\n' +
    '            color-scheme: light dark;\n            overflow: hidden;';

  const i18n = (key, substitutions) => chrome.i18n.getMessage(key, substitutions);
  const isSiteEnabled = (value) => value === 'enabled';

  // Set by a viewer while its image is moving, so the embedded DOM polling doesn't steal frames.
  let embeddedPollingPaused = false;

  /* ================================================================ */
  /* Storage                                                          */
  /* ================================================================ */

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

  function getStored(defaults) {
    return new Promise((resolve) => {
      chrome.storage.sync.get(defaults, (items) => {
        if (chrome.runtime.lastError) {
          console.error('Error getting data from storage', chrome.runtime.lastError.message);
          resolve({ ...defaults });
          return;
        }
        resolve({ ...defaults, ...items });
      });
    });
  }

  function setStored(patch) {
    return new Promise((resolve) => {
      chrome.storage.sync.set(patch, () => {
        if (chrome.runtime.lastError) {
          console.error('Error saving to sync storage', chrome.runtime.lastError.message);
        }
        resolve();
      });
    });
  }

  function sendMessage(message, errorMessage) {
    try {
      chrome.runtime.sendMessage(message, () => {
        if (chrome.runtime.lastError && errorMessage) {
          console.error(errorMessage, chrome.runtime.lastError.message);
        }
      });
    } catch (error) {
      if (errorMessage) console.error(errorMessage, error && error.message ? error.message : error);
    }
  }

  /* ================================================================ */
  /* DOM helpers                                                      */
  /* ================================================================ */

  function createElement(tag, { className, style, text, attrs } = {}) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (style) node.setAttribute('style', style);
    if (attrs) {
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    }
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const queryAll = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const queryOne = (selector, root = document) => root.querySelector(selector);

  function addClass(node, className) {
    if (node) node.classList.add(className);
  }

  function removeClass(node, className) {
    if (node) node.classList.remove(className);
  }

  function clickAll(selector) {
    for (const node of queryAll(selector)) node.click();
  }

  function removeAll(selector) {
    for (const node of queryAll(selector)) node.remove();
  }

  function addClassToAll(selector, className) {
    for (const node of queryAll(selector)) node.classList.add(className);
  }

  /* ================================================================ */
  /* Numbers / transform                                              */
  /* ================================================================ */

  function showNumber(value) {
    const text = String(value);
    return /^-?\d+$/.test(text) ? text + '.0' : text;
  }

  function formatTransform(transform) {
    return (
      'translate(' + showNumber(transform.translateX) + 'px, ' + showNumber(transform.translateY) + 'px)' +
      ' rotate(' + showNumber(transform.rotate) + 'deg)' +
      ' scaleX(' + showNumber(transform.scaleX) + ')' +
      ' scaleY(' + showNumber(transform.scaleY) + ')'
    );
  }

  function createTransform() {
    return { translateX: 0, translateY: 0, rotate: 0, scaleX: 1, scaleY: 1 };
  }

  function parseTransform(element) {
    const source = element.style.getPropertyValue('transform');
    const match = /translate\(([\+\-\d\.e]+)px, ([\+\-\d\.e]+)px\) rotate\(([\+\-\d\.e]+)deg\) scaleX\(([\+\-\d\.e]+)\) scaleY\(([\+\-\d\.e]+)\)/.exec(
      source
    );
    if (!match || match.length < 6) throw new Error('Error parsing transform: ' + source);
    return {
      translateX: parseFloat(match[1]),
      translateY: parseFloat(match[2]),
      rotate: parseFloat(match[3]),
      scaleX: parseFloat(match[4]),
      scaleY: parseFloat(match[5]),
    };
  }

  function applyTransform(element, transform) {
    element.style.transform = formatTransform(transform);
  }

  function isSvgSource(src) {
    return src.endsWith('.svg') || src.includes('.svg?');
  }

  function keysMatch(left, right) {
    return String(left).toUpperCase() === String(right).toUpperCase();
  }

  /* ================================================================ */
  /* Notifications                                                    */
  /* ================================================================ */

  function showNotification(messages, buttons) {
    const container = createElement('div', {
      style:
        '\n        background: #8A0638;\n        color: white;\n        font-family: system-ui, sans-serif;\n' +
        '        font-size: 16px;\n        position: fixed;\n        bottom: 20px;\n        left: 20px;\n' +
        '        padding: 20px;\n        border-radius: 5px;\n        z-index: 1000001;\n' +
        '        direction: ' + i18n('@@bidi_dir') + ';\n    ',
    });

    const close = () => container.remove();

    for (const text of messages) {
      container.appendChild(
        createElement('p', { text, style: '\n            font: inherit;\n            margin: 0 0 20px 0;\n        ' })
      );
    }

    const row = createElement('div', {
      style: '\n        display: flex;\n        flex-direction: row;\n        justify-content: end;\n        gap: 20px;\n    ',
    });

    for (const { buttonText, buttonCallback } of buttons) {
      const button = createElement('button', {
        text: buttonText,
        style:
          '\n            border-radius: 5px;\n            border: 0;\n            padding: 10px 10px;\n' +
          '            background: #510925;\n            color: white;\n' +
          '            font-family: system-ui, sans-serif;\n            font-size: 16px;\n' +
          '            font-weight: 400;\n            line-height: 1;\n            height: unset;\n' +
          '            cursor: pointer;\n        ',
      });
      button.addEventListener('click', () => {
        close();
        if (buttonCallback) buttonCallback();
      });
      row.appendChild(button);
    }

    container.appendChild(row);
    appendToBody(container);
    return close;
  }

  function appendToBody(node) {
    if (document.body) {
      document.body.appendChild(node);
      return;
    }
    document.addEventListener('DOMContentLoaded', () => document.body && document.body.appendChild(node), { once: true });
  }

  const notifiedSites = new Set();

  async function showWorksOnNotification(storageKey, siteMessageKey) {
    if (notifiedSites.has(storageKey)) return;
    notifiedSites.add(storageKey);

    const stored = await getStored({ [storageKey]: false });
    if (stored[storageKey]) return;

    showNotification([i18n('content_worksOn', [i18n(siteMessageKey)])], [
      { buttonText: i18n('content_close'), buttonCallback: () => {} },
      {
        buttonText: i18n('content_worksOn_openSettings'),
        buttonCallback: () => sendMessage({ openOptionsPage: true }, 'Error sending openOptionsPage message to background'),
      },
    ]);

    await setStored({ [storageKey]: true });
  }

  /* ================================================================ */
  /* Review modal                                                     */
  /* ================================================================ */

  // Called on every polling tick; avoid a document-wide selector scan each time.
  const injectedStyleSheets = new Map();

  function injectStyleSheet(fileName) {
    const existing = injectedStyleSheets.get(fileName);
    // Without a head the existing link is still waiting for DOMContentLoaded.
    if (existing && (existing.isConnected || !document.head)) return;
    const url = chrome.runtime.getURL(fileName);
    const link = createElement('link', { attrs: { rel: 'stylesheet', type: 'text/css', href: url } });
    injectedStyleSheets.set(fileName, link);
    if (document.head) document.head.appendChild(link);
    else document.addEventListener('DOMContentLoaded', () => document.head && document.head.appendChild(link), { once: true });
  }

  function buildReviewModal() {
    const background = createElement('div', { className: 'eiv-review-modal-background' });
    const modal = createElement('div', { className: 'eiv-review-modal' });
    const remove = () => background.remove();

    const closeButton = createElement('button', { className: 'eiv-review-modal-close', text: '\u2716' });
    closeButton.addEventListener('click', remove);

    const heading = createElement('div', {
      className: 'eiv-review-modal-heading',
      text: i18n('content_reviewModal_heading'),
    });
    const intro = createElement('div', {
      className: 'eiv-review-modal-paragraph',
      text: i18n('content_reviewModal_intro'),
    });

    const reviewParagraph = createElement('div', { className: 'eiv-review-modal-paragraph' });
    reviewParagraph.append(
      createElement('b', { text: i18n('content_reviewModal_reviewPre') }),
      createElement('b', { text: i18n('content_reviewModal_reviewPost') })
    );

    const feedbackParagraph = createElement('div', { className: 'eiv-review-modal-paragraph' });
    feedbackParagraph.append(
      createElement('b', { text: i18n('content_reviewModal_feedbackPre') }),
      createElement('b', { text: i18n('content_reviewModal_feedbackPost') })
    );

    const buttons = createElement('div', { className: 'eiv-review-modal-buttons' });

    const reviewButton = createElement('button', {
      className: 'eiv-review-modal-button',
      text: i18n('content_reviewModal_reviewButton'),
    });
    reviewButton.addEventListener('click', () => {
      remove();
      window.open(
        'https://chromewebstore.google.com/detail/enhanced-image-viewer/gefiaaeadjbmhjndnhedfccdjjlgjhho/reviews',
        '_blank'
      );
    });

    const feedbackButton = createElement('button', {
      className: 'eiv-review-modal-button',
      text: i18n('content_reviewModal_feedbackButton'),
    });
    feedbackButton.addEventListener('click', () => {
      remove();
      window.open(
        'https://docs.google.com/forms/d/e/1FAIpQLSdlurOzYe664eJB-Kcl4yTya-iT7qSYc63RPoE-Xb-RJJQPgw/viewform?usp=dialog',
        '_blank'
      );
    });

    buttons.append(reviewButton, feedbackButton);
    modal.append(closeButton, heading, intro, reviewParagraph, feedbackParagraph, buttons);
    background.appendChild(modal);
    return background;
  }

  async function maybeShowReviewModal() {
    const stored = await getStored({ imagesEnhanced: 0, reviewModalShown: false });
    // The counter is only read here; once the modal was shown, stop spending sync write quota on it.
    if (stored.reviewModalShown === true) return;
    const imagesEnhanced = (stored.imagesEnhanced | 0) + 1;

    if (imagesEnhanced >= REVIEW_MODAL_THRESHOLD) {
      injectStyleSheet('src/content/show-review-modal.css');
      appendToBody(buildReviewModal());
      await setStored({ imagesEnhanced, reviewModalShown: true });
      return;
    }
    await setStored({ imagesEnhanced });
  }

  /* ================================================================ */
  /* Viewer core                                                      */
  /* ================================================================ */

  function createViewer(container, image, options) {
    const state = {
      container,
      image,
      options,
      intrinsicSize: { width: 0, height: 0 },
      adjustAfterResize: true,
      animationInProgress: null,
      panning: {
        distanceMoved: 0,
        dragged: false,
        lastMousePoint: { x: 0, y: 0 },
        dragNotificationShown: false,
      },
      middleButtonPanning: {
        active: false,
        animationRunning: false,
        lastTimestamp: 0,
        mouseDownPoint: { x: 0, y: 0 },
        mouseMovePoint: { x: 0, y: 0 },
      },
    };

    const listeners = [];
    const on = (target, type, handler, flags) => {
      target.addEventListener(type, handler, flags);
      listeners.push(() => target.removeEventListener(type, handler, flags));
    };

    let destroyed = false;
    let animationFrame = 0;
    let middleFrame = 0;
    let panFrame = 0;
    let panDelta = { x: 0, y: 0 };
    let resizeTimer = 0;
    let savedCssText = '';

    /* ---------------- geometry ---------------- */

    const containerRect = () => container.getBoundingClientRect();
    const imageRect = () => image.getBoundingClientRect();

    function rotatePoint(x, y, degrees) {
      const radians = (degrees * Math.PI) / 180;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      return { x: x * cos - y * sin, y: x * sin + y * cos };
    }

    function rotatedIntrinsicBounds(transform) {
      const radians = (transform.rotate * Math.PI) / 180;
      const cos = Math.abs(Math.cos(radians));
      const sin = Math.abs(Math.sin(radians));
      return {
        width: state.intrinsicSize.width * cos + state.intrinsicSize.height * sin,
        height: state.intrinsicSize.width * sin + state.intrinsicSize.height * cos,
      };
    }

    function pointToImage(clientX, clientY, transform) {
      const box = containerRect();
      const intrinsic = state.intrinsicSize;
      const center = {
        x: intrinsic.width / 2 + transform.translateX,
        y: intrinsic.height / 2 + transform.translateY,
      };
      const local = { x: clientX - box.left - center.x, y: clientY - box.top - center.y };
      const unrotated = rotatePoint(local.x, local.y, -transform.rotate);
      const scaleX = transform.scaleX === 0 ? 1 : transform.scaleX;
      const scaleY = transform.scaleY === 0 ? 1 : transform.scaleY;
      return {
        x: unrotated.x / scaleX + intrinsic.width / 2,
        y: unrotated.y / scaleY + intrinsic.height / 2,
      };
    }

    function anchorTransform(previous, next, clientX, clientY) {
      const intrinsic = state.intrinsicSize;
      const point = pointToImage(clientX, clientY, previous);
      const offset = { x: point.x - intrinsic.width / 2, y: point.y - intrinsic.height / 2 };

      const before = rotatePoint(offset.x * previous.scaleX, offset.y * previous.scaleY, previous.rotate);
      const after = rotatePoint(offset.x * next.scaleX, offset.y * next.scaleY, next.rotate);

      const previousCenter = {
        x: intrinsic.width / 2 + previous.translateX,
        y: intrinsic.height / 2 + previous.translateY,
      };
      return {
        ...next,
        translateX: previousCenter.x + (before.x - after.x) - intrinsic.width / 2,
        translateY: previousCenter.y + (before.y - after.y) - intrinsic.height / 2,
      };
    }

    /* ---------------- rendering / animation ---------------- */

    let checkered = false;

    function paint(transform) {
      applyTransform(image, transform);
      if (checkered) updateCheckerSize(transform);
    }

    // The checkerboard sits on the image itself, so the transform scales it; undo that to keep squares constant on screen.
    function updateCheckerSize(transform) {
      const width = CHECKER_SIZE / (Math.abs(transform.scaleX) || 1);
      const height = CHECKER_SIZE / (Math.abs(transform.scaleY) || 1);
      image.style.backgroundSize = width + 'px ' + height + 'px';
    }

    function interpolate(from, to, progress) {
      const mix = (a, b) => a + (b - a) * progress;
      return {
        translateX: mix(from.translateX, to.translateX),
        translateY: mix(from.translateY, to.translateY),
        rotate: mix(from.rotate, to.rotate),
        scaleX: mix(from.scaleX, to.scaleX),
        scaleY: mix(from.scaleY, to.scaleY),
      };
    }

    // Base for the next action: the pending animation's destination, not the half-painted frame.
    function targetTransform() {
      return state.animationInProgress ? { ...state.animationInProgress.transformAfter } : parseTransform(image);
    }

    function afterTransformSettled() {
      if (!options.keepInsideViewport) return;
      const adjust = state.adjustAfterResize;
      clampToViewport();
      state.adjustAfterResize = adjust;
    }

    function changeTransform(next, anchorEvent) {
      state.adjustAfterResize = false;
      const current = targetTransform();
      const target = anchorEvent
        ? anchorTransform(current, next, anchorEvent.clientX, anchorEvent.clientY)
        : next;

      if (!options.enableSmoothActions) {
        setTransformImmediate(target);
        afterTransformSettled();
        return;
      }

      state.animationInProgress = {
        startTimestamp: performance.now(),
        transformBefore: current,
        transformAfter: target,
      };

      if (animationFrame) return;

      const frame = (timestamp) => {
        if (destroyed) return;
        const animation = state.animationInProgress;
        if (!animation) {
          animationFrame = 0;
          return;
        }
        // rAF timestamps can predate startTimestamp, so clamp the lower bound too.
        const progress = Math.max(0, Math.min((timestamp - animation.startTimestamp) / ANIMATION_DURATION_MS, 1));
        paint(interpolate(animation.transformBefore, animation.transformAfter, progress));
        if (progress === 1) {
          animationFrame = 0;
          state.animationInProgress = null;
          afterTransformSettled();
        } else {
          animationFrame = requestAnimationFrame(frame);
        }
      };
      animationFrame = requestAnimationFrame(frame);
    }

    function setTransformImmediate(next) {
      if (animationFrame) {
        cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      }
      state.animationInProgress = null;
      paint(next);
    }

    /* ---------------- start zoom / fit ---------------- */

    function applyActualSize(transform) {
      return {
        ...transform,
        scaleX: (Math.sign(transform.scaleX) || 1) * 1,
        scaleY: (Math.sign(transform.scaleY) || 1) * 1,
      };
    }

    function applyFill(transform) {
      const rect = imageRect();
      const width = container.offsetWidth;
      const height = container.offsetHeight;
      if (!rect.width || !rect.height || !width || !height) return transform;
      const factor =
        rect.width / rect.height > width / height ? width / rect.width : height / rect.height;
      return { ...transform, scaleX: transform.scaleX * factor, scaleY: transform.scaleY * factor };
    }

    function applyFillIfLarger(transform) {
      const bounds = rotatedIntrinsicBounds(transform);
      const fits = container.offsetWidth > bounds.width && container.offsetHeight > bounds.height;
      return fits ? applyActualSize(transform) : applyFill(transform);
    }

    function applyStartZoom(transform) {
      if (options.startZoom === 'actual') return applyActualSize(transform);
      if (options.startZoom === 'fill') return applyFill(transform);
      return applyFillIfLarger(transform);
    }

    /* ---------------- position / clamp ---------------- */

    function positionFractions(position) {
      const table = {
        topLeft: [0, 0],
        topCenter: [0.5, 0],
        topRight: [1, 0],
        centerLeft: [0, 0.5],
        center: [0.5, 0.5],
        centerRight: [1, 0.5],
        bottomLeft: [0, 1],
        bottomCenter: [0.5, 1],
        bottomRight: [1, 1],
      };
      return table[position] || table.center;
    }

    function clampToViewport() {
      const rect = imageRect();
      const box = containerRect();
      const leftEdge = rect.left - box.left;
      const rightEdge = rect.right - box.left;
      const topEdge = rect.top - box.top;
      const bottomEdge = rect.bottom - box.top;

      const width = rect.width;
      const height = rect.height;
      const viewportWidth = container.offsetWidth;
      const viewportHeight = container.offsetHeight;

      const fitsHorizontally = viewportWidth >= width;
      const fitsVertically = viewportHeight >= height;

      const halfVerticalSlack = Math.max(0, viewportHeight - height) / 2;
      const halfHorizontalSlack = Math.max(0, viewportWidth - width) / 2;

      const [column, row] = positionFractions(options.position);
      const grid = { top: row * 2 * halfVerticalSlack, left: column * 2 * halfHorizontalSlack };

      const topAtZero = height / 2 - state.intrinsicSize.height / 2;
      const bottomAtViewportBottom = viewportHeight - height / 2 - state.intrinsicSize.height / 2;
      const rightAtViewportRight = viewportWidth - width / 2 - state.intrinsicSize.width / 2;
      const leftAtZero = width / 2 - state.intrinsicSize.width / 2;

      const transform = parseTransform(image);

      if (fitsHorizontally) transform.translateX = grid.left + leftAtZero;
      else if (leftEdge > 0) transform.translateX = leftAtZero;
      else if (rightEdge < viewportWidth) transform.translateX = rightAtViewportRight;

      if (fitsVertically) transform.translateY = grid.top + topAtZero;
      else if (topEdge > 0) transform.translateY = topAtZero;
      else if (bottomEdge < viewportHeight) transform.translateY = bottomAtViewportBottom;

      state.adjustAfterResize = true;
      setTransformImmediate(transform);
    }

    /* ---------------- background ---------------- */

    function ensureBlurStyle() {
      if (document.getElementById(BLUR_STYLE_ID) || !document.head) return;
      document.head.insertAdjacentHTML('beforeend', BLUR_STYLE);
    }

    function applyConfiguredBackground() {
      const svg = isSvgSource(image.src);
      if (options.backgroundMode === 'blurredImage' && !svg) {
        container.style.background = 'url(' + image.src + ') center/cover';
        addClass(container, BLURRED_CLASS);
        ensureBlurStyle();
        return;
      }
      container.style.background = svg ? options.backgroundColorSvg : options.backgroundColor;
      removeClass(container, BLURRED_CLASS);
    }

    // Limited to the image area; the container keeps its own background.
    function setCheckered(on) {
      checkered = on;
      image.style.backgroundImage = on ? CHECKERED_IMAGE : '';
      image.style.backgroundSize = '';
      // Before initialize() writes the first transform, paint() will size it instead.
      if (on && image.style.transform) updateCheckerSize(parseTransform(image));
    }

    function toggleCheckeredBackground() {
      setCheckered(!checkered);
    }

    function showCheckeredBackground() {
      setCheckered(true);
    }

    /* ---------------- actions ---------------- */

    function flipHorizontally() {
      const transform = targetTransform();
      setTransformImmediate({ ...transform, scaleX: -transform.scaleX });
    }

    function flipVertically() {
      const transform = targetTransform();
      setTransformImmediate({ ...transform, scaleY: -transform.scaleY });
    }

    function rotateBy(degrees, anchorEvent) {
      const current = targetTransform();
      changeTransform({ ...current, rotate: current.rotate + degrees }, anchorEvent);
    }

    function zoomBy(factor, anchorEvent) {
      const current = targetTransform();
      changeTransform({ ...current, scaleX: current.scaleX * factor, scaleY: current.scaleY * factor }, anchorEvent);
    }

    function translateBy(dx, dy) {
      const current = targetTransform();
      changeTransform({ ...current, translateX: current.translateX + dx, translateY: current.translateY + dy });
    }

    function togglePixelate() {
      const current = image.style.getPropertyValue('image-rendering');
      image.style.setProperty('image-rendering', current === 'pixelated' ? 'auto' : 'pixelated');
    }

    /* ---------------- click toggle ---------------- */

    function isFitted() {
      const rect = imageRect();
      const width = container.offsetWidth;
      const height = container.offsetHeight;
      return (
        (Math.abs(rect.width - width) < FITTED_TOLERANCE && rect.height <= height) ||
        (Math.abs(rect.height - height) < FITTED_TOLERANCE && rect.width <= width)
      );
    }

    function toggleZoom(event) {
      const transform = parseTransform(image);
      const bounds = rotatedIntrinsicBounds(transform);
      const fitsActual = container.offsetWidth > bounds.width && container.offsetHeight > bounds.height;
      const fitted = isFitted();
      const absoluteScale = Math.abs(transform.scaleX);

      if (fitted && fitsActual) {
        setTransformImmediate(applyActualSize(transform));
        clampToViewport();
      } else if (fitted && !fitsActual) {
        changeTransform(applyActualSize(transform), event);
      } else if (!fitsActual) {
        setTransformImmediate(applyFill(transform));
        clampToViewport();
      } else if (absoluteScale === 1) {
        changeTransform(applyFill(transform), event);
      } else {
        setTransformImmediate(applyActualSize(transform));
        clampToViewport();
      }
    }

    /* ---------------- pointer ---------------- */

    // Only while moving: a permanent layer is not re-rasterized after zooming and would look blurry.
    function setMoving(moving) {
      image.style.willChange = moving ? 'transform' : '';
      embeddedPollingPaused = moving;
    }

    // mousemove can fire many times per frame on high-polling-rate mice; apply the summed delta once per frame.
    function flushPan() {
      if (panFrame) cancelAnimationFrame(panFrame);
      panFrame = 0;
      if (destroyed || (!panDelta.x && !panDelta.y)) return;
      const transform = parseTransform(image);
      setTransformImmediate({
        ...transform,
        translateX: transform.translateX - panDelta.x,
        translateY: transform.translateY - panDelta.y,
      });
      panDelta = { x: 0, y: 0 };
      if (options.keepInsideViewport) clampToViewport();
      state.adjustAfterResize = false;
    }

    function endPan() {
      flushPan();
      if (!state.middleButtonPanning.active) setMoving(false);
    }

    function handleMouseDown(event) {
      if (event.button === 0 && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        state.panning = {
          ...state.panning,
          distanceMoved: 0,
          lastMousePoint: { x: event.clientX, y: event.clientY },
        };
        return;
      }

      if (event.button === 1) {
        const active = !state.middleButtonPanning.active;
        state.middleButtonPanning = {
          active,
          animationRunning: false,
          lastTimestamp: 0,
          mouseDownPoint: { x: event.clientX, y: event.clientY },
          mouseMovePoint: { x: event.clientX, y: event.clientY },
        };
        container.style.cursor = active ? 'all-scroll' : '';
        setMoving(active);
        return;
      }

      state.middleButtonPanning = { ...state.middleButtonPanning, active: false };
      container.style.cursor = '';
      setMoving(false);
    }

    function runMiddleButtonPanning(timestamp) {
      const middle = state.middleButtonPanning;
      if (!middle.active) {
        middle.animationRunning = false;
        middleFrame = 0;
        return;
      }

      const dx = Math.trunc(middle.mouseDownPoint.x - middle.mouseMovePoint.x);
      const dy = Math.trunc(middle.mouseDownPoint.y - middle.mouseMovePoint.y);
      if (Math.sqrt(dx * dx + dy * dy) <= MIDDLE_PAN_STOP_DISTANCE) {
        middle.animationRunning = false;
        middleFrame = 0;
        return;
      }

      const elapsed = middle.lastTimestamp === 0 ? 16 : timestamp - middle.lastTimestamp;
      middle.lastTimestamp = timestamp;
      const factor = elapsed / MIDDLE_PAN_VELOCITY_MS;
      const moveX = Math.trunc(middle.mouseMovePoint.x - middle.mouseDownPoint.x) * factor;
      const moveY = Math.trunc(middle.mouseMovePoint.y - middle.mouseDownPoint.y) * factor;

      const transform = parseTransform(image);
      setTransformImmediate({
        ...transform,
        translateX: transform.translateX - moveX,
        translateY: transform.translateY - moveY,
      });
      if (options.keepInsideViewport) clampToViewport();
      middleFrame = requestAnimationFrame(runMiddleButtonPanning);
    }

    function handleMouseMove(event) {
      if (event.buttons === 1 && !event.altKey) {
        state.panning = { ...state.panning, distanceMoved: state.panning.distanceMoved + 1 };
        if (state.panning.distanceMoved >= PAN_START_EVENTS) {
          event.preventDefault();
          event.stopPropagation();
          if (!state.panning.dragged) setMoving(true);
          state.panning = { ...state.panning, dragged: true };
          const last = state.panning.lastMousePoint;
          panDelta.x += last.x - event.clientX;
          panDelta.y += last.y - event.clientY;
          state.panning.lastMousePoint = { x: event.clientX, y: event.clientY };
          if (!panFrame) panFrame = requestAnimationFrame(flushPan);
        }
      }

      const middle = state.middleButtonPanning;
      if (event.buttons === 0 && middle.active) {
        middle.mouseMovePoint = { x: event.clientX, y: event.clientY };
        if (!middle.animationRunning) {
          middle.lastTimestamp = document.timeline ? document.timeline.currentTime : 0;
          middle.animationRunning = true;
          middleFrame = requestAnimationFrame(runMiddleButtonPanning);
        }
      }
    }

    function handleMouseUp(event) {
      if (event.button === 0 && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        if (state.panning.dragged) {
          endPan();
          state.panning = { ...state.panning, dragged: false };
        } else toggleZoom(event);
      }
    }

    function resetDragged() {
      if (state.panning.dragged) endPan();
      state.panning = { ...state.panning, dragged: false };
    }

    function maybeShowAltDragNotification() {
      if (options.controls !== 'default') return;
      if (!state.panning.dragged || state.panning.dragNotificationShown) return;

      getStored({ dragOutsideWindowNotificationDismissed: false }).then((stored) => {
        if (stored.dragOutsideWindowNotificationDismissed || state.panning.dragNotificationShown) return;
        state.panning = { ...state.panning, dragNotificationShown: true };
        showNotification([i18n('content_altDrag')], [
          {
            buttonText: i18n('content_altDrag_dontShowAgain'),
            buttonCallback: () => setStored({ dragOutsideWindowNotificationDismissed: true }),
          },
          { buttonText: i18n('content_close'), buttonCallback: () => {} },
        ]);
      });
    }

    /* ---------------- wheel ---------------- */

    function handleWheel(event) {
      event.preventDefault();

      if (event.shiftKey) {
        const direction = options.invertHorizontalScroll ? -1 : 1;
        const transform = targetTransform();
        changeTransform({ ...transform, translateX: transform.translateX - event.deltaY * direction });
        return;
      }

      if (event.altKey) {
        const direction = options.invertRotateScroll ? -1 : 1;
        rotateBy(Math.sign(event.deltaY) * WHEEL_ROTATION_DEGREES * direction);
        return;
      }

      const ctrlMeansScroll = options.controls === 'default';
      const wantsScroll = ctrlMeansScroll ? !event.ctrlKey : event.ctrlKey;

      if (wantsScroll) {
        const direction = options.invertVerticalScroll ? -1 : 1;
        const transform = targetTransform();
        changeTransform({ ...transform, translateY: transform.translateY - event.deltaY * direction });
        return;
      }

      const direction = options.invertZoomScroll ? -1 : 1;
      zoomBy(Math.pow(ZOOM_FACTOR, -Math.sign(event.deltaY) * direction), event);
    }

    /* ---------------- keyboard ---------------- */

    async function copyImageToClipboard() {
      if (!image.isConnected) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d');
        if (!context) return;
        context.drawImage(image, 0, 0);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!blob) {
          console.error('Got null from canvas.toBlob while copying image');
          return;
        }
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      } catch (error) {
        console.error('Error writing canvas blob to clipboard', error && error.message ? error.message : error);
      }
    }

    function handleKeyDown(event) {
      const key = event.key;
      // composedPath()[0] sees through shadow roots (e.g. Reddit's composer).
      const target = event.composedPath()[0];
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return undefined;
      if (event.metaKey) return undefined;

      if (event.ctrlKey && !event.altKey) {
        const selection = window.getSelection();
        if ((key === 'c' || key === 'C') && !(selection && selection.toString())) return copyImageToClipboard();
        return undefined;
      }

      if (keysMatch(key, options.flipHorizontallyKey)) return flipHorizontally();
      if (keysMatch(key, options.flipVerticallyKey)) return flipVertically();
      if (keysMatch(key, options.rotateClockwiseKey)) return rotateBy(90);
      if (keysMatch(key, options.rotateCounterClockwiseKey)) return rotateBy(-90);
      if (keysMatch(key, options.pixelateKey)) return togglePixelate();
      if (keysMatch(key, options.showCheckeredBackgroundKey)) return toggleCheckeredBackground();
      if (keysMatch(key, options.moveViewUpKey)) return translateBy(0, KEY_MOVE_STEP);
      if (keysMatch(key, options.moveViewDownKey)) return translateBy(0, -KEY_MOVE_STEP);
      if (keysMatch(key, options.moveViewLeftKey)) return translateBy(KEY_MOVE_STEP, 0);
      if (keysMatch(key, options.moveViewRightKey)) return translateBy(-KEY_MOVE_STEP, 0);

      if (key === '+' && event.altKey) {
        return rotateBy(event.ctrlKey ? FINE_ROTATION_DEGREES : FINE_ROTATION_DEGREES * 10);
      }
      if (key === '-' && event.altKey) {
        return rotateBy(event.ctrlKey ? -FINE_ROTATION_DEGREES : -FINE_ROTATION_DEGREES * 10);
      }
      if (key === '+') return zoomBy(ZOOM_FACTOR);
      if (key === '-') return zoomBy(1 / ZOOM_FACTOR);
      return undefined;
    }

    function handleKeyUp(event) {
      if (event.key === 'Alt') {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    /* ---------------- resize ---------------- */

    function handleResize() {
      if (resizeTimer) return;
      resizeTimer = setTimeout(() => {
        resizeTimer = 0;
        if (destroyed || !state.adjustAfterResize) return;
        setTransformImmediate(applyStartZoom(parseTransform(image)));
        clampToViewport();
      }, 0);
    }

    /* ---------------- image loading ---------------- */

    function svgSizeFromSource(source) {
      const rootMatch = /<svg\b[^>]*>/.exec(source);
      if (!rootMatch) return null;
      const root = rootMatch[0];

      const parseLength = (match) => {
        if (!match) return null;
        if (match[1].trim().endsWith('%')) return null;
        const value = parseFloat(match[1]);
        return Number.isFinite(value) ? value : null;
      };

      const width = parseLength(/(?:^|\s)width\s*=\s*['"]([^'"]+)['"]/.exec(root));
      const height = parseLength(/(?:^|\s)height\s*=\s*['"]([^'"]+)['"]/.exec(root));

      const viewBoxMatch = /viewBox\s*=\s*['"]([^'"]+)['"]/.exec(root);
      let viewBox = null;
      if (viewBoxMatch) {
        const parts = viewBoxMatch[1].split(' ').filter((part) => part !== '').map(parseFloat);
        if (parts.length === 4 && parts.every((value) => Number.isFinite(value))) {
          viewBox = { width: parts[2], height: parts[3] };
        }
      }

      if (width !== null && height !== null) return { width, height };
      if (width !== null && height === null && viewBox) return { width, height: (width * viewBox.height) / viewBox.width };
      if (width === null && height !== null && viewBox) return { width: (height * viewBox.width) / viewBox.height, height };
      if (viewBox) return { ...viewBox };
      return null;
    }

    async function resolveSvgIntrinsicSize(src) {
      try {
        const response = await fetch(src);
        if (response.status !== 200) {
          console.error('Got non-200 status when fetching SVG source | Url: ' + src + ' | Status: ' + response.status);
          return null;
        }
        return svgSizeFromSource(await response.text());
      } catch (error) {
        console.error('Error resolving SVG intrinsic size from source | ' + (error && error.message ? error.message : error));
        return null;
      }
    }

    function waitForImage() {
      return new Promise((resolve) => {
        if (image.complete || image.naturalWidth !== 0) {
          resolve();
          return;
        }
        const detach = () => {
          image.removeEventListener('load', done);
          image.removeEventListener('error', done);
        };
        const done = () => {
          detach();
          resolve();
        };
        image.addEventListener('load', done);
        image.addEventListener('error', done);
        listeners.push(detach);
      });
    }

    function updateDocumentTitle() {
      let extensionOrigin;
      try {
        extensionOrigin = chrome.runtime.getURL('');
      } catch (error) {
        return;
      }
      if (!window.location.href.startsWith(extensionOrigin)) return;

      const head = document.querySelector('head');
      if (!head) return;

      let hostname = '';
      try {
        hostname = new URL(image.src, document.baseURI).hostname;
      } catch (error) {
        hostname = '';
      }
      head.insertAdjacentHTML(
        'beforeend',
        '<title>' +
          hostname +
          ' (' +
          state.intrinsicSize.width +
          '\xD7' +
          state.intrinsicSize.height +
          ')</title>'
      );
    }

    function observeImageMutations() {
      const observer = new MutationObserver((records) => {
        // One cssText read per batch, not per record.
        let styleChanged = false;
        for (const record of records) {
          const name = record.attributeName;
          if (name === 'style') styleChanged = true;
          else if (name === 'width') image.removeAttribute('width');
          else if (name === 'height') image.removeAttribute('height');
        }
        if (styleChanged) {
          const cssText = image.style.cssText;
          if (cssText.includes('position: absolute')) savedCssText = cssText;
          else if (savedCssText) image.style.cssText = savedCssText;
        }
      });
      observer.observe(image, { attributeOldValue: false, attributeFilter: ['style', 'width', 'height'] });
      listeners.push(() => observer.disconnect());
    }

    function registerEvents() {
      on(container, 'wheel', handleWheel, { capture: true, passive: false });
      on(container, 'mousedown', handleMouseDown, { capture: true, passive: false });
      on(container, 'mousemove', handleMouseMove, { capture: true, passive: false });
      on(container, 'mouseup', handleMouseUp, { capture: true, passive: false });
      on(container, 'click', (event) => {
        if (event.altKey) return;
        event.preventDefault();
        event.stopPropagation();
      });
      on(document.body, 'mouseenter', resetDragged);
      on(document.body, 'mouseleave', maybeShowAltDragNotification);
      on(document.body, 'keydown', handleKeyDown);
      on(document.body, 'keyup', handleKeyUp);
      on(window, 'resize', handleResize);
    }

    async function initialize() {
      await waitForImage();
      if (destroyed) return;

      state.intrinsicSize = { width: image.naturalWidth, height: image.naturalHeight };

      if (isSvgSource(image.src)) {
        const resolved = await resolveSvgIntrinsicSize(image.src);
        if (resolved) {
          state.intrinsicSize = resolved;
          if (resolved.width !== image.naturalWidth || resolved.height !== image.naturalHeight) {
            image.style.width = resolved.width + 'px';
            image.style.height = resolved.height + 'px';
          }
        }
        if (destroyed) return;
      }

      observeImageMutations();
      updateDocumentTitle();

      const identity = createTransform();
      setTransformImmediate(identity);
      setTransformImmediate(applyStartZoom(identity));
      clampToViewport();

      registerEvents();

      maybeShowReviewModal();
    }

    initialize();

    return {
      destroy() {
        destroyed = true;
        for (const detach of listeners) detach();
        listeners.length = 0;
        if (animationFrame) cancelAnimationFrame(animationFrame);
        if (middleFrame) cancelAnimationFrame(middleFrame);
        if (panFrame) cancelAnimationFrame(panFrame);
        embeddedPollingPaused = false;
        if (resizeTimer) clearTimeout(resizeTimer);
      },
      applyConfiguredBackground,
      showCheckeredBackground,
    };
  }

  /* ================================================================ */
  /* Transparency detection                                           */
  /* ================================================================ */

  const ALPHA_SAMPLE_SIZE = 512;

  // 'high' resize quality averages pixels, so transparent areas survive the downscale.
  function alphaSampleSize(width, height) {
    const scale = Math.min(1, ALPHA_SAMPLE_SIZE / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  }

  async function hasTransparentPixels(image) {
    const size = alphaSampleSize(image.naturalWidth, image.naturalHeight);
    try {
      const bitmap = await createImageBitmap(image, {
        resizeWidth: size.width,
        resizeHeight: size.height,
        resizeQuality: 'high',
      });
      const context = new OffscreenCanvas(size.width, size.height).getContext('2d');
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const data = context.getImageData(0, 0, size.width, size.height).data;
      // Below 250 rather than 255 so resampling rounding on opaque images doesn't count.
      for (let index = 3; index < data.length; index += 4) if (data[index] < 250) return true;
      return false;
    } catch (error) {
      if (!error || error.name !== 'SecurityError') {
        console.error('Error checking image transparency', error && error.message ? error.message : error);
        return false;
      }
    }

    // Cross-origin pixels can't be read here; the service worker fetches them with host permissions.
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ checkImageTransparency: { src: image.src, ...size } }, (response) => {
        if (chrome.runtime.lastError) {
          console.error('Error sending checkImageTransparency message to background', chrome.runtime.lastError.message);
          resolve(false);
          return;
        }
        resolve(Boolean(response && response.transparent));
      });
    });
  }

  // SVGs keep their own background setting; JPEGs can't carry alpha.
  function showCheckeredIfTransparent(viewer, image) {
    const src = image.src;
    if (isSvgSource(src) || src.startsWith('data:image/svg') || /\.jpe?g([?#]|$)/i.test(src)) return;
    image
      .decode()
      .then(() => hasTransparentPixels(image), () => false)
      .then((transparent) => {
        if (transparent) viewer.showCheckeredBackground();
      });
  }

  /* ================================================================ */
  /* Overlay factory (full-screen viewer)                             */
  /* ================================================================ */

  const overlayClosers = [];

  function closeAllOverlays() {
    while (overlayClosers.length) {
      const close = overlayClosers.pop();
      try {
        close();
      } catch (error) {
        /* the overlay may already be gone */
      }
    }
    removeAll('.' + OVERLAY_CLASS);
  }

  function openOverlay(source, settings) {
    const src = typeof source === 'string' ? source : source.src;

    closeAllOverlays();
    const rootStyle = document.documentElement.style;
    // Longhands: the `overflow` shorthand reads as '' when only overflow-y is set inline.
    const previousOverflow = ['overflow-x', 'overflow-y'].map((name) => [
      name,
      rootStyle.getPropertyValue(name),
      rootStyle.getPropertyPriority(name),
    ]);
    rootStyle.setProperty('overflow', 'hidden');
    if (source && source.classList) source.classList.add(ORIGINAL_IMAGE_CLASS);

    const overlay = createElement('div', { className: OVERLAY_CLASS, style: OVERLAY_STYLE });
    // Sites may set CSS `zoom` on html/body (e.g. 1.1 on wide screens); undo it so the overlay matches the viewport.
    const pageZoom = [document.documentElement, document.body]
      .reduce((product, element) => product * (parseFloat(getComputedStyle(element).zoom) || 1), 1);
    if (pageZoom !== 1) overlay.style.zoom = String(1 / pageZoom);
    const image = createElement('img', { style: VIEWER_IMAGE_STYLE });
    image.src = src;

    const closeButton = createElement('button', { text: '×', style: CLOSE_BUTTON_STYLE });

    let closeKeyHandler = null;
    let viewer = null;

    const close = () => {
      for (const [name, value, priority] of previousOverflow) {
        if (value) rootStyle.setProperty(name, value, priority);
        else rootStyle.removeProperty(name);
      }
      overlay.remove();
      if (closeKeyHandler) {
        window.removeEventListener('keydown', closeKeyHandler, { capture: true });
        closeKeyHandler = null;
      }
      if (viewer) viewer.destroy();
      const index = overlayClosers.indexOf(close);
      if (index >= 0) overlayClosers.splice(index, 1);
    };

    // These capture listeners are registered before createViewer, so they run first. A press is a click
    // only if the viewer wouldn't have started panning (same PAN_START_EVENTS rule); then the viewer's
    // mouseup is suppressed so the click closes the overlay instead of toggling zoom.
    let pressMoves = -1;
    let backgroundClick = false;
    overlay.addEventListener('mousedown', (event) => {
      pressMoves = event.button === 0 && !event.altKey && event.target === overlay ? 0 : -1;
    }, { capture: true });
    overlay.addEventListener('mousemove', (event) => {
      if (pressMoves >= 0 && event.buttons === 1) pressMoves += 1;
    }, { capture: true });
    overlay.addEventListener('mouseup', (event) => {
      backgroundClick = pressMoves >= 0 && pressMoves < PAN_START_EVENTS && event.target === overlay;
      pressMoves = -1;
      if (backgroundClick) event.stopImmediatePropagation();
    }, { capture: true });
    overlay.addEventListener('click', (event) => {
      if (backgroundClick && event.target === overlay) close();
      backgroundClick = false;
    });

    closeKeyHandler = (event) => {
      if (keysMatch(event.key, settings.closeImageOverlayKey)) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', closeKeyHandler, { capture: true, passive: false });

    closeButton.addEventListener('click', close);

    overlay.append(image, closeButton);
    document.body.appendChild(overlay);

    closeButton.focus();
    closeButton.blur();

    viewer = createViewer(overlay, image, settings);
    showCheckeredIfTransparent(viewer, image);
    overlayClosers.push(close);
    return close;
  }

  /* ================================================================ */
  /* Image page / extension pages                                     */
  /* ================================================================ */

  async function enhanceImagePage(settings) {
    if (!document.body) {
      await new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    }

    let image = queryOne('img');
    for (let attempt = 0; !image && attempt < 40; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      image = queryOne('img');
    }
    if (!image) {
      console.error('Error enhancing image on an image page', 'Expected an img element, but found none');
      return;
    }

    document.body.style.cssText += 'margin: 0; background: transparent';
    image.style.cssText +=
      'margin: 0; background: transparent; position: absolute; display: block; transition: none !important;';
    image.removeAttribute('width');
    image.removeAttribute('height');

    const container = createElement('div', { style: IMAGE_PAGE_CONTAINER_STYLE });
    container.appendChild(image);
    document.body.appendChild(container);

    const viewer = createViewer(container, image, settings);
    viewer.applyConfiguredBackground();
    showCheckeredIfTransparent(viewer, image);
  }

  function enhanceViewerPage(settings) {
    const image = document.getElementById('eiv-image');
    if (!image) return;
    const url = new URL(window.location.href);
    const imageUrl = url.searchParams.get('image-url');
    if (imageUrl) image.src = imageUrl;
    enhanceImagePage(settings);
  }

  function enhanceTutorialPage(settings) {
    if (!document.getElementById('eiv-image-tutorial')) return;
    enhanceImagePage(settings);
  }

  /* ================================================================ */
  /* Generic image-hosting sites (35 rows, source order)              */
  /* ================================================================ */

  function enhanceFirst(selector, settings, prepare) {
    const image = queryOne(selector);
    if (!image) return false;
    if (prepare && prepare(image) === false) return false;
    openOverlay(image, settings);
    return true;
  }

  const IMAGE_HOSTING_ROWS = [
    {
      match: (url) => url.startsWith('https://www.imagebam.com/view/') || url.startsWith('https://www.imagebam.com/image/'),
      run: (settings) => {
        clickAll('#continue a');
        clickAll('a[title="Continue to Imagebam.com..."]');
        enhanceFirst('.main-image:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) => url.startsWith('https://imagetwist.com/'),
      run: (settings) => {
        clickAll('.cnt');
        enhanceFirst('a:not(.items) img.pic:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) => url.startsWith('https://imx.to/'),
      run: (settings) => {
        clickAll('#continuetoimage input');
        clickAll('#continuebutton');
        enhanceFirst('#container a img.centred:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) => url.startsWith('https://vipr.im/'),
      run: (settings) => {
        clickAll('.cnt');
        enhanceFirst('#body a img.pic.img:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) => url.startsWith('https://photosex.biz/v.php'),
      run: (settings) => enhanceFirst('#img:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://pixhost.to/show/'),
      run: (settings) => {
        clickAll('#js a');
        enhanceFirst('#image:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) => url.startsWith('https://pimpandhost.com/image/'),
      run: (settings) => {
        removeAll('#scroll-image-limited-placeholder');
        for (const node of queryAll('.row.collapsing-content')) node.style = 'display: unset;';
        const wrapper = queryOne('.main-image-wrapper');
        const src = wrapper && wrapper.getAttribute('data-src');
        enhanceFirst('#overflow-wrapper img:not(.eiv-original-image)', settings, (image) => {
          if (src) image.src = src;
        });
      },
    },
    {
      match: (url) => url.startsWith('https://imgbox.com/'),
      run: (settings) => {
        clickAll('#full-page-redirect a');
        enhanceFirst('#img:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) => url.startsWith('https://fastpic.org/view/'),
      run: (settings) => enhanceFirst('#imglink img:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://picstate.com/view/'),
      run: (settings) => enhanceFirst('#image_container img:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://www.imagevenue.com/'),
      run: (settings) => enhanceFirst('#main-image:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://imgcredit.xyz/image/') || url.startsWith('https://radikal.host/i/'),
      run: (settings) => enhanceFirst('#image-viewer-container img:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://www.turboimagehost.com/p/'),
      run: (settings) => enhanceFirst('#imageid:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://postimg.cc/'),
      run: (settings) =>
        enhanceFirst('img.img-fluid:not(.eiv-original-image)', settings, (image) => {
          const download = queryOne('#download');
          if (download) image.src = download.href;
        }),
    },
    {
      match: (url) => url.startsWith('https://depic.me/'),
      run: (settings) => enhanceFirst('#pic:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://fappic.com/') || url.startsWith('https://www.fappic.com/'),
      run: (settings) => {
        removeAll('#ifrm');
        enhanceFirst('.pic:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) =>
        /^https:\/\/jpg\d+\.(su|cr)\/img\//.test(url) ||
        url.startsWith('https://imagewnine.net/image/') ||
        url.startsWith('https://ibb.co/'),
      run: (settings) => enhanceFirst('#image-viewer-container img:not(.eiv-original-image)', settings, (image) => !image.src.includes('assets/loading.svg')),
    },
    {
      match: (url) => url.startsWith('https://truepic.org/'),
      run: (settings) => enhanceFirst('.show_image a img:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://imgbaron.com/'),
      run: (settings) => {
        for (const input of queryAll('input[type="submit"][name="next"]')) {
          input.click();
          input.setAttribute('disabled', '');
        }
        enhanceFirst('.main-content-image img:not(.eiv-original-image)', settings, (image) => {
          image.style = '';
          const previous = image.previousElementSibling;
          if (previous && previous.tagName === 'SPAN') previous.remove();
        });
      },
    },
    {
      match: (url) => url.startsWith('https://www.imagepond.net/image/'),
      run: (settings) => enhanceFirst('img.media:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://servimg.com/view/'),
      run: (settings) => enhanceFirst('img.img-responsive:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://picshick.com/') || url.startsWith('https://picturelol.com/'),
      run: (settings) => {
        removeAll('#rang2');
        enhanceFirst('img.pic.img:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) =>
        [
          'https://tezzpic.com/',
          'https://picyield.com/',
          'https://meetimgz.com/',
          'https://pictwn.com/',
          'https://outletpic.com/',
          'https://dewimg.com/',
        ].some((prefix) => url.startsWith(prefix)),
      run: (settings) => {
        for (const input of queryAll('input[type="submit"][value="Continue to Image..."]')) {
          const style = getComputedStyle(input);
          if (style.getPropertyValue('visibility') !== 'hidden' && style.getPropertyValue('display') !== 'none') {
            input.click();
          }
        }
        enhanceFirst('.picview:not(.eiv-original-image)', settings, (image) => {
          image.removeAttribute('width');
          image.removeAttribute('height');
        });
      },
    },
    {
      match: (url) => url.startsWith('https://imgtaxi.com/'),
      run: (settings) => {
        clickAll('a.overlay_ad_link');
        enhanceFirst('div.showcase img.centred:not(.eiv-original-image)', settings);
        enhanceFirst('div.showcase img.centred_resized:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) => url.startsWith('https://cyberdrop.me/f/'),
      run: (settings) => enhanceFirst('#imageContainer img:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => /^https:\/\/bunkr\..+\/f\//.test(url),
      run: (settings) => enhanceFirst('img.w-full.h-full:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://fastpic.top/'),
      run: (settings) => {
        for (const input of queryAll('input[type="submit"]')) {
          input.click();
          input.setAttribute('disabled', '');
        }
        enhanceFirst('img.boomer:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) => url.startsWith('https://imageshimage.com/'),
      run: (settings) => {
        removeAll('#rang2');
        enhanceFirst('a img.pic:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) => url.startsWith('https://imgadult.com/'),
      run: (settings) => {
        clickAll('a.overlay_ad_link');
        enhanceFirst('div.showcase img.centred:not(.eiv-original-image)', settings);
        enhanceFirst('div.showcase img.centred_resized:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) => url.startsWith('https://pixfap.com/image/'),
      run: (settings) => enhanceFirst('#image-viewer img:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://imgporn.to/'),
      run: (settings) => {
        removeAll('#overlay');
        clickAll('.download-timer a');
        enhanceFirst('.image-preview:not(.eiv-original-image)', settings);
      },
    },
    {
      match: (url) => url.startsWith('https://www.boobieblog.com/'),
      run: (settings) => enhanceFirst('body > img:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://up2img.com/'),
      run: (settings) => enhanceFirst('body > center > a > img:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://imgtraffic.com/'),
      run: (settings) => enhanceFirst('body center table a > img:not(.eiv-original-image)', settings),
    },
    {
      match: (url) => url.startsWith('https://pics4you.org/'),
      run: (settings) => {
        for (const input of queryAll('input[type="submit"]:not(.eiv-continue-button)')) {
          input.click();
          input.classList.add('eiv-continue-button');
        }
        enhanceFirst('.main-content-image img:not(.eiv-original-image)', settings);
      },
    },
  ];

  const NSFW_IMAGE_SITES = [
    {
      match: (url) => url.startsWith('https://danbooru.donmai.us/posts/'),
      setting: 'danbooruEmbeddedEnhance',
      messageKey: 'content_worksOn_danbooru',
      notificationKey: 'danbooruNotificationDismissed',
      selector: '#image:not(.eiv-original-image)',
      prepare: (image) => {
        const section = image.closest('section[data-file-url]');
        const src = section && section.getAttribute('data-file-url');
        if (src) image.src = src;
      },
    },
    {
      match: (url) => url.startsWith('https://gelbooru.com/'),
      setting: 'gelbooruEmbeddedEnhance',
      messageKey: 'content_worksOn_gelbooru',
      notificationKey: 'gelbooruNotificationDismissed',
      selector: '#image:not(.eiv-original-image)',
      prepare: (image) => {
        let source = image.src.replace('sample_', '');
        source = source.replace(/\/\/samples\//g, '/images/');
        const section = image.closest('section[data-file-ext]');
        const extension = section && section.getAttribute('data-file-ext');
        if (!extension) {
          image.src = source;
          return;
        }
        const dot = source.lastIndexOf('.');
        image.src = dot >= 0 ? source.slice(0, dot) + extension : source + extension;
      },
    },
    {
      match: (url) => url.startsWith('https://rule34.xxx/'),
      setting: 'rule34EmbeddedEnhance',
      messageKey: 'content_worksOn_rule34',
      notificationKey: 'rule34NotificationDismissed',
      selector: '#image:not(.eiv-original-image)',
    },
    {
      match: (url) => url.startsWith('https://rule34hentai.net/post/view/'),
      setting: 'rule34HentaiEmbeddedEnhance',
      messageKey: 'content_worksOn_rule34Hentai',
      notificationKey: 'rule34HentaiNotificationDismissed',
      selector: '#main_image:not(.eiv-original-image)',
    },
    {
      match: (url) => /^https:\/\/fapello\.com\/.+\/.+\//.test(url),
      setting: 'fapelloEmbeddedEnhance',
      messageKey: 'content_worksOn_fapello',
      notificationKey: 'fapelloNotificationDismissed',
      selector: 'a.uk-align-center > img:not(.eiv-original-image)',
    },
    {
      match: (url) => url.startsWith('https://www.imagefap.com/'),
      setting: 'imageFapEmbeddedEnhance',
      messageKey: 'content_worksOn_imageFap',
      notificationKey: 'imageFapNotificationDismissed',
      selector: '#slideshow img:not(.eiv-original-image)',
      extra: () => {
        for (const thumb of queryAll('.gal_thumb._lazy:not(.eiv-original-image)')) {
          thumb.classList.add(ORIGINAL_IMAGE_CLASS);
          thumb.style = 'width: 150px; max-width: unset;';
        }
        for (const lazy of queryAll('._lazy:not(.eiv-original-image)')) {
          lazy.classList.add(ORIGINAL_IMAGE_CLASS);
          const width = parseFloat(lazy.getAttribute('width'));
          const height = parseFloat(lazy.getAttribute('height'));
          if (Number.isFinite(width)) lazy.setAttribute('width', String(width * 2));
          if (Number.isFinite(height)) lazy.setAttribute('height', String(height * 2));
        }
      },
    },
  ];

  function runImageHostingEnhance(settings) {
    const url = window.location.href;

    for (const row of IMAGE_HOSTING_ROWS) {
      if (!row.match(url)) continue;
      if (!isSiteEnabled(settings.imageHostingEmbeddedEnhance)) return;
      showWorksOnNotification('imageHostingNotificationDismissed', 'content_worksOn_imageHostingSites');
      row.run(settings);
      return;
    }

    for (const site of NSFW_IMAGE_SITES) {
      if (!site.match(url)) continue;
      if (!isSiteEnabled(settings[site.setting])) return;
      showWorksOnNotification(site.notificationKey, site.messageKey);
      if (!settings.nsfwSitesShown) {
        settings.nsfwSitesShown = true;
        setStored({ nsfwSitesShown: true });
      }
      const image = queryOne(site.selector);
      if (!image) return;
      if (site.prepare) site.prepare(image);
      if (site.extra) site.extra();
      openOverlay(image, settings);
      return;
    }
  }

  /* ================================================================ */
  /* Embedded viewer registry                                         */
  /* ================================================================ */

  const embeddedViewers = [];

  function mountEmbeddedViewer(box, image, settings) {
    embeddedViewers.push({ box, viewer: createViewer(box, image, settings) });
  }

  // Sites remove our containers themselves (SPA navigation, closing lightboxes); release their global listeners.
  function destroyDetachedViewers() {
    for (let index = embeddedViewers.length - 1; index >= 0; index -= 1) {
      if (embeddedViewers[index].box.isConnected) continue;
      embeddedViewers[index].viewer.destroy();
      embeddedViewers.splice(index, 1);
    }
  }

  /* ================================================================ */
  /* Reddit                                                           */
  /* ================================================================ */

  const REDDIT_LIGHTBOX_CLASS = 'eiv-reddit-lightbox';
  let redditKeyHandler = null;

  function fixRedditSource(src) {
    if (!src.startsWith('https://')) return src;
    const rest = src.slice(8);
    const slash = rest.indexOf('/');
    if (slash < 0) return src;
    const host = rest.slice(0, slash);
    const after = rest.slice(slash);
    if (host === 'preview.redd.it' || host.endsWith('.preview.redd.it')) return 'https://i.redd.it' + after;
    return src;
  }

  function enhanceRedditBanner(selector, property) {
    const banner = queryOne(selector);
    if (!banner) return;
    banner.classList.add(ORIGINAL_IMAGE_CLASS);
    const raw = banner.style.getPropertyValue(property);
    if (!raw) return;
    const value = raw.slice(5, raw.length - 2);
    const image = createElement('img', { className: 'eiv-reddit-banner' });
    image.src = value;
    banner.insertAdjacentElement('afterend', image);
  }

  function runRedditEnhance(settings) {
    const url = window.location.href;
    if (!isSiteEnabled(settings.redditEmbeddedEnhance)) return;

    showWorksOnNotification('redditNotificationDismissed', 'content_worksOn_reddit');
    injectStyleSheet('src/content/run-embedded-enhance-reddit.css');

    const isMediaPage = url.startsWith('https://www.reddit.com/media') || url.startsWith('https://sh.reddit.com/media');
    if (isMediaPage) {
      addClassToAll('reddit-header-large', 'eiv-hidden-with-hover');
      addClassToAll('post-bottom-bar', 'eiv-hidden-with-hover');
      addClassToAll('div.border-t-sm.border-b-0.border-l-0.border-r-0', 'eiv-hidden-with-hover');
      addClassToAll("faceplate-tracker[action='view'][noun='image'] img:not(.eiv-original-image)", 'eiv-removed');

      const tracker = queryOne("faceplate-tracker[action='view'][noun='image']");
      const source = tracker && tracker.querySelector('img');
      if (source && !tracker.querySelector('.' + EMBEDDED_CLASS)) {
        const image = createElement('img', { className: ORIGINAL_IMAGE_CLASS, style: EMBEDDED_IMAGE_STYLE });
        image.src = source.src;
        const box = createElement('div', { className: EMBEDDED_CLASS, style: EMBEDDED_BOX_100VW_TOP });
        box.appendChild(image);
        source.replaceWith(box);
        mountEmbeddedViewer(box, image, settings);
      }
    }

    const lightbox = document.getElementById('shreddit-media-lightbox');
    if (lightbox) {
      addClassToAll('#shreddit-media-lightbox zoomable-img > img:not(.eiv-original-image)', 'eiv-removed');
      addClassToAll('#shreddit-media-lightbox .media-lightbox-img > img:nth-child(2)', 'eiv-removed');
      addClassToAll('#shreddit-media-lightbox li figure > img:not(.eiv-original-image)', 'eiv-removed');

      if (!redditKeyHandler) {
        redditKeyHandler = (event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          const carousel = lightbox.querySelector('gallery-carousel');
          if (!carousel) return;
          const control = carousel.querySelector(
            event.key === 'ArrowLeft' ? "[aria-label='Previous page']" : "[aria-label='Next page']"
          );
          if (control) control.click();
        };
        document.addEventListener('keydown', redditKeyHandler, { capture: true, passive: false });
      }

      for (const source of queryAll('li figure > img', lightbox).concat(queryAll('zoomable-img > img', lightbox))) {
        if (source.classList.contains(ORIGINAL_IMAGE_CLASS)) continue;
        if (source.nextElementSibling && source.nextElementSibling.classList.contains(EMBEDDED_CLASS)) continue;
        const lazy = source.getAttribute('data-lazy-src') || '';
        const realSource = source.src === '' ? lazy : source.src;
        const image = createElement('img', { className: ORIGINAL_IMAGE_CLASS, style: EMBEDDED_IMAGE_STYLE });
        image.src = fixRedditSource(realSource);
        const box = createElement('div', { className: EMBEDDED_CLASS + ' ' + REDDIT_LIGHTBOX_CLASS, style: EMBEDDED_BOX_100VW });
        box.appendChild(image);
        source.insertAdjacentElement('afterend', box);
        mountEmbeddedViewer(box, image, settings);
      }
    } else {
      // Only lightbox leftovers: the /media page viewer and its hidden originals must survive.
      removeAll('.' + REDDIT_LIGHTBOX_CLASS);
      if (!isMediaPage) {
        for (const node of queryAll('.eiv-removed')) node.classList.remove('eiv-removed');
      }
      if (redditKeyHandler) {
        document.removeEventListener('keydown', redditKeyHandler, { capture: true });
        redditKeyHandler = null;
      }
    }

    enhanceRedditBanner('.community-banner:not(.eiv-original-image)', '--original-banner');
    enhanceRedditBanner('faceplate-tracker .bg-cover:not(.eiv-original-image)', 'background-image');
  }

  /* ================================================================ */
  /* Instagram                                                        */
  /* ================================================================ */

  let instagramProfileChecked = false;
  const instagramProfileCache = new Map();

  async function enhanceInstagramProfilePicture() {
    if (instagramProfileChecked) return;

    const usernameNode = queryOne('header > div > section > div > div > div > a > h2 > span');
    const avatar = queryOne('header > div > section > div > span > div > div > * > img');
    if (!usernameNode || !avatar) return;
    if (!avatar.src.includes('stp=')) return;

    instagramProfileChecked = true;
    const username = usernameNode.textContent.trim();
    if (!username) return;

    const cached = instagramProfileCache.get(username);
    if (cached) {
      if (cached.url) avatar.src = cached.url;
      return;
    }
    instagramProfileCache.set(username, {});

    try {
      const headers = { 'x-ig-app-id': '936619743392459' };
      const profileResponse = await fetch(
        'https://i.instagram.com/api/v1/users/web_profile_info/?username=' + username,
        { headers, credentials: 'include' }
      );
      const profile = JSON.parse(await profileResponse.text());
      const userId = profile && profile.data && profile.data.user && profile.data.user.id;
      if (!userId) return;

      const infoResponse = await fetch('https://www.instagram.com/api/v1/users/' + userId + '/info/', {
        headers,
        credentials: 'include',
      });
      const info = JSON.parse(await infoResponse.text());
      const url = info && info.user && info.user.hd_profile_pic_url_info && info.user.hd_profile_pic_url_info.url;
      if (!url) return;
      instagramProfileCache.set(username, { url });
      avatar.src = url;
    } catch (error) {
      instagramProfileChecked = false;
      console.error('Error setting full-size Instagram profile picture', error && error.message ? error.message : error);
    }
  }

  function runInstagramEnhance(settings) {
    if (!isSiteEnabled(settings.instagramEmbeddedEnhance)) return;

    showWorksOnNotification('instagramNotificationDismissed', 'content_worksOn_instagram');

    enhanceInstagramProfilePicture();

    const primary = queryAll('img[alt][crossorigin][srcset]:not(.eiv-full-size-loaded)');
    const thumbnails = new Set(queryAll('a img[alt][crossorigin][srcset]:not(.eiv-thumbnail)'));
    for (const node of primary) node.classList.add('eiv-full-size-loaded');
    for (const node of thumbnails) node.classList.add('eiv-thumbnail');

    for (const source of primary) {
      if (thumbnails.has(source)) continue;
      const clone = source.cloneNode(false);
      clone.srcset = '';
      source.replaceWith(clone);
    }

    for (const node of queryAll('img[alt][crossorigin]')) {
      node.classList.add('eiv-right-click-unblocked');
      const parent = node.parentElement;
      const sibling = parent && parent.nextElementSibling;
      if (sibling && sibling.hasChildNodes()) sibling.remove();
    }
  }

  /* ================================================================ */
  /* Pinterest                                                        */
  /* ================================================================ */

  function probeImage(url) {
    return fetch(url).then((response) => response.status === 200);
  }

  function runPinterestEnhance(settings) {
    if (!isSiteEnabled(settings.pinterestEmbeddedEnhance)) return;

    showWorksOnNotification('pinterestNotificationDismissed', 'content_worksOn_pinterest');

    const avatar = queryOne("[data-test-id='gestalt-avatar-svg'] img:not(.eiv-full-size-loaded)");
    if (avatar) {
      avatar.classList.add('eiv-full-size-loaded');
      avatar.src = avatar.src.replace(/\d+x\d+_RS/, '/originals/');
      avatar.srcset = '';
    }

    const targets = [].concat(
      queryAll("[elementtiming='closeup-image-main-MainPinImage']:not(.eiv-full-size-loaded)"),
      queryAll("[elementtiming='StoryPinImageBlock-MainPinImage']:not(.eiv-full-size-loaded)"),
      queryAll("[data-test-id='media-viewer-full'] img:not(.eiv-full-size-loaded)"),
      queryAll("[data-test-id='business-profile-header-cover-container'] img:not(.eiv-full-size-loaded)")
    );

    for (const image of targets) {
      image.classList.add('eiv-full-size-loaded');
      const originals = image.src.replace(/\d+x/, '/originals/');
      const fallback = image.src.replace(/\d+x/, '/1200x/');
      probeImage(originals).then((ok) => {
        if (ok) {
          image.src = originals;
          image.srcset = '';
          image.classList.add('eiv-ready-to-enhance');
          return;
        }
        probeImage(fallback).then((fallbackOk) => {
          if (fallbackOk) {
            image.src = fallback;
            image.srcset = '';
          }
          image.classList.add('eiv-ready-to-enhance');
        });
      });
    }
  }

  /* ================================================================ */
  /* Fandom                                                           */
  /* ================================================================ */

  function runFandomEnhance(settings) {
    if (!isSiteEnabled(settings.fandomEmbeddedEnhance)) return;

    showWorksOnNotification('fandomNotificationDismissed', 'content_worksOn_fandom');

    // Only the first link can take effect: replaceWith detaches the image, so later replacements were no-ops.
    const link = queryOne('.see-full-size-link');
    const href = link && link.href;
    if (href) {
      for (const image of queryAll('.WikiaLightbox > .media > img:not(.eiv-original-image)')) {
        image.classList.add(ORIGINAL_IMAGE_CLASS);
        const replacement = createElement('img', { style: EMBEDDED_IMAGE_STYLE_MAX });
        replacement.src = href;
        const box = createElement('div', { className: EMBEDDED_CLASS, style: EMBEDDED_BOX_100 });
        box.appendChild(replacement);
        image.replaceWith(box);
        mountEmbeddedViewer(box, replacement, settings);
      }
    }

    injectStyleSheet('src/content/run-embedded-enhance-fandom.css');
  }

  /* ================================================================ */
  /* Pixiv                                                            */
  /* ================================================================ */

  function runPixivEnhance(settings) {
    if (!isSiteEnabled(settings.pixivEmbeddedEnhance)) return;

    showWorksOnNotification('pixivNotificationDismissed', 'content_worksOn_pixiv');

    const images = queryAll('main section figure a img:not(.eiv-original-image)').concat(
      queryAll('div[dir] a img:not(.eiv-original-image)')
    );
    for (const image of images) {
      const link = image.parentElement;
      if (!link || !link.href) continue;
      image.classList.add(ORIGINAL_IMAGE_CLASS);
      image.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          openOverlay(link.href, settings);
        },
        { capture: true }
      );
    }
  }

  /* ================================================================ */
  /* X (Twitter)                                                      */
  /* ================================================================ */

  function runXEnhance(settings) {
    if (!isSiteEnabled(settings.xEmbeddedEnhance)) return;

    showWorksOnNotification('xNotificationDismissed', 'content_worksOn_x');
    injectStyleSheet('src/content/run-embedded-enhance-x.css');

    const primary = queryAll("div[aria-label='Image'] img[alt='Image'][draggable='true']:not(.eiv-original-image)");
    for (const source of primary) {
      if (source.matches("a div[aria-label='Image'] img")) continue;
      source.classList.add(ORIGINAL_IMAGE_CLASS);

      let full = source.src;
      try {
        const url = new URL(source.src);
        if (!url.pathname.includes('/profile_images/') && !url.pathname.includes('/profile_banners/')) {
          url.searchParams.set('name', 'orig');
        }
        full = url.toString();
      } catch (error) {
        full = source.src;
      }

      const previous = source.previousElementSibling;
      if (previous) previous.remove();

      const parent = source.parentElement;
      if (parent) parent.classList.add('eiv-x-parent');
      if (parent && parent.parentElement && parent.parentElement.parentElement) {
        parent.parentElement.parentElement.classList.add('eiv-x-ancestor');
      }

      const image = createElement('img', { style: EMBEDDED_IMAGE_STYLE_MAX });
      image.src = full;
      const box = createElement('div', { className: EMBEDDED_CLASS, style: EMBEDDED_BOX_100 });
      box.appendChild(image);

      box.addEventListener(
        'click',
        (event) => {
          if (event.target === box) return;
          const close = document.querySelector("button[aria-label='Close']");
          if (close) close.click();
        },
        { capture: true }
      );
      box.addEventListener(
        'mouseup',
        (event) => {
          if (event.target === box) return;
          event.stopPropagation();
          event.stopImmediatePropagation();
        },
        { capture: true }
      );

      source.replaceWith(box);
      mountEmbeddedViewer(box, image, settings);
    }
  }

  /* ================================================================ */
  /* Bilibili                                                         */
  /* ================================================================ */

  function runBilibiliEnhance(settings) {
    if (!isSiteEnabled(settings.bilibiliEmbeddedEnhance)) return;

    showWorksOnNotification('bilibiliNotificationDismissed', 'content_worksOn_bilibili');

    for (const source of queryAll('img.pswp__img:not(.eiv-original-image)')) {
      const image = createElement('img', { style: EMBEDDED_IMAGE_STYLE });
      image.src = source.src;
      const box = createElement('div', { className: EMBEDDED_CLASS, style: EMBEDDED_BOX_100VW });
      box.appendChild(image);
      source.parentElement.replaceWith(box);
      box.addEventListener('pointerdown', (event) => event.stopPropagation(), { capture: true, passive: false });
      mountEmbeddedViewer(box, image, settings);
    }
  }

  /* ================================================================ */
  /* Boot                                                             */
  /* ================================================================ */

  const EMBEDDED_SITES = [
    {
      match: (url) => IMAGE_HOSTING_ROWS.some((row) => row.match(url)) || NSFW_IMAGE_SITES.some((site) => site.match(url)),
      run: runImageHostingEnhance,
    },
    {
      match: (url) => url.startsWith('https://www.reddit.com') || url.startsWith('https://sh.reddit.com'),
      run: runRedditEnhance,
    },
    { match: (url) => url.startsWith('https://www.instagram.com/'), run: runInstagramEnhance },
    { match: (url) => url.startsWith('https://www.pinterest.com/'), run: runPinterestEnhance },
    { match: (url) => /^https:\/\/.+.fandom\.com\//.test(url), run: runFandomEnhance },
    { match: (url) => url.startsWith('https://www.pixiv.net/'), run: runPixivEnhance },
    { match: (url) => url.startsWith('https://x.com/'), run: runXEnhance },
    { match: (url) => url.startsWith('https://www.bilibili.com/'), run: runBilibiliEnhance },
  ];

  let embeddedTimer = null;
  let turboFrame = 0;

  // Re-evaluated on every SPA navigation (historyStateUpdated); unsupported pages get no timers at all.
  function startEmbeddedPolling(settings, turbo) {
    if (embeddedTimer) clearInterval(embeddedTimer);
    if (turboFrame) cancelAnimationFrame(turboFrame);
    embeddedTimer = null;
    turboFrame = 0;

    const url = window.location.href;
    const sites = EMBEDDED_SITES.filter((site) => site.match(url));
    if (!sites.length) return;

    const run = () => {
      if (embeddedPollingPaused || document.hidden) return;
      try {
        destroyDetachedViewers();
        for (const site of sites) site.run(settings);
      } catch (error) {
        console.error('Uncaught error in content script', error && error.message ? error.message : error);
      }
    };
    run();

    if (!turbo) {
      embeddedTimer = setInterval(run, EMBEDDED_POLL_INTERVAL);
      return;
    }
    // Once per frame right after an SPA navigation, then back to the normal interval.
    const turboStart = performance.now();
    const turboStep = (timestamp) => {
      run();
      if (timestamp - turboStart < TURBO_TIMEOUT_MS) {
        turboFrame = requestAnimationFrame(turboStep);
        return;
      }
      turboFrame = 0;
      embeddedTimer = setInterval(run, EMBEDDED_POLL_INTERVAL);
    };
    turboFrame = requestAnimationFrame(turboStep);
  }

  async function boot() {
    const settings = await getSettings();

    if (document.contentType && document.contentType.startsWith('image/svg')) {
      sendMessage({ enhanceSvgImage: true }, 'Error sending enhanceSvgImage message to background');
      return;
    }

    if (document.contentType && document.contentType.startsWith('image')) {
      enhanceImagePage(settings);
      return;
    }

    if (document.getElementById('eiv-image')) {
      enhanceViewerPage(settings);
      return;
    }

    if (document.getElementById('eiv-image-tutorial')) {
      enhanceTutorialPage(settings);
      return;
    }

    startEmbeddedPolling(settings);
  }

  boot();

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || typeof request !== 'object') return false;

    if (request.historyStateUpdated) {
      getSettings().then((settings) => startEmbeddedPolling(settings, true));
      sendResponse(true);
      return false;
    }

    if (request.viewImageInCurrentTab && typeof request.viewImageInCurrentTab.src === 'string') {
      const src = request.viewImageInCurrentTab.src;
      getSettings().then((settings) => openOverlay(src, settings));
      sendResponse(true);
      return false;
    }

    return false;
  });
})();