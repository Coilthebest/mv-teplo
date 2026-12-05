'use strict';
(async () => {
  const link = document.getElementById('nano-studio-link');
  const token = /^#admin\.([\w-]{43})$/.exec(location.hash)?.[1];
  if (!link || !token) return;
  try {
    const r = await fetch('https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=owner-nano',{
      method:'POST',cache:'no-store',credentials:'omit',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'access',token}),signal:AbortSignal.timeout(15000)
    });
    if (!r.ok) return;
    const {pass} = await r.json();
    if (!/^\d{13}\.[\w-]{43}$/.test(pass)) return;
    link.href = '/nano-studio.html#'+pass;
    link.hidden = false;
  } catch { /* The other office tools remain available during an outage. */ }
})();
