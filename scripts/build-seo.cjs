/* Run after editing product copy or cart prices: node scripts/build-seo.cjs */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const products = require('../seo/catalog.cjs');
const pricing = require('../cart-pricing.js');
const origin = 'https://mv-teplo.ru';
const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');
const url = p => `${origin}/podarki/${p.slug}/`;
const links = current => products.filter(p => p !== current).map(p => `<a href="/podarki/${p.slug}/">${esc(p.short)}</a>`).join('\n');
const logo = '<svg viewBox="112 372 1030 740" role="img" aria-label="Teplo — мастерская воспоминаний"><image href="/assets/teplo-photo-garland.png" width="1254" height="1254"/></svg>';
// Build links to the same product and size options as the workshop.
function orderUrl(p, format = p.format) {
  const params = new URLSearchParams({product:p.product});
  if (p.material) params.set('material',p.material);
  if (format) params.set('format',format);
  return `/?${params}#constructor`;
}
function guideStep(p, [title, body, format]) {
  let link = '';
  if (format) {
    const formats = p.product === 'magnet' ? pricing.magnets : p.material === 'matte' ? pricing.matteCardFormats : null;
    if (formats && !Object.hasOwn(formats,format)) throw Error(`Unknown format for ${p.slug}: ${format}`);
    const cost = pricing.money(pricing.unitPrice({...p, format}));
    const label = format.replace(' (рекомендуем)', '');
    link = `<p><a href="${esc(orderUrl(p,format))}">${esc(label)} — ${esc(cost)}</a></p>`;
  }
  return `<article><h3>${esc(title)}</h3><p>${esc(body)}</p>${link}</article>`;
}
function magnetPrices() {
  const groups = new Map();
  for (const [size, cost] of Object.entries(pricing.magnets)) {
    if (!groups.has(cost)) groups.set(cost, []);
    groups.get(cost).push(size.replace(' (рекомендуем)', ''));
  }
  return [...groups].map(([cost, sizes]) => `<p>${esc(pricing.money(cost))} — ${esc(sizes.join(', '))}.</p>`).join('');
}
for (const p of products) {
  const matteCard = p.product === 'paper' && p.material === 'matte';
  const variants = matteCard ? Object.keys(pricing.matteCardFormats) : p.product === 'garland' ? ['5','10'] : [p.format || ''];
  const offers = variants.map(format => ({'@type':'Offer',url:url(p),name:p.product === 'garland' ? `${format} иллюстраций` : matteCard ? p.name+' · '+format : p.name,priceCurrency:'RUB',price:pricing.unitPrice({...p,format})/100,seller:{'@id':`${origin}/#organization`}}));
  const schema = {'@context':'https://schema.org','@graph':[
    {'@type':'Organization','@id':`${origin}/#organization`,name:'Teplo',alternateName:['MV Тепло','MV Teplo'],url:`${origin}/`},
    {'@type':'Product','@id':`${url(p)}#product`,name:p.name,description:p.description,image:[`${origin}/assets/${p.image}`],brand:{'@type':'Brand',name:'Teplo'},offers},
    {'@type':'BreadcrumbList',itemListElement:[{'@type':'ListItem',position:1,name:'MV Тепло',item:`${origin}/`},{'@type':'ListItem',position:2,name:p.short,item:url(p)}]}
  ]};
  const priceHtml = offers.map((o,i) => `<p class="price">${esc(pricing.money(o.price*100))}<small>${matteCard ? esc(variants[i]) : p.product === 'garland' ? `${variants[i]} иллюстраций` : p.product === 'magnet' ? 'за магнит 6 × 9 см' : p.product === 'digital' ? 'за отдельную HD-версию' : 'за штуку'}</small></p>`).join('');
  const order = orderUrl(p);
  const sizes = p.product === 'magnet'
    ? `<details><summary>Сколько стоят разные размеры?</summary>${magnetPrices()}</details>` : '';
  const delivery = p.product === 'digital'
    ? '<p>Это электронный файл: доставка и пункт выдачи не нужны. Скачать HD-версию можно после оплаты заказа.</p>'
    : '<p>Доставка по России в ПВЗ Яндекса. Выберите пункт выдачи в корзине, чтобы узнать стоимость и ориентировочный срок.</p><p>Для физического заказа нужно от 3 любых изделий или одна арт-гирлянда. Обычная упаковка бесплатна; подарочную можно выбрать в корзине.</p>';
  const html = `<!doctype html>
<html lang="ru"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(p.title)}</title><meta name="description" content="${esc(p.description)}">
<link rel="canonical" href="${url(p)}"><meta name="robots" content="index,follow,max-image-preview:large">
<meta name="theme-color" content="#fff8ec">
<meta property="og:type" content="website"><meta property="og:site_name" content="MV Тепло"><meta property="og:locale" content="ru_RU">
<meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.description)}"><meta property="og:url" content="${url(p)}">
<meta property="og:image" content="${origin}/assets/${p.image}"><meta property="og:image:alt" content="${esc(p.alt)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.png?v=teplo2" sizes="120x120" type="image/png"><link rel="icon" href="/favicon.ico?v=teplo2" sizes="16x16 32x32 48x48" type="image/x-icon">
<link rel="stylesheet" href="/catalog.css?v=seo1"><script type="application/ld+json">${json(schema)}</script>
</head><body>
<a class="skip" href="#product">Перейти к подарку</a>
<header class="site-header"><div class="wrap header-inner"><a class="brand" href="/" aria-label="Teplo — на главную">${logo}</a><nav class="site-nav" aria-label="Основная навигация"><a href="/#collection">Все подарки</a><a href="/#feedback">Отзывы</a><a href="/#questions">Вопросы</a></nav></div></header>
<main id="product" class="wrap">
<nav class="breadcrumbs" aria-label="Хлебные крошки"><a href="/">MV Тепло</a><span aria-hidden="true">/</span><a href="/#collection">Подарки</a><span aria-hidden="true">/</span><span aria-current="page">${esc(p.short)}</span></nav>
<section class="product-hero" aria-labelledby="product-title">
<figure class="product-photo ${p.product === 'digital' ? 'is-digital' : p.product === 'garland' ? 'is-garland' : ''}"><img src="/assets/${p.image}" width="${p.width}" height="${p.height}" alt="${esc(p.alt)}" fetchpriority="high"><figcaption>Пример оформления. В вашем подарке будет ваша история.</figcaption></figure>
<div class="product-info"><p class="eyebrow">Teplo · мастерская воспоминаний</p><h1 id="product-title">${esc(p.name)}</h1><p class="lead">${esc(p.lead)}</p><ul class="specs">${p.specs.map(s=>`<li>${esc(s)}</li>`).join('')}</ul><div class="prices">${priceHtml}</div>${p.product === 'digital' ? '' : '<p class="purchase-note">' + (p.product === 'garland' ? 'Можно заказать одну гирлянду.' : 'Заказ от 3 изделий — одинаковых или разных. С арт-гирляндой можно меньше.') + '</p>'}<a class="button" href="${esc(order)}">${p.product === 'garland' ? 'Собрать свою гирлянду' : 'Создать свой подарок'}</a><p class="purchase-note">${p.product === 'digital' ? 'Можно заказать отдельно, без физических изделий.' : 'HD-копия иллюстрации — в подарок. '}<a href="#delivery">${p.product === 'digital' ? 'Как получить файл' : 'Условия заказа и доставки'}</a></p></div>
</section>
<section class="story" aria-labelledby="story-title"><h2 id="story-title">${esc(p.heading)}</h2><div class="prose">${p.paragraphs.map(t=>`<p>${esc(t)}</p>`).join('')}</div></section>
</main>
<section class="how" aria-labelledby="how-title"><div class="wrap"><h2 id="how-title">${esc(p.guide)}</h2><div class="steps">
${p.steps.map(step => guideStep(p,step)).join('\n')}
</div></div></section>
<div class="wrap"><section class="details"><div class="detail-grid"><div id="delivery"><h2>${p.product === 'digital' ? 'Получение HD-файла' : 'Заказ и доставка'}</h2>${delivery}</div><div><h2>Перед заказом</h2>${sizes}${p.faq.map(([q,a])=>`<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div></div></section><section class="final-cta"><h2>У вас есть фотография с историей?</h2><a class="button" href="${esc(order)}">Открыть конструктор</a></section></div>
<footer class="site-footer"><div class="wrap"><h2>Другие подарки из ваших фото</h2><nav class="catalog-links" aria-label="Другие подарки">${links(p)}</nav><div class="footer-line"><p>© Teplo, 2026 · Мастерская воспоминаний</p><p><a href="/#feedback">Отзывы и предложения</a> · <a href="/#questions">Вопросы</a></p></div></div></footer>
</body></html>\n`;
  const dir = path.join(root,'podarki',p.slug);
  fs.mkdirSync(dir,{recursive:true}); fs.writeFileSync(path.join(dir,'index.html'),html);
}
// No guessed lastmod timestamps: only canonical public landing pages belong here.
const locations = [`${origin}/`, ...products.map(url)];
fs.writeFileSync(path.join(root,'sitemap.xml'),`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${locations.map(loc=>`  <url><loc>${loc}</loc></url>`).join('\n')}\n</urlset>\n`);
fs.writeFileSync(path.join(root,'robots.txt'),`User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`);

// Keep the visible example orders in index.html in sync with the real cart.
// Commit the regenerated home page along with any catalogue or pricing changes.
function refreshHome() {
  const file = path.join(root, 'index.html');
  let html = fs.readFileSync(file, 'utf8');
  const orders = {
    file: [{product:'digital'}],
    garland: [{product:'garland', format:'5', artworks:[]}],
    cards: [{product:'paper', material:'matte', format:'10 × 15 см', qty:3}],
    trio: [{product:'frame'}, {product:'magnet',format:'6 × 9 см (рекомендуем)'}, {product:'keychain'}],
  };
  for (const [id, items] of Object.entries(orders)) {
    const {canOrder, total, discount, promotions} = pricing.calculate(items);
    if (!canOrder || total <= 0) throw Error(`Invalid gift estimate: ${id}`);
    const value = esc(pricing.money(total));
    const label = discount ? `${value}<small>со скидкой ${esc(promotions[0].rate)}%</small>` : value;
    const field = new RegExp(`(<dd class="gift-total" data-estimate="${id}">)[\\s\\S]*?(</dd>)`, 'g');
    if (html.match(field)?.length !== 1) throw Error(`Expected one gift estimate: ${id}`);
    html = html.replace(field, (_, start, end) => start + label + end);
  }

  // The list follows the order of the public catalogue links, excluding builder parameters.
  const navigation = html.match(/<div class="product-details-links">([\s\S]*?)<\/div>/)?.[1] || '';
  const links = [...navigation.matchAll(/<a href="(\/podarki\/[^"]+\/)">/g)];
  const entries = links.map(([, href], i) => {
    const product = products.find(p => url(p) === origin + href);
    if (!product) throw Error(`Unknown gift page: ${href}`);
    return {'@type':'ListItem',position:i+1,name:product.short,url:url(product)};
  });
  if (new Set(entries.map(e => e.url)).size !== products.length || entries.length !== products.length)
    throw Error('Home catalogue links and public gift pages differ');
  const list = {'@context':'https://schema.org','@type':'ItemList','@id':origin+'/#collection',
    name:'Подарки из ваших фотографий',numberOfItems:entries.length,itemListElement:entries};
  const tag = /(<script id="gift-list" type="application\/ld\+json">)[\s\S]*?(<\/script>)/g;
  if (html.match(tag)?.length !== 1) throw Error('Expected one gift list on home page');
  html = html.replace(tag, (_, start, end) => start + json(list) + end);
  fs.writeFileSync(file,html);
}
refreshHome();
console.log(`Generated ${products.length} product pages and sitemap (${locations.length} URLs).`);
