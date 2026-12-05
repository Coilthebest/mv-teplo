'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const tariff=require('../payments-api/pickup-tariff.cjs');
const receipt=require('../payments-api/receipt.cjs');
const {bookingLimit}=require('../.github/scripts/dispatch-orders.cjs');
const env={YANDEX_QUOTE_TOKEN:'local-test'}, point='0123456789abcdef0123456789abcdef';
test('Границы компенсации и расчёт с копейками', async t=>{
  let price='1200.01 RUB';
  t.mock.method(global,'fetch',async(url,request)=>{
    assert.match(url,/pricing-calculator$/);
    const body=JSON.parse(request.body);
    assert.deepEqual(body.destination,{platform_station_id:point});
    assert.equal(body.payment_method,'already_paid');
    return Response.json({pricing_total:price,delivery_days:3});
  });
  for (const [goods,limit] of [[249999,40000],[250000,50000],[299999,50000],[300000,60000]]) {
    for (const [rate,due] of [['400 RUB',0],['400.01 RUB',Math.max(0,40001-limit)],['500 RUB',Math.max(0,50000-limit)],['1200.01 RUB',120001-limit]]) {
      price=rate;
      const q=await tariff.estimate({point,goods,assessed:goods},env);
      const charge=tariff.charge(q,goods,goods,point,env);
      assert.equal(charge.customer,due);assert.equal(charge.limit,limit);
      assert.equal(bookingLimit({deliveryCharge:charge}),(limit+due)/100);
      assert.throws(()=>tariff.charge({...q,tariff:0},goods,goods,point,env));
      assert.throws(()=>tariff.charge(q,goods+1,goods,point,env));
      assert.throws(()=>tariff.charge(q,goods,goods,'other',env));
      assert.throws(()=>tariff.charge({...q,expires:0},goods,goods,point,env));
    }
  }
  assert.equal(bookingLimit({}),400);
  price='unavailable';assert.deepEqual(await tariff.estimate({point,goods:200000,assessed:200000},env),{});
});
test('Только доплата попадает в кассовый чек',()=>{
  const base={rows:[{qty:3,unit:57000,discount:0,product:'magnet'}],packagingCost:0};
  for (const deliveryCost of [0,80001]) {
    const {items}=receipt({...base,deliveryCost,total:171000+deliveryCost},'test@example.com',1,()=>'Магнит');
    assert.equal(items.length,deliveryCost?2:1);
    if (deliveryCost) assert.deepEqual([items[1].amount.value,items[1].payment_subject,items[1].payment_mode],['800.01','service','full_prepayment']);
  }
});
