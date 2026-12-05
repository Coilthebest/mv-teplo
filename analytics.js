'use strict';

(() => {
  const ID = 114900857;
  const KEY = 'teplo-analytics-choice-v1';
  const site = 'https://mv-teplo.ru';
  const url = new URL(location.href);
  if (url.origin !== site || url.hash === '#payment-return') return;
  const publicPage = /^\/(?:index\.html|privacy\.html|podarki\/[a-z-]+\/(?:index\.html)?)?$/.test(url.pathname);
  if (!publicPage) return;
  const tags = new Set(['utm_source','utm_medium','utm_campaign','utm_content','utm_term','utm_id','yclid']);
  const safeValue = /^[a-z0-9._~-]{1,100}$/i;
  const clean = new URL(url.pathname.replace(/index\.html$/, ''), site);
  let safe = !url.hash || /^#(?:constructor|collection|feedback|questions|document|product|analytics-privacy)$/.test(url.hash);
  const product = url.searchParams.get('product');
  const products = new Set(['frame','keychain','magnet','tshirt','paper','digital','garland']);
  const formats = {
    keychain: ['Акриловый · 40 × 56 мм'],
    magnet: ['6 × 9 см (рекомендуем)'],
    garland: ['5','10']
  };
  const direct = /^\d{6,32}$/.test(url.searchParams.get('yclid') || '') ||
    (/^(?:yandex|yandex_direct|direct)$/i.test(url.searchParams.get('utm_source') || '') &&
     /^(?:cpc|ppc)$/i.test(url.searchParams.get('utm_medium') || ''));
  function allowedTag(key, value) {
    if (!tags.has(key)) return false;
    if (safeValue.test(value) && (key === 'yclid' || !/^\d{7,}$/.test(value))) return true;
    if (!direct) return false;
    if (['utm_campaign','utm_content','utm_id'].includes(key) && /^\d{1,12}$/.test(value)) return true;
    // Direct keywords can contain Cyrillic and spaces, but never send email or phone-like values.
    return key === 'utm_term' && /^[a-zа-яё][a-zа-яё -]{0,99}$/i.test(value);
  }
  for (const [key, value] of url.searchParams) {
    if (allowedTag(key, value)) { clean.searchParams.set(key, value); continue; }
    // Storefront parameters select a product only and are never passed to Metrica.
    if (key === 'promo' && value === 'ts') continue;
    if (key === 'product' && products.has(value)) continue;
    if (key === 'format' && Object.hasOwn(formats, product) && formats[product].includes(value)) continue;
    if (key === 'material' && product === 'paper' && ['matte','sticker'].includes(value)) continue;
    safe = false;
  }
  let referer = '';
  try {
    const from = new URL(document.referrer);
    if (/^https?:$/.test(from.protocol)) referer = from.origin + '/';
  } catch {}
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  let choice = read(), started = false, tag;
  const ym = (...args) => window.ym(ID, ...args);
  function start() {
    if (!safe || started || choice !== 'yes' || window.ym) return;
    started = true;
    window.ym = function () { (window.ym.a = window.ym.a || []).push(arguments); };
    window.ym.l = Date.now();
    ym('init', {defer:true, clickmap:false, trackLinks:false, trackHash:false, webvisor:false,
      accurateTrackBounce:false, ecommerce:false, disableYtm:true});
    ym('hit', clean.href, {title:document.title, referer});
    tag = document.createElement('script');
    tag.async = true;
    tag.referrerPolicy = 'no-referrer';
    tag.src = 'https://mc.yandex.ru/metrika/tag.js';
    document.head.append(tag);
  }
  function stop() {
    if (!started) return;
    started = false;
    if (tag) tag.remove();
    if (window.ym?.a) window.ym.a.length = 0;
    else if (typeof window.ym === 'function') ym('destruct');
  }
  const events = new Set(['illustration_ready','add_to_cart']);
  window.TeploAnalytics = Object.freeze({event(name) {
    if (started && choice === 'yes' && events.has(name)) ym('reachGoal', name);
  }});
  const el = (name, value, className) => {
    const node = document.createElement(name);
    if (value) node.textContent = value;
    if (className) node.className = className;
    return node;
  };
  const button = (label, fn) => {
    const b = el('button', label); b.type = 'button'; b.addEventListener('click', fn); return b;
  };
  const panel = el('section', '', 'teplo-analytics-panel');
  panel.setAttribute('aria-label', 'Настройки статистики');
  panel.hidden = !!choice;
  const copy = el('p', 'Разрешить статистику посещений? Отказ не влияет на работу сайта. ');
  const info = el('a','Подробнее'); info.href = '/privacy.html#analytics-privacy'; copy.append(info);
  const actions = el('div', '', 'teplo-analytics-actions');
  const settings = button('Настройки статистики', () => {
    panel.hidden = false;
    panel.scrollIntoView({block:'center'});
    no.focus({preventScroll:true});
  });
  settings.className = 'teplo-analytics-settings';
  function select(value) {
    const wasRunning = started;
    choice = value;
    try { localStorage.setItem(KEY,value); } catch {}
    panel.hidden = true;
    if (value === 'yes') start();
    else {
      stop();
      if (wasRunning || window.ym) location.reload();
    }
  }
  const no = button('Нет, спасибо', () => select('no'));
  const yes = button('Разрешить', () => select('yes'));
  actions.append(no,yes);
  panel.append(copy,actions);
  const header = document.querySelector('header');
  if (header) header.after(panel); else document.body.prepend(panel);
  const footer = document.querySelector('footer');
  if (footer) footer.append(settings); else document.body.append(settings);
  window.addEventListener('storage', e => {
    if (e.key !== KEY && e.key !== null) return;
    if (read() === 'yes' && choice !== 'yes') location.reload();
    if (read() !== 'yes' && choice === 'yes') { choice = read(); stop(); location.reload(); }
  });
  start();
})();
