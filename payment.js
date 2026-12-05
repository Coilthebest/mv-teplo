'use strict';
window.startPayment = function(getCart, enablePromo) {
  const button=document.querySelector('#pay-order');
  const status=document.querySelector('#payment-status');
  const note = document.querySelector('.cart-checkout-note');
  const key='teplo-test-checkout-v1';
  const endpoint='https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=';

  const receiptEmail=document.querySelector('#receipt-email');
  let live=false, busy=false, attempt;
  document.addEventListener('teplo:cart-cleared',()=>{receiptEmail.value='';});
  try { attempt=JSON.parse(localStorage.getItem(key)); } catch {}
  async function request(route,data) {
    const res=await fetch(endpoint+route,{method:data?'POST':'GET',cache:'no-store',
      headers:data?{'Content-Type':'application/json'}:undefined,body:data?JSON.stringify(data):undefined,
      signal:AbortSignal.timeout(25000)});
    const reply=await res.json().catch(() => ({}));
    if (!res.ok) throw Error(typeof reply.error==='string'?reply.error:'Платёжный модуль пока недоступен.');
    return reply;
  }
  async function check() {
    const result=await request('payment-status',{order:attempt.order});
    if (result.status==='paid') { location.replace('/thanks.html#'+attempt.order); return; }
    const number=attempt.order.slice(0,12);
    if (result.status==='pending') {
      status.textContent='Заказ '+number+' ожидает оплаты.';
      button.textContent='Проверить статус';
      if (attempt.url) {
        const link=document.createElement('a');link.href=attempt.url;link.textContent='Продолжить оформление';
        status.append(' ',link);
      }
      return;
    }
    status.textContent=result.status==='expired'
      ? 'Эта попытка оплаты завершилась. Можно оформить заказ заново.'
      : 'Платёж отменён.';
    localStorage.removeItem(key);attempt=null;button.textContent='Оплатить';
  }
  async function run() {
    if (busy) return;
    busy=true;button.disabled=true;
    try {
      if (attempt?.order) {await check();return}
      const cart=await getCart();
      if (Object.hasOwn(window.TeploPricing.giftPapers,cart.pack) && !paperOptionsReady) {
        paperOptionsReady=(await request('payment-config')).giftPapers === true;
        if (!paperOptionsReady) throw Error('Подарочная упаковка пока недоступна. Выберите обычную упаковку или вернитесь позже.');
      }
      if (cart.promoDraft) throw Error('Дождитесь проверки промокода или очистите поле, чтобы продолжить.');
      const outdated = cart.rows.find(row => row.product === 'garland'
        ? row.artworks.some(art => !art.objectId)
        : !row.sealedArtwork?.objectId || row.testArtwork);
      if (outdated) {
        const edit = [...document.querySelectorAll('[data-cart-action="edit"]')]
          .find(button => button.dataset.id === outdated.id);
        status.textContent = 'Обновите иллюстрацию для товара «' + window.TeploPricing.productName(outdated) + '».';
        if (edit) {
          const fix = document.createElement('button');
          fix.type = 'button';
          fix.className = 'button button-outline';
          fix.textContent = 'Открыть товар';
          fix.addEventListener('click', () => edit.click());
          status.append(' ', fix);
        }
        return;
      }
      if (!cart.canOrder) throw Error('Проверьте минимальное количество товаров.');
      await window.TeploCheckout.ready;
      const recipient=window.TeploCheckout.validate();
      if (!recipient.ok) throw Error('Заполните поля получателя.');
      if(live){
        receiptEmail.value=receiptEmail.value.trim();
        if(!receiptEmail.reportValidity()){receiptEmail.focus();throw Error('Укажите электронную почту для кассового чека.');}
        recipient.data.email=receiptEmail.value;
      }
      const items=cart.rows.map(r=>r.product === 'garland' ? {
        product: r.product, qty: r.qty, format: r.format,
        artworks: r.artworks.map(({objectId, caption, year, yearLines}) => ({objectId, caption, year, yearLines}))
      } : {product:r.product,qty:r.qty,printLayout:r.printLayout,format:r.format,shirtColor:r.shirtColor,
        material:r.material,objectId:r.sealedArtwork?.objectId,caption:r.caption,year:r.year,yearLines:r.yearLines,photoHash:r.photoHash});
      // The order office exposes the destination address. Keep the widget's exact station ID with it for dispatch.
      const point=recipient.data.pickup;
      if(live && point && /^(?:[0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.test(point.id)){
        const suffix=' · ПВЗ '+point.id;
        point.address=point.address.slice(0,500-suffix.length)+suffix;
      }
      const shippingQuote=await window.TeploCheckout.shippingQuote(cart,recipient.data);
      const deliveryCost=recipient.data.deliveryMethod==='pickup' ? shippingQuote?.customer || 0 : 0;
      const order={items,pack:cart.pack,total:cart.total+deliveryCost,promoCode:cart.promoCode,recipient:recipient.data};
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(order)));
      const fingerprint=Array.from(new Uint8Array(digest)).join('-');
      if (!attempt || attempt.fingerprint!==fingerprint || Date.now()-attempt.started>12*3600000) {
        attempt={fingerprint,attempt:crypto.randomUUID(),started:Date.now()};localStorage.setItem(key,JSON.stringify(attempt));
      }
      const result=await request('payment-create',{...order,shippingQuote,attempt:attempt.attempt,started:attempt.started});
      attempt.order=result.order;
      if (result.url && new URL(result.url).protocol==='https:') attempt.url=result.url;
      localStorage.setItem(key,JSON.stringify(attempt));
      if (attempt.url) location.assign(attempt.url); else await check();
    } catch(err) {status.textContent=err.message;}
    finally {busy=false;button.disabled=false;}
  }
  button.addEventListener('click',run);
  button.disabled=true;
  let paperOptionsReady=false;
  request('payment-config').then(async config=>{
    if (!config.enabled) throw Error();
    live=config.mode==='live';
    window.TeploCheckout.enableTariff(config.pickupTariff === true);
    paperOptionsReady=config.giftPapers === true;
    document.querySelector('#checkout-receipt').hidden=!live;
    receiptEmail.required=live;
    if (config.promoCodes) enablePromo(code => request('promo-check', {code}));
    button.disabled=false;
    status.textContent='';
    note.hidden=false;
    note.textContent=config.mode==='live'
      ? 'Оплата через ЮKassa. Кассовый чек придёт на указанную электронную почту.'
      : 'Сейчас ЮKassa принимает тестовые платежи без списания денег.';
    if (attempt?.order) {window.TeploCart.open();await run();}
  }).catch(()=>{status.textContent='Оплата временно недоступна. Попробуйте позже.';});
};
