'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const mount = '/function/storage/teplo-hd';
const bucket = 'https://storage.yandexcloud.net/mv-teplo-hd/';
const shipping = require('./yandex-shipping.cjs');
const stages = ['preparing','sent','delivered'];
const numberPattern = /^[0-9a-f]{12}$/i;
const secretPattern = /^[0-9a-f]{48}$/;
const sign = (value, key) => crypto.createHmac('sha256',key).update(value).digest('base64url');
function same(a,b) {
  return typeof a==='string' && typeof b==='string' && a.length===b.length &&
    /^[\w-]+$/.test(a) && crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
}
function fail(status,message) {throw Object.assign(Error(message),{status});}
async function read(file) {
  try {return JSON.parse(await fs.readFile(path.join(mount,file),'utf8'));}
  catch(e) {if(e.code==='ENOENT')return null;throw e;}
}
function orderFile(id,kind) {return 'test-order-'+id+'-'+kind+'.json';}
async function ids() {
  return (await fs.readdir(mount)).map(name=>/^test-order-([a-f0-9]{48})-paid\.json$/.exec(name)?.[1]).filter(Boolean);
}
async function record(id) {
  const [order,progress,handover,carrier] = await Promise.all(['items','progress','handover','shipping'].map(kind => read(orderFile(id,kind))));
  if(!order)return null;
  const method=order.recipient?.deliveryMethod || (order.items.some(row=>row.product!=='digital')?'pickup':'digital');
  return {order,method,handover,shipping:carrier,number:id.slice(0,12).toUpperCase(),stage:method==='digital'?'digital':handover?'received':progress?.stage||'preparing'};
}
async function customer(body) {
  const phone=require('./checkout-rules').phone(body.phone),number=String(body.number||'').trim();
  if(!phone||!numberPattern.test(number))fail(400,'Укажите телефон и 12 символов номера заказа.');
  const matches=(await ids()).filter(id=>id.startsWith(number.toLowerCase()));
  for(const id of matches) {
    const r=await record(id);
    if(r && require('./checkout-rules').phone(r.order.recipient.phone)===phone)
      return {number:r.number,stage:r.stage,method:r.method,test:r.order.test,carrier:r.shipping?.status};
  }
  fail(404,'Заказ с такими данными не найден.');
}
async function manage(body,env,iam) {
  if(!env.TELEGRAM_BOT_TOKEN || !same(body.token,sign('teplo-feedback-admin-v2',env.TELEGRAM_BOT_TOKEN)))
    fail(403,'Откройте кабинет по личной ссылке из Telegram.');
  if(body.action==='shipping-origin') return shipping.origin(env);
  if(body.action==='list') {
    const rows=[];
    const all=await ids();
    for(let i=0;i<all.length;i+=20)await Promise.all(all.slice(i,i+20).map(async id=>{
      const r=await record(id);
      if(!r)return;
      const recipient=r.order.recipient,pricing=require('./cart-pricing');
      const notice=await read(orderFile(id,'telegram-0'));
      rows.push({id,number:r.number,created:r.order.started,total:r.order.total,test:r.order.test,stage:r.stage,receipt:r.handover?.status,
        shippingEnabled:Boolean(env.YANDEX_DELIVERY_TOKEN),shipment:r.shipping?{requestId:r.shipping.requestId,pending:Boolean(r.shipping.pending),notified:Boolean(r.shipping.notified),status:r.shipping.status}:null,
        notified:Boolean(notice?.messageId),method:r.method,name:recipient.name,phone:recipient.phone,address:recipient.pickup?.address||recipient.doorAddress||recipient.manualAddress||'',
        deliveryCharge:r.order.deliveryCharge,pack:r.order.pack,promo:r.order.promoCode,items:r.order.items.map(item=>({name:pricing.productName(item),marked:item.product==='tshirt' && item.unit*item.qty>(item.discount||0),format:item.format,color:item.shirtColor,
          qty:item.qty,caption:item.caption,year:item.year,amount:item.unit*item.qty-(item.discount||0)}))});
    }));
    return {shippingEnabled:Boolean(env.YANDEX_DELIVERY_TOKEN),rows:rows.sort((a,b)=>b.created-a.created)};
  }
  if(!['update','handover','receipt-status','shipping-quote','shipping-book','shipping-label','shipping-status','shipping-notified'].includes(body.action)||!secretPattern.test(body.id))fail(400,'Проверьте заказ.');
  const paid=await read(orderFile(body.id,'paid'));
  if(!paid)fail(404,'Оплаченный заказ не найден.');
  const r=await record(body.id);
  if(!r||r.method==='digital')fail(400,'У электронного заказа нет доставки.');
  if(body.action.startsWith('shipping-')) return shipping.handle({body,env,r,productName:require('./cart-pricing').productName,
    change:fn=>mutate('test-order-'+body.id+'-shipping',iam,fn)});
  if(body.action!=='update')return handover(body,env,r,paid);
  if(!stages.includes(body.stage) || r.handover)fail(409,'Проверьте статус выдачи заказа.');
  if(r.method==='door' && body.stage==='delivered' && !r.order.test)fail(409,'Подтвердите выдачу кнопкой для чека.');
  await fs.writeFile(path.join(mount,orderFile(body.id,'progress')),JSON.stringify({stage:body.stage,updated:Date.now()}));
  return {stage:body.stage};
}
function live(env) {return env.TEPLO_PAYMENT_MODE==='live' && /^live_/.test(env.YOOKASSA_SECRET_KEY||'') && /^\d+$/.test(env.YOOKASSA_SHOP_ID||'');}
async function provider(env,subpath,payload,key) {
  return fiscalApi(env,'/payments'+subpath,payload,key);
}
async function fiscalApi(env,subpath,payload,key) {
  if(!live(env))fail(409,'Боевая касса не подключена.');
  const authorization='Basic '+Buffer.from(env.YOOKASSA_SHOP_ID+':'+env.YOOKASSA_SECRET_KEY).toString('base64');
  const r=await fetch('https://api.yookassa.ru/v3'+subpath,{method:payload?'POST':'GET',redirect:'error',
    headers:{Authorization:authorization,...(payload?{'Content-Type':'application/json','Idempotence-Key':key}:{})},
    body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(12000)});
  if(subpath==='/receipts' && r.status===400)fail(409,'ЮKassa отклонила данные чека. Проверьте позиции и коды маркировки в кабинете магазина.');
  if(!r.ok)fail(503,'Касса временно недоступна. Повторите попытку.');
  return r.json();
}
function rublesInCents(amount) {
  if (amount?.currency !== 'RUB' || !/^\d+(?:\.\d{1,2})?$/.test(String(amount.value))) return NaN;
  const [whole, fraction = ''] = String(amount.value).split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : NaN;
}

function markingCodes(input, count) {
  const entries = Array.isArray(input) ? input : [];
  if (entries.length !== count) fail(400, 'Отсканируйте отдельный Data Matrix с каждой футболки.');
  const codes = entries.map(value => {
    if (typeof value !== 'string' || value.length > 250) fail(400, 'Проверьте код маркировки.');
    // Scanners may include the AIM prefix or render the GS separator as <GS>.
    const raw = value.replace(/^\]d2/, '').replace(/<GS>/gi, '\x1d');
    if (!/^01\d{14}21[\x21-\x7e]+(?:\x1d[\x21-\x7e]+)+$/.test(raw))
      fail(400, 'Нужен полный код Data Matrix с разделителями GS. Разделитель можно ввести как <GS>.');
    return Buffer.from(raw, 'ascii').toString('base64');
  });
  if (new Set(codes).size !== count) fail(400, 'Каждой футболке нужен свой код маркировки.');
  return codes;
}

function settlementLines(original, order, marks, create) {
  let total = 0, advance = 0, shirtCount = 0;
  const lines = [];
  for (const row of original.items || []) {
    const unit = rublesInCents(row.amount), qty = Number(row.quantity);
    if (!(unit > 0) || !Number.isSafeInteger(qty) || qty <= 0 ||
        !['full_payment','full_prepayment'].includes(row.payment_mode)) fail(409, 'Проверьте позиции первого чека в ЮKassa.');
    total += unit * qty;
    if (row.payment_mode === 'full_payment') continue;
    advance += unit * qty;
    const {description, amount, vat_code, payment_subject, measure} = row;
    if (!description || !Number.isInteger(vat_code) || (!['commodity','marked'].includes(payment_subject) && !(payment_subject === 'service' && description === 'Доставка до пункта выдачи' && qty === 1 && unit === order.deliveryCharge?.customer)))
      fail(409, 'Для этих позиций нужна сверка первого чека в ЮKassa.');
    const shirt = description === 'Футболка';
    if (!shirt && payment_subject === 'marked') fail(409, 'Сверьте маркировку товара в ЮKassa.');
    if (shirt) shirtCount += qty;
    lines.push({description, amount, vat_code, payment_subject, measure:measure || 'piece', quantity:qty, payment_mode:'full_payment'});
  }
  const orderedShirts = order.items.filter(row => row.product === 'tshirt' && row.qty * row.unit > (row.discount || 0)).reduce((n,row) => n + row.qty, 0);
  if (total !== order.total || !Number.isSafeInteger(total) || !advance || shirtCount !== orderedShirts)
    fail(409, 'Сумма или состав первого чека расходятся с заказом. Сверьте платёж в ЮKassa.');
  if (!create) return {advance};
  const codes = markingCodes(marks, shirtCount);
  const items = lines.flatMap(line => line.description !== 'Футболка' ? [line] :
    Array.from({length:line.quantity}, () => ({...line, quantity:1, payment_subject:'marked', mark_mode:0,
      mark_code_info:{gs_1m:codes.shift()}})));
  if (items.length > 80) fail(409, 'Больше 80 позиций. Для этого заказа оформите чеки через ЮKassa.');
  return {advance, items};
}

async function handover(body, env, r, paid) {
  const id = body.id, order = r.order, file = path.join(mount, orderFile(id, 'handover'));
  if (!live(env) || order.test !== false || paid.test !== false || paid.order !== id ||
      paid.total !== order.total || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(paid.payment))
    fail(409, 'Выдача с чеком доступна для боевого оплаченного заказа.');
  const paymentId = paid.payment, saved = r.handover;
  async function remember(receipt) {
    if (!receipt.id || receipt.payment_id !== paymentId || receipt.type !== 'payment' ||
        !['pending','succeeded','canceled'].includes(receipt.status)) fail(503, 'ЮKassa не подтвердила данные чека. Проверьте статус повторно.');
    const state = {id:receipt.id, status:receipt.status};
    await fs.writeFile(file, JSON.stringify(state));
    return {stage:'received', receipt:state.status};
  }
  if (saved?.id) {
    if (saved.status === 'succeeded') return {stage:'received', receipt:saved.status};
    return remember(await fiscalApi(env, '/receipts/' + encodeURIComponent(saved.id)));
  }
  const payment = await fiscalApi(env, '/payments/' + paymentId);
  if (payment.id !== paymentId || payment.test !== false || payment.status !== 'succeeded' || payment.paid !== true ||
      payment.metadata?.order_id !== id || rublesInCents(payment.amount) !== order.total ||
      (payment.refunded_amount && rublesInCents(payment.refunded_amount) !== 0))
    fail(409, 'Проверьте оплату и возвраты по заказу в ЮKassa.');
  const list = await fiscalApi(env, '/receipts?payment_id=' + paymentId + '&limit=100');
  if (!Array.isArray(list.items) || list.next_cursor || list.items.some(x => x.type !== 'payment' || x.payment_id !== paymentId))
    fail(409, 'Требуется сверка списка чеков в ЮKassa.');
  const originals = list.items.filter(x => x.status === 'succeeded' && x.items?.some(row => row.payment_mode === 'full_prepayment'));
  if (originals.length !== 1) fail(409, 'Дождитесь регистрации первого чека предоплаты и проверьте его в ЮKassa.');
  const original = originals[0], others = list.items.filter(x => x.id !== original.id);
  if (others.length) {
    const {advance} = settlementLines(original, order, [], false);
    const other = others[0];
    if (others.length !== 1 || other.settlements?.length !== 1 || other.settlements[0].type !== 'prepayment' ||
        rublesInCents(other.settlements[0].amount) !== advance || !other.items?.length ||
        !other.items.every(row => row.payment_mode === 'full_payment')) fail(409, 'По платежу уже есть другие чеки. Сверьте их в ЮKassa.');
    return remember(other);
  }
  if (body.action !== 'handover') fail(409, 'ЮKassa пока не вернула чек. Повторите подтверждение выдачи.');
  const {advance, items} = settlementLines(original, order, body.marks, true);
  const email = order.recipient?.email;
  if (typeof email !== 'string' || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) fail(409, 'У заказа отсутствует адрес для чека.');
  const receipt = await fiscalApi(env, '/receipts', {type:'payment', payment_id:paymentId, send:true, customer:{email}, items,
    internet:true, timezone:2, settlements:[{type:'prepayment', amount:{value:(advance / 100).toFixed(2), currency:'RUB'}}]},
    'teplo-handover-' + id);
  return remember(receipt);
}

async function credits(route,body,env) {
  if(!secretPattern.test(body.pack||''))fail(400,'Не найден пакет генераций.');
  const pack=body.pack,metadata=sign('generation-pack:'+pack,env.YOOKASSA_SECRET_KEY||'disabled');
  const file='generation-payment-'+pack+'.json';
  if(route==='credit-create') {
    const pending=await read(file);
    if(pending) {
      const current=await provider(env,'/'+encodeURIComponent(pending.id));
      if(current.test!==false||current.metadata?.generation_pack!==metadata)fail(409,'Проверьте пакет.');
      return {url:current.status==='pending'&&current.confirmation?.confirmation_url||'https://mv-teplo.ru/credits.html#'+pack};
    }
    const p=await provider(env,'',{amount:{value:'50.00',currency:'RUB'},capture:true,payment_method_data:{type:'sbp'},
      description:'Teplo · 10 генераций иллюстраций',metadata:{generation_pack:metadata},
      confirmation:{type:'redirect',return_url:'https://mv-teplo.ru/credits.html#'+pack}},metadata);
    if(p.test!==false||!p.id||!p.confirmation?.confirmation_url)fail(503,'Проверьте состояние платежа.');
    await fs.writeFile(path.join(mount,file),JSON.stringify({id:p.id}));
    return {url:p.confirmation.confirmation_url};
  }
  const payment=await read(file);
  if(!payment)fail(404,'Пакет не найден.');
  const p=await provider(env,'/'+encodeURIComponent(payment.id));
  if(p.test!==false||p.id!==payment.id||p.metadata?.generation_pack!==metadata||p.amount?.currency!=='RUB'||p.amount.value!=='50.00')fail(409,'Не удалось подтвердить пакет.');
  if(p.status==='succeeded'&&p.paid) {
    await fs.writeFile(path.join(mount,'generation-paid-'+pack+'.json'),JSON.stringify({id:p.id}));
    return {status:'paid'};
  }
  return {status:p.status};
}
function visitor(ip,env) {
  if(!ip||!env.ANYMODEL_API_KEY)fail(503,'Не удалось определить лимит генераций.');
  return sign('generation-ip:'+ip,env.ANYMODEL_API_KEY);
}
function challenge(ip,env) {
  const nonce=crypto.randomBytes(12).toString('hex'),end=Date.now()+180000;
  const token=end+'.'+nonce;
  return {ticket:token+'.'+sign(visitor(ip,env)+':'+token,env.ANYMODEL_API_KEY),sale:live(env)};
}
function verify(ip,env,proof) {
  const ticket=proof?.ticket||'';
  const match=/^(\d{13})\.([a-f0-9]{24})\.([\w-]{43})$/.exec(ticket);
  if(!match||Number(match[1])<Date.now()||!Number.isInteger(proof.counter)||proof.counter<0||
    !same(match[3],sign(visitor(ip,env)+':'+match[1]+'.'+match[2],env.ANYMODEL_API_KEY))||
    crypto.createHash('sha256').update(ticket+':'+proof.counter).digest().readUInt16BE(0)>=32)
    fail(403,'Обновите страницу и повторите проверку перед созданием иллюстрации.');
  return match[2];
}
async function mutate(key,iam,change) {
  if(!iam)throw Error('storage_identity');
  const url=bucket+key+'.json',headers={Authorization:'Bearer '+iam};
  for(let attempt=0;attempt<8;attempt++) {
    const current=await fetch(url,{headers,signal:AbortSignal.timeout(6000)});
    if(!current.ok&&current.status!==404)throw Error('quota_read');
    const old=current.ok?await current.json():[];
    if(!current.ok)await current.body?.cancel();
    const etag=current.headers.get('etag');
    if(current.ok&&!etag)throw Error('quota_version');
    const next=change(old);
    if(!next)return false;
    const saved=await fetch(url,{method:'PUT',headers:{...headers,'Content-Type':'application/json',
      ...(etag?{'If-Match':etag}:{'If-None-Match':'*'})},body:JSON.stringify(next),signal:AbortSignal.timeout(6000)});
    await saved.body?.cancel();
    if(saved.ok)return true;
    if(![409,412].includes(saved.status))throw Error('quota_write');
  }
  fail(429,'Идёт другой запрос. Повторите немного позже.');
}
async function reserve(ip,env,iam,proof,packs) {
  const id=visitor(ip,env),nonce=verify(ip,env,proof);
  const day=new Date(Date.now()+3*3600000).toISOString().slice(0,10);
  const take=(key,limit)=>mutate(key,iam,old=>{
    if(old.includes(nonce))fail(409,'Эта попытка уже начата.');
    return old.length<limit?[...old,nonce]:null;
  });
  const key='generation-free-'+day+'-'+id;
  if(await take(key,3))return {key,nonce};
  for(const pack of Array.isArray(packs)?packs.slice(0,12):[]) {
    if(!secretPattern.test(pack)||!await read('generation-paid-'+pack+'.json'))continue;
    const key='generation-use-'+pack;
    if(await take(key,10))return {key,nonce};
  }
  fail(429,'Сегодня использованы 3 бесплатные генерации. Лимит обновится в 00:00 по Москве.');
}
async function release(reservation,iam) {
  if(reservation)await mutate(reservation.key,iam,old=>old.filter(n=>n!==reservation.nonce));
}
module.exports={challenge,reserve,release,customer,manage,credits};
