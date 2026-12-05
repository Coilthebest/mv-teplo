'use strict';
(() => {
  const ORIGIN = 'https://mv-teplo.ru';
  const page = new URL(location.href);
  const script = document.currentScript;
  const endpoint = /^https:\/\/functions\.yandexcloud\.net\/[a-z0-9]{20}$/.test(script?.dataset.endpoint||'') ? script.dataset.endpoint : '';
  if (!endpoint || page.origin !== ORIGIN || page.hash === '#payment-return' ||
      !/^\/(?:index\.html|podarki\/[a-z-]+\/(?:index\.html)?)?$/.test(page.pathname)) return;
  if (document.referrer && /(?:^|\/)orders\.html(?:[?#]|$)/.test(document.referrer)) return;
  const params = page.searchParams;
  const source = params.get('utm_source');
  let channel = 'direct_unknown';
  if ((source === 'lift' && params.get('utm_medium') === 'qrcode') || params.get('promo') === 'ts') channel = 'lift';
  else if (['yandex','yandex_direct','direct'].includes(source) && ['cpc','ppc'].includes(params.get('utm_medium'))) channel = 'yandex_direct';
  else if (params.has('yclid') && /^\d{6,32}$/.test(params.get('yclid'))) channel = 'yandex_direct';
  else if (source === 'blogger') {
    const creator = params.get('utm_campaign');
    const known = (script.dataset.creators||'').split(',').slice(0,40).filter(x=>/^[a-z][a-z0-9_]{0,23}$/.test(x));
    channel = known.includes(creator)?'creator_'+creator:'blogger_other';
  } else if (document.referrer) {
    try { channel = new URL(document.referrer).origin === ORIGIN ? 'internal' : 'external'; } catch {}
  }
  const events=new Set(['page_open','illustration_ready','add_to_cart']);
  function count(event) {
    if (!events.has(event) || location.hash === '#payment-return') return;
    try {
      fetch(endpoint,{method:'POST',body:channel+'.'+event,keepalive:true,credentials:'omit',
        referrerPolicy:'no-referrer',headers:{'Content-Type':'text/plain;charset=UTF-8'}}).catch(()=>{});
    } catch {}
  }
  window.TeploCounters=Object.freeze({count(event){if (event!=='page_open') count(event);}});
  if (!document.prerendering) count('page_open');
  else document.addEventListener('prerenderingchange',()=>count('page_open'),{once:true});
})();
