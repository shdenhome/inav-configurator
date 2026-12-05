import test from 'node:test';
import assert from 'node:assert/strict';
import {findAddressConflict,detectedDisplayEntries,catalogDisplayEntries,OP,STATUS,I2cDeviceRejection,encode,decode,parseAddress,freshNonce,validateEntries} from '../js/i2cDeviceProtocol.js';

test('a failed random source is bounded and reserved bus IDs are rejected',()=>{
    let attempts=0;
    assert.throws(()=>freshNonce({getRandomValues:b=>{attempts++;return b;}}),/SECURE_RANDOM_FAILED/);
    assert.equal(attempts,4);
    assert.throws(()=>validateEntries([{endpointId:258,instance:0,busId:255,address:0x40}]));
});
import {I2cDeviceClient} from '../js/i2cDeviceClient.js';
const nonce=new Uint8Array([1,2,3,4,5,6,7,8]);
function reply(op, size=40, overrides={}) {
 const b=new Uint8Array(size);b.set(encode(op,{nonce,configGeneration:1,catalogGeneration:1}).slice(0,40));
 const v=new DataView(b.buffer);v.setUint8(5,16);for(const [o,n] of Object.entries(overrides))v.setUint8(Number(o),n);return b;
}
function caps(features=7) {const b=reply(OP.CAPS,56);b.fill(0,32,40);b.set([64,0,0,0,5,22,24,6,1,4,0x10,0x27,features,0,0,0],40);if(features&8)b[5]=64;return b;}
const expected=op=>({op,nonce,transactionId:0,count:5,offset:0});
function rejection(payload,status,{detail=0,unbound=false,flags=16}={}) {
 const b=reply(payload[3],56,{4:status,5:flags,28:detail,52:detail});
 b.set(payload.slice(8,12),8);
 b.set(unbound?new Uint8Array(8):payload.slice(32,40),32);
 return b;
}
test('golden H40 uses exact LE header and opaque nonce',()=>{const b=encode(OP.BEGIN,{nonce,transactionId:0x12345678,configGeneration:0xabcdef01,catalogGeneration:1,total:64});assert.equal(b.length,40);assert.deepEqual([...b.slice(8,16)],[0x78,0x56,0x34,0x12,1,0xef,0xcd,0xab]);assert.deepEqual(b.slice(32),nonce);});
test('secure random nonce never zero; no Math.random fallback',()=>{let calls=0;assert.deepEqual(freshNonce({getRandomValues:b=>{if(calls++) b[0]=1;return b;}}),new Uint8Array([1,0,0,0,0,0,0,0]));assert.throws(()=>freshNonce({}));});
for(const value of ['0x00','0x07','0x78','0x7f','0x80','0xff','0x100','08','8','0x8','0x08x','0x08 ',' 0x08','default','NaN','0.5',''])test(`reject input ${JSON.stringify(value)}`,()=>assert.throws(()=>parseAddress(value)));
test('strict valid HEX and DEFAULT',()=>{assert.equal(parseAddress('DEFAULT'),0);assert.equal(parseAddress('0x08'),8);assert.equal(parseAddress('0X77'),119);assert.equal(parseAddress('0x4a'),74);});
test('old firmware empty callback, generic ACK, unknown magic fail closed',()=>{for(const b of [new Uint8Array(),new Uint8Array(40),null,{},false])assert.throws(()=>decode(b,expected(OP.CAPS)));});
test('strict capability layout validates exact sizes and recovery flags',()=>{assert.equal(decode(caps(),{op:OP.CAPS,nonce:new Uint8Array(8),transactionId:0}).caps.features,7);for(const offset of [0,2,3,4,6,8,24,26,28,30,32,40,44,45,46,47,48,49,50,53]){const b=caps();b[offset]^=128;assert.throws(()=>decode(b,{op:OP.CAPS,nonce:new Uint8Array(8),transactionId:0}),`offset ${offset}`);}});
for(const size of [0,1,39,41,55,57,171,172,176,192,193])test(`CAPS length ${size} rejected`,()=>{const b=new Uint8Array(size);b.set(caps().slice(0,size));assert.throws(()=>decode(b,{op:OP.CAPS,nonce:new Uint8Array(8)}));});
test('nonce, token, op and reserved fields checked',()=>{for(const o of [3,8,30,32,39]){const b=reply(OP.STATUS);b[o]^=1;assert.throws(()=>decode(b,expected(OP.STATUS)));}});
test('page validates count, offset, total, exact body length',()=>{const b=reply(OP.CATALOG,64,{6:1,26:1});const v=new DataView(b.buffer);v.setUint16(40,0x0102,true);b.set([1,0,2,0,1,1,1,0x76,0,0,0,0,0x76,0,0,0,0,0,0,0,0,0],42);assert.equal(decode(b,expected(OP.CATALOG)).entries[0].endpointId,0x0102);for(const [o,n] of [[6,6],[24,1],[26,0],[47,128],[48,5],[49,0],[53,0x78],[57,33],[60,1]]){const bad=b.slice();bad[o]=n;assert.throws(()=>decode(bad,expected(OP.CATALOG)),`offset ${o}`);}});
test('sparse overrides must be unique sorted keys and bounded addresses',()=>{const a={endpointId:258,instance:0,busId:1,address:0x76};assert.throws(()=>validateEntries([a,a]));assert.throws(()=>validateEntries([{...a,address:0}]));assert.throws(()=>validateEntries(Array(65).fill(a)));assert.equal(encode(OP.CHUNK,{nonce,total:22},Array.from({length:22},(_,instance)=>({...a,instance}))).length,172);assert.throws(()=>encode(OP.CHUNK,{},Array.from({length:23},(_,instance)=>({...a,instance}))));});
function model({features=7,failOp,armed=false,epochChange=false}={}) {
 let generation=1,epoch=0,opened=false;const calls=[];
 const c=new I2cDeviceClient(async(code,payload)=>{
 const op=payload[3];calls.push(op);if(op===failOp) throw new Error('injected timeout');
 if(epochChange && op===OP.OPEN) epoch++;
 if(op===OP.CAPS)return caps(features);
 const b=reply(op);b.set(payload.slice(32,40),32);b.set(payload.slice(8,12),8);const v=new DataView(b.buffer);v.setUint32(12,generation,true);
 if(armed)b[5]|=8;
 if(op===OP.OPEN)opened=true;
 if(op>=16)assert.equal(opened,true);
 if(op===OP.CHUNK) {
   const request=new DataView(payload.buffer,payload.byteOffset,payload.byteLength);
   v.setUint16(24,request.getUint16(24,true)+request.getUint16(6,true),true);
   v.setUint16(26,request.getUint16(26,true),true);
 }
 if(op===OP.COMMIT || op===OP.RECOVER){v.setUint32(12,++generation,true);if(op===OP.RECOVER)b[5]=112;}
 if(op===OP.PERSIST){v.setUint32(16,generation,true);if(features&8)b[5]=112;}
 if(features&8)b[5]|=64;
 return {data:new DataView(b.buffer)};
 },()=>epoch,{getRandomValues:b=>{b.set(nonce);return b;}});
 return {c,calls,setEpoch:()=>epoch++};
}
test('normal full candidate empty reset commit then verified persist',async()=>{const {c,calls}=model();await c.load();await c.status();await c.save([]);assert.deepEqual(calls,[0,1,2,4,3,4,16,18,20]);assert.equal(c.complete,false);});
for(const op of [OP.OPEN,OP.STATUS,OP.BEGIN,OP.COMMIT,OP.PERSIST])test(`save stops on failed op ${op}; no blind replay`,async()=>{const {c,calls}=model();await c.load();await c.status();const exchange=c.exchange;c.exchange=async(code,b)=>{if(b[3]===op)throw new Error('timeout');return exchange(code,b);};await assert.rejects(c.save([]));const n=calls.length;await assert.rejects(c.save([]));assert.equal(calls.length,n);});
test('confirmed address conflict preserves the snapshot and corrected candidate saves with a fresh token',async()=>{
 const {c}=model();
 await c.load();
 await c.status();
 const entry={endpointId:258,instance:0,busId:1,address:0x76};
 c.catalog=[{...entry,caps:1,reason:0}];
 const exchange=c.exchange, commits=[], chunks=[], ops=[];
 c.exchange=async(code,payload)=>{
   const op=payload[3];
   ops.push(op);
   if(op===OP.CHUNK) chunks.push(payload[44]);
   if(op===OP.COMMIT) {
     commits.push(new DataView(payload.buffer).getUint32(8,true));
     if(commits.length===1) {
       const b=rejection(payload,STATUS.CONFLICT,{detail:21});
       b.set([2,1,0,1,0x76,0,1,5,0,1,0x76,0],40);
       return b;
     }
   }
   return exchange(code,payload);
 };
 await assert.rejects(c.save([entry]),error=>error instanceof I2cDeviceRejection
   && error.result.status===STATUS.CONFLICT && error.result.errorKeys[1].endpointId===0x0501);
 assert.deepEqual(ops,[OP.OPEN,OP.STATUS,OP.BEGIN,OP.CHUNK,OP.COMMIT]);
 assert.equal(c.failed,false);
 assert.equal(c.writable(),true);
 await c.save([{...entry,address:0x77}]);
 assert.deepEqual(chunks,[0x76,0x77]);
 assert.notEqual(commits[0],commits[1]);
 assert.deepEqual(ops.slice(5),[OP.OPEN,OP.STATUS,OP.BEGIN,OP.CHUNK,OP.COMMIT,OP.PERSIST]);
});
for(const status of [STATUS.ARMED,STATUS.WRONG_SESSION]) test(`unbound structured status ${status} stops the save and permits a fresh read`,async()=>{
 const {c,calls}=model();
 await c.load();
 await c.status();
 const exchange=c.exchange;
 c.exchange=async(code,payload)=>payload[3]===OP.BEGIN
   ? rejection(payload,status,{unbound:true,flags:status===STATUS.ARMED?24:16})
   : exchange(code,payload);
 await assert.rejects(c.save([]),error=>error instanceof I2cDeviceRejection && error.result.status===status);
 assert.ok(!calls.includes(OP.COMMIT) && !calls.includes(OP.PERSIST));
 assert.equal(c.failed,false);
 assert.equal(c.writable(),false);
 await c.status();
 assert.ok(c.nonce.every(n=>n===0));
 assert.equal(c.writable(),true);
});
test('forged zero-nonce success, forged token rejection and transport loss lock the client',async()=>{
 for(const [fixture,error] of [
   [payload=>{
     const b=reply(OP.COMMIT);
     b.fill(0,32,40);
     b.set(payload.slice(8,12),8);
     return b;
   }, /WRONG_SESSION_OR_TOKEN/],
   [payload=>{
     const b=rejection(payload,STATUS.ARMED,{unbound:true,flags:24});
     b[8]^=1;
     return b;
   }, /WRONG_SESSION_OR_TOKEN/],
   [()=>{throw new Error('transport loss');}, /transport loss/],
 ]) {
   const {c,calls}=model();
   await c.load();
   const exchange=c.exchange;
   c.exchange=async(code,payload)=>payload[3]===OP.COMMIT?fixture(payload):exchange(code,payload);
   await assert.rejects(c.save([]),error);
   assert.equal(c.failed,true);
   assert.equal(c.complete,false);
   await assert.rejects(c.status(),/SESSION_UNCERTAIN_RECONNECT_REQUIRED/);
   assert.ok(!calls.includes(OP.PERSIST));
 }
});
test('ARM read-only even with complete catalog',async()=>{const {c,calls}=model({armed:true});await c.load();await c.status();assert.equal(c.writable(),false);await assert.rejects(c.save([]));assert.ok(!calls.includes(16));});
test('unknown status freshness disables writes',async()=>{const {c}=model();await c.load();c.statusAt=0;assert.equal(c.writable(),false);await assert.rejects(c.save([]));});
test('connection epoch rejects stale callbacks and no reconnect replay',async()=>{const {c,calls,setEpoch}=model();await c.load();setEpoch();await assert.rejects(c.status(),/CONNECTION_CHANGED/);assert.deepEqual(calls,[0,1,2]);});
test('epoch change during OPEN prevents BEGIN',async()=>{const {c,calls}=model({epochChange:true});await c.load();await c.status();await assert.rejects(c.save([]),/CONNECTION_CHANGED/);assert.ok(!calls.includes(16));});
test('read-only and unknown endpoint candidate rejected including deletion',async()=>{const {c}=model();await c.load();const e={endpointId:258,instance:0,busId:1,address:0x76};c.catalog=[{...e,caps:0,reason:1}];c.overrides=[e];assert.throws(()=>c.validateCandidate([]));assert.throws(()=>c.validateCandidate([e]));c.catalog=[{...e,endpointId:999,caps:1,reason:0}];assert.throws(()=>c.validateCandidate([{...e,endpointId:999}]));});
test('recovery explicit DFLT then persist; ordinary BEGIN never used',async()=>{const {c,calls}=model({features:13});await c.detect();await c.recover();assert.deepEqual(calls,[0,3,4,21,20]);const b=encode(OP.RECOVER);assert.equal(b.length,44);assert.deepEqual([...b.slice(40)],[68,70,76,84]);});
test('generation change mid snapshot rejects entire model',async()=>{const {c}=model();const exchange=c.exchange;c.exchange=async(code,b)=>{const r=await exchange(code,b);if(b[3]===OP.CATALOG)new DataView(r.data?.buffer??r.buffer).setUint32(12,2,true);return r;};await assert.rejects(c.load(),/STALE_SNAPSHOT/);assert.equal(c.complete,false);});


test('detected capability and read-only records preserve actual bus/address',()=>{
 assert.equal(decode(caps(23),{op:OP.CAPS,nonce:new Uint8Array(8),transactionId:0}).caps.features,23);
 const b=reply(OP.DETECTED,64,{6:1,26:1});
 new DataView(b.buffer).setUint16(40,0x0207,true);
 b.set([7,2,2,0x1c,3,12,0,0,0,0,0,0,0x1c,0x1c,1,0,0,0,0,0,0,0],42);
 const e=decode(b,expected(OP.DETECTED)).entries[0];
 assert.equal(e.busId,3);assert.equal(e.actual,0x1c);assert.equal(e.caps,12);
 for(const [offset,value] of [[47,1],[45,0],[55,0],[54,0x1e],[56,0],[57,6],[48,1]]) {
   const bad=b.slice();bad[offset]=value;assert.throws(()=>decode(bad,expected(OP.DETECTED)));
 }
});
test('new client reads detected pages only when firmware advertises support',async()=>{
 const {c,calls}=model({features:23});
 await c.load();assert.deepEqual(c.detected,[]);assert.deepEqual(calls,[OP.CAPS,OP.CATALOG,OP.OVERRIDES,OP.DETECTED]);
 const legacy=model();await legacy.c.load();assert.deepEqual(legacy.c.detected,[]);assert.ok(!legacy.calls.includes(OP.DETECTED));
});

test('SPL06 and multi-MAG candidates require exact catalog write capability',async()=>{
 const {c}=model();await c.load();
 const entries=[{endpointId:0x0104,instance:0,busId:2,address:0x41},{endpointId:0x02f0,instance:1,busId:1,address:0x42}];
 c.catalog=entries.map(e=>({...e,caps:1,reason:0}));
 assert.deepEqual(c.validateCandidate(entries),entries);
 c.catalog[1].caps=0;assert.throws(()=>c.validateCandidate(entries),/READ_ONLY/);
});

test('catalog groups alternative LIS3MDL slots without merging actual devices or persisted keys',()=>{
 const a={endpointId:0x02f0,instance:3,busId:1,caps:1,reason:0,defaults:[0x1c],configured:0,actual:0};
 const b={...a,instance:4,defaults:[0x1e]};
 const original=JSON.stringify([a,b]);
 let rows=catalogDisplayEntries([a,b]);assert.equal(rows.length,1);assert.equal(rows[0].caps&1,0);assert.deepEqual(rows[0].defaults,[0x1c,0x1e]);
 assert.equal(JSON.stringify([a,b]),original);
 rows=catalogDisplayEntries([a,{...b,actual:0x1e}]);assert.equal(rows.length,1);assert.equal(rows[0].instance,4);
 rows=catalogDisplayEntries([{...a,actual:0x1c},{...b,actual:0x1e}]);assert.equal(rows.length,2);
 rows=catalogDisplayEntries([{...a,configured:0x42},b]);assert.equal(rows.length,1);assert.equal(rows[0].instance,3);
 rows=catalogDisplayEntries([a,b,{...a,instance:9,busId:2},{...b,instance:10,busId:2}]);assert.equal(rows.length,2);
});

test('detected editor excludes empty slots and preserves the exact writable binding',()=>{
 const catalog=[{endpointId:0x02f0,instance:3,busId:1,actual:0,caps:1,reason:0},
 {endpointId:0x02f0,instance:4,busId:1,actual:0x1e,caps:1,reason:0},
 {endpointId:0x0207,instance:0,busId:1,actual:0x1e,caps:0,reason:10}];
 const found=[{endpointId:0x0207,instance:0x1e,busId:1,actual:0x1e,caps:12}];
 const rows=detectedDisplayEntries(catalog,found);assert.equal(rows.length,1);
 assert.equal(rows[0].instance,4);assert.equal(rows[0].endpointId,0x02f0);assert.equal(rows[0].caps,1);
 assert.equal(detectedDisplayEntries(catalog,[]).length,0);
 assert.equal(detectedDisplayEntries([],found)[0].caps&1,0);
});

test('a manually addressed device stays editable when no longer detected',()=>{
 const saved={endpointId:0x02f0,instance:4,busId:1,actual:0,configured:0x42,caps:1,reason:0};
 let rows=detectedDisplayEntries([saved],[]);assert.equal(rows.length,1);assert.equal(rows[0].configured,0x42);assert.equal(rows[0].displayNameId,0x0207);
 rows=detectedDisplayEntries([{...saved,actual:0x42}],[{endpointId:0x0207,instance:0x42,busId:1,actual:0x42,caps:12}]);assert.equal(rows.length,1);
 assert.equal(detectedDisplayEntries([{...saved,configured:0}],[]).length,0);
});

test('local conflicts cover reserved onboard addresses, detected devices and pending routes',()=>{
 const a={endpointId:0x0104,instance:0,busId:2,address:0x77};
 assert.equal(findAddressConflict([a],[],[])[1].endpointId,0x0106);
 const b={endpointId:0x02f0,instance:4,busId:1,address:0x42};
 const found=[{endpointId:0x0202,instance:0x0d,busId:1,actual:0x0d,caps:12}];
 assert.ok(findAddressConflict([{...b,address:0x0d}],[],found));
 assert.equal(findAddressConflict([{...b,busId:2,address:0x0d}],[],found),null);
 assert.equal(findAddressConflict([b],[],found),null);
 const own={...b,configured:0x42,actual:0x42,defaults:[0x1e],caps:1};
 assert.equal(findAddressConflict([b],[own],[{endpointId:0x0207,instance:0x42,busId:1,actual:0x42}]),null);
 assert.ok(findAddressConflict([b,{...b,instance:3}],[],[]));
 // Undetected supported slots are not occupied devices.
 assert.equal(findAddressConflict([b],[{...own,instance:9,configured:0,actual:0,resolved:0x42}],[]),null);
});

test('local conflict stops save before OPEN or any write command',async()=>{
 const {c,calls}=model();await c.load();await c.status();
 const entry={endpointId:0x0104,instance:0,busId:2,address:0x77};
 c.catalog=[{...entry,caps:1,reason:0}];const count=calls.length;
 await assert.rejects(c.save([entry]),e=>e instanceof I2cDeviceRejection && e.result.status===STATUS.CONFLICT);
 assert.equal(calls.length,count);assert.equal(c.failed,false);assert.equal(c.busy,false);
});

test('read-only transport failure can refresh on the same connection; writes never replay',async()=>{
 const {c}=model();const original=c.exchange;let fail=true;
 c.exchange=async(...args)=>{if(fail)throw new Error('initial read timeout');return original(...args);};
 await assert.rejects(c.load());assert.equal(c.failed,true);assert.equal(c.writeAttempted,false);
 assert.equal(c.resetReadFailure(),true);fail=false;await c.load();assert.equal(c.complete,true);
 await c.status();c.exchange=async(code,payload)=>{if(payload[3]===OP.BEGIN)throw new Error('write timeout');return original(code,payload);};
 await assert.rejects(c.save([]));assert.equal(c.writeAttempted,true);assert.equal(c.resetReadFailure(),false);
});
