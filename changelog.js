/*
 * Enhanced Image Viewer — changelog page.
 *
 * Renders the version history, the "show notification on update" toggle and a
 * link to the contact page. Reads/writes chrome.storage.sync like the original.
 */

'use strict';

(() => {
  const t = (key, substitutions) => chrome.i18n.getMessage(key, substitutions);

  const DEFAULT_SETTINGS = {
    showChangelogOnUpdate: true,
  };

  const VERSIONS = [
    { version: '6.21', date: [2026, 5, 11], entries: ['changelog_621_1', 'changelog_621_2'] },
    { version: '6.20', date: [2026, 3, 26], entries: ['changelog_620_1', 'changelog_620_2', 'changelog_620_3', 'changelog_620_4'] },
    { version: '6.19', date: [2026, 3, 17], entries: ['changelog_619_1', 'changelog_619_2', 'changelog_619_3'] },
    { version: '6.18', date: [2026, 0, 25], entries: ['changelog_618_1'] },
    { version: '6.17', date: [2026, 0, 17], entries: ['changelog_617_1'] },
    { version: '6.16', date: [2026, 0, 13], entries: ['changelog_616_1'] },
    { version: '6.15', date: [2026, 0, 8], entries: ['changelog_615_1', 'changelog_615_2'] },
    {
      version: '6.14',
      date: [2025, 11, 18],
      entries: ['changelog_614_1'],
      groups: [
        { title: 'Instagram', entries: ['changelog_614_instagram_1', 'changelog_614_instagram_2'] },
        { title: 'X', entries: ['changelog_614_x_1', 'changelog_614_x_2', 'changelog_614_x_3'] },
        { title: 'Pixiv', entries: ['changelog_614_pixiv_1'] },
        { title: 'Fandom', entries: ['changelog_614_fandom_1', 'changelog_614_fandom_2'] },
      ],
    },
    { version: '6.13', date: [2025, 11, 8], entries: ['changelog_613_1', 'changelog_613_2', 'changelog_613_3'] },
    { version: '6.12', date: [2025, 10, 22], entries: ['changelog_612_1', 'changelog_612_2'] },
    { version: '6.11', date: [2025, 10, 15], entries: ['changelog_611_1'] },
    { version: '6.10', date: [2025, 10, 5], entries: ['changelog_610_1'] },
    { version: '6.9', date: [2025, 9, 14], entries: ['changelog_69_1'] },
    { version: '6.8', date: [2025, 9, 11], entries: ['changelog_68_1', 'changelog_68_2', 'changelog_68_3'] },
    { version: '6.7', date: [2025, 9, 7], entries: ['changelog_67_1'] },
    { version: '6.6', date: [2025, 8, 27], entries: ['changelog_66_1'] },
    { version: '6.5', date: [2025, 8, 25], entries: ['changelog_65_1'] },
    { version: '6.4', date: [2025, 8, 24], entries: ['changelog_64_1', 'changelog_64_2', 'changelog_64_3', 'changelog_64_4', 'changelog_64_5'] },
    { version: '6.3', date: [2025, 7, 15], entries: ['changelog_63_1'] },
    { version: '6.2', date: [2025, 7, 12], entries: ['changelog_62_1', 'changelog_62_2', 'changelog_62_3', 'changelog_62_4'] },
    { version: '6.1', date: [2025, 7, 6], entries: ['changelog_61_1', 'changelog_61_2'] },
    { version: '6.0', date: [2025, 7, 3], entries: ['changelog_60_1', 'changelog_60_2', 'changelog_60_3'] },
  ];

  const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });

  function el(tag, { className, text, attrs } = {}, children = []) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (attrs) {
      for (const [name, value] of Object.entries(attrs)) {
        node.setAttribute(name, value);
      }
    }
    if (text !== undefined) node.textContent = text;
    for (const child of children) node.appendChild(child);
    return node;
  }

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

  function versionHeading(entry) {
    const date = new Date(entry.date[0], entry.date[1], entry.date[2]);
    return el('h2', {
      className: 'heading',
      text: t('changelog_version') + ' ' + entry.version + ' \u2022 ' + dateFormatter.format(date),
    });
  }

  function render(settings) {
    const root = document.getElementById('changelog-spa');
    if (!root) return;
    root.textContent = '';

    const checkbox = el('input', { attrs: { type: 'checkbox' } });
    checkbox.checked = settings.showChangelogOnUpdate;
    checkbox.addEventListener('change', () => {
      chrome.storage.sync.set({ showChangelogOnUpdate: checkbox.checked });
    });

    const toggleRow = el('label', { className: 'option', attrs: { style: 'margin: 20px 0' } }, [
      document.createTextNode(t('changelog_showNotificationOnUpdate')),
      checkbox,
    ]);

    const contactLine = el('p', { className: 'call' }, [
      document.createTextNode(t('changelog_haveAnIdea') + ' '),
      el('a', { text: t('changelog_letMeKnow'), attrs: { href: '/contact.html' } }),
    ]);

    const content = el('div', {}, [toggleRow, contactLine]);

    for (const entry of VERSIONS) {
      content.appendChild(versionHeading(entry));
      for (const key of entry.entries) {
        content.appendChild(el('p', { text: t(key) }));
      }
      if (entry.groups) {
        const list = el('ul');
        for (const group of entry.groups) {
          const sublist = el('ul');
          for (const key of group.entries) {
            sublist.appendChild(el('li', { text: t(key) }));
          }
          list.appendChild(el('li', {}, [document.createTextNode(group.title), sublist]));
        }
        content.appendChild(list);
      }
    }

    root.append(titleBar(), tabs('changelog'), content);
  }

  function start() {
    chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
      if (chrome.runtime.lastError) {
        console.error('Error getting data from storage', chrome.runtime.lastError.message);
        render({ ...DEFAULT_SETTINGS });
        return;
      }
      render({ ...DEFAULT_SETTINGS, ...items });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();