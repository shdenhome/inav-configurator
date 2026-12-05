import MSP from './msp';
import MSPCodes from './msp/MSPCodes';
import GUI from './gui';
import i18n from './localization';
import {I2cDeviceClient} from './i2cDeviceClient.js';
import {key, parseAddress, STATUS, REASONS, ENDPOINT_NAMES, findAddressConflict, detectedDisplayEntries} from './i2cDeviceProtocol.js';

function exchangeMsp(code, payload, protocol, options) {
    return new Promise((resolve,reject)=>{
        const epoch=MSP.connectionGeneration;
        const timer=setTimeout(()=>reject(new Error('TIMEOUT_OUTCOME_UNKNOWN')),3000);
        const accepted=MSP.send_message(code,Array.from(payload),false,result=>{
            clearTimeout(timer);
            if(epoch!==MSP.connectionGeneration) reject(new Error('CONNECTION_CHANGED'));
            else resolve(result);
        },protocol,options);
        if(!accepted) {clearTimeout(timer); resolve(false);}
    });
}

let client;
export function i2cClient() {
    if(!client || client.connectionEpoch!==MSP.connectionGeneration) {
        client=new I2cDeviceClient((code,payload)=>exchangeMsp(code,payload,MSP.constants.PROTOCOL_V2),()=>MSP.connectionGeneration);
    }
    return client;
}
const text = name => i18n.getMessage(name);
const hex = value => value ? `0x${value.toString(16).toUpperCase().padStart(2,'0')}` : '—';
export async function preflightI2cRecovery() {
    const c=i2cClient();
    try {await c.detect();} catch(e) {
        GUI.log(`${text('i2cFailed')}: ${e.message}`);
        // This connection preflight only reads CAPS. A failed read must not
        // poison the later editor; no write or transaction is retried here.
        if(client===c) client=undefined;
        return false;
    }
    return c.recoveryOnly;
}
export function mountI2cDevices(container, recovery=false) {
    const root=$(container).addClass('i2c-editor'), c=i2cClient();
    let active=true, busy=false, timer, dirty=false, readRetries=0;
    $('<p class="i2c-help">').text(text(recovery?'i2cRecoveryHelp':'i2cHelp')).appendTo(root);
    const detectedMessage=$('<p class="i2c-help i2c-detected-message">').appendTo(root);
    const table=$('<table class="i2c-device-table i2c-detected-table">').appendTo($('<div class="i2c-table-scroll">').appendTo(root));
    const message=$('<p class="i2c-status" role="status" aria-live="polite">').appendTo(root);
    const actions=$('<div class="default_btn">').appendTo(root);
    const refresh=$('<button type="button" class="modal__button">').text(text('i2cRefresh')).appendTo(actions);
    const reset=$('<button type="button" class="modal__button">').text(text('i2cResetAll')).appendTo(actions);
    const save=$('<button type="button" class="modal__button modal__button--main">').text(text(recovery?'i2cRecover':'i2cSave')).addClass('i2c-save').appendTo(actions);
    let draft=[];
    function error(e) {
        if(!active) return;
        const {status,detail:reason}=e.result??{};
        const endpoints=(e.result?.errorKeys??[]).filter(k=>k.endpointId).map(k=>
            `${ENDPOINT_NAMES[k.endpointId]??text('i2cUnknown')} #${k.instance+1}, I²C${k.busId}, ${hex(k.address)}`);
        const showStatus=[STATUS.ARMED,STATUS.WRONG_SESSION,STATUS.STALE_GENERATION,STATUS.STALE_CATALOG].includes(status);
        const detail=reason && !showStatus ? text(`i2cReason${reason}`) : status ? text(`i2cStatus${status}`) : text('i2cCommunicationError');
        message.text(`${text(status===STATUS.CONFLICT?'i2cStatus6':'i2cFailed')}: ${detail}${endpoints.length?': '+endpoints.join(' ↔ '):''}.${c.failed?' '+text('i2cReconnectRequired'):''}`);
        GUI.log(`${text('i2cFailed')}: ${e.message}`);
        disable();
    }
    function validateDraft() {
        const conflict=findAddressConflict(draft,c.catalog??[],c.detected??[]);
        table.find('input').each((_,element)=>{
            let invalid=false;
            try {parseAddress($(element).val());} catch {invalid=true;}
            const rowKey=$(element).closest('tr').attr('data-key');
            $(element).attr('aria-invalid',String(invalid || !!conflict?.some(e=>key(e)===rowKey)));
        });
        if(conflict) {
            const names=conflict.map(e=>`${ENDPOINT_NAMES[e.endpointId]??text('i2cUnknown')}, I²C${e.busId}, ${hex(e.address)}`);
            message.text(`${text('i2cStatus6')}: ${names.join(' ↔ ')}`);
        }
        disable();
    }
    function disable() {
        const writable=!recovery && !busy && c.writable();
        root.find('input, .i2c-reset-one').prop('disabled',!writable);
        save.prop('disabled',busy || (recovery ? !c.available || !(c.caps?.features&4) || !c.recoveryOnly || c.failed || !c.state || !!(c.state.flags&8) : !writable || table.find('[aria-invalid="true"]').length>0));
        reset.prop('disabled',!writable); refresh.prop('disabled',busy || (c.failed && (c.writeAttempted!==false)));
    }
    function render() {
        const found=recovery?[]:c.detected??[];
        detectedMessage.text(recovery?text('i2cDiscoveryRecovery'):!(c.caps?.features&16)?text('i2cDiscoveryLegacy'):found.length?'':text('i2cDetectedEmpty'));
        detectedMessage.toggle(!!detectedMessage.text());
        table.empty();
        const head=$('<tr>').appendTo($('<thead>').appendTo(table));
        ['i2cDevice','i2cBus','i2cAddress','i2cActual','i2cState'].forEach(name=>$('<th scope="col">').text(text(name)).appendTo(head));
        const body=$('<tbody>').appendTo(table);
        for(const entry of recovery?[]:detectedDisplayEntries(c.catalog??[],found)) {
            const row=$('<tr>').attr('data-key',key(entry)).appendTo(body);
            const known=Object.hasOwn(ENDPOINT_NAMES,entry.endpointId);
            const name=ENDPOINT_NAMES[entry.displayNameId]??text('i2cUnknown');
            const device=$('<td data-field="device">').appendTo(row);
            $('<strong class="i2c-device-name">').text(name).appendTo(device);
            const details=$('<details class="i2c-device-details">').appendTo(device);
            $('<summary>').text(text('i2cDetails')).appendTo(details);
            const values=$('<dl>').appendTo(details);
            const diagnostics=[
                [text('i2cStableId'),`${hex(entry.endpointId)} / ${entry.instance}`],
                [text('i2cDefaults'),entry.caps&16?text('i2cUnknown'):entry.defaults.map(hex).join(', ') || '—'],
                [text('i2cConfigured'),entry.configured?hex(entry.configured):'DEFAULT'],
                [text('i2cResolved'),hex(entry.resolved)],
            ];
            diagnostics.forEach(([label,value])=>{
                $('<dt>').text(label).appendTo(values);
                $('<dd>').text(value).appendTo(values);
            });
            $('<td data-field="bus">').text(`I²C${entry.busId}`).appendTo(row);
            const cell=$('<td data-field="address">').appendTo(row);
            const controls=$('<div class="i2c-address-controls">').appendTo(cell);
            if(!recovery && known && entry.caps&1 && !entry.reason) {
                const input=$('<input type="text" spellcheck="false" size="9" class="i2c-address-input">')
                    .attr('aria-label',`${text('i2cPending')}: ${name} #${entry.instance + 1}, I²C${entry.busId}`)
                    .val(entry.configured?hex(entry.configured):'DEFAULT').appendTo(controls);
                input.on('input change',()=>{
                    dirty=true;
                    try {
                        const address=parseAddress(input.val());
                        draft=draft.filter(e=>key(e)!==key(entry));
                        if(address) draft.push({endpointId:entry.endpointId,instance:entry.instance,busId:entry.busId,address});
                        draft.sort((a,b)=>a.endpointId-b.endpointId || a.instance-b.instance || a.busId-b.busId);
                        input.attr('aria-invalid','false'); message.text(text('i2cDraft'));
                    } catch {input.attr('aria-invalid','true'); message.text(text('i2cInvalidAddress'));}
                    validateDraft();
                });
                $('<button type="button" class="i2c-reset-one modal__button">').text(text('i2cDefaultButton')).appendTo(controls).on('click',()=>{
                    if(window.confirm(text('i2cConfirmReset'))) input.val('DEFAULT').trigger('change');
                });
            } else {
                $('<span class="i2c-address-readonly">').text(entry.configured?hex(entry.configured):hex(entry.resolved)).appendTo(controls);
            }
            const defaults=entry.caps&16?text('i2cUnknown'):entry.defaults.map(hex).join(', ') || '—';
            $('<small class="i2c-field-note">').text(`${text('i2cDefaultAddress')}: ${defaults}`).appendTo(cell);
            $('<td data-field="actual" class="i2c-actual-address">').text(hex(entry.actual)).appendTo(row);
            const status=$('<td data-field="state">').appendTo(row);
            const manual=$('<small class="i2c-field-note i2c-manual-address">').appendTo(status);
            const updateManual=()=>manual.text(draft.some(e=>key(e)===key(entry))?text('i2cManualAddress'):'');
            updateManual();
            row.on('change','input',updateManual);
            if(!entry.actual) $('<small class="i2c-field-note">').text(text('i2cManualNotDetected')).appendTo(status);
            $('<span class="i2c-device-state">').text(text(`i2cState${entry.state??0}`)).appendTo(status);
            if(entry.reason) $('<small class="i2c-field-note">').text(text(`i2cReason${entry.reason}`) || REASONS[entry.reason]).appendTo(status);
        }
        disable();
    }
    async function read() {
        busy=true; disable();
        try {
            if(c.failed && !c.resetReadFailure?.()) throw new Error('SESSION_UNCERTAIN_RECONNECT_REQUIRED');
            await c.load(); await c.status();
            if(!active) return;
            draft=c.overrides.map(e=>({...e}));
            dirty=false; readRetries=0;
            message.empty(); render();
        } catch(e) {error(e);} finally {busy=false; if(active) disable();}
    }
    async function reboot() {
        const code=MSPCodes.MSP_SET_REBOOT;
        let result;
        try {
            result=await exchangeMsp(code,[],undefined,{singleAttempt:true});
        } catch(e) {
            GUI.log(e.message);
        }
        if(!active) return;
        if(result?.command===code && result.response && !result.unsupported && !result.error && result.data?.byteLength===0) {
            GUI.tab_switch_cleanup(()=>GUI.handleReconnect(!recovery));
            return;
        }
        const rejected=result===false || (result?.command===code && result.unsupported);
        if(!rejected) c.failClosed();
        const detail=text(rejected?'i2cRebootRejected':'i2cRebootUnknown');
        message.text(`${text('i2cSavedReboot')}. ${detail}${rejected?'':' '+text('i2cReconnectRequired')}`);
        GUI.log(detail);
    }
    refresh.on('click',read);
    reset.on('click',()=>{
        if(!c.writable() || !window.confirm(text('i2cConfirmReset'))) return;
        dirty=true; draft=[]; table.find('input').val('DEFAULT').attr('aria-invalid','false'); message.text(text('i2cDraft')); validateDraft();
    });
    save.on('click',async()=>{
        if(busy || table.find('[aria-invalid="true"]').length) return;
        if(!window.confirm(text(recovery?'i2cConfirmRecover':'i2cConfirmSave'))) return;
        busy=true; disable();
        try {
            // Status is fetched immediately before opening the write session. The FC repeats all guards.
            await c.status();
            if(c.state.flags&8) throw new Error('ARMED');
            if(!recovery) {busy=false; if(!c.writable()) throw new Error('READ_ONLY_OR_STATUS_UNKNOWN'); busy=true;}
            const persisted=recovery?await c.recover():await c.save(draft);
            if(!active) return;
            message.text(text('i2cSavedReboot'));
            if(persisted.flags&2 || recovery) await reboot();
            else await read();
        } catch(e) {error(e);} finally {busy=false;if(active) disable();}
    });
    read();
    timer=setInterval(async()=>{
        if(!active || busy) return;
        if(c.failed && c.writeAttempted===false && !dirty && readRetries<3) {
            readRetries++;
            await read();
            return;
        }
        if(c.failed || !c.available) return;
        busy=true;
        try {await c.status();} catch(e) {error(e);} finally {busy=false;if(active) disable();}
    },1500);
    return ()=>{active=false;clearInterval(timer);root.find('*').off();};
}
export function showI2cRecovery() {
    GUI.allowedTabs=[];
    $('.mode-connected').hide(); $('.mode-disconnected').hide();
    const view=$('<div class="content_wrapper"><div class="tab_title"></div><div class="gui_box grey"><div class="gui_box_titlebar"><div class="spacer_box_title"></div></div><div class="i2c-recovery"></div></div></div>');
    view.find('.tab_title').text(text('i2cTitle'));
    view.find('.spacer_box_title').text(text('i2cRecoveryTitle'));
    $('#content').empty().append(view);
    const cleanup=mountI2cDevices(view.find('.i2c-recovery'),true);
    GUI.active_tab={cleanup:callback=>{cleanup();if(callback) callback();}};
}
