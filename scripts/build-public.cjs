// Build output contains public feedback. Never commit it or write it to source HTML.
'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {renderSnapshot}=require('./feedback-snapshot.cjs');
const root=path.resolve(__dirname,'..'),output=path.join(root,'_site');
const site='https://mv-teplo.ru';
const statsConfigPath=path.join(root,'aggregate-stats','publish.json');
let statsTag='';
function enableStats(config) {
  if(!config || !Object.keys(config).length) return;
  if(!/^https:\/\/functions\.yandexcloud\.net\/[a-z0-9]{20}$/.test(config.endpoint||'') ||
    !Array.isArray(config.creators) || config.creators.length>40 ||
    config.creators.some(x=>typeof x!=='string'||!/^[a-z][a-z0-9_]{0,23}$/.test(x)))
    throw Error('Invalid public aggregate statistics config');
  statsTag=`  <script src="/aggregate-stats.js?v=1" data-endpoint="${config.endpoint}" data-creators="${config.creators.join(',')}" defer></script>\n`;
}
const analyticsTags='  <link rel="stylesheet" href="/analytics.css?v=1">\n  <script src="/analytics.js?v=4" defer></script>\n';
function withAnalytics(html, aggregate = true) {
  if(!/<\/head>/i.test(html)) throw Error('Analytics requires a page head');
  const appScript=/<script\b[^>]*\bsrc="\/?app\.js\?[^"]+"[^>]*>/i;
  const stats=aggregate?statsTag:'';
  if(stats && appScript.test(html))
    return html.replace(appScript,m=>stats+m).replace(/<\/head>/i,analyticsTags+'</head>');
  return html.replace(/<\/head>/i,analyticsTags+stats+'</head>');
}
const endpoint='https://functions.yandexcloud.net/d4e6gbqek4evf54etp5m?route=feedback';
async function publicFeedback() {
  let failure;
  for(let attempt=0;attempt<2;attempt++){
    try{
      const response=await fetch(endpoint,{headers:{Origin:site},signal:AbortSignal.timeout(20000),cache:'no-store'});
      if(!response.ok)throw Error(`Public feedback HTTP ${response.status}`);
      return await response.json();
    }catch(e){failure=e;}
  }
  // A failed build leaves the previous published site intact, instead of erasing reviews.
  throw failure;
}
async function main() {
  const statsConfig=await fs.readFile(statsConfigPath,'utf8').catch(e=>{if(e.code==='ENOENT')return '{}';throw e;});
  enableStats(JSON.parse(statsConfig));
  const source=await fs.readFile(path.join(root,'index.html'),'utf8');
  const rendered=renderSnapshot(source,await publicFeedback());
  await fs.rm(output,{recursive:true,force:true});await fs.mkdir(output,{recursive:true});
  for(const entry of await fs.readdir(root,{withFileTypes:true})){
    if(entry.isFile()&&(entry.name==='CNAME'||/\.(html|js|css|png|ico|xml|txt)$/.test(entry.name)))await fs.copyFile(path.join(root,entry.name),path.join(output,entry.name));
  }
  for(const directory of ['assets','podarki'])await fs.cp(path.join(root,directory),path.join(output,directory),{recursive:true});
  const pages=['privacy.html'];
  for(const entry of await fs.readdir(path.join(output,'podarki'),{withFileTypes:true})){
    if(entry.isDirectory())pages.push(path.join('podarki',entry.name,'index.html'));
  }
  for(const page of pages){
    const file=path.join(output,page);
    await fs.writeFile(file,withAnalytics(await fs.readFile(file,'utf8'),page!=='privacy.html'));
  }
  const publishedIndex=withAnalytics(rendered.html);
  await fs.writeFile(path.join(output,'index.html'),publishedIndex);
  await fs.writeFile(path.join(output,'.nojekyll'),'');
  let changed=true;
  if(process.env.GITHUB_EVENT_NAME==='schedule'){
    try{
      const current=await fetch(site+'/',{cache:'no-store',signal:AbortSignal.timeout(15000)});
      if(current.ok)changed=(await current.text())!==publishedIndex;
    }catch{/* Publishing a fresh snapshot is safe if comparison is unavailable. */}
  }
  if(process.env.GITHUB_OUTPUT)await fs.appendFile(process.env.GITHUB_OUTPUT,`changed=${changed}\n`);
  console.log(`Public site built: ${rendered.count} initial messages; ${rendered.ratingCount} confirmed ratings. Publish: ${changed}.`);
}
main().catch(error=>{console.error('Public build failed:',error.message);process.exitCode=1;});
