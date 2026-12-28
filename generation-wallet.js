'use strict';
(() => {
  const endpoint='https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=';
  const savedKey='teplo-generation-packs-v1',pendingKey='teplo-generation-purchase-v1';
  const cartKey = 'teplo-cart-credits-v1';
  let saleEnabled = false, selected = false;
  function selectPack(value) {
    selected = value;
    try {
      if (value) sessionStorage.setItem(cartKey, '1');
      else sessionStorage.removeItem(cartKey);
    } catch {} // Keep the selection in memory if browser storage is unavailable.
  }
  function restoreSelection() {
    try { selected = sessionStorage.getItem(cartKey) === '1'; } catch {}
    document.dispatchEvent(new Event('teplo:credits-changed'));
  }
  const valid=id=>typeof id==='string'&&/^[a-f0-9]{48}$/.test(id);
  function packs() {try{return JSON.parse(localStorage.getItem(savedKey)||'[]').filter(valid);}catch{return [];}}
  async function request(route,data) {
    const response=await fetch(endpoint+route,{method:data?'POST':'GET',cache:'no-store',headers:data?{'Content-Type':'application/json'}:undefined,
      body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(18000)});
    const result=await response.json();
    if(!response.ok)throw Object.assign(Error(typeof result.error==='string'?result.error:'Сервис временно недоступен.'),{status:response.status});
    return result;
  }
  async function proof() {
    let check;
    try {check=await checkGeneration();} catch(e){if(e.status===404)return {};throw e;}
    const {ticket}=check;
    const enc=new TextEncoder();
    for(let counter=0;counter<1000000;counter+=32) {
      const results=await Promise.all(Array.from({length:32},(_,i)=>crypto.subtle.digest('SHA-256',enc.encode(ticket+':'+(counter+i)))));
      const offset=results.findIndex(buf=>new DataView(buf).getUint16(0)<32);
      if(offset!==-1)return {proof:{ticket,counter:counter+offset},packs:packs().slice(-12).reverse()};
    }
    throw Error('Повторите проверку перед генерацией.');
  }
  // This flag controls the offer only. The server decides the generation allowance.
  const dayInMoscow = () => new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const limitKey = 'teplo-daily-limit-day';
  let limitDay;
  try { limitDay = sessionStorage.getItem(limitKey); } catch {}
  function noteDailyLimit() {
    limitDay = dayInMoscow();
    try { sessionStorage.setItem(limitKey, limitDay); } catch {}
    document.dispatchEvent(new Event('teplo:credits-changed'));
  }
  window.TeploGeneration = {
    noteDailyLimit,
    get atDailyLimit() { return limitDay === dayInMoscow(); },
    proof, openCreditCart,
    get saleEnabled() { return saleEnabled; },
    get inCart() { return saleEnabled && selected; }
  };
  const $=s=>document.querySelector(s),message=$('#credit-result');
  if(message) {
    const retry=$('#credit-retry'),pack=location.hash.slice(1);
    if(!valid(pack)){message.textContent='Для проверки откройте ссылку со страницы оплаты пакета.';return;}
    retry.onclick=async()=>{retry.disabled=true;retry.hidden=true;message.textContent='Проверяем оплату…';
      try {
        const {status}=await request('credit-status',{pack});
        if(status==='paid'){
          localStorage.setItem(savedKey,JSON.stringify([...new Set([...packs(),pack])]));
          if (localStorage.getItem(pendingKey) === pack) selectPack(false);
          message.textContent='Оплата подтверждена. Пакет из 10 генераций привязан к этому браузеру. Сохраните эту страницу, чтобы восстановить доступ.';
        } else if(status==='canceled'){message.textContent='Платёж отменён. Можно вернуться в мастерскую.';}
        else {message.textContent='Касса ещё подтверждает оплату.';retry.hidden=false;return;}
        if(localStorage.getItem(pendingKey)===pack)localStorage.removeItem(pendingKey);
      } catch(e){message.textContent=e.message;retry.hidden=false;}finally{retry.disabled=false;}
    };
    retry.click();return;
  }
  const buy=$('#buy-credits'),note=$('#credit-note'),offer=$('#generation-offer');
  if(!buy||!offer)return;
  const link = $('#open-credit-cart'), remove = $('#remove-credits');
  async function checkGeneration() {
    const check = await request('generation-check');
    const changed = saleEnabled !== !!check.sale;
    saleEnabled = !!check.sale;
    offer.hidden = false;
    link.hidden = !saleEnabled;
    $('#generation-reset').hidden = saleEnabled;
    if (changed) restoreSelection();
    return check;
  }
  async function openCreditCart() {
    if (!saleEnabled) return;
    selectPack(true);
    await window.TeploCart.open();
    $('#cart-dialog').scrollTop = 0;
    $('#credit-title').focus({preventScroll:true});
  }
  const receiptEmail = $('#credit-email');
  function resetEmailError() {
    receiptEmail?.removeAttribute('aria-invalid');
    note.textContent = '';
  }
  const rememberEmail = $('#remember-credit-email');
  const storageNote = $('#credit-storage-note');
  const emailKey = 'teplo-credit-receipt-email-v1';
  const validEmail = email => email.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(email);
  let remembered = '';
  function restoreEmail(reset = false) {
    if (!receiptEmail || !rememberEmail) return;
    let email = '';
    try { email = localStorage.getItem(emailKey) || ''; } catch {}
    if (!validEmail(email)) email = '';
    if (reset || !receiptEmail.value || receiptEmail.value === remembered) {
      receiptEmail.value = email;
      resetEmailError();
    }
    remembered = email;
    rememberEmail.checked = !!email;
    storageNote.textContent = '';
  }
  function updateEmail() {
    if (!rememberEmail || !receiptEmail) return;
    const email = rememberEmail.checked ? receiptEmail.value.trim() : '';
    if (email && (!validEmail(email) || receiptEmail.validity?.typeMismatch)) return;
    try {
      if (email) localStorage.setItem(emailKey, email);
      else localStorage.removeItem(emailKey);
      remembered = email;
      storageNote.textContent = '';
    } catch {
      rememberEmail.checked = !!remembered;
      storageNote.textContent = email
        ? 'Браузер не смог сохранить почту. Введите её при следующей покупке.'
        : 'Не удалось удалить почту. Очистите данные сайта в браузере.';
    }
  }
  restoreEmail();
  rememberEmail?.addEventListener('change', updateEmail);
  function saveEditedEmail() {
    if (rememberEmail?.checked && receiptEmail.value.trim() !== remembered) updateEmail();
  }
  receiptEmail?.addEventListener('change', saveEditedEmail);
  receiptEmail?.addEventListener('blur', saveEditedEmail);
  window.addEventListener('storage', event => {
    if (event.key === emailKey || event.key === null) restoreEmail();
  });
  receiptEmail?.addEventListener('input', resetEmailError);
  receiptEmail?.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); buy.click(); }
  });
  function removePack() {
    restoreEmail(true);
    selectPack(false);
    document.dispatchEvent(new Event('teplo:credits-changed'));
  }
  checkGeneration().catch(() => {});
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    restoreSelection();
    restoreEmail(!selected);
  });
  document.addEventListener('teplo:cart-cleared', removePack);
  link.onclick = $('#add-credits').onclick = openCreditCart;
  remove.onclick = () => {
    removePack();
    window.TeploCart.ready.then(() => ($('#add-credits').hidden ? $('#close-cart') : $('#add-credits')).focus({preventScroll:true}));
  };
  buy.onclick = async () => {
    if (!saleEnabled || !selected || buy.disabled) return;
    if (!receiptEmail) { note.textContent = 'Обновите страницу для оплаты пакета.'; return; }
    const email = receiptEmail.value.trim();
    if (!validEmail(email) || receiptEmail.validity?.typeMismatch) {
      note.textContent = email ? 'Проверьте адрес электронной почты для чека.' : 'Укажите электронную почту для чека.';
      receiptEmail.setAttribute('aria-invalid','true');
      receiptEmail.focus();
      return;
    }
    resetEmailError();
    if (rememberEmail?.checked) updateEmail();
    buy.disabled = remove.disabled = receiptEmail.disabled = true;
    try {
      let pack = localStorage.getItem(pendingKey);
      if (!valid(pack)) {
        pack = Array.from(crypto.getRandomValues(new Uint8Array(24)), v => v.toString(16).padStart(2, '0')).join('');
        localStorage.setItem(pendingKey, pack);
      }
      const {url} = await request('credit-create', {pack,email});
      if (new URL(url).protocol !== 'https:') throw Error('Касса не вернула ссылку на оплату.');
      location.assign(url);
    } catch (e) {
      note.textContent = e.message;
    } finally {
      buy.disabled = remove.disabled = receiptEmail.disabled = false;
    }
  };
})();
