/*
 * Enhanced Image Viewer — interactive tutorial.
 *
 * Renders the step-by-step instructions panel that is overlaid on the demo
 * image (the demo image itself is enhanced by content.js).
 */

'use strict';

(() => {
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
    const node = el('button', { className: 'button-previous', text: '上一步' });
    node.addEventListener('click', onClick);
    return node;
  }

  function buttonNext(onClick) {
    const node = el('button', { className: 'button-next', text: '下一步' });
    node.addEventListener('click', onClick);
    return node;
  }

  function buttonSettings() {
    return el('a', {
      className: 'button-next',
      text: '前往设置',
      attrs: { href: '../options/options.html' },
    });
  }

  const STEPS = [
    () => ({
      description: [paragraph('感谢您安装 Enhanced Image Viewer！'), paragraph('Enhanced Image Viewer 替换了内置的图片查看器。这个简短的教程将指导您使用此扩展。')],
      buttons: [buttonNext(() => go(1))],
    }),
    () => ({
      description: [paragraph('滚动鼠标滚轮可以放大和缩小图片。图片会朝着光标位置进行缩放。')],
      browser: browserDemo('zoom'),
      icons: [icon('images/scroll.png')],
      buttons: [buttonPrevious(() => go(0)), buttonNext(() => go(2))],
    }),
    () => ({
      description: [paragraph('放大时，按住鼠标左键并移动鼠标可以平移图片。')],
      browser: browserDemo('pan'),
      icons: [icon('images/left-click-move.png')],
      buttons: [buttonPrevious(() => go(1)), buttonNext(() => go(3))],
    }),
    () => ({
      description: [paragraph('放大时，按住 Ctrl 键并滚动鼠标滚轮可以垂直滚动图片。')],
      browser: browserDemo('scroll-vertically'),
      icons: [icon('images/ctrl.png'), icon('images/scroll.png')],
      buttons: [buttonPrevious(() => go(2)), buttonNext(() => go(4))],
    }),
    () => ({
      description: [paragraph('放大时，按住 Shift 键并滚动鼠标滚轮可以水平滚动图片。')],
      browser: browserDemo('scroll-horizontally'),
      icons: [icon('images/shift.png'), icon('images/scroll.png')],
      buttons: [buttonPrevious(() => go(3)), buttonNext(() => go(5))],
    }),
    () => ({
      description: [paragraph('点击图片可以重置缩放级别。缩放重置会在填充窗口和图片实际大小之间切换。')],
      browser: browserDemo('reset-zoom'),
      icons: [icon('images/left-click.png')],
      buttons: [buttonPrevious(() => go(4)), buttonNext(() => go(6))],
    }),
    () => ({
      description: [paragraph('按住 Alt 键并滚动鼠标滚轮可以旋转图片。')],
      browser: browserDemo('rotate'),
      icons: [icon('images/alt.png'), icon('images/scroll.png')],
      buttons: [buttonPrevious(() => go(5)), buttonNext(() => go(7))],
    }),
    () => ({
      description: [paragraph('您可以在设置页面自定义刚才学到的控制方式。'), paragraph('Enhanced Image Viewer 教程到此结束。完成后您可以关闭此标签页。')],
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