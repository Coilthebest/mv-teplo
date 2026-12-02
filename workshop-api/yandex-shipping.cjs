'use strict';
const base = 'https://b2b-authproxy.taxi.yandex.net/api/b2b/platform/';
function fail(status, message) { throw Object.assign(new Error(message), {status}); }
async function call(env, route, data, pdf=false) {
  if (!env.YANDEX_DELIVERY_TOKEN) fail(503, 'Добавьте YANDEX_DELIVERY_TOKEN в настройки функции Teplo.');
  const response = await fetch(base + route, {
    method:data ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(10000),
    headers:{Authorization:'Bearer ' + env.YANDEX_DELIVERY_TOKEN, ...(data ? {'Content-Type':'application/json'} : {})},
    body:data ? JSON.stringify(data) : undefined
  });
  if (!response.ok) {
    await response.body?.cancel();
    if ([401,403].includes(response.status)) fail(403,'Проверьте доступ токена к API доставки по России.');
    if (response.status === 404) fail(404,'Яндекс пока не нашёл отправление.');
    fail(response.status===400?409:503, response.status===400?'Яндекс отклонил параметры. Проверьте ПВЗ, время и габариты.':'Яндекс Доставка временно недоступна.');
  }
  if (!pdf) return response.json();
  const bytes=Buffer.from(await response.arrayBuffer());
  if (bytes.subarray(0,5).toString()!=='%PDF-' || bytes.length>3000000) fail(503,'Ярлык пока недоступен. Повторите загрузку.');
  return bytes.toString('base64');
}
async function origin(env) {
  const {points=[]}=await call(env,'pickup-points/list',{type:'pickup_point',available_for_dropoff:true,
    latitude:{from:55.60,to:55.65},longitude:{from:37.62,to:37.68}});
  const found=points.filter(p=>{
    const a=p.address||{}, address=[a.locality,a.street,a.house,a.housing?'к'+a.housing:'',a.full_address].join(' ').toLowerCase();
    return p.available_for_dropoff===true && /москва/.test(address) && /бехтерева/.test(address) &&
      /(?:^|[^\d])25\s*[, ]*\s*(?:к(?:орп(?:ус)?\.?)?\.?)\s*2(?:[^\dа-я]|$)/i.test(address);
  });
  if (found.length!==1 || !found[0].id) fail(409,'Яндекс не подтвердил однозначно приём от ИП на Бехтерева, 25к2. Проверьте пункт в бизнес-кабинете.');
  return {id:found[0].id,address:found[0].address.full_address||'Москва, улица Бехтерева, 25к2'};
}
function parcel(r, body, from, to, productName) {
  const dims={};
  for (const key of ['dx','dy','dz','weight_gross']) {
    const n=body.parcel?.[key];
    if (!Number.isSafeInteger(n)||n<=0) fail(400,'Укажите размеры в сантиметрах и вес в граммах.');
    dims[key]=n;
  }
  const time=Date.parse(body.ready);
  if (!Number.isFinite(time)||time<Date.now()-60000) fail(400,'Выберите предстоящее время сдачи.');
  const barcode='Teplo-'+r.number, items=[];
  for (const [i,row] of r.order.items.entries()) {
    if (row.product==='digital') continue;
    const total=row.qty*row.unit-(row.discount||0);
    if (!Number.isSafeInteger(row.qty)||row.qty<1||!Number.isSafeInteger(total)||total<0) fail(409,'Проверьте стоимость и количество товаров.');
    const low=Math.floor(total/row.qty), extra=total%row.qty;
    for (const [count,price] of [[row.qty-extra,low],[extra,low+1]]) {
      if (count) items.push({count,name:productName(row),article:row.product+'-'+i+'-'+price,place_barcode:barcode,
        billing_details:{unit_price:price,assessed_unit_price:price,nds:-1}});
    }
  }
  if (!items.length) fail(409,'Нет товаров для отправки.');
  return {info:{operator_request_id:barcode},source:{platform_station:{platform_id:from},
    interval_utc:{from:new Date(time).toISOString(),to:new Date(time+3600000).toISOString()}},
    destination:{platform_station:{platform_id:to}},last_mile_policy:'self_pickup',
    places:[{barcode,physical_dims:dims}],items,billing_info:{payment_method:'already_paid',delivery_cost:0},
    recipient_info:{first_name:r.order.recipient.name,phone:r.order.recipient.phone}};
}
function publicStatus(info) {
  const url=typeof info.sharing_url==='string' && /^https:\/\/dostavka\.yandex\.ru\/route\/[\w-]+\/?$/.test(info.sharing_url)?info.sharing_url:'';
  return {code:info.state?.status||'',description:info.state?.description||'',url};
}
async function handle({body,env,r,change,productName}) {
  if (r.method!=='pickup'||r.order.test!==false) fail(409,'Нужен оплаченный боевой заказ с доставкой в ПВЗ.');
  const action=body.action, code='Teplo-'+r.number;
  let state=r.shipping||{};
  if (action==='shipping-quote') {
    if (state.pending||state.requestId||r.handover||r.stage!=='preparing') fail(409,'Проверьте уже оформленное отправление.');
    const target=r.order.recipient.pickup?.id;
    if (!target || !/^[a-zA-Z0-9_-]{1,100}$/.test(target)) fail(409,'В заказе отсутствует идентификатор ПВЗ Яндекса.');
    const [from, dest]=await Promise.all([origin(env),call(env,'pickup-points/list',{pickup_point_ids:[target],payment_method:'already_paid'})]);
    const to=dest.points?.find(p=>p.id===target);
    if (!to) fail(409,'Выбранный покупателем ПВЗ недоступен.');
    const quote=await call(env,'offers/create?send_unix=false',parcel(r,body,from.id,to.id,productName));
    const offers=(quote.offers||[]).map(o=>({id:o.offer_id,price:o.offer_details?.pricing_total,expires:o.expires_at,
      arrival:o.offer_details?.delivery_interval?.max})).filter(o=>o.id && /^\d+(?:\.\d+)? RUB$/.test(o.price) && Date.parse(o.expires)>Date.now());
    if (!offers.length) fail(409,'Нет действующих предложений на это время.');
    await change(old=>{
      if (old.pending||old.requestId) fail(409,'Отправление уже оформляется.');
      return {offers};
    });
    return {offers,source:from.address,destination:to.address?.full_address||r.order.recipient.pickup.address};
  }
  if (action==='shipping-book') {
    if (state.requestId) return {requestId:state.requestId};
    if (r.handover||r.stage!=='preparing') fail(409,'Проверьте фактический статус заказа.');
    await change(old=>{
      if (old.pending||old.requestId) fail(409,'Заявка уже оформляется. Нажмите «Проверить отправление».');
      if (!old.offers?.some(o=>o.id===body.offer && Date.parse(o.expires)>Date.now())) fail(409,'Предложение истекло. Рассчитайте доставку ещё раз.');
      return {pending:body.offer};
    });
    const booked=await call(env,'offers/confirm',{offer_id:body.offer}).catch(async e=>{
      if(e.status===409) await change(old=>old.pending===body.offer&&!old.requestId?{}:old);
      throw e;
    });
    if (!booked.request_id) fail(503,'Проверьте отправление по номеру заказа.');
    await change(()=>({requestId:booked.request_id}));
    return {requestId:booked.request_id};
  }
  if (!state.requestId && !state.pending) fail(409,'Сначала оформите отправление.');
  if (action==='shipping-notified') {
    await change(old=>{
      if(!['DELIVERY_DELIVERED','DELIVERY_TRANSMITTED_TO_RECIPIENT'].includes(old.status?.code)) fail(409,'Выдача не подтверждена.');
      return {...old,notified:true};
    });
    return {ok:true};
  }
  if (action==='shipping-status') {
    const info=await call(env,'request/info?'+(state.requestId?'request_id='+encodeURIComponent(state.requestId):'request_code='+encodeURIComponent(code)));
    if (!info.request_id||info.request?.info?.operator_request_id!==code || (state.requestId && info.request_id!==state.requestId)) fail(409,'Номер отправления расходится с заказом.');
    const status=publicStatus(info);
    await change(old=>{
      if(old.requestId && old.requestId!==info.request_id) fail(409,'Номер отправления изменился.');
      return {...old,requestId:info.request_id,pending:null,status};
    });
    return {requestId:info.request_id,status};
  }
  if (action==='shipping-label' && state.requestId)
    return {pdf:await call(env,'request/generate-labels',{request_ids:[state.requestId],generate_type:'one',label_size_mm:'210x297',language:'ru'},true)};
  fail(400,'Проверьте отправление.');
}
module.exports={origin,handle,parcel,publicStatus};
