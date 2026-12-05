'use strict';
// Patch the deployed function in place, keeping its other features and credentials.
const fs = require('node:fs');
const path = require('node:path');
function replace(source, old, updated) {
  if (source.includes(updated)) return source;
  if (source.split(old).length !== 2) throw Error('Cannot identify integration point: '+old);
  return source.replace(old,()=>updated);
}
function payments(source) {
  source=replace(source,"if(route==='delivery-estimate')", "if(route==='delivery-estimate' && body.goods !== undefined) return require('./pickup-tariff.cjs').estimate(body,env);\n  if(route==='delivery-estimate')");
  source=replace(source,"return {enabled,giftPapers:true","return {enabled,pickupTariff:require('./pickup-tariff.cjs').enabled(env),giftPapers:true");
  source=replace(source,'if (c.total !== body.total)',`let deliveryCharge;
    if (buyer.data.deliveryMethod === 'pickup' && require('./pickup-tariff.cjs').enabled(env)) {
      const goods = c.subtotal - c.discount;
      const assessed = c.rows.filter(row => row.product !== 'digital').reduce((n,row)=>n+row.qty*row.unit-row.discount,0);
      deliveryCharge = require('./pickup-tariff.cjs').charge(body.shippingQuote,goods,assessed,buyer.data.pickup.id,env);
      c.deliveryCost = deliveryCharge.customer;
      c.total += c.deliveryCost;
    }
    if (c.total !== body.total)`);
  source=replace(source,"const id=crypto.createHmac('sha256',env.YOOKASSA_SECRET_KEY).update(JSON.stringify([body.attempt,order]))",
    "if (deliveryCharge) order.deliveryCharge=deliveryCharge;\n    const id=crypto.createHmac('sha256',env.YOOKASSA_SECRET_KEY).update(JSON.stringify([body.attempt,order]))");
  source=replace(source,"const estimate=c.physicalCount && require('./shipping').verify","const estimate=deliveryCharge ? body.shippingQuote.label : c.physicalCount && require('./shipping').verify");
  return updateReceipt(source);
}
function updateReceipt(source) {
  source=replace(source,'function add(description, quantity, unit, digital)', 'function add(description, quantity, unit, digital, service = false)');
  source=replace(source,"payment_subject:digital?'intellectual_activity':'commodity'", "payment_subject:service?'service':digital?'intellectual_activity':'commodity'");
  return replace(source,"if (!items.length || total !== cart.total)", "if (cart.deliveryCost) add('Доставка до пункта выдачи', 1, cart.deliveryCost, false, true);\n  if (!items.length || total !== cart.total)");
}
function workshop(source) {
  source=replace(source,'pack:r.order.pack,promo:', 'deliveryCharge:r.order.deliveryCharge,pack:r.order.pack,promo:');
  return replace(source,"!['commodity','marked'].includes(payment_subject)", "(!['commodity','marked'].includes(payment_subject) && !(payment_subject === 'service' && description === 'Доставка до пункта выдачи' && qty === 1 && unit === order.deliveryCharge?.customer))");
}
if(require.main===module) {
  const dir=process.argv[2]; if (!dir) throw Error('Specify the active unpacked function directory');
  const changes = [['payments.js',payments],['workshop.cjs',workshop]].map(([file,patch]) => {
    const target=path.join(dir,file);
    return [target,patch(fs.readFileSync(target,'utf8').replace(/\r\n/g,'\n'))];
  });
  fs.copyFileSync(path.join(__dirname,'pickup-tariff.cjs'),path.join(dir,'pickup-tariff.cjs'));
  for (const [target,text] of changes) fs.writeFileSync(target,text);
}
module.exports={payments,workshop,updateReceipt};
