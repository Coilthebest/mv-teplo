'use strict';

const {createHmac} = require('node:crypto');
const station = '019f46fa88c57301bc0086cb90388ac2';
const pointId = /^(?:[\da-f]{32}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i;
const validMoney = value => Number.isSafeInteger(value) && value >= 0 && value <= 1000000000;
const token = env => env.YANDEX_QUOTE_TOKEN || env.YANDEX_DELIVERY_TOKEN;
const source = env => env.YANDEX_DELIVERY_STATION_ID || station;
function contribution(goods) {
  return goods >= 300000 ? 60000 : goods >= 250000 ? 50000 : 40000;
}
function sign(q, env) {
  const values = ['pickup-v1',source(env),q.point,q.goods,q.assessed,q.tariff,q.label,q.expires];
  return createHmac('sha256',token(env)).update(JSON.stringify(values)).digest('base64url');
}
function charge(q, goods, assessed, point, env) {
  if (!token(env) || !q || q.goods !== goods || q.assessed !== assessed || q.point !== point ||
      !pointId.test(point) || !validMoney(q.tariff) || !Number.isSafeInteger(q.expires) ||
      q.expires <= Date.now() || typeof q.label !== 'string' || q.signature !== sign(q,env)) {
    throw Object.assign(Error('Обновите расчёт доставки в корзине и проверьте итог.'), {code:'INPUT'});
  }
  const limit = contribution(goods);
  return {tariff:q.tariff,limit,customer:Math.max(0,q.tariff-limit)};
}
async function estimate({point,goods,assessed}, env) {
  if (!token(env) || !pointId.test(point) || !validMoney(goods) || !validMoney(assessed) || assessed>goods) return {};
  const dimensions = {weight_gross:2000,dx:18,dy:4,dz:13};
  const response = await fetch('https://b2b-authproxy.taxi.yandex.net/api/b2b/platform/pricing-calculator', {
    method:'POST', headers:{Authorization:'Bearer '+token(env),'Content-Type':'application/json'},
    body:JSON.stringify({source:{platform_station_id:source(env)},destination:{platform_station_id:point},
      tariff:'self_pickup',payment_method:'already_paid',client_price:0,total_weight:dimensions.weight_gross,
      total_assessed_price:assessed,places:[{physical_dims:dimensions}]}),
    signal:AbortSignal.timeout(8000),redirect:'error'
  });
  if (!response.ok) { await response.body?.cancel(); return {}; }
  const data = await response.json();
  const match = /^(\d+)(?:\.(\d{1,2}))? RUB$/.exec(data.pricing_total);
  if (!match) return {};
  const tariff = Number(match[1])*100 + Number((match[2]||'').padEnd(2,'0'));
  if (!validMoney(tariff)) return {};
  const label = Number.isSafeInteger(data.delivery_days) && data.delivery_days > 0
    ? 'Срок доставки после отправки, дней: '+data.delivery_days : '';
  const q = {point,goods,assessed,tariff,label,expires:Date.now()+15*60*1000};
  const limit = contribution(goods);
  return {...q,signature:sign(q,env),limit,customer:Math.max(0,tariff-limit)};
}
module.exports={estimate,charge,contribution,enabled:env=>Boolean(token(env))};
