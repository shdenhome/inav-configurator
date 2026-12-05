import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import MSPCodes from '../js/msp/MSPCodes.js';
import {dataModule} from './helpers/dataModule.mjs';

const source = readFileSync(new URL('../tabs/setup.js', import.meta.url), 'utf8').replace(/^import .*;$/gm, '');
const {MSP_RESET_CONF, MSP_SET_REBOOT} = MSPCodes;

async function harness(actions) {
    const commands = [];
    const events = [];
    const timeouts = new Set();
    globalThis.setupResetTest = {
        MSPCodes,
        i18n: {getMessage: key => key},
        GUI: {
            log: key => events.push(key),
            tab_switch_cleanup(callback) {
                events.push('cleanup');
                callback();
            },
            handleReconnect: () => events.push('reconnect'),
        },
        MSP: {
            connectionGeneration: 1,
            send_message(code, data, onSend, callback, protocol, options) {
                commands.push(code);
                assert.equal(options.singleAttempt, true);
                return actions.shift()(callback, code, this);
            },
        },
        timers: {
            setTimeout(callback) {
                timeouts.add(callback);
                return callback;
            },
            clearTimeout: callback => timeouts.delete(callback),
        },
    };
    const {restoreSetupDefaults} = await import(dataModule(`
        const {MSPCodes, MSP, GUI, i18n, timers: {setTimeout, clearTimeout}} = globalThis.setupResetTest;
        ${source}
        // Use the stubs for this fixture only.
        // Case ${harness.cases++}
    `));
    delete globalThis.setupResetTest;
    return {restoreSetupDefaults, commands, events, timeouts};
}
harness.cases = 0;

const reply = (changes = {}) => (callback, command) => {
    callback({command, data: new DataView(new ArrayBuffer(0)), response: true, unsupported: false, ...changes});
    return true;
};

test('Setup reports reset and reconnects only after the respective ACKs', async () => {
    let rebootCallback;
    const h = await harness([reply(), callback => {
        rebootCallback = callback;
        return true;
    }]);
    const operation = h.restoreSetupDefaults();
    await Promise.resolve();
    assert.deepEqual(h.commands, [MSP_RESET_CONF, MSP_SET_REBOOT]);
    assert.deepEqual(h.events, ['initialSetupSettingsRestored']);
    reply()(rebootCallback, MSP_SET_REBOOT);
    await operation;
    assert.deepEqual(h.events, ['initialSetupSettingsRestored', 'cleanup', 'deviceRebooting', 'reconnect']);
    assert.equal(h.timeouts.size, 0);
});

for (const [label, action, log] of [
    ['firmware refusal', reply({response: false, unsupported: true}), 'initialSetupResetRejected'],
    ['queue refusal', () => false, 'initialSetupResetRejected'],
    ['wrong command', reply({command: MSP_SET_REBOOT}), 'initialSetupResetUnconfirmed'],
    ['request echo', reply({response: false}), 'initialSetupResetUnconfirmed'],
    ['nonempty reply', reply({data: new DataView(new ArrayBuffer(1))}), 'initialSetupResetUnconfirmed'],
    ['parser failure', reply({error: new Error('parse failure')}), 'initialSetupResetUnconfirmed'],
    ['connection change', (callback, command, msp) => {
        msp.connectionGeneration++;
        return reply()(callback, command);
    }, 'initialSetupResetUnconfirmed'],
]) {
    test(`Setup stops after reset ${label}`, async () => {
        const h = await harness([action]);
        await h.restoreSetupDefaults();
        assert.deepEqual(h.commands, [MSP_RESET_CONF]);
        assert.deepEqual(h.events, [log]);
        assert.equal(h.timeouts.size, 0);
    });
}

for (const [command, preceding, log] of [
    [MSP_RESET_CONF, [], 'initialSetupResetUnconfirmed'],
    [MSP_SET_REBOOT, [reply()], 'initialSetupRebootUnconfirmed'],
]) {
    test(`Setup keeps polling and ignores a late ACK after timeout for MSP ${command}`, async () => {
        let lateAck;
        const h = await harness([...preceding, callback => {
            lateAck = callback;
            return true;
        }]);
        const operation = h.restoreSetupDefaults();
        await Promise.resolve();
        assert.equal(h.timeouts.size, 1);
        const [timeout] = h.timeouts;
        h.timeouts.delete(timeout);
        timeout();
        await operation;
        reply()(lateAck, command);
        assert.deepEqual(h.commands, preceding.length ? [MSP_RESET_CONF, MSP_SET_REBOOT] : [MSP_RESET_CONF]);
        assert.deepEqual(h.events, preceding.length ? ['initialSetupSettingsRestored', log] : [log]);
    });
}

test('Setup keeps polling after the controller refuses reboot following a successful reset', async () => {
    const h = await harness([reply(), reply({response: false, unsupported: true})]);
    await h.restoreSetupDefaults();
    assert.deepEqual(h.commands, [MSP_RESET_CONF, MSP_SET_REBOOT]);
    assert.deepEqual(h.events, ['initialSetupSettingsRestored', 'initialSetupRebootRejected']);
});
