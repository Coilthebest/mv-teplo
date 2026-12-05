/* All money is stored in kopeks. One source of truth for the catalogue and cart. */
(function (root) {
  'use strict';
  const prices = Object.freeze({ frame: 76000, paper: 35000, mattePaper: 38000, keychain: 65000, tshirt: 287000, digital: 49900 });
  const matteCardFormats = Object.freeze({
    '10 × 15 см': prices.mattePaper,
    '10 × 15 см (формат открытки)': 58000,
  });
  const magnets = Object.freeze({
    '3 × 3 см': 57000, '5 × 5 см': 57000, '5 × 7 см': 57000, '5 × 9 см': 57000,
    '7 × 10 см': 65000, '8 × 8 см': 57000, '10 × 10 см': 57000,
    '7 × 5 см': 57000, '6 × 9 см (рекомендуем)': 57000, '10 × 7 см': 65000, '13 × 9 см': 70000, '15 × 10 см': 75000 });
  const garlands = Object.freeze({ 5: 89000, 10: 135000 });
  const giftPapers = Object.freeze({
    'gift-gingerbread': 'Зелёная с пряниками',
    'gift-kraft': 'Крафт с новогодними носочками',
    'gift-stars': 'Синяя с золотыми ёлками',
  });
  const giftPrice = 37000;
  const packaging = Object.freeze({ ordinary: 0, gift: giftPrice,
    ...Object.fromEntries(Object.keys(giftPapers).map(id => [id, giftPrice])) });
  function packagingLabel(pack) {
    if (Object.hasOwn(giftPapers, pack)) return 'Подарочная · ' + giftPapers[pack];
    return pack === 'gift' ? 'Подарочная VIP' : 'Обычная';
  }
  const names = Object.freeze({ frame: 'Фото в рамке', magnet: 'Магнит акриловый (Premium)', keychain: 'Брелок', paper: 'Наклейка', garland: 'Арт-гирлянда воспоминаний', tshirt: 'Футболка', digital: 'Электронная версия в HD-качестве' });
  const quantity = value => Math.max(1, Math.min(99, Math.trunc(Number(value)) || 1));
  const money = value => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', minimumFractionDigits: value % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(value / 100);
  function unitPrice(item) {
    if (item.product === 'paper' && item.material === 'matte') {
      return Object.hasOwn(matteCardFormats, item.format) ? matteCardFormats[item.format] : prices.mattePaper;
    }
    if (item.product === 'garland') return Object.hasOwn(garlands, item.format) ? garlands[item.format] : 0;
    return item.product === 'magnet' ? magnets[item.format] ?? magnets['6 × 9 см (рекомендуем)'] : prices[item.product] ?? 0;
  }
  function productName(item) {
    if (item.product === 'paper' && item.material === 'matte') return 'Матовая карточка';
    return names[item.product] || 'Изделие';
  }
  function calculate(items, pack = 'ordinary', promo = null) {
    const rows = items.map(item => ({ ...item, qty: item.product === 'digital' ? 1 : quantity(item.qty), unit: unitPrice(item), discount: 0 }));
    const physical = rows.filter(row => row.product !== 'digital');
    const physicalCount = physical.reduce((sum, row) => sum + row.qty, 0);
    const artworkKeys = new Set((physicalCount ? rows : []).flatMap(row => row.product === 'garland' ? row.artworks.map(art => art.artworkKey) : [row.artworkKey]));
    const gifts = rows.filter(row => row.product === 'digital' && artworkKeys.has(row.artworkKey));
    gifts.forEach(row => { row.discount = row.unit; row.freeDigital = true; });
    const types = new Set(physical.map(row => row.product));
    const hasTrio = ['frame', 'magnet', 'keychain'].every(product => types.has(product));
    const bundleRate = hasTrio ? (types.has('tshirt') ? 15 : 10) : 0;
    const cartRate = Math.max(bundleRate, promo?.rate || 0);
    const promotions = [];
    const paidFiles = rows.filter(row => row.product === 'digital' && !row.freeDigital);
    // Previous carts stored the generated image hash as the first part of the artwork key.
    function imageKey(row) {
      try { return JSON.parse(row.artworkKey)[0] || row.artworkKey; }
      catch { return row.artworkKey; }
    }
    const sourceByArtwork = new Map(rows.filter(row => row.photoHash).map(row => [imageKey(row), row.photoHash]));
    const differentPhotos = new Set(paidFiles.map(row => row.photoHash || sourceByArtwork.get(imageKey(row)) || imageKey(row))).size;
    const hdOffer = differentPhotos >= 10;
    let cartSaving = 0;
    let hdSaving = 0;
    for (const row of rows) {
      if (row.freeDigital) continue;
      if (hdOffer && row.product === 'digital') {
        row.discount = Math.round(row.unit * 0.5);
        hdSaving += row.discount;
      } else if (cartRate) {
        row.discount = Math.round(row.unit * cartRate / 100) * row.qty;
        cartSaving += row.discount;
      }
    }
    if (cartSaving) promotions.push({ rate: cartRate, count: 1, discount: cartSaving, name: promo && promo.rate >= bundleRate ? 'Промокод «' + promo.code + '»' : 'Скидка за набор' });
    if (hdSaving) promotions.push({ rate: 50, count: 1, discount: hdSaving, name: 'Электронные версии HD · от 10 разных фото' });
    const subtotal = rows.reduce((sum, row) => sum + row.unit * row.qty, 0);
    const discount = rows.reduce((sum, row) => sum + row.discount, 0);
    const packagingCost = physicalCount ? packaging[pack] ?? packaging.ordinary : 0;
    const total = subtotal - discount + packagingCost;
    const missing = physicalCount && !types.has('garland') ? Math.max(0, 3 - physicalCount) : 0;
    return { rows, physicalCount, digitalCount: rows.length - physical.length, giftCount: artworkKeys.size, promotions, subtotal, discount, packagingCost, total, missing, canOrder: rows.length > 0 && missing === 0 };
  }
  const api = Object.freeze({ prices, matteCardFormats, magnets, garlands, packaging, giftPapers, packagingLabel, names, quantity, money, unitPrice, productName, calculate });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TeploPricing = api;
})(typeof window === 'undefined' ? globalThis : window);
