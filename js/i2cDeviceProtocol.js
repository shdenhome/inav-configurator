// Schema 1: bounded native MSPv2 payloads. Never accept a generic MSP ACK as success.
export const READ = 0x2250;
export const WRITE = 0x2251;
export const OP = Object.freeze({CAPS:0, CATALOG:1, OVERRIDES:2, OPEN:3, STATUS:4, DETECTED:5, BEGIN:16, CHUNK:17, COMMIT:18, ABORT:19, PERSIST:20, RECOVER:21});
export const STATUS = Object.freeze({
    READ_ONLY:5, CONFLICT:6, AMBIGUOUS:7, ARMED:8, BUSY:9, STALE_GENERATION:10,
    STALE_CATALOG:11, WRONG_SESSION:12, CAPACITY:15, VALIDATION_FAILED:18,
});
export class I2cDeviceRejection extends Error {
    constructor(result) {
        super(`FC_STATUS_${result.status}: ${REASONS[result.detail]}`);
        this.result=result;
    }
}
export const ENDPOINT_NAMES = Object.freeze({
    0x0102:'BMP280', 0x0104:'SPL06', 0x0106:'MS5611', 0x0107:'DPS310',
    0x0201:'HMC5883', 0x0202:'QMC5883', 0x0203:'QMC5883P', 0x0204:'AK8963',
    0x0205:'AK8975', 0x0206:'MAG3110', 0x0207:'LIS3MDL', 0x0208:'IST8310',
    0x0209:'IST8308', 0x020a:'VCM5883', 0x020b:'MLX90393', 0x020c:'LIS2MDL',
    0x02f0:'Multi-MAG', 0x0301:'MS4525', 0x0302:'DLVR', 0x0303:'MS5525',
    0x0402:'VL53L0X', 0x0403:'VL53L1X', 0x0404:'US42', 0x0405:'TeraRanger Evo',
    0x0406:'TOF10120', 0x0501:'LM75', 0x0601:'DS2482', 0x0701:'UG2864',
    0x0801:'PCF8574', 0x0a01:'INA226', 0x0a02:'INA226 / INA228 / INA238',
});
export const REASONS = Object.freeze(['NONE','CRITICAL','BYPASS_UNAUDITED','AMBIGUOUS','DEFAULTS_TOO_MANY','UNSUPPORTED','LEGACY_OWNER','CALIBRATION_BINDING','QUARANTINE','UNVERIFIED_IDENTITY','ENDPOINT_EVIDENCE_PENDING','MANUFACTURER_VARIANT_UNVERIFIED','SPECIAL_PROBE_AND_IDENTITY','SOURCE_REGISTRATION_DEFECT','UNREACHABLE_INSTANCE','TARGET_MANIFEST_UNVERIFIED','RESERVATION_UNRESOLVED','NON_FC_I2C','INVALID_BUS_INSTANCE','DUPLICATE_KEY','CAPACITY_EXCEEDED','ADDRESS_CONFLICT','STALE_MANIFEST','RAW_GLOBAL_INVALID','REGISTRY_MALFORMED','REGISTRY_DUPLICATE','REGISTRY_SCHEMA_UNSUPPORTED','REGISTRY_INTEGRITY_FAILED','REGISTRY_ENTRY_INVALID','PERSIST_VERIFY_FAILED','RECOVERY_REQUIRED','RECOVERY_SERVICE_UNAVAILABLE','INVALID_ADDRESS']);
const fail = message => { throw new Error(message); };
const integer = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
export const validAddress = n => integer(n, 0x77) && n >= 8;
export function parseAddress(text) {
    if (text === 'DEFAULT') return 0;
    if (!/^0x[0-9a-f]{2}$/i.test(text)) fail('INVALID_ADDRESS');
    const value = Number(text);
    if (!validAddress(value)) fail('INVALID_ADDRESS');
    return value;
}
export const key = e => `${e.endpointId}:${e.instance}:${e.busId}`;
export const compareKeys = (a,b) => a.endpointId-b.endpointId || a.instance-b.instance || a.busId-b.busId;
function validKey(e) { return integer(e.endpointId,65535) && e.endpointId > 0 && integer(e.instance,255) && integer(e.busId,254) && e.busId > 0; }
export function validateEntries(entries) {
    if (!Array.isArray(entries) || entries.length > 64) fail('CAPACITY');
    entries.forEach((e,i) => { if (!validKey(e) || !validAddress(e.address) || (i && compareKeys(entries[i-1],e)>=0)) fail('INVALID_OVERRIDE'); });
    return entries;
}
export function freshNonce(random = globalThis.crypto) {
    if (!random?.getRandomValues) fail('SECURE_RANDOM_UNAVAILABLE');
    for(let attempt=0;attempt<4;attempt++) {
        const nonce=random.getRandomValues(new Uint8Array(8));
        if(nonce.some(Boolean)) return nonce;
    }
    fail('SECURE_RANDOM_FAILED');
}
const sameNonce = (a,b) => a.every((v,i)=>v===b[i]);
export function encode(op, h = {}, entries = []) {
    if (!Object.values(OP).includes(op)) fail('BAD_OP');
    const extra = op===OP.RECOVER ? 4 : entries.length*6;
    if (40+extra>176 || (entries.length && op!==OP.CHUNK)) fail('BAD_LENGTH');
    if (entries.length) validateEntries(entries);
    const bytes = new Uint8Array(40+extra), v = new DataView(bytes.buffer);
    v.setUint16(0,0x3249,true); v.setUint8(2,1); v.setUint8(3,op);
    for (const [offset,name,max,width] of [[6,'count',65535,2],[8,'transactionId',0xffffffff,4],[12,'configGeneration',0xffffffff,4],[20,'catalogGeneration',0xffffffff,4],[24,'offset',65535,2],[26,'total',65535,2]]) {
        const n = name==='count' && entries.length ? entries.length : h[name] ?? 0;
        if (!integer(n,max)) fail('BAD_HEADER');
        width===2 ? v.setUint16(offset,n,true) : v.setUint32(offset,n,true);
    }
    if (h.nonce) { if (h.nonce.length!==8) fail('BAD_NONCE'); bytes.set(h.nonce,32); }
    entries.forEach((e,i) => {const o=40+i*6; v.setUint16(o,e.endpointId,true); bytes[o+2]=e.instance; bytes[o+3]=e.busId; bytes[o+4]=e.address;});
    if (op===OP.RECOVER) bytes.set([0x44,0x46,0x4c,0x54],40);
    return bytes;
}
function readKey(v,o, allowEmpty=false) {
    const e={endpointId:v.getUint16(o,true),instance:v.getUint8(o+2),busId:v.getUint8(o+3),address:v.getUint8(o+4)};
    if (v.getUint8(o+5) || (!validKey(e) && !(allowEmpty && Object.values(e).every(n=>n===0))) || (e.address && !validAddress(e.address))) fail('INVALID_KEY');
    return e;
}
export function decode(raw, expected) {
    const v = raw instanceof DataView ? raw : raw instanceof Uint8Array ? new DataView(raw.buffer,raw.byteOffset,raw.byteLength) : raw instanceof ArrayBuffer ? new DataView(raw) : null;
    if (!v || v.byteLength<40 || v.byteLength>176) fail('BAD_LENGTH');
    const bytes = new Uint8Array(v.buffer,v.byteOffset,v.byteLength);
    if (v.getUint16(0,true)!==0x3249 || bytes[2]!==1 || bytes[3]!==expected.op || bytes[4]>21 || bytes[5]&128 || v.getUint16(30,true)) fail('BAD_HEADER');
    const h={op:bytes[3],status:bytes[4],flags:bytes[5],count:v.getUint16(6,true),transactionId:v.getUint32(8,true),configGeneration:v.getUint32(12,true),persistedGeneration:v.getUint32(16,true),catalogGeneration:v.getUint32(20,true),offset:v.getUint16(24,true),total:v.getUint16(26,true),detail:v.getUint16(28,true),nonce:bytes.slice(32,40)};
    const nonceMatches=!expected.nonce || sameNonce(h.nonce,expected.nonce);
    if (!h.configGeneration || !h.catalogGeneration || (expected.transactionId!==undefined && h.transactionId!==expected.transactionId)) fail('WRONG_SESSION_OR_TOKEN');
    if (h.status) {
        if (v.byteLength!==56 || h.count || h.detail>32 || v.getUint16(52,true)!==h.detail || v.getUint16(54,true)) fail('BAD_ERROR');
        h.errorKeys=[readKey(v,40,true),readKey(v,46,true)];
        // The FC returns no nonce when rejecting a guard before accepting the session.
        const unboundGuard=[STATUS.ARMED,STATUS.WRONG_SESSION,STATUS.STALE_GENERATION,STATUS.STALE_CATALOG].includes(h.status)
            || (h.op===OP.OPEN && h.status===STATUS.BUSY);
        if (!nonceMatches && !(unboundGuard && !h.nonce.some(Boolean))) fail('WRONG_SESSION_OR_TOKEN');
        throw new I2cDeviceRejection(h);
    }
    if (!nonceMatches) fail('WRONG_SESSION_OR_TOKEN');
    if (h.op!==OP.STATUS && h.detail) fail('BAD_DETAIL');
    if (h.op===OP.STATUS && h.detail>6) fail('BAD_DETAIL');
    if (h.op===OP.CAPS) {
        if (v.byteLength!==56 || h.count || h.transactionId || h.offset || h.total || h.nonce.some(Boolean)) fail('BAD_CAPS');
        const caps={maxOverrides:v.getUint16(40,true),catalogCount:v.getUint16(42,true),features:v.getUint32(52,true)};
        if (caps.maxOverrides!==64 || caps.catalogCount>256 || bytes[44]!==5 || bytes[45]!==22 || bytes[46]!==24 || bytes[47]!==6 || bytes[48]!==1 || bytes[49]!==4 || v.getUint16(50,true)!==10000 || caps.features&~31 || !(caps.features&1) || ((caps.features&8) && ((caps.features&2) || !(h.flags&64)))) fail('BAD_CAPS');
        h.caps=caps;
    } else if (h.op===OP.CATALOG || h.op===OP.DETECTED || h.op===OP.OVERRIDES) {
        const catalog=h.op!==OP.OVERRIDES, size=catalog?24:6, limit=catalog?256:64;
        if (h.count>(catalog?5:22) || h.count>expected.count || h.offset!==expected.offset || h.total>limit || h.offset>h.total || h.count>h.total-h.offset || (!h.count && h.offset<h.total) || v.byteLength!==40+h.count*size) fail('BAD_PAGE');
        h.entries=[];
        for (let i=0;i<h.count;i++) {
            const o=40+i*size;
            if (!catalog) { const e=readKey(v,o); if(!validAddress(e.address)) fail('INVALID_ADDRESS'); h.entries.push(e); continue; }
            const e={endpointId:v.getUint16(o,true),driverId:v.getUint16(o+2,true),classId:bytes[o+4],instance:bytes[o+5],busId:bytes[o+6],caps:bytes[o+7],defaults:Array.from(bytes.slice(o+9,o+9+bytes[o+8])),configured:bytes[o+13],resolved:bytes[o+14],actual:bytes[o+15],state:bytes[o+16],reason:bytes[o+17],coexistenceGroupId:v.getUint16(o+18,true)};
            if (!validKey(e) || e.caps&~31 || bytes[o+8]>4 || ((e.caps&16) && (e.defaults.length || e.caps&1)) || bytes.slice(o+9+bytes[o+8],o+13).some(Boolean) || e.defaults.some(a=>!validAddress(a)) || [e.configured,e.resolved,e.actual].some(a=>a && !validAddress(a)) || e.state>4 || e.reason>32 || v.getUint32(o+20,true) || ((e.caps&1) && (e.reason || e.caps&4))) fail('BAD_CATALOG');
            if (h.op===OP.DETECTED && (e.caps!==12 || e.state!==1 || e.reason || e.defaults.length || e.configured || e.instance!==e.actual || !validAddress(e.actual) || e.resolved!==e.actual)) fail('BAD_DETECTED');
            h.entries.push(e);
        }
        h.entries.forEach((e,i)=>{if(i && compareKeys(h.entries[i-1],e)>=0) fail('UNSORTED_KEYS');});
    } else if (v.byteLength!==40 || h.count) fail('BAD_LENGTH');
    return h;
}


// Presentation only: never coalesce persisted keys or modify the candidate registry.
export function catalogDisplayEntries(catalog) {
    const groups=new Map(), result=[];
    for(const entry of catalog) {
        if(entry.endpointId!==0x02f0 || ![1,3,4].includes(entry.instance%6)) {result.push(entry);continue;}
        const model=entry.instance%6===1?'QMC5883':'LIS3MDL';
        const groupKey=`${model}:${entry.busId}`;
        if(!groups.has(groupKey)) groups.set(groupKey,[]);
        groups.get(groupKey).push(entry);
    }
    for(const entries of groups.values()) {
        const active=entries.filter(e=>e.actual || e.configured);
        if(active.length) result.push(...active);
        else result.push({...entries[0],caps:entries[0].caps&~1,reason:9,state:4,resolved:0,
            defaults:[...new Set(entries.flatMap(e=>e.defaults))],displayGroup:true});
    }
    return result.sort(compareKeys);
}


export function detectedDisplayEntries(catalog, detected) {
    const rows=detected.map(device=>{
        const matches=catalog.filter(e=>e.actual===device.actual && e.busId===device.busId &&
            (e.endpointId===device.endpointId || (e.endpointId===0x02f0 &&
                ((device.endpointId===0x0202 && e.instance%6===1) ||
                 (device.endpointId===0x0207 && [3,4].includes(e.instance%6))))));
        const binding=matches.find(e=>(e.caps&1) && !e.reason)??matches[0];
        return binding ? {...binding,displayNameId:device.endpointId} :
            {...device,caps:device.caps&~1,reason:9,defaults:[],configured:0,resolved:device.actual,
                displayNameId:device.endpointId};
    });
    for(const entry of catalog) {
        if(!entry.configured || rows.some(row=>key(row)===key(entry))) continue;
        const model=entry.endpointId===0x02f0 ? (entry.instance%6===1?0x0202:[3,4].includes(entry.instance%6)?0x0207:0x02f0) : entry.endpointId;
        rows.push({...entry,displayNameId:model});
    }
    return rows;
}


// Validate known occupied destinations without treating the supported-driver
// catalog as an inventory of fitted devices. Firmware remains authoritative.
export function findAddressConflict(entries, catalog, detected) {
    const desired=new Map(entries.map(e=>[key(e),e.address]));
    const effective=entry=>desired.get(key(entry)) ??
        (entry.configured ? (entry.defaults.length===1?entry.defaults[0]:0) : entry.actual||entry.resolved);
    for(const entry of entries) {
        if(entry.busId===2 && [0x76,0x77].includes(entry.address)) {
            return [entry,{endpointId:entry.address===0x77?0x0106:0x0104,instance:0,busId:2,address:entry.address}];
        }
        for(const other of entries) {
            if(key(entry)!==key(other) && entry.busId===other.busId && entry.address===other.address) return [entry,other];
        }
        for(const device of detectedDisplayEntries(catalog,detected)) {
            if(key(device)===key(entry) || device.busId!==entry.busId) continue;
            if(effective(device)===entry.address) return [entry,{...device,address:entry.address}];
        }
    }
    return null;
}
