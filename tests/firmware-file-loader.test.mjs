import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {createFirmwareFileLoader,droppedFirmwareSource} from '../js/firmwareFileLoader.js';
const workerSource=fs.readFileSync(new URL('../js/workers/hex_parser.js',import.meta.url),'utf8');
const valid=':020000040800F2\n:0100000001FE\n:00000001FF\n';
function parse(text){let result;const context=vm.createContext({onmessage:null,postMessage:value=>{result=value},close(){},console:{log(){}}});vm.runInContext(workerSource,context);context.onmessage({data:text});return result;}
function harness(overrides={}){const events=[];let locked=false;const loader=createFirmwareFileLoader({blocked:()=>locked,parse:async text=>parse(text),onStart:o=>events.push(['start',o]),onLoaded:result=>events.push(['loaded',result]),onError:error=>events.push(['error',error.message]),onCancel:()=>events.push(['cancel']),...overrides});return{loader,events,lock:value=>{locked=value}};}
const source=(name='firmware.hex',text=valid)=>()=>({name,read:async()=>text});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return{promise,resolve}};
test('dialog and drop use the same actual HEX parser, including upper-case extension and BOM/CRLF',async()=>{
 const h=harness();assert.equal(await h.loader.load(source('тест.HEX','\uFEFF'+valid.replaceAll('\n','\r\n')),{local:true}),true);
 assert.equal(h.events.at(-1)[1].parsed.bytes_total,1);assert.equal(h.events.at(-1)[1].name,'тест.HEX');
 const f={name:'drop.hex',text:async()=>valid};assert.equal(await h.loader.load(()=>droppedFirmwareSource({files:[f]}),{local:true,manual:true}),true);
 assert.equal(h.events.filter(e=>e[0]==='loaded').length,2);assert.equal(h.loader.busy,false);
});
test('reject multiple files, directories and non-HEX without reading them',()=>{
 const file={name:'x.hex',text(){throw Error('must not read')}};
 for(const transfer of [{files:[]},{files:[file,file]},{files:[file],items:[{kind:'file',webkitGetAsEntry:()=>({isDirectory:true})}]},{files:[{...file,name:'x.bin'}]}])assert.throws(()=>droppedFirmwareSource(transfer));
});
test('lock prevents reading or clearing an image; loading never performs a flash',async()=>{
 const h=harness();h.lock(true);let reads=0;assert.equal(await h.loader.load(()=>{reads++;return source()()}),false);assert.equal(reads,0);assert.equal(h.events.length,0);
 h.lock(false);assert.equal(await h.loader.load(source()),true);assert.equal(h.events.at(-1)[0],'loaded');
});
test('newest read wins and stale online/download completion cannot replace a drop',async()=>{
 const h=harness(),a=deferred();const old=h.loader.load(()=>({name:'old.hex',read:()=>a.promise}),{local:false});await Promise.resolve();
 assert.equal(await h.loader.load(source('new.hex'),{manual:true,local:true}),true);
 a.resolve(valid);assert.equal(await old,false);assert.deepEqual(h.events.filter(e=>e[0]==='loaded').map(e=>e[1].name),['new.hex']);
});
test('late parse completion, invalidation and disposal cannot mutate UI',async()=>{
 const pending=deferred(),h=harness({parse:()=>pending.promise});const task=h.loader.load(source());await Promise.resolve();await Promise.resolve();
 h.loader.dispose();pending.resolve(parse(valid));assert.equal(await task,false);assert.equal(h.events.filter(e=>e[0]==='loaded').length,0);
 assert.equal(await h.loader.load(source()),false);
 const x=harness(),read=deferred();const p=x.loader.load(()=>({name:'a.hex',read:()=>read.promise}));await Promise.resolve();x.loader.invalidate();read.resolve(valid);assert.equal(await p,false);
});
test('cancel preserves prior UI image; read failures and empty/corrupted data report errors',async()=>{
 const h=harness();await h.loader.load(source());assert.equal(await h.loader.load(async()=>null),false);assert.equal(h.events.at(-1)[0],'cancel');
 for(const select of [async()=>{throw Error('read')},source('x.txt'),source('x.hex',''),source('x.hex',':00000001FF'),source('x.hex',valid.replace('01FE','01FF'))])assert.equal(await h.loader.load(select),false);
 assert.equal(h.events.filter(e=>e[0]==='error').length,5);assert.equal(h.loader.busy,false);
});
test('a lock acquired while reading prevents publishing a new image',async()=>{
 const h=harness(),read=deferred();const p=h.loader.load(()=>({name:'x.hex',read:()=>read.promise}));await Promise.resolve();h.lock(true);read.resolve(valid);assert.equal(await p,false);assert.equal(h.events.filter(e=>e[0]==='loaded').length,0);
});
test('metadata callbacks can verify that their load generation is still current',async()=>{
 const h=harness();await h.loader.load(source('old.hex'));const old=h.events.at(-1)[1];assert.equal(old.isCurrent(),true);await h.loader.load(source('new.hex'));assert.equal(old.isCurrent(),false);
});
test('actual worker rejects bad address/EOF checksums, malformed records and trailing junk',()=>{
 assert.equal(parse(valid).bytes_total,1);
 for(const text of [valid.replace('0800F2','0800F3'),valid.replace('01FF','01FE'),valid+'garbage',valid+':00000001FF',valid.replace(':0100000001FE',':01000000ZZFE'),valid.replace(':0100000001FE','0100000001FE'),valid.replace(':0100000001FE',':0200000001FE')])assert.equal(parse(text),false,text);
});
