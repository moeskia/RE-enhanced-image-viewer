/*
 * Enhanced Image Viewer — interactive tutorial.
 *
 * Renders the step-by-step instructions panel that is overlaid on the demo
 * image (the demo image itself is enhanced by content.js).
 */

'use strict';

(() => {
  const t = (key) => chrome.i18n.getMessage(key);

  function el(tag, { className, text, attrs, style } = {}, children = []) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (style) node.setAttribute('style', style);
    if (attrs) {
      for (const [name, value] of Object.entries(attrs)) {
        node.setAttribute(name, value);
      }
    }
    if (text !== undefined) node.textContent = text;
    for (const child of children) node.appendChild(child);
    return node;
  }

  function paragraph(text) {
    return el('p', { className: 'description-text', text });
  }

  function browserDemo(imageClass, imageStyle) {
    const image = el('img', {
      className: imageClass ? 'browser-window-image ' + imageClass : 'browser-window-image',
      attrs: { src: 'images/tutorial.jpg' },
      style: imageStyle,
    });
    return el('div', { className: 'browser' }, [
      el('img', { className: 'browser-bar', attrs: { src: 'images/chrome-window-transparent.png' } }),
      el('div', { className: 'browser-window' }, [image]),
    ]);
  }

  function icon(src) {
    return el('img', { className: 'icon', attrs: { src } });
  }

  function buttonPrevious(onClick) {
    const node = el('button', { className: 'button-previous', text: t('tutorial_previous') });
    node.addEventListener('click', onClick);
    return node;
  }

  function buttonNext(onClick) {
    const node = el('button', { className: 'button-next', text: t('tutorial_next') });
    node.addEventListener('click', onClick);
    return node;
  }

  function buttonSettings() {
    return el('a', {
      className: 'button-next',
      text: t('tutorial_settings'),
      attrs: { href: '../options/options.html' },
    });
  }

  const STEPS = [
    () => ({
      description: [paragraph(t('tutorial_thanks')), paragraph(t('tutorial_intro'))],
      buttons: [buttonNext(() => go(1))],
    }),
    () => ({
      description: [paragraph(t('tutorial_zoom'))],
      browser: browserDemo('zoom'),
      icons: [icon('images/scroll.png')],
      buttons: [buttonPrevious(() => go(0)), buttonNext(() => go(2))],
    }),
    () => ({
      description: [paragraph(t('tutorial_pan'))],
      browser: browserDemo('pan'),
      icons: [icon('images/left-click-move.png')],
      buttons: [buttonPrevious(() => go(1)), buttonNext(() => go(3))],
    }),
    () => ({
      description: [paragraph(t('tutorial_scrollVertically'))],
      browser: browserDemo('scroll-vertically'),
      icons: [icon('images/ctrl.png'), icon('images/scroll.png')],
      buttons: [buttonPrevious(() => go(2)), buttonNext(() => go(4))],
    }),
    () => ({
      description: [paragraph(t('tutorial_scrollHorizontally'))],
      browser: browserDemo('scroll-horizontally'),
      icons: [icon('images/shift.png'), icon('images/scroll.png')],
      buttons: [buttonPrevious(() => go(3)), buttonNext(() => go(5))],
    }),
    () => ({
      description: [paragraph(t('tutorial_resetZoom'))],
      browser: browserDemo('reset-zoom'),
      icons: [icon('images/left-click.png')],
      buttons: [buttonPrevious(() => go(4)), buttonNext(() => go(6))],
    }),
    () => ({
      description: [paragraph(t('tutorial_rotate'))],
      browser: browserDemo('rotate'),
      icons: [icon('images/alt.png'), icon('images/scroll.png')],
      buttons: [buttonPrevious(() => go(5)), buttonNext(() => go(7))],
    }),
    () => ({
      description: [paragraph(t('tutorial_customize')), paragraph(t('tutorial_end'))],
      browser: (() => {
        const image = el('img', {
          className: 'browser-window-image',
          attrs: { src: 'images/options.png' },
          style: 'width: 100%; height: auto;',
        });
        return el('div', { className: 'browser' }, [
          el('img', { className: 'browser-bar', attrs: { src: 'images/chrome-window-transparent.png' } }),
          el('div', { className: 'browser-window' }, [image]),
        ]);
      })(),
      icons: [icon('images/settings.png')],
      buttons: [buttonPrevious(() => go(6)), buttonSettings()],
    }),
  ];

  let currentStep = 0;

  function render() {
    const root = document.getElementById('instructions');
    if (!root) return;
    root.textContent = '';

    const step = STEPS[currentStep]();
    root.appendChild(
      el('div', { className: 'description' }, step.description)
    );
    if (step.browser) root.appendChild(step.browser);
    if (step.icons) root.appendChild(el('div', { className: 'icons' }, step.icons));
    root.appendChild(el('div', { className: 'buttons' }, step.buttons));
  }

  function go(step) {
    currentStep = Math.max(0, Math.min(STEPS.length - 1, step));
    render();
  }

  function start() {
    if (document.getElementById('instructions')) return;
    const container = document.createElement('div');
    container.id = 'instructions';
    document.body.appendChild(container);
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();