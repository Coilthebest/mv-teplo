'use strict';
(() => {
  const asData = blob => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
  const asBlob = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('image_export_failed')), 'image/png'));
  async function loadImage(blob) {
    const url = URL.createObjectURL(blob); const image = new Image(); image.decoding = 'async';
    try { image.src = url; await image.decode(); return image; } finally { URL.revokeObjectURL(url); }
  }
  async function config() {
    for (let attempt=0; attempt<2; attempt++) {
      try {
        const r=await fetch('https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=config',{cache:'no-store',signal:AbortSignal.timeout(15000)});
        if (r.ok) {
          const result=await r.json();
          if (result.ready || attempt) return result;
        }
      } catch {}
    }
    return {ready:false,unavailable:true};
  }
  async function call(path, options) {
    let response;
    try { response = await fetch(path, { ...options, cache: 'no-store', signal: AbortSignal.timeout(125000) }); }
    catch { const error = new Error('Соединение прервалось. Новую обработку автоматически не запускаем.'); error.network = true; throw error; }
    let body;
    try { body = await response.json(); } catch { const error = new Error('Не удалось прочитать ответ сервера. Новую обработку автоматически не запускаем.'); error.network = true; throw error; }
    if (!response.ok) { const error = new Error(body.error?.message || 'Не удалось обработать фото.'); error.code = body.error?.code; error.requestId = body.error?.requestId; error.network = body.error?.retryable !== false && response.status >= 500 && !['gateway_timeout','image_no_output'].includes(error.code); throw error; }
    return body;
  }
  function sourcePhoto(image) {
    const resize = document.createElement('canvas');
    const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
    resize.width = Math.round(image.naturalWidth * scale); resize.height = Math.round(image.naturalHeight * scale);
    resize.getContext('2d').drawImage(image, 0, 0, resize.width, resize.height);
    return resize.toDataURL('image/jpeg', .85);
  }
  async function start(image) {
    const photo = sourcePhoto(image);
    const security = await window.TeploGeneration.proof();
    return call('https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: photo, ...security }) });
  }
  function poll(job) { return call('https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=poll&job=' + encodeURIComponent(job)); }
  function prepareJob(image) {
    return {version:2,id:crypto.randomUUID(),photo:sourcePhoto(image)};
  }
  async function advanceJob(job, last) {
    const action = last.needsStart ? 'start' : (last.needsSource || last.requestBackup) ? 'fallback' : 'poll';
    const data = {action,job:job.id};
    if (action === 'start' && job.manual) { data.manual = true; if (job.parent) data.parent = job.parent; }
    if (action !== 'poll') data.image = job.photo;
    if (action === 'start') Object.assign(data,await window.TeploGeneration.proof());
    return call('https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=generation-route',
      {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  }
  function imageBlob(data) {
    const match = /^data:(image\/(?:bmp|png|jpeg|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(data || '');
    if (!match) throw new Error('Сервер не вернул изображение.');
    const binary = atob(match[2]); const array = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) array[i] = binary.charCodeAt(i);
    return new Blob([array], { type: match[1] });
  }
  const records = TeploStore('teplo-illustration', 'draft');
  async function draft(action, value, slot = 0) {
    try { return await records(action, slot === 0 ? 'current' : 'story:' + slot, action === 'put' ? { ...value, savedAt: Date.now() } : undefined); }
    catch { return null; }
  }
  function fitPaper(ctx, image, width, height) {
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    const scale = Math.min(width / sourceWidth, height / sourceHeight);
    const w = Math.round(sourceWidth * scale);
    const h = Math.round(sourceHeight * scale);
    const x = Math.floor((width - w) / 2);
    const y = Math.floor((height - h) / 2);
    // Continue only the outer paper grain, mirroring alternate strips at each seam.
    function extend(vertical, farEdge, gap) {
      if (gap <= 0) return;
      const span = vertical ? sourceHeight : sourceWidth;
      const sample = Math.max(1, Math.round(span * .035));
      const step = Math.max(1, Math.round(sample * scale));
      const start = farEdge ? span - sample : 0;
      const boundary = vertical ? (farEdge ? y + h : y) : (farEdge ? x + w : x);
      for (let offset = 0, flip = true; offset < gap; offset += step, flip = !flip) {
        const dest = farEdge ? boundary + offset : boundary - offset - step;
        ctx.save();
        if (vertical) {
          ctx.translate(x, dest + (flip ? step : 0));
          ctx.scale(1, flip ? -1 : 1);
          ctx.drawImage(image, 0, start, sourceWidth, sample, 0, 0, w, step);
        } else {
          ctx.translate(dest + (flip ? step : 0), y);
          ctx.scale(flip ? -1 : 1, 1);
          ctx.drawImage(image, start, 0, sample, sourceHeight, 0, 0, step, h);
        }
        ctx.restore();
      }
    }
    extend(false, false, x);
    extend(false, true, width - x - w);
    extend(true, false, y);
    extend(true, true, height - y - h);
    ctx.drawImage(image, x, y, w, h);
  }
  // Retain the original canvas bounds so the title and drawing share the same coordinates.
  const inkCache = new WeakMap();
  // Measure solid paint once, after removing the paper. Ignore faint preview
  // marks, isolated flecks and paper grain when reserving room for a caption.
  function paintedBottom({ data, width, height }) {
    const minPixels = Math.max(2, Math.ceil(width * 0.01));
    let previous = false;
    for (let y = height - 1; y >= Math.floor(height * 0.75); y--) {
      let count = 0;
      for (let i = (y * width) * 4 + 3, end = i + width * 4; i < end; i += 4) {
        if (data[i] === 255 && ++count === minPixels) break;
      }
      const painted = count >= minPixels;
      if (painted && previous) return y + 2;
      previous = painted;
    }
    return 0;
  }
  function inkDetails(image) {
    if (inkCache.has(image)) return inkCache.get(image);
    const layer = document.createElement('canvas');
    layer.width = image.naturalWidth || image.width;
    layer.height = image.naturalHeight || image.height;
    const g = layer.getContext('2d');
    g.drawImage(image, 0, 0);
    const pixels = g.getImageData(0, 0, layer.width, layer.height);
    const data = pixels.data;
    const samples = [[], [], []];
    for (let x = 0; x < layer.width; x += Math.max(1, Math.floor(layer.width / 128))) {
      for (const y of [0, layer.height - 1]) {
        const i = 4 * (y * layer.width + x);
        samples.forEach((channel, k) => channel.push(data[i + k]));
      }
    }
    const paper = samples.map(v => v.sort((a, b) => a - b)[Math.floor(v.length / 2)]);
    for (let i = 0; i < data.length; i += 4) {
      const delta = Math.max(Math.abs(paper[0]-data[i]), Math.abs(paper[1]-data[i+1]), Math.abs(paper[2]-data[i+2]));
      if (delta >= 55) continue;
      const alpha = Math.min(1, Math.max(0, (delta - 5) / 50));
      if (alpha > 0) {
        for (let k = 0; k < 3; k++) data[i + k] = paper[k] + (data[i + k] - paper[k]) / alpha;
      }
      data[i + 3] *= alpha;
    }
    g.putImageData(pixels, 0, 0);
    const details = { layer, bottom: paintedBottom(pixels) };
    inkCache.set(image, details);
    return details;
  }
  function printInk(image) {
    return inkDetails(image).layer;
  }
  let posterCanvas;
  function compose(image, title, year, yearLines = true) {
    if (!posterCanvas) {posterCanvas=document.createElement('canvas');posterCanvas.width=1200;posterCanvas.height=1600;}
    const poster=posterCanvas;
    const ctx = poster.getContext('2d'); ctx.clearRect(0, 0, 1200, 1600);
    title = String(title || '').trim().toLocaleUpperCase('ru-RU'); year = String(year || '').trim();
    const { layer: ink, bottom } = inkDetails(image);
    const scale = Math.min(1200 / ink.width, 1600 / ink.height);
    const top = (1600 - ink.height * scale) / 2;
    // Keep both text baselines fixed. Allow paint up to 77.5% of the page,
    // leaving about 5% clear above the letters. Shrink around the upper margin.
    const limit = 1240, anchor = 240;
    const edge = top + bottom * scale;
    const fit = (title || year) && edge > limit ? (limit - anchor) / (edge - anchor) : 1;
    const w = ink.width * scale * fit, h = ink.height * scale * fit;
    ctx.drawImage(ink, (1200 - w) / 2, top * fit + anchor * (1 - fit), w, h);
    function line(text, y, size, spacing) {
      const letters = Array.from(text); let total;
      do { ctx.font = `${size}px Georgia, serif`; total = letters.reduce((sum, letter) => sum + ctx.measureText(letter).width, 0) + Math.max(0, letters.length - 1) * spacing; if (total <= 900) break; size--; spacing = Math.max(2, spacing - .1); } while (size > 16);
      ctx.fillStyle = '#68503b'; ctx.textBaseline = 'alphabetic'; let x = (1200 - total) / 2;
      for (const letter of letters) { ctx.fillText(letter, x, y); x += ctx.measureText(letter).width + spacing; }
      return total;
    }
    if (title) line(title, 1360, 47, 12);
    if (year) {
      const y = title ? 1422 : 1360;
      const edge = line(year, y, 30, 12) / 2 + 30;
      if (yearLines) {
        ctx.fillStyle = '#9e7c5e';
        ctx.fillRect(600 - edge - 62, y - 10, 62, 1.5);
        ctx.fillRect(600 + edge, y - 10, 62, 1.5);
      }
    }
    return poster;
  }
  function printVignette(image) {
    const canvas = document.createElement('canvas'); const width = 900, height = Math.max(1, Math.round(width * image.naturalHeight / image.naturalWidth)); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height), data = pixels.data, count = width * height;
    // Sample blank paper around the perimeter, away from the painted scene.
    const samples = [[], [], []];
    for (let x = 4; x < width - 4; x += 8) {
      for (const y of [4, height - 5]) {
        const offset = (y * width + x) * 4;
        samples.forEach((values, channel) => values.push(data[offset + channel]));
      }
    }
    const background = samples.map(values => values.sort((a,b) => a-b)[Math.floor(values.length / 2)]);
    const visited = new Uint8Array(count); const queue = new Int32Array(count); let head = 0, tail = 0;
    function add(p) {
      if (visited[p]) return; visited[p] = 1;
      const offset = p * 4;
      const d = Math.hypot(data[offset]-background[0], data[offset+1]-background[1], data[offset+2]-background[2]);
      if (d < 48 || data[offset+3] === 0) { data[offset+3] = 0; queue[tail++] = p; }
    }
    for (let x = 0; x < width; x++) { add(x); add(count - width + x); }
    for (let y = 0; y < height; y++) { add(y * width); add(y * width + width - 1); }
    while (head < tail) { const p = queue[head++], x = p % width; if (x) add(p - 1); if (x < width - 1) add(p + 1); if (p >= width) add(p - width); if (p < count - width) add(p + width); }
    ctx.putImageData(pixels, 0, 0);
    // Ignore isolated paper-grain specks when finding the visible print bounds.
    const rows = new Uint16Array(height), columns = new Uint16Array(width);
    for (let i = 0; i < count; i++) {
      if (data[i * 4 + 3] > 100) { rows[Math.floor(i / width)]++; columns[i % width]++; }
    }
    const bounds = (values, threshold) => {
      const first = values.findIndex(value => value >= threshold);
      const last = values.findLastIndex(value => value >= threshold);
      return first < 0 ? [0, values.length] : [Math.max(0, first - 4), Math.min(values.length, last + 5)];
    };
    const [left, right] = bounds(columns, Math.ceil(height * .01));
    const [top, bottom] = bounds(rows, Math.ceil(width * .01));
    const trimmed = document.createElement('canvas');
    trimmed.width = right - left; trimmed.height = bottom - top;
    trimmed.getContext('2d').drawImage(canvas, -left, -top);
    return trimmed;
  }
  window.TeploIllustration = Object.freeze({ config, start, poll, prepareJob, advanceJob, imageBlob, loadImage, compose, printInk, fitPaper, printVignette, asBlob, asData, draft });
})();
