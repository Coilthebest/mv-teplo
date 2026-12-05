'use strict';

function routedGeneration({ store, provider, reserve, release, saveImage, loadImage, discardImage, references,
  validImage, prompt, primaryModel, primarySize, primaryQuality, backupEnabled = false, readParent, now = Date.now }) {
  const crypto = require('node:crypto');
  const origin = 'https://anymodel.org';
  const backupModel = 'flow/nano-banana-2';
  const lastGptModel = 'cx/gpt-image-2';
  const hash = value => crypto.createHash('sha256').update(value).digest('hex');
  function nextId(id){
    const hex=hash('teplo-manual-server:'+id).slice(0,32);
    return hex.slice(0,8)+'-'+hex.slice(8,12)+'-4'+hex.slice(13,16)+'-a'+hex.slice(17,20)+'-'+hex.slice(20);
  }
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
  const pollEvery = 10000;
  const jobDeadline = 8*60*1000;
  async function observe(id, channel, claim, outcome) {
    return store.update(id, state => {
      const old = state?.[channel];
      if (!old || old.claim !== claim || state.winner || state.failure) return null;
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
        const model = task.model || (channel === 'backup' ? backupModel : primaryModel);
        const body = {model, prompt,
          images:[input,...await references()], background:true, n:1, response_format:'b64_json',output_format:'png'};
        if (model !== backupModel) Object.assign(body,{size:primarySize,quality:primaryQuality});
        options={method:'POST',body:JSON.stringify(body),...(task.round?{headers:{'Idempotency-Key':id}}:{})};
      }
      if (signal?.aborted) return;
      const response=await provider(url,options,signal,channel);
      if (signal?.aborted) return;
      const {status, headers, payload} = response;
      const stage=String(payload?.status||'').toLowerCase();
      const queued=['queued','pending','in_progress','processing','running'].includes(stage);
      const terminal=['failed','cancelled','canceled','expired'].includes(stage);
      const errorCode=payload?.error?.code;
      const temp=[503,504].includes(status) || ['service_unavailable','gateway_timeout'].includes(errorCode);
      const rejectedBeforeStart = posting && ((status===429 && ['rate_limit_exceeded','insufficient_quota'].includes(errorCode)) || (status===404 && errorCode==='model_not_found'));
      const providerFailed = task.round && (terminal ||
        ((status>=400 && status<600) && (headers.get('x-should-retry')==='false' ||
          (typeof errorCode==='string' && (posting || status!==429)))));
      // A timeout reading an accepted job does not mean that generation failed.
      const retryPoll = !posting && !terminal && [503,504].includes(status) &&
        headers.get('x-should-retry') !== 'false';
      if (task.round && retryPoll && task.errors >= 2) {
        outcome={phase:'failed',offerNext:true};
      } else if (providerFailed && !retryPoll) {
        outcome={phase:'failed',confirmedFailure:true,offerNext:status!==401 && status!==402 && status!==403};
      } else if (terminal || rejectedBeforeStart) {
        outcome={phase:'failed',confirmedFailure:true};
      } else if (temp || status>=500) {
        const errors=task.errors+1;
        outcome={phase:posting?'uncertain':'poll',errors,next:now()+retryMillis(headers,pollEvery)};
      } else if (status<200 || status>=300) {
        outcome={phase:'failed'};
      } else if (status===202 || queued) {
        const pollUrl=(headers.has('location') || posting) ? location(response,payload,url) : url;
        outcome=pollUrl?{phase:'poll',url:pollUrl,errors:0,next:now()+retryMillis(headers,pollEvery)}:{phase:'uncertain',next:now()+15000};
      } else {
        const art=await saveImage(payload, signal);
        if(!art) console.warn(JSON.stringify({provider:'AnyModel',channel,event:'image_result_unusable',status,requestId:headers.get('x-request-id')||undefined}));
        const pollUrl=task.url || (headers.has('location') ? location(response,payload,url) : null);
        const misses=(task.misses||0)+1;
        outcome=art?{phase:'done',art}:pollUrl && misses<3 ? {phase:'poll',url:pollUrl,misses,next:now()+retryMillis(headers,pollEvery)} : {phase:'failed'};
      }
      if(status>=400 || terminal) console.warn(JSON.stringify({provider:'AnyModel',channel,server:task.round,stage:posting?'create':'poll',status,phase:outcome.phase,
        code:typeof errorCode==='string'?errorCode.slice(0,64):undefined,requestId:headers.get('x-request-id')||undefined}));
    } catch (error) {
      if (signal?.aborted) return;
      console.warn(JSON.stringify({provider:'AnyModel',channel,event:'image_response_failed',stage:posting?'create':'poll',reason:['TimeoutError','AbortError'].includes(error?.name)?'timeout':'transport_or_storage'}));
      const errors=task.errors+1;
      outcome={phase:posting?'uncertain':'poll',errors,next:now()+pollEvery};
    }
    const saved=await observe(id,channel,task.claim,outcome);
    if(outcome.art && saved?.winner===outcome.art) console.info(JSON.stringify({
      provider:'AnyModel',event:'image_ready',channel,elapsedMs:now()-saved.created
    }));
    if(outcome.art && saved?.winner!==outcome.art && discardImage) await discardImage(outcome.art);
    return saved;
  }
  function backupAt(state) {
    if (!backupEnabled || state.backup) return Infinity;
    const primary = state.primary;
    return primary.phase==='failed' && primary.confirmedFailure===true ? now() : Infinity;
  }
  const newTask = (claim, channel, round) => ({phase:'starting',claim,errors:0,round,next:now()+(channel==='backup'?110000:120000)});
  async function reply(id,state) {
    if (state.winner) return {status:'completed',...await loadImage(state.winner)};
    const fallbackDue = backupAt(state);
    const tracks=[state.primary,state.backup].filter(Boolean);
    if (state.failure || now()-state.created>=jobDeadline ||
        tracks.every(task=>['failed','uncertain'].includes(task.phase)) && fallbackDue === Infinity) {
      state=await store.update(id,old=>old.winner||old.failure?null:{...old,failure:{at:now(),offerNext:old.primary?.offerNext===true ||
        (now()-old.created>=jobDeadline && old.primary.phase==='poll' && Boolean(old.primary.url))}});
      if(state.winner) return {status:'completed',...await loadImage(state.winner)};
      if(!state.failure.refundedAt) {
        await release(state.reservation);
        state=await store.update(id,old=>old.failure.refundedAt?null:{...old,failure:{...old.failure,refundedAt:now()}});
      }
      if(state.primary.round) {
        const round=state.primary.round;
        return {status:'failed',server:round,refunded:true,
          ...(state.failure.offerNext && round<3?{next:{server:round+1,id:nextId(id)}}:{})};
      }
      throw failure(422,'Сервисы не вернули рисунок. Попытка Teplo возвращена.','generation_failed');
    }
    if (fallbackDue <= now()) return pending(1,{needsSource:true});
    const due=tracks.filter(t=>['poll','starting'].includes(t.phase)).map(t=>t.next);
    due.push(fallbackDue);
    return pending(Math.min(10,waitUntil(Math.min(...due))),{backupActive:!!state.backup});
  }
  return async function handle(id, input) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw failure(400,'Некорректный номер иллюстрации.','invalid_job');
    let state=await store.read(id);
    if(!state) {
      if(!input.image) return pending(1,{needsStart:true});
      if(input.action!=='start' || !validImage(input.image)) throw failure(400,'Загрузите фотографию ещё раз.','invalid_image');
      let round=input.manual===true ? 1 : undefined;
      let model=primaryModel;
      const digest=hash(input.image);
      if(input.parent) {
        if(!round || !readParent || nextId(input.parent)!==id)
          throw failure(409,'Недоступный сервер обработки.','invalid_retry');
        const parent=await readParent(input.parent);
        if(!parent?.failure?.refundedAt || !parent.failure.offerNext || ![1,2].includes(parent.primary?.round) || parent.digest!==digest)
          throw failure(409,'Недоступный сервер обработки.','invalid_retry');
        round=parent.primary.round+1;
        // An older server-two task used GPT Image 2 and has no saved model.
        model=parent.primary.model===backupModel ? lastGptModel : backupModel;
      }
      let reservation;
      try {reservation=await reserve(input);}
      catch(error){const existing=await store.read(id);if(existing)return reply(id,existing);throw error;}
      const claim=crypto.randomUUID();
      const fresh={version:1,created:now(),digest,reservation,primary:{...newTask(claim,undefined,round),model}};
      const created=await store.update(id, old=>old?null:fresh);
      if(created.primary.claim!==claim) {
        await release(reservation);
        return reply(id,created);
      }
      await execute(id,'primary',fresh.primary,input.image);
      return reply(id,await store.read(id));
    }
    if(state.winner || state.failure || now()-state.created>=jobDeadline)return reply(id,state);
    // A worker may have died after sending a POST. Never replay that POST.
    if([state.primary,state.backup].some(t=>t?.phase==='starting' && t.next<=now())){
      state=await store.update(id,old=>{
        if(old.winner || old.failure)return null;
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
      if(old.winner || old.failure)return null;
      const s={...old};let changed=false;
      if(input.action==='fallback' && input.image && backupAt(s)<=now()){
        s.backup=newTask(claim,'backup');changed=true;
      }
      for(const k of ['primary','backup']){
        const t=s[k];
        if(t?.phase==='poll' && t.next<=now() && !(k==='primary' && backupAt(s)<=now())){
          s[k]={...t,claim,next:now()+20000};changed=true;
        }
      }
      return changed?s:null;
    });
    const channels = ['primary','backup'].filter(k => tasks[k]?.claim === claim);
    if(channels.includes('backup') && !tasks.backup.url) console.info(JSON.stringify({
      provider:'AnyModel',event:'backup_started',elapsedMs:now()-tasks.created
    }));
    if (!channels.length) return reply(id,tasks);
    if (channels.length === 1) {
      const channel = channels[0];
      return reply(id,await execute(id, channel, tasks[channel], input.image));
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
      return reply(id,finished);
    }
    const latest = await store.read(id);
    const rejected = finished.find(check => check.status === 'rejected');
    if (rejected && !latest.winner) throw rejected.reason;
    return reply(id,latest);
  };
}

module.exports=routedGeneration;
