'use strict';
(() => {
  // The public API already masks the local part. Never fall back to a raw address.
  function publicReviewEmail(post) {
    if(post.type!=='review'||post.verified!==true||post.hidden)return '';
    const email=post.email;
    return typeof email==='string' && email.length<=254 &&
      /^[^@*<>\s]*\*{5}[^@*<>\s]*@[^@*<>\s.]+(?:\.[^@*<>\s.]+)+$/u.test(email) ? email : '';
  }
  // Use the same validation for the initial HTML and subsequent browser updates.
  if(typeof module!=='undefined' && module.exports && typeof document==='undefined'){
    module.exports={publicReviewEmail};return;
  }
  const endpoint='https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=';
  const names={review:'Отзыв',suggestion:'Предложение',question:'Вопрос'};
  const dateFormat=new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeZone:'Europe/Moscow'});
  async function request(route,data) {
    const response=await fetch(endpoint+route,{method:data?'POST':'GET',cache:'no-store',headers:data?{'Content-Type':'application/json'}:undefined,body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(20000)});
    const result=await response.json();
    if(!response.ok)throw Error(typeof result.error==='string'?result.error:'Сервис временно недоступен.');
    return result;
  }
  function element(tag,text,className) {
    const node=document.createElement(tag);node.textContent=text;if(className)node.className=className;return node;
  }
  function enlarge(src) {
    const dialog=document.createElement('dialog'),close=element('button','Закрыть'),img=document.createElement('img');
    dialog.className='review-lightbox';dialog.setAttribute('aria-label','Фото подарка');img.alt='Фото подарка покупателя';img.src=src;
    close.onclick=()=>dialog.close();dialog.onclick=e=>{if(e.target===dialog)dialog.close();};
    dialog.onclose=()=>dialog.remove();dialog.append(close,img);document.body.append(dialog);dialog.showModal();
  }
  const credentials=new WeakMap();
  const photos=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting)continue;
      photos.unobserve(target);
      async function load(){
        try{
          const data=await request('feedback-photo',{id:target.dataset.photoId,...credentials.get(target)});
          if(!/^data:image\/jpeg;base64,/.test(data.photo))throw Error();
          const img=new Image();img.alt='Фото подарка покупателя';img.src=data.photo;
          target.replaceChildren(img);target.onclick=()=>enlarge(data.photo);
        }catch{target.textContent='Загрузить фото ещё раз';target.onclick=load;}
      }
      load();
    }
  });
  async function compressPhoto(file){
    if(!['image/jpeg','image/webp','image/png'].includes(file.type)||file.size>12*1024*1024)throw Error('Выберите JPG, PNG или WebP до 12 МБ.');
    const bitmap=await createImageBitmap(file).catch(()=>{throw Error('Не удалось прочитать фото. Выберите другой файл.');});
    try{
      const scale=Math.min(1,960/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      for(const quality of [.8,.6,.4]){const data=canvas.toDataURL('image/jpeg',quality);if(data.length<=400000)return data;}
      throw Error('Фото слишком детализированное. Выберите снимок меньшего размера.');
    }finally{bitmap.close();}
  }
  function card(post,auth) {
    const article=element('article','','feedback-entry');
    const email=auth?'':publicReviewEmail(post);
    let author=article,details=article;
    if(email){
      const head=element('div','','review-head');
      author=element('div','','review-author');details=element('div','','review-details');
      head.append(author,details);article.append(head);
    }
    author.append(element('h3',(names[post.type]||'Сообщение')+' · '+(post.name||'Гость')));
    if(email)author.append(element('bdi',email,'feedback-author-email'));
    if(post.type==='review'&&Number.isInteger(post.rating)&&post.rating>=1&&post.rating<=5){
      const stars=element('p','★'.repeat(post.rating)+'☆'.repeat(5-post.rating),'rating-stars');
      stars.setAttribute('aria-label',post.rating+' из 5');details.append(stars);
    }
    if(auth && post.email)article.append(element('p',post.email,'feedback-author-email'));
    const time=element('time',dateFormat.format(new Date(post.date)));time.dateTime=post.date;details.append(time);
    article.append(element('p',post.text));
    if(post.photoId){const button=element('button','Фото подарка','review-photo');button.type='button';button.dataset.photoId=post.photoId;
      button.setAttribute('aria-label','Увеличить фото подарка');if(auth)credentials.set(button,auth);article.append(button);photos.observe(button);}
    if(post.reply){const reply=element('div','','feedback-reply');reply.append(element('strong','Ответ Teplo'),element('p',post.reply));article.append(reply);}
    return article;
  }
  function setupForm(form) {
    const send=form.querySelector('button[type="submit"]'),status=form.querySelector('.feedback-status');
    const stars=form.querySelector('.feedback-stars');
    let sending=false,draft=null,available=false;
    const upload=form.querySelector('.review-upload'),input=upload?.querySelector('input'),preview=upload?.querySelector('img'),remove=upload?.querySelector('button');
    let supportsPhoto=false,photo='',preparing=false,revision=0;
    function clearPhoto(){revision++;photo='';preparing=false;if(input){input.value='';input.setCustomValidity('');preview.hidden=remove.hidden=true;preview.removeAttribute('src');}}
    if(input){
      input.onchange=async()=>{const file=input.files[0],job=++revision;photo='';preview.hidden=true;input.setCustomValidity('');remove.hidden=!file;
        if(!file){clearPhoto();return;}preparing=true;send.disabled=true;
        try{const data=await compressPhoto(file);if(job===revision){photo=data;preview.src=data;preview.hidden=false;}}
        catch(e){if(job===revision){input.setCustomValidity(e.message);input.reportValidity();}}
        finally{if(job===revision){preparing=false;send.disabled=sending||!available;}}};
      remove.onclick=()=>{clearPhoto();send.disabled=sending||!available;};
    }
    function update(){
      const isReview=form.elements.type.value==='review';
      if(upload){upload.hidden=!isReview||!supportsPhoto;if(!isReview){clearPhoto();send.disabled=sending||!available;}}
      if(stars){
        stars.hidden=!isReview;
        form.querySelector('input[name="rating"]').required=isReview;
        const value=Number(new FormData(form).get('rating'));
        stars.querySelectorAll('.star-options label').forEach((label,index)=>label.classList.toggle('filled',index<value));
        stars.querySelector('output').textContent=value?value+' из 5':'Выберите оценку';
      }
      send.textContent='Подтвердить почту и отправить';
    }
    form.addEventListener('change',update);update();
    form.addEventListener('submit',async event=>{
      event.preventDefault();if(sending||preparing||!available)return;
      const fields=new FormData(form);
      const data={type:fields.get('type'),name:fields.get('name')||'',email:fields.get('email'),rating:fields.get('type')==='review'?Number(fields.get('rating')):null,text:fields.get('text'),website:fields.get('website')||'',consent:true};
      if(photo&&data.type==='review')data.photo=photo;
      const key=JSON.stringify(data);if(draft?.key!==key)draft={key,id:crypto.randomUUID()};
      sending=true;send.disabled=true;delete status.dataset.error;status.textContent='Отправляем письмо подтверждения…';
      try{
        const result=await request('feedback-submit',{...data,id:draft.id});
        if(!result.confirmationRequired)throw Error('Подтверждение почты пока подключается. Попробуйте позже.');
        status.textContent='Письмо отправлено. Откройте ссылку в почте и подтвердите отправку. Проверьте также папку «Спам». Ссылка действует 24 часа.';
        clearPhoto();form.reset();draft=null;update();
      }catch(e){status.dataset.error='';status.textContent=e.message;}
      finally{sending=false;send.disabled=!available;}
    });
    return (value,photoEnabled)=>{supportsPhoto=photoEnabled===true;update();
      available=value;send.disabled=!value;
      if(!value)status.textContent='Подтверждение почты подключается. Форма станет доступна после подключения.';
    };
  }
  async function publicFeedback(){
    const setters=[...document.querySelectorAll('#feedback-form,#question-form')].map(setupForm);
    const list=document.querySelector('#feedback-list'),more=document.querySelector('#feedback-more');
    let posts=[];
    const questionsPanel=document.querySelector('#customer-questions');
    questionsPanel.addEventListener('toggle',()=>{questionsPanel.querySelector('.question-summary-action').textContent=questionsPanel.open?'Свернуть −':'Задать вопрос +';});
    let expanded = false;
    function showReviews() {
      const entries = Array.from(list.children);
      entries.forEach((card, i) => { card.hidden = !expanded && i >= 2; });
      more.hidden = entries.length <= 2;
      more.textContent = expanded ? 'Свернуть отзывы' : 'Показать ещё';
      more.setAttribute('aria-expanded', String(expanded));
    }
    more.setAttribute('aria-controls', 'feedback-list');
    more.addEventListener('click', () => {
      expanded = !expanded;
      showReviews();
      if (!expanded) list.scrollIntoView({block:'nearest'});
      else {
        const firstNew = list.children[2];
        if (firstNew) { firstNew.tabIndex = -1; firstNew.focus({preventScroll:true}); firstNew.scrollIntoView({block:'nearest'}); }
      }
    });
    list.querySelectorAll('[data-photo-id]').forEach(node=>photos.observe(node));showReviews();
    try{
      const result=await request('feedback');
      posts=(result.items||[]).filter(p=>p.type!=='question');
      const questions=(result.items||[]).filter(p=>p.type==='question');
      document.querySelector('#feedback-empty').hidden=posts.length>0;
      document.querySelector('#feedback-empty').textContent='Поделитесь впечатлениями — ваш отзыв может стать первым.';
      document.querySelector('#questions-empty').hidden=questions.length>0;
      document.querySelector('#questions-list').replaceChildren(...questions.map(post=>card(post)));
      list.replaceChildren(...posts.map(post=>card(post)));showReviews();
      const rated=posts.filter(p=>p.type==='review'&&p.verified&&Number.isInteger(p.rating)&&p.rating>=1&&p.rating<=5);
      const average=rated.length?rated.reduce((sum,p)=>sum+p.rating,0)/rated.length:0;
      document.querySelector('#feedback-average').textContent=rated.length?average.toFixed(1).replace('.',','):'—';
      document.querySelector('.feedback-rating .rating-stars').style.setProperty('--rating-percent',(average/5*100)+'%');
      const count=rated.length,word=count%10===1&&count%100!==11?'оценка':count%10>=2&&count%10<=4&&(count%100<12||count%100>14)?'оценки':'оценок';
      document.querySelector('#feedback-rating-count').textContent=count?`${count} ${word} · из 5`:'Пока нет подтверждённых оценок';
      setters.forEach(set=>set(result.version===2&&result.verificationRequired===true&&result.available,result.reviewPhotos));
    }catch(e){
      // Keep published HTML reviews visible when the live service is unavailable.
      if(!list.children.length){const empty=document.querySelector('#feedback-empty');empty.hidden=false;empty.textContent='Не удалось обновить отзывы. Попробуйте позже.';}
      setters.forEach(set=>set(false));
    }
  }
  async function confirm(){
    const [id,token]=location.hash.slice(1).split('.');history.replaceState(null,'',location.pathname);
    const button=document.querySelector('#confirm-feedback-send'),status=document.querySelector('#confirm-feedback-status');
    if(!id||!token){status.textContent='Откройте ссылку из письма Teplo.';return;}
    button.hidden=false;
    button.addEventListener('click',async()=>{
      button.disabled=true;status.textContent='Подтверждаем почту и передаём сообщение мастерской…';
      try{await request('feedback-verify',{id,token});status.textContent='Почта подтверждена! Сообщение передано мастерской и появится на сайте после проверки.';button.hidden=true;}
      catch(e){status.textContent=e.message;button.disabled=false;}
    });
  }
  async function admin(){
    let [id,signature]=location.hash.slice(1).split('.');history.replaceState(null,'',location.pathname);
    let token=id==='admin'?signature:null;
    const status=document.querySelector('#moderation-status'),list=document.querySelector('#moderation-list');
    const filter=document.querySelector('#moderation-filter');
    let rows=[];
    function draw(){
      list.replaceChildren();
      const visible=rows.filter(row=>filter.value==='all'||row.entry.type===filter.value);
      if(!visible.length)list.append(element('p','Сообщений пока нет.'));
      for(const row of visible){
        const item=card({...row.entry,photoId:row.entry.photoHash?row.id:null,reply:row.reply},token?{adminToken:token}:{signature});
        item.append(element('p',row.published?'Опубликовано':row.entry.email&&!row.entry.verifiedAt?'Ожидает подтверждения почты':'Скрыто с сайта','moderation-state'));
        const label=element('label','Ответ Teplo');const reply=document.createElement('textarea');reply.value=row.reply;reply.maxLength=1000;reply.rows=3;label.append(reply);item.append(label);
        const actions=element('div','','feedback-actions');
        for(const [action,title] of [['publish',row.published?'Сохранить ответ':'Опубликовать'],['hide','Скрыть с сайта'],...(token?[['delete','Удалить навсегда']]:[])]){
          const button=element('button',title,'button '+(action==='publish'?'button-primary':'button-outline'));button.type='button';
          button.disabled=(action==='hide'&&!row.published)||(action==='publish'&&row.entry.email&&!row.entry.verifiedAt);
          button.addEventListener('click',async()=>{
            if(action==='delete'&&!window.confirm('Удалить это сообщение навсегда? Восстановить его в кабинете будет невозможно.'))return;
            actions.querySelectorAll('button').forEach(b=>b.disabled=true);
            try{
              const result=await request(token?'feedback-admin':'feedback-moderation',{id:row.id,adminToken:token,signature,action,reply:reply.value});
              if(action==='delete'){if(!result.deleted)throw Error('Не удалось удалить сообщение.');rows=rows.filter(item=>item.id!==row.id);status.textContent='Сообщение удалено.';}
              else{row.published=result.published;row.reply=result.reply;status.textContent=action==='hide'?'Сообщение скрыто. Его можно опубликовать снова.':'Публикация сохранена.';}draw();
            }catch(e){status.textContent=e.message;draw();}
          });actions.append(button);
        }item.append(actions);list.append(item);
      }
    }
    async function load(){
      try{
        if(token && !document.querySelector('#order-office-link')){
          const office=element('a','Заказы мастерской');office.id='order-office-link';office.href='order-office.html#admin.'+token;
          document.querySelector('#moderation-navigation').append(office);
        }
        if(token){const result=await request('feedback-admin',{adminToken:token,action:'list'});rows=result.items;}
        else if(id&&signature){
          const result=await request('feedback-moderation',{id,signature,action:'read'});rows=[{id,...result}];
          if(result.adminUrl){const link=element('a','Открыть все сообщения','button button-outline');link.href=result.adminUrl;link.addEventListener('click',async event=>{event.preventDefault();token=new URL(result.adminUrl).hash.slice(1).split('.')[1];document.querySelector('#moderation-navigation').replaceChildren();await load();});document.querySelector('#moderation-navigation').replaceChildren(link);}
        }else{status.textContent='Откройте защищённую ссылку из уведомления Telegram. Ссылка на одно сообщение также позволяет перейти ко всем сообщениям.';return;}
        status.textContent='Всего сообщений: '+rows.length;draw();
      }catch(e){status.textContent=e.message;}
    }
    filter.addEventListener('change',draw);document.querySelector('#moderation-refresh').addEventListener('click',load);await load();
  }
  if(document.querySelector('#feedback-form'))publicFeedback();
  if(document.querySelector('#feedback-confirm'))confirm();
  if(document.querySelector('#feedback-admin'))admin();
})();
