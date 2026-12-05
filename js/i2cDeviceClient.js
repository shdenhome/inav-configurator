import {findAddressConflict, READ, WRITE, OP, STATUS, I2cDeviceRejection, encode, decode, freshNonce, validateEntries, key, compareKeys} from './i2cDeviceProtocol.js';

const candidateRejections = new Set([STATUS.READ_ONLY, STATUS.CONFLICT, STATUS.AMBIGUOUS, STATUS.CAPACITY, STATUS.VALIDATION_FAILED]);

// One operation at a time: the serial queue deduplicates by command ID, not subop.
export class I2cDeviceClient {
    constructor(exchange, epoch, random = globalThis.crypto) {
        this.exchange=exchange; this.epoch=epoch; this.connectionEpoch=epoch(); this.random=random;
        this.nonce=new Uint8Array(8); this.available=false; this.complete=false; this.busy=false; this.failed=false; this.writeAttempted=false;
    }
    current() { if (this.connectionEpoch!==this.epoch()) throw new Error('CONNECTION_CHANGED'); }
    failClosed() {
        this.complete=false;
        this.failed=true;
    }
    handleRejection(reply, expected) {
        const {op,status,flags,configGeneration,catalogGeneration}=reply;
        const sameSnapshot=configGeneration===expected.configGeneration && catalogGeneration===expected.catalogGeneration;
        if(op===OP.COMMIT && sameSnapshot && !(flags&(4|8|64)) && candidateRejections.has(status)) return;

        if([STATUS.ARMED,STATUS.WRONG_SESSION,STATUS.STALE_GENERATION].includes(status) || (op===OP.OPEN && status===STATUS.BUSY)) {
            this.nonce=new Uint8Array(8);
            this.statusAt=0;
            if(!sameSnapshot || status===STATUS.STALE_GENERATION) {
                this.available=false;
                this.complete=false;
            } else {
                this.state=reply;
            }
            return;
        }
        this.failClosed();
    }
    async request(op, fields={}, entries=[]) {
        if(this.failed) throw new Error('SESSION_UNCERTAIN_RECONNECT_REQUIRED');
        const h={configGeneration:this.state?.configGeneration??0,catalogGeneration:this.state?.catalogGeneration??0,nonce:this.nonce,...fields};
        const expected={op,...h,transactionId:h.transactionId??0};
        const payload=encode(op,h,entries);
        try {
            this.current();
            if(op>=16) this.writeAttempted=true;
            const result=await this.exchange(op<16?READ:WRITE,payload);
            this.current();
            if(result===false || result?.unsupported || result?.response===false || result?.error) throw new Error('UNSUPPORTED_OR_TRANSPORT_ERROR');
            const reply=decode(result?.data ?? result,expected);
            // Every non-mutating response belongs to exactly the requested snapshot.
            if(op!==OP.CAPS && ((op<16 || op===OP.BEGIN || op===OP.CHUNK || op===OP.ABORT || op===OP.PERSIST) && (reply.configGeneration!==h.configGeneration || reply.catalogGeneration!==h.catalogGeneration))) throw new Error('STALE_SNAPSHOT');
            if(op>=16 && reply.catalogGeneration!==h.catalogGeneration) throw new Error('STALE_CATALOG');
            if((op===OP.COMMIT || op===OP.RECOVER) && (reply.configGeneration<h.configGeneration || reply.configGeneration>h.configGeneration+1)) throw new Error('INVALID_GENERATION');
            if(op>=16 && reply.flags&8) throw new Error('ARMED');
            this.state=reply; this.statusAt=Date.now(); return reply;
        } catch(error) {
            if(error instanceof I2cDeviceRejection) this.handleRejection(error.result,h);
            else this.failClosed();
            throw error;
        }
    }
    resetReadFailure() {
        this.current();
        if(!this.failed || this.writeAttempted) return false;
        this.failed=false; this.available=false; this.complete=false;
        this.state=undefined; this.caps=undefined; this.nonce=new Uint8Array(8);
        return true;
    }
    async detect() {
        this.available=false; this.complete=false;
        const caps=await this.request(OP.CAPS,{configGeneration:0,catalogGeneration:0,nonce:new Uint8Array(8)});
        this.caps=caps.caps; this.available=true; return caps;
    }
    get recoveryOnly() {return !!((this.caps?.features&8) || (this.state?.flags&64));}
    async pages(op) {
        const entries=[]; let offset=0, total;
        do {
            const page=await this.request(op,{count:op===OP.OVERRIDES?22:5,offset});
            if(total!==undefined && total!==page.total) throw new Error('CHANGED_TOTAL');
            total=page.total; entries.push(...page.entries); offset=entries.length;
        } while(offset<total);
        entries.forEach((entry,i)=>{if(i && compareKeys(entries[i-1],entry)>=0) throw new Error('DUPLICATE_OR_UNSORTED_KEYS');});
        return entries;
    }
    async load() {
        this.complete=false;
        if(!this.available) await this.detect();
        const catalog=await this.pages(OP.CATALOG);
        if(catalog.length!==this.caps.catalogCount) throw new Error('CATALOG_COUNT_MISMATCH');
        const overrides=this.recoveryOnly?[]:await this.pages(OP.OVERRIDES);
        if(!this.recoveryOnly) {
            validateEntries(overrides);
            for(const e of overrides) {const c=catalog.find(c=>key(c)===key(e)); if(!c || c.configured!==e.address) throw new Error('INCONSISTENT_SNAPSHOT');}
            for(const c of catalog) if(c.configured && !overrides.some(e=>key(e)===key(c))) throw new Error('INCONSISTENT_SNAPSHOT');
        }
        const detected=this.caps.features&16 ? await this.pages(OP.DETECTED)
            : catalog.filter(e=>e.actual && (e.caps&8));
        this.detected=detected;
        this.catalog=catalog; this.overrides=overrides; this.complete=true; return this;
    }
    async open() {
        this.nonce=freshNonce(this.random);
        await this.request(OP.OPEN);
    }
    async status() {return this.request(OP.STATUS);}
    writable() {return this.available && this.complete && !this.busy && !this.failed && !this.recoveryOnly && (this.caps.features&6)===6 && this.state && !(this.state.flags&8) && Date.now()-this.statusAt<2000;}
    validateCandidate(entries) {
        validateEntries(entries);
        if(!this.complete) throw new Error('INCOMPLETE_SNAPSHOT');
        for(const e of entries) {
            const c=this.catalog.find(c=>key(c)===key(e));
            // Schema1 known dictionary. Unknown endpoints are always displayed read-only.
            if(!c || ![0x0102,0x0104,0x02f0].includes(c.endpointId) || !(c.caps&1) || c.reason) throw new Error('READ_ONLY');
        }
        // Deleting an existing read-only entry is also a mutation.
        for(const e of this.overrides) if(!entries.some(n=>key(n)===key(e) && n.address===e.address)) {
            const c=this.catalog.find(c=>key(c)===key(e)); if(!c || ![0x0102,0x0104,0x02f0].includes(c.endpointId) || !(c.caps&1) || c.reason) throw new Error('READ_ONLY');
        }
        const conflict=findAddressConflict(entries,this.catalog,this.detected??[]);
        if(conflict) throw new I2cDeviceRejection({status:STATUS.CONFLICT,detail:21,errorKeys:conflict});
        return entries;
    }
    async save(entries) {
        if(!this.writable()) throw new Error('READ_ONLY_OR_STATUS_UNKNOWN');
        this.validateCandidate(entries); this.busy=true;
        try {
            await this.open();
            await this.status();
            if(this.state.flags&8) throw new Error('ARMED');
            const random=freshNonce(this.random);
            let transactionId=new DataView(random.buffer,random.byteOffset,8).getUint32(0,true)||1;
            if(transactionId===this.lastTransactionId) transactionId=(transactionId+1)>>>0||1;
            this.lastTransactionId=transactionId;
            const fields={transactionId,total:entries.length};
            await this.request(OP.BEGIN,fields);
            for(let offset=0;offset<entries.length;offset+=22) {
                const chunk=entries.slice(offset,offset+22);
                const reply=await this.request(OP.CHUNK,{...fields,offset},chunk);
                if(reply.offset!==offset+chunk.length || reply.total!==entries.length) {
                    this.failClosed();
                    throw new Error('BAD_CHUNK_RECEIPT');
                }
            }
            const committed=await this.request(OP.COMMIT,fields);
            this.complete=false;
            if(!(committed.flags&16)) {
                this.failClosed();
                throw new Error('INVALID_COMMIT_RESULT');
            }
            const persisted=await this.request(OP.PERSIST);
            if(persisted.persistedGeneration!==persisted.configGeneration || persisted.flags&1) {
                this.failClosed();
                throw new Error('PERSISTENCE_UNCONFIRMED');
            }
            return persisted;
        } finally {this.busy=false;}
    }
    async recover() {
        if(!this.available || !(this.caps?.features&4) || !this.recoveryOnly || !(this.state.flags&64) || this.busy || this.failed) throw new Error('RECOVERY_UNAVAILABLE');
        this.busy=true;
        try {
            await this.open(); await this.status();
            if(this.state.flags&8 || !(this.state.flags&64)) throw new Error('RECOVERY_STATUS_INVALID');
            const prepared=await this.request(OP.RECOVER);
            if((prepared.flags&112)!==112) {
                this.failClosed();
                throw new Error('RECOVERY_NOT_PREPARED');
            }
            const persisted=await this.request(OP.PERSIST);
            if(persisted.persistedGeneration!==persisted.configGeneration || persisted.flags&1 || !(persisted.flags&64) || persisted.detail) {
                this.failClosed();
                throw new Error('PERSISTENCE_UNCONFIRMED');
            }
            return persisted;
        } finally {this.busy=false;}
    }
}
