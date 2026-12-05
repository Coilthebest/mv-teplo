function buildSaleReceipt(cart, email, vatCode, productName) {
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(email.trim())) {
    throw Object.assign(new Error('Укажите электронную почту для кассового чека.'), {code:'INPUT'});
  }
  if (!Number.isInteger(vatCode) || vatCode < 1 || vatCode > 12) throw Error('Receipt VAT setting is missing');
  const items = [];
  let total = 0;
  function add(description, quantity, unit, digital, service = false) {
    if (!Number.isSafeInteger(unit) || unit < 0 || !Number.isSafeInteger(quantity) || quantity <= 0) throw Error('Invalid receipt line');
    if (!unit) return;
    total += quantity * unit;
    items.push({description, quantity: String(quantity), amount:{value:(unit/100).toFixed(2),currency:'RUB'},
      vat_code:vatCode, payment_mode:digital?'full_payment':'full_prepayment',
      payment_subject:service?'service':digital?'intellectual_activity':'commodity', measure:'piece'});
  }
  for (const row of cart.rows) {
    add(productName(row), row.qty, row.unit - row.discount / row.qty, row.product === 'digital');
  }
  if (cart.packagingCost) add('Подарочная упаковка', 1, cart.packagingCost, false);
  if (cart.deliveryCost) add('Доставка до пункта выдачи', 1, cart.deliveryCost, false, true);
  if (!items.length || total !== cart.total) throw Error('Receipt and payment totals differ');
  return {customer:{email:email.trim()}, items};
}

module.exports = buildSaleReceipt;
