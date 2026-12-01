'use strict';
// Apply only the feedback change to an exported CURRENT Yandex function.
const fs=require('node:fs');
const path=require('node:path');
const destination=process.argv[2];
if(!destination)throw Error('Usage: node install.cjs /path/to/current-function');
const entry=path.join(destination,'index.js');
const source=fs.readFileSync(entry,'utf8');
const route=/const feedbackRoutes = \{[^\n]+\};/;
if(!route.test(source)||!fs.existsSync(path.join(destination,'telegram.js')))throw Error('Current Teplo function not recognized; nothing changed.');
const listCall='feedback.list(mount,process.env)',authorizedList='feedback.list(mount,process.env,context?.token?.access_token)';
const operationCall='feedback[operation](body,mount,process.env,ip)',authorizedOperation='feedback[operation](body,mount,process.env,ip,context?.token?.access_token)';
if((!source.includes(listCall)&&!source.includes(authorizedList))||(!source.includes(operationCall)&&!source.includes(authorizedOperation)))throw Error('Feedback handler not recognized; nothing changed.');
const smallLimit="if ((event.body || '').length > 12000) return reply(413,'{}');";
const photoLimit="if ((event.body || '').length > (operation === 'submit' ? 560000 : 12000)) return reply(413,'{}');";
const start=source.indexOf('if (Object.hasOwn(feedbackRoutes,route))');
const end=source.indexOf('const result = await feedback[operation]',start);
const handler=source.slice(start,end);
if(start<0||end<0||(!handler.includes(smallLimit)&&!handler.includes(photoLimit)))throw Error('Feedback size limit not recognized; nothing changed.');
const sized=source.slice(0,start)+handler.replace(smallLimit,photoLimit)+source.slice(end);
const updated=sized.replace(route,"const feedbackRoutes = {feedback:'list','feedback-photo':'photo','feedback-submit':'submit','feedback-verify':'verify','feedback-admin':'admin','feedback-moderation':'moderate'};")
  .replace(listCall,authorizedList).replace(operationCall,authorizedOperation);
new (require('node:vm').Script)(updated);
fs.writeFileSync(entry,updated);
fs.copyFileSync(path.join(__dirname,'feedback.js'),path.join(destination,'feedback.js'));
console.log('Updated feedback.js and feedback routes. Other function files preserved.');
