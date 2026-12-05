/*
 * Enhanced Image Viewer — contact page.
 *
 * Static page listing the ways to reach the developer.
 */

'use strict';

(() => {
  const t = (key) => chrome.i18n.getMessage(key);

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

  function start() {
    const root = document.getElementById('contact-spa');
    if (!root) return;

    const links = el('ul', {}, [
      el('li', {}, [
        el('a', {
          text: t('contact_chromeWebStore'),
          attrs: {
            href: 'https://chromewebstore.google.com/detail/gefiaaeadjbmhjndnhedfccdjjlgjhho/support',
            target: '_blank',
          },
        }),
      ]),
      el('li', {}, [
        el('a', {
          text: t('contact_feedbackForm'),
          attrs: {
            href: 'https://docs.google.com/forms/d/e/1FAIpQLSdlurOzYe664eJB-Kcl4yTya-iT7qSYc63RPoE-Xb-RJJQPgw/viewform',
            target: '_blank',
          },
        }),
      ]),
      el('li', {}, [
        el('a', {
          text: 'branimir.klaric.bk@gmail.com',
          attrs: { href: 'mailto:branimir.klaric.bk@gmail.com' },
        }),
      ]),
    ]);

    root.append(titleBar(), tabs('contact'), el('p', { text: t('contact_feedback') }), links);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();