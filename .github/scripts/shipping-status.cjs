'use strict';
const {createHmac}=require('node:crypto');
const env=process.env;
const token=createHmac('sha256',env.TELEGRAM_BOT_TOKEN).update('teplo-feedback-admin-v2').digest('base64url');
async function office(action,data={}) {
  const r=await fetch('https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=order-office',{
    method:'POST',redirect:'error',headers:{Origin:'https://mv-teplo.ru','Content-Type':'application/json'},
    body:JSON.stringify({token,action,...data}),signal:AbortSignal.timeout(60000)});
  if(!r.ok) throw Error('Order office HTTP '+r.status);
  return r.json();
}
async function run(){
  const {rows}=await office('list');
  let failed=0;
  for(const row of rows.filter(r=>r.shippingEnabled && r.shipment && (r.shipment.pending||r.shipment.requestId) && !r.shipment.notified)){
    if(['CANCELLED','RETURN_RETURNED','SORTING_CENTER_RETURN_RETURNED'].includes(row.shipment.status?.code))continue;
    try {
      const {status}=await office('shipping-status',{id:row.id});
      if(!['DELIVERY_DELIVERED','DELIVERY_TRANSMITTED_TO_RECIPIENT'].includes(status.code))continue;
      const response=await fetch('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/sendMessage',{
        method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text:'Покупатель получил заказ Teplo № '+row.number+'. Яндекс подтвердил вручение.'+
          (row.receipt?'':' Проверьте выдачу и отправьте чек полного расчёта в кабинете мастерской.')}),
        signal:AbortSignal.timeout(10000)});
      if(!response.ok||!(await response.json()).ok)throw Error('Telegram');
      await office('shipping-notified',{id:row.id});
    } catch {failed++;}
  }
  if(failed)throw Error('Не удалось обновить отправления: '+failed);
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
