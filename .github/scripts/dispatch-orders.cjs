'use strict';
const {spawnSync}=require('node:child_process');
const {join}=require('node:path');
const {createHmac}=require('node:crypto');
const carrier=require('../../workshop-api/yandex-shipping.cjs');
const policy=require('./dispatch-policy.json');
const env=process.env;
const received=['DELIVERY_TRANSMITTED_TO_RECIPIENT','DELIVERY_DELIVERED'];
const finalOther=['CANCELLED','RETURN_RETURNED','SORTING_CENTER_RETURN_RETURNED'];
const sent=['SORTING_CENTER_AT_START','SORTING_CENTER_PREPARED','SORTING_CENTER_TRANSMITTED','DELIVERY_AT_START','DELIVERY_TRANSPORTATION'];
const products={
  'Фото в рамке':'frame','Магнит акриловый (Premium)':'magnet','Брелок':'keychain',
  'Наклейка':'sticker','Матовое фото без рамки':'paper','Матовая карточка':'paper','Арт-гирлянда воспоминаний':'garland',
  'Футболка':'tshirt','Электронная версия в HD-качестве':'digital'
};
function journal(action,state) {
  const cmd=spawnSync('python3',[join(__dirname,'shipment_journal.py')],{
    input:JSON.stringify({action,state}),encoding:'utf8',timeout:45000,maxBuffer:16000000,
    env:{...env,YANDEX_DELIVERY_TOKEN:''}});
  if(cmd.status!==0) throw Error('Shipping journal unavailable');
  return action==='read'?JSON.parse(cmd.stdout):undefined;
}
async function office(action,data={}) {
  const token=createHmac('sha256',env.TELEGRAM_BOT_TOKEN).update('teplo-feedback-admin-v2').digest('base64url');
  const r=await fetch('https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=order-office',{
    method:'POST',redirect:'error',headers:{Origin:'https://mv-teplo.ru','Content-Type':'application/json'},
    body:JSON.stringify({token,action,...data}),signal:AbortSignal.timeout(60000)});
  if(!r.ok)throw Error('Office HTTP '+r.status);
  return r.json();
}
async function telegram(text,pdf,number) {
  const form=new FormData();
  form.set('chat_id',env.TELEGRAM_CHAT_ID);
  form.set(pdf?'caption':'text',text);
  if(pdf)form.set('document',new Blob([Buffer.from(pdf,'base64')],{type:'application/pdf'}),'Teplo-'+number+'.pdf');
  const r=await fetch('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/'+(pdf?'sendDocument':'sendMessage'),{
    method:'POST',redirect:'error',body:form,signal:AbortSignal.timeout(20000)});
  if(!r.ok||!(await r.json()).ok)throw Error('Telegram delivery failed');
}
function physicalItems(row) {
  if(!Array.isArray(row.items)||!row.items.length)return [];
  return row.items.filter(i=>products[i.name]!=='digital').map(i=>{
    if(!Number.isSafeInteger(i.qty)||i.qty<=0||!Number.isSafeInteger(i.amount)||i.amount<0)throw Error('Invalid item');
    const unit=Math.ceil(i.amount/i.qty);
    return {name:i.name,product:products[i.name]||'unknown',qty:i.qty,unit,discount:unit*i.qty-i.amount};
  });
}
function matches(row,items,rule) {
  if(!items.length||!Number.isInteger(rule.weightGrams)||rule.weightGrams<=0||!rule.packaging.includes(row.pack))return false;
  const count=items.reduce((n,i)=>n+i.qty,0);
  return rule.assortments.some(group=>count<=group.maxUnits && items.every(i=>group.products.includes(i.product)));
}
function bookingLimit(row) {
  const charge=row.deliveryCharge;
  if (!charge) return policy.maxRubles;
  if (![40000,50000,60000].includes(charge.limit) || !Number.isSafeInteger(charge.tariff) || charge.tariff<0 ||
      charge.customer !== Math.max(0,charge.tariff-charge.limit)) throw Error('Invalid delivery charge');
  return (charge.limit+charge.customer)/100;
}
function readyAt(now,days,hour) {
  const msk=new Date(now+3*3600000);
  return new Date(Date.UTC(msk.getUTCFullYear(),msk.getUTCMonth(),msk.getUTCDate()+days,hour-3)).toISOString();
}
function manualParcel(row) {
  const selector=createHmac('sha256',env.TELEGRAM_BOT_TOKEN).update('dispatch/'+row.id).digest('hex').slice(0,20);
  if(!env.INPUT_REFERENCE || selector!==env.INPUT_REFERENCE.trim())return {selector};
  const dims=String(env.INPUT_PARCEL||'').trim().match(/^(\d+)\s*[xх×]\s*(\d+)\s*[xх×]\s*(\d+)\s*[,/]\s*(\d+)$/i);
  const ready=String(env.INPUT_READY||'').trim()+'+03:00';
  const limit=Number(env.INPUT_MAX_RUB);
  if(!dims||!dims.slice(1).every(n=>Number.isSafeInteger(Number(n))&&Number(n)>0)||!Number.isFinite(Date.parse(ready))||Date.parse(ready)<Date.now()||!Number.isFinite(limit)||limit<=0)throw Error('Invalid manual parcel');
  return {selector,parcel:{dx:+dims[1],dz:+dims[2],dy:+dims[3],weight_gross:+dims[4]},ready,limit};
}
function pointId(address) {
  return / · ПВЗ ([0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.exec(address||'')?.[1];
}
async function run(){
  const checkOnly=process.argv.includes('--check');
  if(!env.YANDEX_DELIVERY_TOKEN){console.log('Waiting for the delivery credential.');return;}
  console.log('Delivery credential present.');
  const state=journal('read');
  const save=()=>journal('save',state);
  const once=async(obj,key,fn)=>{if(!obj[key]){await fn();obj[key]=true;save();}};
  if(!state.started||checkOnly){
    let source;
    try{source=await carrier.origin(env);}
    catch(e){
      console.error('Pickup point check failed:', e.status||'connection', e.status ? e.message : 'network');
      await once(state,'setupError',()=>telegram('Teplo: подключение доставки требует проверки. '+(e.status?e.message:'Яндекс временно недоступен.')));
      throw Error('Origin check failed');
    }
    console.log('Business drop-off verified at the configured origin.');
    if(!state.started){
      await telegram('Яндекс Доставка для Teplo подключена. Яндекс подтвердил приём отправлений от ИП: '+source.address+'.');
      state.started=Date.now();state.orders={};save();
      console.log('Activation notification delivered.');
    }
  }
  const {rows}=await office('list');
  if(checkOnly){console.log('Order office reachable. Read-only check complete.');return;}
  let failed=0, matched=false;
  for(const row of rows){
    if(row.test!==false||row.method!=='pickup'||!Number.isFinite(row.created)||row.created<state.started)continue;
    const k=row.number;
    if(!/^[A-F0-9]{12}$/.test(k))continue;
    const s=state.orders[k]||{};
    const manual=manualParcel(row);
    if(manual.parcel)matched=true;
    if(s.done||(s.manual&&!manual.parcel&&!s.ship?.requestId&&!s.ship?.pending)||(!s.ship && (row.stage!=='preparing'||row.receipt||row.shippingEnabled)))continue;
    state.orders[k]=s;
    const notify=(text)=>telegram('Teplo № '+k+'. '+text);
    try {
      const items=physicalItems(row), target=pointId(row.address);
      const r={number:k,method:row.method,stage:row.stage,handover:row.receipt,order:{test:row.test,items,
        recipient:{name:row.name,phone:row.phone,pickup:{id:target,address:row.address}}}};
      const act=(action,body={})=>carrier.handle({body:{...body,action:'shipping-'+action},env,r:{...r,shipping:s.ship},
        productName:i=>i.name,change:async fn=>{s.ship=fn(s.ship||{});save();}});
      if(!s.ship?.pending&&!s.ship?.requestId){
        if(!target||(!manual.parcel&&!matches(row,items,policy))||row.stage!=='preparing'||row.receipt||row.shippingEnabled){
          await once(s,'manual',()=>notify('Заказ оплачен. Для отправки нужны фактические параметры посылки. '+(target?'Открой https://github.com/Coilthebest/mv-teplo/actions/workflows/dispatch-orders.yml → Run workflow. Код заказа для формы: '+manual.selector+'.':'У заказа нет идентификатора ПВЗ, оформи его в кабинете Яндекса.')));
          continue;
        }
        const {offers}=await act('quote',{parcel:manual.parcel||{dx:policy.lengthCm,dy:policy.heightCm,dz:policy.widthCm,weight_gross:policy.weightGrams},
          ready:manual.ready||readyAt(Date.now(),policy.days,policy.hourMoscow)});
        const offer=offers.sort((a,b)=>parseFloat(a.price)-parseFloat(b.price))[0];
        const limit=manual.limit??bookingLimit(row);
        if(parseFloat(offer.price)>limit){
          await notify('Расчёт Яндекса '+offer.price+'. Стоимость выше лимита. Для изменения лимита: https://github.com/Coilthebest/mv-teplo/actions/workflows/dispatch-orders.yml → Run workflow, код '+manual.selector+'.');s.manual=true;save();
          continue;
        }
        s.price=offer.price;
        await act('book',{offer:offer.id});
      }
      const {status,requestId}=await act('status');
      await once(s,'label',async()=>{
        const {pdf}=await act('label');
        await telegram('Заказ Teplo № '+k+' · сдача на Бехтерева, 25к2. Пункт покупателя: '+row.address.split(' · ПВЗ ')[0]+
          '. Номер Яндекса: '+requestId+(s.price?'. Тариф: '+s.price:'')+'. Штрихкод для сдачи — в PDF.',pdf,k);
      });
      const stage=status.code==='DELIVERY_ARRIVED_PICKUP_POINT'?'delivered':sent.includes(status.code)?'sent':null;
      if(!row.receipt && stage && (row.stage==='preparing'||row.stage==='sent'&&stage==='delivered') && row.stage!==stage)
        await office('update',{id:row.id,stage});
      if(received.includes(status.code))await once(s,'done',()=>notify('Яндекс подтвердил, что покупатель забрал заказ.'+(row.receipt?'':' Можно оформить чек полного расчёта в кабинете мастерской.')));
      if(finalOther.includes(status.code))await once(s,'done',()=>notify('Яндекс сообщил об отмене или возврате. Проверь отправление в бизнес-кабинете.'));
    } catch(e) {
      failed++;
      await once(s,'warning',()=>notify('Не удалось завершить оформление или обновить статус. Перед ручной отправкой проверь наличие заказа Teplo-'+k+' в Яндексе.'));
    }
  }
  if(env.INPUT_REFERENCE&&!matched)throw Error('Order reference not found');
  if(failed)throw Error('Some shipments need attention');
}
module.exports={matches,pointId,readyAt,physicalItems,bookingLimit};
if(require.main===module)run().catch(()=>{console.error('Delivery synchronization requires attention.');process.exitCode=1;});
