/*
 * Enhanced Image Viewer — options page.
 *
 * Renders the settings UI (preferences, per-site enhancement, controls and key
 * bindings) into #options-spa and persists every change to chrome.storage.sync.
 */

'use strict';

(() => {
  const DEFAULT_SETTINGS = globalThis.EIV_DEFAULT_SETTINGS;

  let settings = { ...DEFAULT_SETTINGS };
  let root = null;

  /* ---------------------------------------------------------------- */
  /* DOM helpers                                                      */
  /* ---------------------------------------------------------------- */

  function el(tag, { className, text, attrs, style, value } = {}, children = []) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (style) node.setAttribute('style', style);
    if (attrs) {
      for (const [name, attrValue] of Object.entries(attrs)) {
        node.setAttribute(name, attrValue);
      }
    }
    if (value !== undefined) node.value = value;
    if (text !== undefined) node.textContent = text;
    for (const child of children) node.appendChild(child);
    return node;
  }

  function save(patch) {
    Object.assign(settings, patch);
    chrome.storage.sync.set(patch, () => {
      if (chrome.runtime.lastError) {
        console.error('Error saving settings', chrome.runtime.lastError.message);
      }
    });
  }

  function notifyBackground(patch) {
    chrome.runtime.sendMessage(patch, () => {
      if (chrome.runtime.lastError) {
        /* The background worker may be asleep; the message still wakes it. */
      }
    });
  }

  function checkboxRow(text, checked, onChange) {
    const input = el('input', { attrs: { type: 'checkbox' } });
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    return el('label', { className: 'check' }, [input, el('span', { text })]);
  }

  function radioGroup(name, options) {
    return el(
      'div',
      { className: 'radio-group' },
      options.map((option) => {
        const input = el('input', { attrs: { type: 'radio', name, value: option.value } });
        input.checked = option.checked;
        input.addEventListener('change', () => {
          if (input.checked) option.onChange(option.value);
        });
        return el('label', { className: 'radio-label' }, [input, document.createTextNode(option.text)]);
      })
    );
  }

  // .form-row is display: contents, so the label and control land in the two columns of the parent .form-grid.
  function formRow(text, control) {
    return el('div', { className: 'form-row' }, [el('span', { className: 'form-label', text }), control]);
  }

  /* ---------------------------------------------------------------- */
  /* Key capture                                                      */
  /* ---------------------------------------------------------------- */

  const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta'];

  const ARROWS = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };

  function displayKey(key) {
    if (key === ' ') return 'Space';
    if (key === 'Escape') return 'Esc';
    if (ARROWS[key]) return ARROWS[key];
    if ([...key].length === 1) return key.toUpperCase();
    return key;
  }

  function keyInput(key, onChange) {
    const input = el('input', { className: 'key-input', value: displayKey(key) });
    input.addEventListener('keydown', (event) => {
      event.preventDefault();
      const raw = event.key;
      const modifierOnly = MODIFIER_KEYS.includes(raw);
      const modifierPressed =
        event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.getModifierState('AltGraph');
      if (!modifierOnly && modifierPressed) return;
      input.value = displayKey(raw);
      onChange(raw);
    });
    return input;
  }

  /* ---------------------------------------------------------------- */
  /* Colour picker (alwan-compatible DOM)                             */
  /* ---------------------------------------------------------------- */

  function hexToRgb(hex) {
    let value = hex.replace('#', '');
    if (value.length === 3) {
      value = value
        .split('')
        .map((character) => character + character)
        .join('');
    }
    const int = parseInt(value, 16);
    if (Number.isNaN(int)) return { r: 0, g: 0, b: 0 };
    return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 };
  }

  function rgbToHex({ r, g, b }) {
    const toHex = (value) => Math.round(value).toString(16).padStart(2, '0');
    return '#' + toHex(r) + toHex(g) + toHex(b);
  }

  function rgbToHsv({ r, g, b }) {
    const red = r / 255;
    const green = g / 255;
    const blue = b / 255;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const delta = max - min;
    let hue = 0;
    if (delta !== 0) {
      if (max === red) hue = ((green - blue) / delta) % 6;
      else if (max === green) hue = (blue - red) / delta + 2;
      else hue = (red - green) / delta + 4;
      hue *= 60;
      if (hue < 0) hue += 360;
    }
    return { h: hue, s: max === 0 ? 0 : delta / max, v: max };
  }

  function hsvToRgb({ h, s, v }) {
    const c = v * s;
    const hp = (h % 360) / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    let rgb = [0, 0, 0];
    if (hp >= 0 && hp < 1) rgb = [c, x, 0];
    else if (hp < 2) rgb = [x, c, 0];
    else if (hp < 3) rgb = [0, c, x];
    else if (hp < 4) rgb = [0, x, c];
    else if (hp < 5) rgb = [x, 0, c];
    else rgb = [c, 0, x];
    const m = v - c;
    return { r: (rgb[0] + m) * 255, g: (rgb[1] + m) * 255, b: (rgb[2] + m) * 255 };
  }

  function createColorPicker(initialColor, onColorChange) {
    let color = /^#[0-9a-f]{6}$/i.test(initialColor) ? initialColor : '#0e0e0e';
    let hsv = rgbToHsv(hexToRgb(color));

    const popover = el('div', { className: 'alwan__popover-container' });
    const picker = el('div', { className: 'alwan alwan--open' });
    popover.appendChild(picker);
    document.body.appendChild(popover);

    const selector = el('div', { className: 'alwan__selector', attrs: { tabindex: '0' } });
    const cursor = el('div', { className: 'alwan__cursor' });
    selector.appendChild(cursor);

    const hueSlider = el('input', {
      className: 'alwan__slider alwan__hue',
      attrs: { type: 'range', min: '0', max: '360', 'aria-label': 'Change hue' },
    });
    const alphaSlider = el('input', {
      className: 'alwan__slider alwan__alpha',
      attrs: { type: 'range', min: '0', max: '1', step: '0.01', 'aria-label': 'Change opacity' },
    });

    const hexInput = el('input', { className: 'alwan__input' });
    const redInput = el('input', { className: 'alwan__input' });
    const greenInput = el('input', { className: 'alwan__input' });
    const blueInput = el('input', { className: 'alwan__input' });

    const inputs = el('div', { className: 'alwan__container alwan__inputs' }, [
      el('label', {}, [hexInput, el('span', { text: 'HEX' })]),
      el('label', {}, [redInput, el('span', { text: 'R' })]),
      el('label', {}, [greenInput, el('span', { text: 'G' })]),
      el('label', {}, [blueInput, el('span', { text: 'B' })]),
    ]);

    const swatch = el('button', { className: 'alwan__swatch' });
    swatch.addEventListener('click', () => setColor('#0e0e0e'));
    const swatches = el('div', { className: 'alwan__swatches' }, [swatch]);

    const toggleButton = el('button', { className: 'alwan__toggle-button' });
    toggleButton.innerHTML =
      '<svg width="20" height="20" viewBox="0 0 24 24" aria-role="none">' +
      '<path d="M6.984 14.016l5.016-5.016 5.016 5.016h-10.031z"></path></svg>';
    toggleButton.addEventListener('click', () => {
      swatches.style.display = swatches.style.display === 'none' ? '' : 'none';
    });

    picker.append(
      el('div', { className: 'alwan__container' }, [selector]),
      el('div', { className: 'alwan__container' }, [hueSlider]),
      inputs,
      swatches,
      toggleButton
    );

    function syncUi() {
      const rgb = hexToRgb(color);
      hsv = rgbToHsv(rgb);
      picker.style.setProperty('--rgb', `${Math.round(rgb.r)},${Math.round(rgb.g)},${Math.round(rgb.b)}`);
      picker.style.setProperty('--a', '1');
      picker.style.setProperty('--h', String(Math.round(hsv.h)));
      hueSlider.value = String(Math.round(hsv.h));
      cursor.style.left = hsv.s * 100 + '%';
      cursor.style.top = (1 - hsv.v) * 100 + '%';
      hexInput.value = color.replace('#', '');
      redInput.value = String(Math.round(rgb.r));
      greenInput.value = String(Math.round(rgb.g));
      blueInput.value = String(Math.round(rgb.b));
      swatch.style.setProperty('--color', color);
    }

    function setColor(next) {
      color = next;
      syncUi();
      onColorChange(color);
    }

    function updateFromHsv() {
      const rgb = hsvToRgb(hsv);
      color = rgbToHex(rgb);
      syncUi();
      onColorChange(color);
    }

    let dragging = false;
    function pointerToSelector(event) {
      const rect = selector.getBoundingClientRect();
      const x = Math.min(Math.max(event.clientX - rect.left, 0), rect.width);
      const y = Math.min(Math.max(event.clientY - rect.top, 0), rect.height);
      hsv.s = rect.width === 0 ? 0 : x / rect.width;
      hsv.v = rect.height === 0 ? 0 : 1 - y / rect.height;
      updateFromHsv();
    }
    selector.addEventListener('pointerdown', (event) => {
      dragging = true;
      selector.setPointerCapture(event.pointerId);
      pointerToSelector(event);
    });
    selector.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      pointerToSelector(event);
    });
    selector.addEventListener('pointerup', () => {
      dragging = false;
    });

    hueSlider.addEventListener('input', () => {
      hsv.h = Number(hueSlider.value);
      updateFromHsv();
    });

    for (const [input, channel] of [
      [redInput, 'r'],
      [greenInput, 'g'],
      [blueInput, 'b'],
    ]) {
      input.addEventListener('change', () => {
        const value = Math.min(Math.max(parseInt(input.value, 10) || 0, 0), 255);
        const rgb = hexToRgb(color);
        rgb[channel] = value;
        setColor(rgbToHex(rgb));
      });
    }
    hexInput.addEventListener('change', () => {
      const value = hexInput.value.startsWith('#') ? hexInput.value : '#' + hexInput.value;
      if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) {
        setColor(value.toLowerCase().length === 4
          ? rgbToHex(hexToRgb(value))
          : value.toLowerCase());
      } else {
        syncUi();
      }
    });

    syncUi();

    const api = {
      element: picker,
      container: popover,
      setColor,
      destroy() {
        popover.remove();
      },
      getColor() {
        return color;
      },
    };
    return api;
  }

  let openPicker = null;

  function closePicker() {
    if (!openPicker) return;
    openPicker.picker.destroy();
    openPicker = null;
  }

  function colorPickerRow(labelText, currentColor, hidden, onChange) {
    const reference = el('button', { className: 'alwan__reference', attrs: { 'aria-label': labelText } });
    reference.style.setProperty('--color', currentColor);

    // Dragging fires per pointermove; debounce so storage.sync stays under its write quota.
    let saveTimer = 0;
    reference.addEventListener('click', (event) => {
      event.preventDefault();
      if (openPicker && openPicker.anchor === reference) {
        closePicker();
        return;
      }
      closePicker();
      const instance = createColorPicker(currentColor, (next) => {
        currentColor = next;
        reference.style.setProperty('--color', next);
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => onChange(next), 300);
      });
      instance.container.style.display = 'block';
      // The container's transform makes it the containing block of the fixed picker, so offsets are relative to it.
      const rect = reference.getBoundingClientRect();
      const base = instance.container.getBoundingClientRect();
      instance.element.style.position = 'fixed';
      instance.element.style.top = rect.bottom + 4 - base.top + 'px';
      instance.element.style.left = rect.left - base.left + 'px';
      instance.element.style.zIndex = '999999';
      openPicker = { anchor: reference, picker: instance };
    });

    const row = formRow(labelText, reference);
    if (hidden) row.style.display = 'none';
    return row;
  }

  document.addEventListener('mousedown', (event) => {
    if (!openPicker) return;
    if (openPicker.picker.container.contains(event.target)) return;
    if (openPicker.anchor.contains(event.target)) return;
    closePicker();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closePicker();
  });

  /* ---------------------------------------------------------------- */
  /* Sections                                                         */
  /* ---------------------------------------------------------------- */

  function titleBar() {
    return el('h1', { className: 'title' }, [
      el('img', { attrs: { src: '/icons/icon64.png' } }),
      document.createTextNode('Enhanced Image Viewer'),
    ]);
  }

  function heading(text) {
    return el('h2', { className: 'heading', text });
  }

  function card(title, children) {
    return el('section', { className: 'card' }, [heading(title), ...children]);
  }

  function backgroundModeRow() {
    const onChange = (value) => {
      save({ backgroundMode: value });
      render();
    };
    const solid = settings.backgroundMode === 'solidColor';
    return formRow(
      '背景模式',
      radioGroup('backgroundMode', [
        { value: 'solidColor', text: '纯色', checked: solid, onChange },
        { value: 'blurredImage', text: '模糊图片', checked: !solid, onChange },
      ])
    );
  }

  function startZoomRow() {
    const onChange = (value) => save({ startZoom: value });
    const options = [
      ['actual', '实际大小'],
      ['fill', '填充窗口'],
      ['fillIfLarger', '大于窗口时填充'],
    ].map(([value, text]) => ({ value, text, checked: settings.startZoom === value, onChange }));
    return formRow('初始缩放', radioGroup('startZoom', options));
  }

  function positionRow() {
    const positions = [
      ['topLeft', '上左'],
      ['topCenter', '上中'],
      ['topRight', '上右'],
      ['centerLeft', '中左'],
      ['center', '居中'],
      ['centerRight', '中右'],
      ['bottomLeft', '下左'],
      ['bottomCenter', '下中'],
      ['bottomRight', '下右'],
    ];

    const current = el('span', { className: 'position-name' });
    const grid = el('div', { className: 'position-grid' });
    for (const [value, name] of positions) {
      const input = el('input', { attrs: { type: 'radio', name: 'position', value, 'aria-label': name } });
      input.checked = settings.position === value;
      if (input.checked) current.textContent = name;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        current.textContent = name;
        save({ position: value });
      });
      grid.appendChild(el('label', { className: 'position-cell', attrs: { title: name } }, [input]));
    }

    return formRow('图片位置', el('div', { className: 'position-picker' }, [grid, current]));
  }

  function menuItemToggleRow(text, key, messageKey) {
    return checkboxRow(text, settings[key], (checked) => {
      save({ [key]: checked });
      notifyBackground({ [messageKey]: checked });
    });
  }

  function enhanceImagesRow() {
    const sites = [
      ['Reddit', 'redditEmbeddedEnhance'],
      ['Instagram', 'instagramEmbeddedEnhance'],
      ['Pinterest', 'pinterestEmbeddedEnhance'],
      ['X', 'xEmbeddedEnhance'],
      ['Pixiv', 'pixivEmbeddedEnhance'],
      ['Fandom', 'fandomEmbeddedEnhance'],
      ['Bilibili', 'bilibiliEmbeddedEnhance'],
      ['图片托管网站', 'imageHostingEmbeddedEnhance'],
    ];
    const nsfwSites = [
      ['Danbooru', 'danbooruEmbeddedEnhance'],
      ['Gelbooru', 'gelbooruEmbeddedEnhance'],
      ['Rule 34', 'rule34EmbeddedEnhance'],
      ['Rule34Hentai', 'rule34HentaiEmbeddedEnhance'],
      ['Fapello', 'fapelloEmbeddedEnhance'],
      ['ImageFap', 'imageFapEmbeddedEnhance'],
    ];

    const siteRow = ([label, key]) =>
      checkboxRow(label, settings[key] === 'enabled', (checked) =>
        save({ [key]: checked ? 'enabled' : 'disabled' })
      );

    const grid = el('div', { className: 'check-grid cols-4' }, [...sites, ...nsfwSites].map(siteRow));

    return formRow('增强以下网站的图片', grid);
  }

  function preferencesSection() {
    return [
      el('div', { className: 'form-grid' }, [
        backgroundModeRow(),
        colorPickerRow(
          '背景颜色',
          settings.backgroundColor,
          settings.backgroundMode !== 'solidColor',
          (hex) => save({ backgroundColor: hex })
        ),
        colorPickerRow('SVG图像的背景颜色', settings.backgroundColorSvg, false, (hex) =>
          save({ backgroundColorSvg: hex })
        ),
        startZoomRow(),
        positionRow(),
        enhanceImagesRow(),
      ]),
      el('div', { className: 'check-grid cols-2 divided' }, [
        menuItemToggleRow('显示"在当前标签页打开图片"右键菜单项', 'openInCurrentTabShown', 'openInCurrentTab'),
        menuItemToggleRow('显示"在当前标签页查看图片"右键菜单项', 'viewInCurrentTabShown', 'viewInCurrentTab'),
        checkboxRow('保持图片定位并在浏览器窗口内', settings.keepInsideViewport, (checked) =>
          save({ keepInsideViewport: checked })
        ),
        checkboxRow('启用平滑动作动画', settings.enableSmoothActions, (checked) =>
          save({ enableSmoothActions: checked })
        ),
      ]),
    ];
  }

  function keyRow(text, settingKey) {
    return el('label', { className: 'key-row' }, [
      keyInput(settings[settingKey], (value) => save({ [settingKey]: value })),
      el('span', { text }),
    ]);
  }

  function controlsSection() {
    const isDefault = settings.controls === 'default';
    const onChange = (value) => {
      save({ controls: value });
      render();
    };

    const mouseGrid = el('div', { className: 'binding-grid divided' });
    for (const [input, action] of [
      ['鼠标左键单击', '缩放图片以适应窗口或恢复实际大小'],
      ['鼠标左键拖动', '平移图片'],
      ['Alt + 鼠标左键拖动', 'Chrome 默认行为'],
      ['鼠标滚轮', isDefault ? '垂直滚动' : '缩放图片'],
      ['Ctrl + 鼠标滚轮', isDefault ? '缩放图片' : '垂直滚动'],
      ['Shift + 鼠标滚轮', '水平滚动'],
      ['Alt + 鼠标滚轮', '旋转图片'],
    ]) {
      mouseGrid.append(el('span', { className: 'binding-input', text: input }), el('span', { text: action }));
    }

    const keyGrid = el('div', { className: 'key-grid divided' }, [
      keyRow('水平翻转图片', 'flipHorizontallyKey'),
      keyRow('垂直翻转图片', 'flipVerticallyKey'),
      keyRow('逆时针旋转图片 90 度', 'rotateCounterClockwiseKey'),
      keyRow('顺时针旋转图片 90 度', 'rotateClockwiseKey'),
      keyRow('像素化图片', 'pixelateKey'),
      keyRow('显示棋盘背景', 'showCheckeredBackgroundKey'),
      keyRow('向上移动视图 / 向下移动图像', 'moveViewUpKey'),
      keyRow('向下移动视图 / 向上移动图像', 'moveViewDownKey'),
      keyRow('向左移动视图 / 向右移动图像', 'moveViewLeftKey'),
      keyRow('向右移动视图 / 向左移动图像', 'moveViewRightKey'),
      keyRow('关闭图像覆盖层', 'closeImageOverlayKey'),
    ]);

    const invertGrid = el(
      'div',
      { className: 'check-grid cols-2 divided' },
      [
        ['缩放时反转滚动方向', 'invertZoomScroll'],
        ['垂直滚动时反转滚动方向', 'invertVerticalScroll'],
        ['水平滚动时反转滚动方向', 'invertHorizontalScroll'],
        ['旋转时反转滚动方向', 'invertRotateScroll'],
      ].map(([text, key]) => checkboxRow(text, settings[key], (checked) => save({ [key]: checked })))
    );

    return [
      el('div', { className: 'form-grid' }, [
        formRow(
          '滚轮模式',
          radioGroup('controls', [
            { value: 'default', text: 'Chrome 默认', checked: isDefault, onChange },
            { value: 'enhanced', text: '增强', checked: !isDefault, onChange },
          ])
        ),
      ]),
      mouseGrid,
      keyGrid,
      invertGrid,
    ];
  }

  /* ---------------------------------------------------------------- */
  /* Page                                                             */
  /* ---------------------------------------------------------------- */

  function render() {
    if (!root) return;
    closePicker();

    const scroll = window.scrollY;
    root.textContent = '';
    root.append(
      titleBar(),
      card('偏好设置', preferencesSection()),
      card('控制方式', controlsSection())
    );
    window.scrollTo(0, scroll);
  }

  function start() {
    root = document.getElementById('options-spa');
    if (!root) return;

    chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
      if (chrome.runtime.lastError) {
        console.error('Error getting data from storage', chrome.runtime.lastError.message);
        settings = { ...DEFAULT_SETTINGS };
      } else {
        settings = { ...DEFAULT_SETTINGS, ...items };
      }
      render();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();