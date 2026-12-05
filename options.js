/*
 * Enhanced Image Viewer — options page.
 *
 * Renders the settings UI (preferences, per-site enhancement, controls and key
 * bindings) into #options-spa and persists every change to chrome.storage.sync.
 */

'use strict';

(() => {
  const t = (key) => chrome.i18n.getMessage(key);

  const DEFAULT_SETTINGS = {
    backgroundMode: 'solidColor',
    backgroundColor: '#0e0e0e',
    backgroundColorSvg: '#ffffff',
    startZoom: 'fillIfLarger',
    position: 'center',
    controls: 'enhanced',
    viewInCurrentTabShown: true,
    openInCurrentTabShown: false,
    enableSmoothActions: true,
    keepInsideViewport: false,
    closeOverlayOnBackgroundClick: false,
    pixelateKey: 'p',
    showCheckeredBackgroundKey: 't',
    rotateCounterClockwiseKey: 'q',
    rotateClockwiseKey: 'e',
    flipHorizontallyKey: 'h',
    flipVerticallyKey: 'v',
    moveViewUpKey: 'ArrowUp',
    moveViewDownKey: 'ArrowDown',
    moveViewLeftKey: 'ArrowLeft',
    moveViewRightKey: 'ArrowRight',
    closeImageOverlayKey: 'Escape',
    invertZoomScroll: false,
    invertVerticalScroll: false,
    invertHorizontalScroll: false,
    invertRotateScroll: false,
    redditEmbeddedEnhance: 'enabled',
    instagramEmbeddedEnhance: 'enabled',
    pinterestEmbeddedEnhance: 'enabled',
    fandomEmbeddedEnhance: 'enabled',
    imageHostingEmbeddedEnhance: 'enabled',
    pixivEmbeddedEnhance: 'enabled',
    xEmbeddedEnhance: 'enabled',
    bilibiliEmbeddedEnhance: 'enabled',
    danbooruEmbeddedEnhance: 'enabled',
    gelbooruEmbeddedEnhance: 'enabled',
    rule34EmbeddedEnhance: 'enabled',
    rule34HentaiEmbeddedEnhance: 'enabled',
    fapelloEmbeddedEnhance: 'enabled',
    imageFapEmbeddedEnhance: 'enabled',
    nsfwSitesShown: false,
    showChangelogOnUpdate: true,
    lastShownChangelogVersion: '1.0',
  };

  let settings = { ...DEFAULT_SETTINGS };
  let nsfwListRevealed = false;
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

  function rowLabel(text) {
    return el('span', { text });
  }

  function checkboxRow(text, checked, onChange) {
    const input = el('input', { attrs: { type: 'checkbox' } });
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    return el('label', { className: 'option' }, [document.createTextNode(text), input]);
  }

  function radioRow(text, name, options) {
    const children = [rowLabel(text)];
    for (const option of options) {
      const input = el('input', { attrs: { type: 'radio', name, value: option.value } });
      input.checked = option.checked;
      input.addEventListener('change', () => {
        if (input.checked) option.onChange(option.value);
      });
      children.push(el('label', { className: 'radio-label' }, [input, document.createTextNode(option.text)]));
    }
    return el('div', { className: 'option' }, children);
  }

  /* ---------------------------------------------------------------- */
  /* Key capture                                                      */
  /* ---------------------------------------------------------------- */

  const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta'];

  function displayKey(key) {
    if (key === ' ') return 'Space';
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
    const label = el('label', { className: 'option color-picker-label', style: 'position: relative' + (hidden ? '; display: none' : '') });
    label.appendChild(document.createTextNode(labelText));

    const reference = el('button', { className: 'alwan__reference' });
    reference.style.setProperty('--color', currentColor);
    reference.setAttribute('aria-label', 'Color picker');
    label.appendChild(reference);

    let picker = null;
    // Dragging fires per pointermove; debounce so storage.sync stays under its write quota.
    let saveTimer = 0;
    label.addEventListener('click', (event) => {
      event.preventDefault();
      if (openPicker && openPicker.label === label) {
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
      const rect = label.getBoundingClientRect();
      const base = instance.container.getBoundingClientRect();
      instance.element.style.position = 'fixed';
      instance.element.style.top = rect.bottom + 4 - base.top + 'px';
      instance.element.style.left = rect.left - base.left + 'px';
      instance.element.style.zIndex = '999999';
      openPicker = { label, picker: instance };
    });

    return label;
  }

  document.addEventListener('mousedown', (event) => {
    if (!openPicker) return;
    if (openPicker.picker.container.contains(event.target)) return;
    if (openPicker.label.contains(event.target)) return;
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
      el('img', { attrs: { src: 'icons/icon64.png' } }),
      document.createTextNode(t('menu_title')),
    ]);
  }

  function tabs(active) {
    const links = [
      { href: '/options.html', label: 'menu_settings', name: 'options' },
      { href: '/changelog.html', label: 'menu_changelog', name: 'changelog' },
      { href: '/contact.html', label: 'menu_contact', name: 'contact' },
    ];
    return el(
      'div',
      { className: 'tabs' },
      links.map((link) =>
        el('a', {
          className: link.name === active ? 'tab active' : 'tab',
          text: t(link.label),
          attrs: { href: link.href },
        })
      )
    );
  }

  function heading(text) {
    return el('h2', { className: 'heading', text });
  }

  function backgroundModeRow() {
    const solid = settings.backgroundMode === 'solidColor';
    const backgroundColorRow = colorPickerRow(
      t('settings_preferences_backgroundColor'),
      settings.backgroundColor,
      !solid,
      (hex) => save({ backgroundColor: hex })
    );

    return el('div', {}, [
      radioRow(t('settings_preferences_backgroundMode'), 'backgroundMode', [
        {
          value: 'solidColor',
          text: t('settings_preferences_backgroundMode_solidColor'),
          checked: solid,
          onChange: (value) => {
            save({ backgroundMode: value });
            render();
          },
        },
        {
          value: 'blurredImage',
          text: t('settings_preferences_backgroundMode_blurredImage'),
          checked: !solid,
          onChange: (value) => {
            save({ backgroundMode: value });
            render();
          },
        },
      ]),
      backgroundColorRow,
    ]);
  }

  function backgroundColorSvgRow() {
    return colorPickerRow(
      t('settings_preferences_backgroundColorSvg'),
      settings.backgroundColorSvg,
      false,
      (hex) => save({ backgroundColorSvg: hex })
    );
  }

  function startZoomRow() {
    return radioRow(t('settings_preferences_startZoom'), 'startZoom', [
      {
        value: 'actual',
        text: t('settings_preferences_startZoom_actualSize'),
        checked: settings.startZoom === 'actual',
        onChange: (value) => save({ startZoom: value }),
      },
      {
        value: 'fill',
        text: t('settings_preferences_startZoom_fillWindow'),
        checked: settings.startZoom === 'fill',
        onChange: (value) => save({ startZoom: value }),
      },
      {
        value: 'fillIfLarger',
        text: t('settings_preferences_startZoom_fillWindowIfLarger'),
        checked: settings.startZoom === 'fillIfLarger',
        onChange: (value) => save({ startZoom: value }),
      },
    ]);
  }

  function positionRow() {
    const positions = [
      ['topLeft', 'settings_preferences_imagePosition_topLeft'],
      ['topCenter', 'settings_preferences_imagePosition_topCenter'],
      ['topRight', 'settings_preferences_imagePosition_topRight'],
      ['centerLeft', 'settings_preferences_imagePosition_centerLeft'],
      ['center', 'settings_preferences_imagePosition_center'],
      ['centerRight', 'settings_preferences_imagePosition_centerRight'],
      ['bottomLeft', 'settings_preferences_imagePosition_bottomLeft'],
      ['bottomCenter', 'settings_preferences_imagePosition_bottomCenter'],
      ['bottomRight', 'settings_preferences_imagePosition_bottomRight'],
    ];

    const grid = el('div', { className: 'position-grid' });
    for (const [value, labelKey] of positions) {
      const input = el('input', { attrs: { type: 'radio', name: 'position', value } });
      input.checked = settings.position === value;
      input.addEventListener('change', () => {
        if (input.checked) save({ position: value });
      });
      grid.appendChild(
        el('label', { className: 'position-cell' }, [input, document.createTextNode(t(labelKey))])
      );
    }

    return el('div', { className: 'option' }, [rowLabel(t('settings_preferences_imagePosition')), grid]);
  }

  function menuItemToggleRow(text, key, messageKey) {
    return checkboxRow(text, settings[key], (checked) => {
      save({ [key]: checked });
      notifyBackground({ [messageKey]: checked });
    });
  }

  function enhanceImagesSection() {
    const sites = [
      ['Reddit', 'redditEmbeddedEnhance'],
      ['Instagram', 'instagramEmbeddedEnhance'],
      ['Pinterest', 'pinterestEmbeddedEnhance'],
      ['X', 'xEmbeddedEnhance'],
      ['Pixiv', 'pixivEmbeddedEnhance'],
      ['Fandom', 'fandomEmbeddedEnhance'],
      ['Bilibili', 'bilibiliEmbeddedEnhance'],
      [t('settings_preferences_enhanceImages_imageHostingSites'), 'imageHostingEmbeddedEnhance'],
    ];
    const nsfwSites = [
      ['Danbooru', 'danbooruEmbeddedEnhance'],
      ['Gelbooru', 'gelbooruEmbeddedEnhance'],
      ['Rule 34', 'rule34EmbeddedEnhance'],
      ['Rule34Hentai', 'rule34HentaiEmbeddedEnhance'],
      ['Fapello', 'fapelloEmbeddedEnhance'],
      ['ImageFap', 'imageFapEmbeddedEnhance'],
    ];

    const container = el('div', {});
    container.appendChild(el('div', { className: 'option' }, [rowLabel(t('settings_preferences_enhanceImages'))]));

    const siteRow = ([label, key]) =>
      checkboxRow(label, settings[key] === 'enabled', (checked) =>
        save({ [key]: checked ? 'enabled' : 'disabled' })
      );

    for (const site of sites) container.appendChild(siteRow(site));

    if (settings.nsfwSitesShown) {
      if (nsfwListRevealed) {
        for (const site of nsfwSites) container.appendChild(siteRow(site));
      } else {
        const button = el('button', { text: t('settings_preferences_enhanceImages_showNsfw') });
        button.addEventListener('click', () => {
          nsfwListRevealed = true;
          render();
        });
        container.appendChild(el('div', { className: 'option' }, [button]));
      }
    }

    return container;
  }

  function keyRow(keyName, labelKey, settingKey) {
    return el('li', {}, [
      keyInput(settings[settingKey], (value) => save({ [settingKey]: value })),
      document.createTextNode(t(labelKey)),
    ]);
  }

  function controlsSection() {
    const isDefault = settings.controls === 'default';
    const children = [];

    children.push(
      radioRow(t('settings_controls_controls'), 'controls', [
        {
          value: 'default',
          text: t('settings_controls_controls_default'),
          checked: isDefault,
          onChange: (value) => {
            save({ controls: value });
            render();
          },
        },
        {
          value: 'enhanced',
          text: t('settings_controls_controls_enhanced'),
          checked: !isDefault,
          onChange: (value) => {
            save({ controls: value });
            render();
          },
        },
      ])
    );

    const descriptions = el('div', { style: 'margin-bottom: 20px' });

    descriptions.appendChild(document.createTextNode(t('settings_controls_default')));
    descriptions.appendChild(
      el('ul', {}, [
        el('li', { text: t('settings_controls_default_mouseWheel') }),
        el('li', { text: t('settings_controls_default_ctrlMousewheel') }),
      ])
    );

    descriptions.appendChild(document.createTextNode(t('settings_controls_enhanced')));
    descriptions.appendChild(
      el('ul', {}, [
        el('li', { text: t('settings_controls_enhanced_mousewheel') }),
        el('li', { text: t('settings_controls_enhanced_ctrlMousewheel') }),
      ])
    );

    descriptions.appendChild(document.createTextNode(t('settings_controls_all')));
    const all = el('ul', {}, [
      el('li', { text: t('settings_controls_all_leftClick') }),
      el('li', { text: t('settings_controls_all_leftDrag') }),
      el('li', { text: t('settings_controls_all_altLeftDrag') }),
      el('li'),
      el('li', { text: t(isDefault ? 'settings_controls_all_mousewheelDefault' : 'settings_controls_all_mousewheelEnhanced') }),
      el('li', { text: t(isDefault ? 'settings_controls_all_ctrlMousewheelDefault' : 'settings_controls_all_ctrlMousewheelEnhanced') }),
      el('li', { text: t('settings_controls_all_shiftMousewheel') }),
      el('li', { text: t('settings_controls_all_altMousewheel') }),
      el('li'),
      keyRow('flipHorizontallyKey', 'settings_controls_all_flipHorizontally', 'flipHorizontallyKey'),
      keyRow('flipVerticallyKey', 'settings_controls_all_flipVertically', 'flipVerticallyKey'),
      el('li'),
      keyRow('rotateCounterClockwiseKey', 'settings_controls_all_rotateCounterClockwise', 'rotateCounterClockwiseKey'),
      keyRow('rotateClockwiseKey', 'settings_controls_all_rotateClockwise', 'rotateClockwiseKey'),
      el('li'),
      keyRow('pixelateKey', 'settings_controls_all_pixelate', 'pixelateKey'),
      keyRow('showCheckeredBackgroundKey', 'settings_controls_all_showCheckeredBackground', 'showCheckeredBackgroundKey'),
      el('li'),
      keyRow('moveViewUpKey', 'settings_controls_all_moveViewUp', 'moveViewUpKey'),
      keyRow('moveViewDownKey', 'settings_controls_all_moveViewDown', 'moveViewDownKey'),
      keyRow('moveViewLeftKey', 'settings_controls_all_moveViewLeft', 'moveViewLeftKey'),
      keyRow('moveViewRightKey', 'settings_controls_all_moveViewRight', 'moveViewRightKey'),
      el('li'),
      keyRow('closeImageOverlayKey', 'settings_controls_all_closeImageOverlay', 'closeImageOverlayKey'),
    ]);
    descriptions.appendChild(all);
    children.push(descriptions);

    children.push(
      checkboxRow(t('settings_controls_invertZoomScroll'), settings.invertZoomScroll, (checked) =>
        save({ invertZoomScroll: checked })
      )
    );
    children.push(
      checkboxRow(t('settings_controls_invertVerticalScroll'), settings.invertVerticalScroll, (checked) =>
        save({ invertVerticalScroll: checked })
      )
    );
    children.push(
      checkboxRow(t('settings_controls_invertHorizontalScroll'), settings.invertHorizontalScroll, (checked) =>
        save({ invertHorizontalScroll: checked })
      )
    );
    children.push(
      checkboxRow(t('settings_controls_invertRotateScroll'), settings.invertRotateScroll, (checked) =>
        save({ invertRotateScroll: checked })
      )
    );

    return el('div', {}, children);
  }

  /* ---------------------------------------------------------------- */
  /* Page                                                             */
  /* ---------------------------------------------------------------- */

  function render() {
    if (!root) return;
    closePicker();

    const content = el('div', {}, [
      heading(t('settings_preferences_heading')),
      backgroundModeRow(),
      backgroundColorSvgRow(),
      startZoomRow(),
      positionRow(),
      menuItemToggleRow(t('settings_preferences_openInCurrentTab'), 'openInCurrentTabShown', 'openInCurrentTab'),
      checkboxRow(t('settings_preferences_closeOverlayOnBackgroundClick'), settings.closeOverlayOnBackgroundClick, (checked) =>
        save({ closeOverlayOnBackgroundClick: checked })
      ),
      checkboxRow(t('settings_preferences_keepInsideViewport'), settings.keepInsideViewport, (checked) =>
        save({ keepInsideViewport: checked })
      ),
      checkboxRow(t('settings_preferences_enableSmoothActions'), settings.enableSmoothActions, (checked) =>
        save({ enableSmoothActions: checked })
      ),
      enhanceImagesSection(),
      menuItemToggleRow(t('settings_preferences_viewInCurrentTab'), 'viewInCurrentTabShown', 'viewInCurrentTab'),
      heading(t('settings_controls_heading')),
      controlsSection(),
    ]);

    const scroll = window.scrollY;
    root.textContent = '';
    root.append(titleBar(), tabs('options'), content);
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