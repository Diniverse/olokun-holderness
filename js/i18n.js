// Interface labels. English is the source. A site can add a second language
// file (e.g. i18n/yo.json for Oreta); if none exists, labels show English only.
// Second-language values starting with "[" are placeholders, never machine
// translations.

let EN = {};
let SECOND = null; // { code, strings } or null

export async function loadI18n(base = '', second = null) {
  EN = await fetch(base + 'i18n/en.json').then(r => r.json()).catch(() => ({}));
  SECOND = null;
  if (second) {
    const strings = await fetch(`${base}i18n/${second}.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (strings) SECOND = { code: second, strings };
  }
}

export const en = (key, fallback = key) => EN[key] ?? fallback;

export const isPending = value => !value || String(value).startsWith('[');

/** A label: English, plus the second language beneath when the site has one. */
export function bi(key, fallback, { inline = false } = {}) {
  const wrap = document.createElement('span');
  wrap.className = 'bi' + (inline ? ' inline' : '');
  const e = document.createElement('span');
  e.className = 'en';
  e.textContent = en(key, fallback);
  wrap.append(e);
  if (!SECOND) return wrap;
  const y = document.createElement('span');
  const v = SECOND.strings[key];
  if (isPending(v)) {
    y.className = 'yo pending';
    y.textContent = `[${SECOND.code.toUpperCase()}]`;
    y.title = `${v || 'placeholder'}: label pending, to be supplied and verified by the author`;
    y.setAttribute('aria-label', 'Second-language label pending');
  } else {
    y.className = 'yo';
    y.lang = SECOND.code;
    y.textContent = v;
  }
  wrap.append(y);
  return wrap;
}

/** Upgrade static markup.
 *  [data-bi]   — the element is replaced by a label.
 *  [data-i18n] — the element keeps its role; its content becomes a label. */
export function applyStatic(root = document) {
  root.querySelectorAll('[data-bi]').forEach(el => {
    el.replaceWith(bi(el.dataset.bi, el.textContent.trim(), { inline: el.classList.contains('inline') }));
  });
  root.querySelectorAll('[data-i18n]').forEach(el => {
    el.replaceChildren(bi(el.dataset.i18n, el.textContent.trim(), { inline: el.dataset.i18nInline !== undefined }));
  });
}
