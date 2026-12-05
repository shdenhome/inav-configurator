import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('failed read-only CAPS preflight permits a fresh editor client without replaying writes',async()=>{
    const source=readFileSync(new URL('../js/i2cDevices.js',import.meta.url),'utf8')
        .replace(/^import .*;\n/gm,'').replaceAll('export ','');
    const instances=[];let reads=0;
    class Client {
        constructor(exchange,epoch) {this.connectionEpoch=epoch();instances.push(this);}
        async detect() {reads++;if(reads===1) {this.failed=true;throw new Error('TIMEOUT');}}
        get recoveryOnly() {return false;}
    }
    const logs=[];
    const ui=new Function('MSP','GUI','i18n','I2cDeviceClient',source+'\nreturn {i2cClient,preflightI2cRecovery};')(
        {connectionGeneration:1},{log:message=>logs.push(message)},{getMessage:key=>key},Client);
    const first=ui.i2cClient();assert.equal(await ui.preflightI2cRecovery(),false);
    const second=ui.i2cClient();assert.notEqual(second,first);assert.equal(second.failed,undefined);
    assert.equal(await ui.preflightI2cRecovery(),false);assert.equal(ui.i2cClient(),second);
    assert.equal(instances.length,2);assert.equal(reads,2);assert.match(logs[0],/TIMEOUT/);
});
