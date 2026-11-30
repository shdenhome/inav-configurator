import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {parse} from 'acorn';
const root=fileURLToPath(new URL('..',import.meta.url));
const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('actual flasher: drop/local/online parsing, auto-flash races, locks, cleanup and manual flash',{skip:!fs.existsSync(chrome),timeout:60000},async()=>{
 const dir=fs.mkdtempSync(join(tmpdir(),'inav-firmware-drop-'));
 let child,ws;
 try {
  let source=fs.readFileSync(join(root,'tabs/firmware_flasher.js'),'utf8');
  const nodes=parse(source,{sourceType:'module',ecmaVersion:'latest'}).body.filter(n=>n.type==='ImportDeclaration'||n.type==='ExportDefaultDeclaration');
  for(const node of nodes.reverse())source=source.slice(0,node.start)+source.slice(node.end);
  source=source.replace("import('./firmware_flasher.html?raw')",'Promise.resolve({default:template})')
    .replace("new Worker(new URL('./../js/workers/hex_parser.js', import.meta.url))","new Worker(URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'})))");
  const loader=fs.readFileSync(join(root,'js/firmwareFileLoader.js'),'utf8').replace(/^export /gm,'');
  const template=fs.readFileSync(join(root,'tabs/firmware_flasher.html'),'utf8');
  const workerSource=fs.readFileSync(join(root,'js/workers/hex_parser.js'),'utf8');
  const messages=JSON.parse(fs.readFileSync(join(root,'locale/ru/messages.json'),'utf8'));
  const script=`
${loader}
const template=${JSON.stringify(template)},workerSource=${JSON.stringify(workerSource)},messages=${JSON.stringify(messages)};
const requests=[],transport=[],scheduled=new Map(),logs=[];let portCallback=null,ready=false,dialogResult={canceled:true},localResponse={error:false,data:''},reads=0;
const values=new Map([['no_reboot_sequence',true],['flash_on_connect',true]]);
const store={get:(k,d)=>values.has(k)?values.get(k):d,set:(k,v)=>values.set(k,v)};
const GUI={active_tab:null,connect_lock:false,operating_system:'MacOS',log:v=>logs.push(v),load:(html,done)=>{$('#content').html(html);done()},content_ready:done=>done?.()};
const i18n={getMessage:(k,args=[])=>{let text=messages[k]?.message||k;args.forEach((v,i)=>text=text.replace('$'+(i+1),v));return text},localize(){}};
const PortHandler={flush_callbacks(){portCallback=null},port_detected(name,callback){portCallback=callback}};
const timeout={add:(name,fn)=>scheduled.set(name,fn),remove:name=>scheduled.delete(name)},interval={};
const dialog={showOpenDialog:async()=>dialogResult,showSaveDialog:async()=>({canceled:true})};
window.electronAPI={readFile:async()=>{reads++;return localResponse}};
const marked={parse:x=>x||''},semver={clean:x=>x,valid:()=>false},FC={CONFIG:{flightControllerVersion:null}},CONFIGURATOR={},MSP={},MSPCodes={},mspHelper={},mspQueue={},mspDeduplicationQueue={},SerialBackend={},usbDevices=[];
const BackupRestore={clearLastAutoBackup(){},createOnCliReadyHandler:()=>()=>{}},MigrationHandler={};
class FlashRestoreFlow{onFlashComplete(){}}
const showMigrationPreview=()=>{},prepareRestoreData=()=>{},executeRestore=()=>{};
const STM32={connect:(...args)=>transport.push(args)},STM32DFU={connect:(...args)=>transport.push(args)};
$.fx.off=true;
$.get=(url,done)=>{const record={url,done,fail:null};requests.push(record);return{fail(fn){record.fail=fn;return this}}};
String.prototype.format=function(...args){return this.replace(/\\{(\\d+)\\}/g,(_,i)=>args[i])};
${source}
const valid=${JSON.stringify(':020000040800F2\n:0100000001FE\n:00000001FF\n')};
const result=[];const check=(ok,label)=>{result.push({ok,label});if(!ok)throw Error(label)};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate){for(let i=0;i<100;i++){if(predicate())return;await wait(10)}throw Error('Timed out waiting for UI: '+JSON.stringify(result.slice(-2)))}
function transfer(files){const t=new DataTransfer();files.forEach(f=>t.items.add(f));return t}
function drag(type,target,t,extra={}){const e=new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:t,...extra});target.dispatchEvent(e);return e}
const file=(name,text=valid)=>new File([text],name,{type:'application/octet-stream'});
(async()=>{try{
 firmwareFlasherTab.initialize(()=>{ready=true});await until(()=>ready);
 const tab=document.querySelector('.tab-firmware_flasher'),flash=()=>document.querySelector('a.flash_firmware');
 check($('input.flash_on_connect').is(':checked'),'existing automatic mode restored before drop');
 portCallback(['/dev/test']);const staleAuto=scheduled.get('initialization_timeout');check(Boolean(staleAuto),'old auto flash callback queued');
 const dt=transfer([file('test.HEX')]);drag('dragenter',tab,dt);check(tab.classList.contains('firmware-drag-over'),'temporary overlay shown on drag');
 drag('dragenter',tab.querySelector('.content_wrapper'),dt);drag('dragleave',tab.querySelector('.content_wrapper'),dt,{relatedTarget:tab});check(tab.classList.contains('firmware-drag-over'),'nested children do not hide drag hint');
 const dropped=drag('drop',tab,dt);check(dropped.defaultPrevented&&!tab.classList.contains('firmware-drag-over'),'drop cancels navigation and hides overlay');
 check(!$('input.flash_on_connect').is(':checked')&&!scheduled.has('initialization_timeout'),'drop disables auto mode and cancels pending flash');
 staleAuto();$(document).trigger($.Event('keypress',{which:13}));check(transport.length===0,'stale auto callback and Enter during load cannot flash');
 await until(()=>!flash().classList.contains('disabled'));
 check($('.progressLabel').text().includes('test.HEX')&&$('.progressLabel').text().includes('1 байт'),'actual HEX worker loads filename and bytes');check(transport.length===0,'successful drop never flashes');
 drag('drop',tab,transfer([file('<img src=x onerror=alert(1)>.hex')]));await until(()=>$('.progressLabel').text().includes('<img'));
 check($('.progressLabel img').length===0,'file name is rendered as text, never markup');
 const outsideActive=drag('drop',document.body,transfer([file('outside-active.hex')]));check(outsideActive.defaultPrevented,'file drop outside flasher cannot navigate the window');
 const before=$('.progressLabel').text();GUI.connect_lock=true;drag('drop',tab,transfer([file('blocked.hex')]));await wait(30);check($('.progressLabel').text()===before,'erase/flash lock rejects replacement without changing current image');GUI.connect_lock=false;
 drag('drop',tab,transfer([file('bad.txt')]));await until(()=>$('.progressLabel').text().includes('расширением'));check(flash().classList.contains('disabled'),'unsupported file invalidates stale flashable image');
 drag('drop',tab,transfer([file('a.hex'),file('b.hex')]));await until(()=>$('.progressLabel').text().includes('ровно один'));
 drag('drop',tab,transfer([file('bad.hex',valid.replace('01FE','01FF'))]));await until(()=>$('.progressLabel').text()===i18n.getMessage('firmwareFlasherHexCorrupted'));
 check(flash().classList.contains('disabled')&&transport.length===0,'corrupt HEX cannot enable or start flashing');
 dialogResult={canceled:false,filePaths:['/tmp/dialog.hex']};localResponse={error:false,data:valid};$('a.load_file').trigger('click');await until(()=>$('.progressLabel').text().includes('dialog.hex'));check(reads===1&&!flash().classList.contains('disabled'),'Local button shares successful worker path');
 dialogResult={canceled:true};$('a.load_file').trigger('click');await until(()=>!flash().classList.contains('disabled'));check($('.progressLabel').text().includes('dialog.hex'),'cancelled dialog preserves loaded image');
 const slow=file('slow.hex');let finishSlow;Object.defineProperty(slow,'text',{value:()=>new Promise(resolve=>{finishSlow=resolve})});drag('drop',tab,transfer([slow]));await until(()=>Boolean(finishSlow));
 drag('drop',tab,transfer([file('latest.hex')]));await until(()=>$('.progressLabel').text().includes('latest.hex'));finishSlow(valid);await wait(30);check($('.progressLabel').text().includes('latest.hex'),'late older read cannot overwrite newer drop');
 $('select[name="firmware_version"]').append($('<option value="test">test</option>').data('summary',{file:'online.hex',url:'test://online',notes:''})).val('test').trigger('change');
 $('a.load_remote_file').trigger('click');await until(()=>requests.some(r=>r.url==='test://online'));const online=requests.find(r=>r.url==='test://online');check(Boolean(online),'existing online source starts download');
 drag('drop',tab,transfer([file('newer.hex')]));await until(()=>$('.progressLabel').text().includes('newer.hex'));online.done(valid);await wait(30);check($('.progressLabel').text().includes('newer.hex'),'late online download cannot overwrite local drop');
 $('#port').val('/dev/test');$('a.flash_firmware').trigger('click');check(transport.length===1&&transport[0][2].bytes_total===1,'only explicit Flash calls existing transport with parsed image');
 const queued=file('after-close.hex');let finishClose;Object.defineProperty(queued,'text',{value:()=>new Promise(resolve=>{finishClose=resolve})});drag('drop',tab,transfer([queued]));await until(()=>Boolean(finishClose));
 firmwareFlasherTab.cleanup();GUI.active_tab={};$('#content').html('<p>another tab</p>');finishClose(valid);await wait(40);check($('#content').text()==='another tab'&&transport.length===1,'cleanup ignores late reads and preserves another tab');
 const outside=drag('drop',document.body,transfer([file('outside.hex')]));check(!outside.defaultPrevented,'drop listeners removed after tab cleanup');
 document.body.dataset.result='PASS';
}catch(error){document.body.dataset.result='FAIL';result.push({error:String(error),stack:error.stack})}document.querySelector('#result').textContent=JSON.stringify(result)})();`;
 const url=p=>pathToFileURL(join(root,p)).href;
 fs.writeFileSync(join(dir,'test.html'),`<!doctype html><div id="port-picker"><select id="port"><option value="/dev/test">test</option></select><select id="baud"><option>115200</option></select></div><div id="content"></div><pre id="result"></pre><link rel="stylesheet" href="${url('src/css/main.css')}"><link rel="stylesheet" href="${url('src/css/tabs/firmware_flasher.css')}"><script src="${url('node_modules/jquery/dist/jquery.min.js')}"></script><script>${script.replaceAll('</script>','<\\/script>')}</script>`);
 // Real workers must run on real time: virtual-time budgets can expire before
 // the worker is scheduled when the full test suite starts concurrent Chromes.
 child=spawn(chrome,['--headless','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=0','--user-data-dir='+join(dir,'chrome'),'--window-size=1280,1000','about:blank'],{stdio:'ignore'});
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const portFile=join(dir,'chrome','DevToolsActivePort');
 for(let i=0;i<200&&!fs.existsSync(portFile);i++)await delay(50);
 assert.ok(fs.existsSync(portFile),'Chrome remote debugging did not start');
 const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
 const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})});
 let id=0;const pending=new Map(),exceptions=[];
 ws.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.id&&pending.has(message.id)){pending.get(message.id)(message);pending.delete(message.id)}else if(message.method==='Runtime.exceptionThrown')exceptions.push(message.params)});
 function command(method,params={}){return new Promise((resolve,reject)=>{const key=++id,timer=setTimeout(()=>{pending.delete(key);reject(Error('CDP timeout: '+method))},10000);pending.set(key,message=>{clearTimeout(timer);if(message.error)reject(Error(JSON.stringify(message.error)));else resolve(message.result)});ws.send(JSON.stringify({id:key,method,params}))})}
 await command('Runtime.enable');
 await command('Page.navigate',{url:pathToFileURL(join(dir,'test.html')).href});
 let state='';
 for(let i=0;i<400;i++){
  const reply=await command('Runtime.evaluate',{expression:'document.body?.dataset.result || ""',returnByValue:true});
  state=reply.result?.value;if(state==='PASS'||state==='FAIL')break;
  await delay(25);
 }
 const dom=await command('Runtime.evaluate',{expression:'document.documentElement.outerHTML',returnByValue:true});
 fs.writeFileSync('/tmp/inav-firmware-drop-browser-result.html',dom.result.value);
 const detail=await command('Runtime.evaluate',{expression:'document.querySelector("#result")?.textContent',returnByValue:true});
 assert.equal(state,'PASS',detail.result?.value||JSON.stringify(exceptions));
 }finally{
  ws?.close();
  if(child&&child.exitCode===null){const exited=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGTERM');let timer;await Promise.race([exited,new Promise(resolve=>{timer=setTimeout(resolve,3000)})]);clearTimeout(timer)}
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
 }

});
