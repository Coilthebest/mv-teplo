'use strict';
(async () => {
  const endpoint = 'https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=owner-souz';
  const byId = id => document.getElementById(id);
  const grant = 'teplo.souz.pass', lastJob = 'teplo.souz.job', sourceKey = 'teplo.souz.source';
  const pass = location.hash ? location.hash.slice(1) : sessionStorage.getItem(grant);
  if (location.hash) history.replaceState(null,'',location.pathname);
  const backup = byId('backup');
  const access = byId('access'), status = byId('status'), choose = byId('choose'), check = byId('check');
  const locked = 'Откройте «Проверка СОЮЗа» из личного кабинета Teplo по вашей ссылке из Telegram.';
  if (!pass) { access.textContent = locked; return; }
  async function api(data) {
    const r = await fetch(endpoint,{method:'POST',cache:'no-store',credentials:'omit',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,pass}),signal:AbortSignal.timeout(125000)});
    const response = await r.json();
    if (!r.ok) {
      const error = Error(response.error?.message || 'Студия временно недоступна.');
      error.status = r.status;
      throw error;
    }
    return response;
  }
  try {
    await api({action:'check'});
    sessionStorage.setItem(grant,pass);
  } catch (e) {
    access.textContent = e.status === 403 ? locked : 'Не удалось открыть студию. Обновите страницу.';
    return;
  }
  access.hidden = true;
  byId('studio').hidden = false;
  let job = sessionStorage.getItem(lastJob), timer, busy = false, resultUrl;
  let retryStart = false, photo = sessionStorage.getItem(sourceKey);
  function showSource() {
    if (!photo) return;
    byId('source').querySelector('img').src = photo;
    byId('source').hidden = false;
  }
  function finish(message) {
    clearTimeout(timer);
    choose.disabled = false; backup.hidden = true;
    check.hidden = true;
    status.textContent = message;
  }
  async function advance(data) {
    if (busy) return;
    clearTimeout(timer);
    busy = true;
    retryStart = false;
    check.textContent = 'Проверить статус';
    choose.disabled = true;
    check.hidden = true;
    status.textContent = 'Готовим иллюстрацию…';
    try {
      const res = await api({...data,job});
      backup.hidden = !res.backupAvailable || !photo;
      if (res.status === 'completed') {
        const blob = TeploIllustration.imageBlob(res.image);
        if (resultUrl) URL.revokeObjectURL(resultUrl);
        resultUrl = URL.createObjectURL(blob);
        byId('result').querySelector('img').src = resultUrl;
        byId('download').href = resultUrl;
        byId('result').hidden = false;
        finish('Иллюстрация готова.');
      } else if (res.needsStart && photo) {
        retryStart = true;
        check.textContent = 'Отправить это фото ещё раз';
        status.textContent = 'Сервер пока не подтвердил получение фотографии.';
        check.hidden = false;
      } else if (res.needsStart || res.status === 'failed') {
        sessionStorage.removeItem(lastJob);
        finish(res.needsStart ? 'Сервер не получил фотографию. Выберите её ещё раз.' : 'Сервисы не вернули изображение.');
      } else if (res.status === 'processing') {
        if (res.backupAvailable) status.textContent = 'СОЮЗ ещё не вернул результат. Можно продолжить ожидание или запустить AnyModel.';
        if (res.backupActive) status.textContent = 'Запасной сервер запущен. Покажем первый готовый результат.';
        const delay = Math.max(1,Math.min(60,Number(res.retryAfter)||5));
        timer = setTimeout(() => advance({action:'poll'}),delay*1000);
      } else { throw Error('Неожиданный ответ сервера.'); }
    } catch (e) {
      if (e.status === 403) {
        byId('studio').hidden = true; access.hidden = false; access.textContent = locked;
      } else if (e.status >= 400 && e.status < 500 && e.status !== 429) {
        sessionStorage.removeItem(lastJob); finish(e.message);
      } else {
        status.textContent = 'Связь прервалась. Можно проверить эту же иллюстрацию ещё раз.';
        check.hidden = false;
      }
    } finally { busy = false; }
  }
  backup.onclick = () => { if (!busy && photo) { backup.hidden = true; advance({action:'fallback',image:photo}); } };
  check.onclick = () => advance(retryStart ? {action:'start',image:photo} : {action:'poll'});
  choose.onclick = () => byId('photo').click();
  byId('photo').onchange = async event => {
    const file = event.target.files[0]; event.target.value = '';
    if (!file || choose.disabled) return;
    if (!['image/jpeg','image/webp','image/png'].includes(file.type) || file.size > 15*1024*1024) {
      status.textContent = 'Выберите JPG, PNG или WebP размером до 15 МБ.'; return;
    }
    choose.disabled = true;
    status.textContent = 'Готовим фотографию…';
    try {
      const image = await TeploIllustration.loadImage(file);
      const prepared = TeploIllustration.prepareJob(image);
      photo = prepared.photo;
      sessionStorage.removeItem(sourceKey);
      try { sessionStorage.setItem(sourceKey,photo); } catch { /* The photo is still available in this tab. */ }
      showSource();
      byId('result').hidden = true;
      job = prepared.id; sessionStorage.setItem(lastJob,job);
      await advance({action:'start',image:prepared.photo});
    } catch { finish('Не удалось открыть фотографию. Выберите другой файл.'); }
  };
  if (job) { showSource(); await advance({action:'poll'}); }
})();
