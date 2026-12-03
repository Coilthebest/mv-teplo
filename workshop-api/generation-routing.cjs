'use strict';

// Inlined into the Cloud Function by install-generation-routing.cjs.
function routedGeneration({ store, provider, reserve, release, saveImage, loadImage, discardImage, references,
  validImage, prompt, primaryModel, primarySize, primaryQuality, now = Date.now }) {
  const crypto = require('node:crypto');
  const origin = 'https://anymodel.org';
  const backupModel = 'flow/nano-banana-2';
  const hash = value => crypto.createHash('sha256').update(value).digest('hex');
  const pending = (seconds, extra = {}) => ({status:'processing', retryAfter:seconds, ...extra});
  const failure = (status, message, code) => Object.assign(new Error(message), {status, code});
  const waitUntil = next => Math.max(1, Math.ceil((next - now()) / 1000));
  function retryMillis(headers, fallback) {
    const raw = headers?.get('retry-after')?.trim();
    if (!raw) return fallback;
    const n = /^\d+$/.test(raw) ? Number(raw)*1000 : Date.parse(raw)-now();
    return Number.isFinite(n) ? Math.max(1000,n) : fallback;
  }
  function location(response, payload, base) {
    const raw = response.headers.get('location');
    let url;
    if (raw) url = new URL(raw, base);
    else if (/^[\w-]{1,120}$/.test(payload?.id || '')) url = new URL('/v1/images/generations/'+payload.id, origin);
    if (!url || url.origin !== origin || !url.pathname.startsWith('/v1/') || url.username || url.password || url.hash) return null;
    return url.href;
  }
  const threshold = 3;
  async function observe(id, channel, claim, outcome) {
    return store.update(id, state => {
      const old = state?.[channel];
      if (!old || old.claim !== claim || state.winner) return null;
      const next = {...state, [channel]:{...old,...outcome,claim:null}};
      if (outcome.art) next.winner = outcome.art;
      return next;
    });
  }
  async function execute(id, channel, task, input, signal) {
    const posting = !task.url;
    const url = task.url || origin+'/v1/images/generations';
    let outcome;
    try {
      let options;
      if (posting) {
        const body = {model:channel==='primary'?primaryModel:backupModel, prompt,
          images:[input,...await references()], background:true, n:1, response_format:'b64_json',output_format:'png'};
        if (channel==='primary') Object.assign(body,{size:primarySize,quality:primaryQuality});
        options={method:'POST',body:JSON.stringify(body)};
      }
      if (signal?.aborted) return;
      const response=await provider(url,options,signal);
      if (signal?.aborted) return;
      const {status, headers, payload} = response;
      const stage=String(payload?.status||'').toLowerCase();
      const queued=['queued','pending','in_progress','processing','running'].includes(stage);
      const terminal=['failed','cancelled','canceled','expired'].includes(stage);
      const errorCode=payload?.error?.code;
      const temp=[503,504].includes(status) || ['service_unavailable','gateway_timeout'].includes(errorCode);
      if (temp) {
        const errors=task.errors+1;
        outcome={phase:posting?'uncertain':'poll',errors,next:now()+retryMillis(headers,Math.min(60000,5000*errors))};
      } else if (terminal || status<200 || status>=300) {
        outcome={phase:'failed'};
      } else if (status===202 || queued) {
        const pollUrl=(headers.has('location') || posting) ? location(response,payload,url) : url;
        outcome=pollUrl?{phase:'poll',url:pollUrl,errors:0,next:now()+retryMillis(headers,5000)}:{phase:'uncertain',next:now()+15000};
      } else {
        const art=await saveImage(payload);
        outcome=art?{phase:'done',art}:{phase:'failed'};
      }
      if(status>=400 || terminal) console.warn(JSON.stringify({provider:'AnyModel',channel,stage:posting?'create':'poll',status,
        code:typeof errorCode==='string'?errorCode.slice(0,64):undefined,requestId:headers.get('x-request-id')||undefined}));
    } catch {
      if (signal?.aborted) return;
      const errors=task.errors+1;
      outcome={phase:posting?'uncertain':'poll',errors,next:now()+Math.min(60000,errors*5000)};
    }
    const saved=await observe(id,channel,task.claim,outcome);
    if(outcome.art && saved.winner===outcome.art) console.info(JSON.stringify({
      provider:'AnyModel',event:'image_ready',channel,elapsedMs:now()-saved.created
    }));
    if(outcome.art && saved.winner!==outcome.art && discardImage) await discardImage(outcome.art);
    return saved;
  }
  function backupAt(state) {
    if (state.backup) return Infinity;
    const primary = state.primary;
    if (primary.phase === 'uncertain') return primary.next;
    if (primary.phase !== 'poll') return Infinity;
    const slowAt = state.created + 60000;
    return primary.errors >= threshold ? Math.min(primary.next, slowAt) : slowAt;
  }
  const newTask = claim => ({phase:'starting',claim,errors:0,next:now()+65000});
  async function reply(state) {
    if (state.winner) return {status:'completed',...await loadImage(state.winner)};
    const fallbackDue = backupAt(state);
    if (fallbackDue <= now()) return pending(1,{needsSource:true});
    const tracks=[state.primary,state.backup].filter(Boolean);
    if (tracks.every(task=>['failed','uncertain'].includes(task.phase)) && fallbackDue === Infinity) {
      await release(state.reservation);
      throw failure(422,'Сервисы не вернули рисунок. Попытка Teplo возвращена.','generation_failed');
    }
    const due=tracks.filter(t=>['poll','starting'].includes(t.phase)).map(t=>t.next);
    due.push(fallbackDue);
    return pending(waitUntil(Math.min(...due)),{backupActive:!!state.backup});
  }
  return async function handle(id, input) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw failure(400,'Некорректный номер иллюстрации.','invalid_job');
    let state=await store.read(id);
    if(!state) {
      if(!input.image) return pending(1,{needsStart:true});
      if(input.action!=='start' || !validImage(input.image)) throw failure(400,'Загрузите фотографию ещё раз.','invalid_image');
      let reservation;
      try {reservation=await reserve(input);}
      catch(error){const existing=await store.read(id);if(existing)return reply(existing);throw error;}
      const claim=crypto.randomUUID();
      const fresh={version:1,created:now(),digest:hash(input.image),reservation,primary:newTask(claim)};
      const created=await store.update(id, old=>old?null:fresh);
      if(created.primary.claim!==claim) {
        await release(reservation);
        return reply(created);
      }
      await execute(id,'primary',fresh.primary,input.image);
      return reply(await store.read(id));
    }
    if(now()-state.created>23*3600000) throw failure(410,'Время ожидания этой иллюстрации истекло.','expired_job');
    if(state.winner)return reply(state);
    // A worker may have died after sending a POST. Never replay that POST.
    if([state.primary,state.backup].some(t=>t?.phase==='starting' && t.next<=now())){
      state=await store.update(id,old=>{
        if(old.winner)return null;
        const s={...old};
        for(const k of ['primary','backup'])if(s[k]?.phase==='starting' && s[k].next<=now())
          s[k]={...s[k],claim:null,phase:'uncertain',next:now()};
        return s;
      });
    }
    const claim=crypto.randomUUID();
    if(input.image && !validImage(input.image)) throw failure(400,'Некорректная фотография.','invalid_image');
    if(input.image && hash(input.image)!==state.digest) throw failure(409,'Фотография не совпадает с исходной.','photo_mismatch');
    const tasks=await store.update(id,old=>{
      if(old.winner)return null;
      const s={...old};let changed=false;
      if(input.action==='fallback' && input.image && backupAt(s)<=now()){
        s.backup=newTask(claim);changed=true;
      }
      for(const k of ['primary','backup']){
        const t=s[k];
        if(t?.phase==='poll' && t.next<=now() && !(k==='primary' && backupAt(s)<=now())){
          s[k]={...t,claim,next:now()+65000};changed=true;
        }
      }
      return changed?s:null;
    });
    const channels = ['primary','backup'].filter(k => tasks[k]?.claim === claim);
    if(channels.includes('backup') && !tasks.backup.url) console.info(JSON.stringify({
      provider:'AnyModel',event:'backup_started',elapsedMs:now()-tasks.created
    }));
    if (!channels.length) return reply(tasks);
    if (channels.length === 1) {
      const channel = channels[0];
      return reply(await execute(id, channel, tasks[channel], input.image));
    }

    // Only a durably saved image wins. A queued or failed check leaves its peer running.
    const firstImage = Promise.withResolvers();
    const controller = new AbortController();
    const checks = channels.map(async channel => {
      const saved = await execute(id, channel, tasks[channel], input.image, controller.signal);
      if (saved?.winner) firstImage.resolve(saved);
    });
    const finished = await Promise.race([firstImage.promise, Promise.allSettled(checks)]);
    if (finished.winner) {
      controller.abort();
      return reply(finished);
    }
    const latest = await store.read(id);
    const rejected = finished.find(check => check.status === 'rejected');
    if (rejected && !latest.winner) throw rejected.reason;
    return reply(latest);
  };
}
module.exports=routedGeneration;
