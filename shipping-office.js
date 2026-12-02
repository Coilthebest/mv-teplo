'use strict';
function shippingControls(r, request, node, safeMessage) {
  const panel=node('section','','order-receipt'), status=node('p'), actions=node('div','','order-update');
  status.setAttribute('role','status');
  panel.append(node('h3','Яндекс Доставка'),status,actions);
  const post=(action,body={})=>request('shipping-'+action,body);
  const shipment=r.shipment||{};
  function button(label, fn) {
    const b=node('button',label); b.type='button';
    b.onclick=async()=>{
      const buttons=[...panel.querySelectorAll('button')];buttons.forEach(x=>x.disabled=true);
      try {await fn();} catch(e){status.textContent=safeMessage(e);}
      finally {buttons.forEach(x=>x.disabled=false);}
    };
    return b;
  }
  function booked() {
    actions.replaceChildren();
    if(shipment.requestId) {
      status.textContent='Отправление '+shipment.requestId+(shipment.status?.description?' · '+shipment.status.description:'');
      actions.append(button('Скачать штрихкод',async()=>{
        const {pdf}=await post('label'), a=node('a');
        const bytes=Uint8Array.from(atob(pdf),c=>c.charCodeAt(0));
        const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
        a.href=url;a.download='Teplo-'+r.number+'.pdf';document.body.append(a);a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),60000);
      }));
    } else status.textContent='Проверяем результат оформления в Яндексе.';
    actions.append(button('Проверить отправление',async()=>{
      Object.assign(shipment,await post('status'));booked();
    }));
  }
  if(shipment.requestId||shipment.pending){booked();return panel;}
  const form=node('form','','order-form'), offers=node('div','','order-update');
  const fields={};
  for(const [key,title] of [['weight_gross','Вес посылки, г'],['dx','Длина, см'],['dz','Ширина, см'],['dy','Высота, см'],['ready','Когда сдашь в ПВЗ (МСК)']]) {
    const label=node('label',title), input=node('input');fields[key]=input;
    input.type=key==='ready'?'datetime-local':'number';input.required=true;
    if(key!=='ready'){input.min='1';input.step='1';}
    label.append(input);form.append(label);
  }
  const calculate=node('button','Рассчитать доставку');form.append(calculate);
  form.oninput=()=>offers.replaceChildren();
  form.onsubmit=async e=>{
    e.preventDefault();offers.replaceChildren();calculate.disabled=true;status.textContent='Запрашиваем тариф Яндекса…';
    const parcel=Object.fromEntries(['weight_gross','dx','dz','dy'].map(k=>[k,Number(fields[k].value)]));
    try {
      const result=await post('quote',{parcel,ready:fields.ready.value+':00+03:00'});
      status.textContent=result.source+' → '+result.destination;
      for(const offer of result.offers) {
        const price=offer.price.replace(' RUB',' ₽'), when=Date.parse(offer.arrival);
        const title='Оформить за '+price+(Number.isFinite(when)?' · до '+new Date(when).toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'}):'');
        offers.append(button(title,async()=>{
          if(!window.confirm('Оформить платную доставку № '+r.number+' за '+price+' за счёт мастерской?'))return;
          try {Object.assign(shipment,await post('book',{offer:offer.id}));}
          catch(e){form.remove();offers.remove();booked();throw e;}
          form.remove();offers.remove();booked();
        }));
      }
    } catch(e){status.textContent=safeMessage(e);}finally{calculate.disabled=false;}
  };
  panel.append(form,offers);
  return panel;
}
