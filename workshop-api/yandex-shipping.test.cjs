'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {handle,origin,publicStatus}=require('./yandex-shipping.cjs');
const order={number:'0123456789AB',method:'pickup',stage:'preparing',order:{test:false,
  items:[{product:'magnet',unit:60000,qty:3,discount:2},{product:'digital',unit:49900,qty:1}],
  recipient:{name:'Тест',phone:'+70000000000',pickup:{id:'target',address:'Пункт покупателя'}}}};
const parcel={dx:10,dy:12,dz:5,weight_gross:120};
const env={YANDEX_DELIVERY_TOKEN:'fake-local'};
test('только подтверждённая точка B2B',async t=>{
  t.mock.method(global,'fetch',async()=>Response.json({points:[{available_for_c2c_dropoff:true,address:{full_address:'Москва, Бехтерева, 25к2'}}]}));
  await assert.rejects(origin(env),{status:409});
  await assert.rejects(origin({}),{status:503});
});
test('расчёт, защита от дубля, восстановление после потери ответа, PDF и выдача',async t=>{
  const r=structuredClone(order);let state={},confirmed=0;let current='DELIVERY_ARRIVED_PICKUP_POINT';
  const routes=[];
  t.mock.method(global,'fetch',async(url,opt)=>{
    const endpoint=new URL(url),route=endpoint.pathname.split('/platform/')[1],data=opt.body&&JSON.parse(opt.body);routes.push(route);
    if(route==='pickup-points/list')return Response.json({points:data.available_for_dropoff?
      [{id:'origin',available_for_dropoff:true,address:{full_address:'Москва, улица Бехтерева, 25 корпус 2'}}]:[{id:'target'}]});
    if(route==='offers/create'){
      assert.equal(data.billing_info.payment_method,'already_paid');assert.equal(data.billing_info.delivery_cost,0);
      assert.equal(data.places[0].physical_dims.weight_gross,120);assert.equal(data.destination.platform_station.platform_id,'target');
      assert.equal(data.items.reduce((s,i)=>s+i.count*i.billing_details.unit_price,0),179998);
      assert.ok(data.items.every(i=>i.billing_details.nds===-1 && i.article.startsWith('magnet')));
      return Response.json({offers:[{offer_id:'offer',expires_at:new Date(Date.now()+60000).toISOString(),offer_details:{pricing_total:'200.00 RUB'}}]});
    }
    if(route==='offers/confirm'){confirmed++;throw Error('response lost');}
    if(route==='request/info')return Response.json({request_id:'req',request:{info:{operator_request_id:'Teplo-'+r.number}},state:{status:current},sharing_url:'https://dostavka.yandex.ru/route/abc',self_pickup_node_code:{code:'1234'}});
    if(route==='request/generate-labels'){assert.deepEqual(data.request_ids,['req']);return new Response('%PDF-test');}
    throw Error('unexpected');
  });
  const act=(action,input={})=>{r.shipping=structuredClone(state);return handle({body:{action:'shipping-'+action,...input},env,r,
    productName:()=> 'Магнит',change:async fn=>{state=fn(state);}});};
  const quotation=await act('quote',{parcel,ready:new Date(Date.now()+3600000).toISOString()});
  assert.equal(quotation.offers[0].price,'200.00 RUB');assert.equal(confirmed,0);
  await assert.rejects(act('book',{offer:'other'}),{status:409});await assert.rejects(act('book',{offer:'offer'}));
  await assert.rejects(act('book',{offer:'offer'}),{status:409});assert.equal(confirmed,1);
  const info=await act('status');assert.equal(info.requestId,'req');assert.ok(!JSON.stringify(info).includes('1234'));
  await assert.rejects(act('notified'),{status:409});assert.equal((await act('book',{offer:'offer'})).requestId,'req');
  assert.equal(Buffer.from((await act('label')).pdf,'base64').toString(),'%PDF-test');
  current='DELIVERY_TRANSMITTED_TO_RECIPIENT';await act('status');await act('notified');assert.ok(state.notified);
});
test('тестовые, электронные и личные заказы не создают доставку',async t=>{
  const fetch=t.mock.method(global,'fetch',()=>{throw Error('unexpected');});
  for(const [method,isTest] of [['pickup',true],['digital',false],['door',false]]){
    const r=structuredClone(order);r.method=method;r.order.test=isTest;
    await assert.rejects(handle({r,body:{action:'shipping-quote'},env}),{status:409});
  }
  assert.equal(fetch.mock.callCount(),0);
  assert.equal(publicStatus({sharing_url:'https://dostavka.yandex.ru.evil.invalid/route/a'}).url,'');
});
