import GUI from '../js/gui';
import i18n from '../js/localization';
import {mountI2cDevices} from '../js/i2cDevices.js';

const i2cAddressesTab = {};
let epoch = 0;
let cleanupEditor;
i2cAddressesTab.initialize = function(callback) {
    GUI.active_tab = this;
    const current = ++epoch;
    import('./i2c_addresses.html?raw').then(({default: html}) => {
        if(current !== epoch || GUI.active_tab !== i2cAddressesTab) return;
        GUI.load(html, () => {
            if(current !== epoch || GUI.active_tab !== i2cAddressesTab) return;
            i18n.localize();
            cleanupEditor = mountI2cDevices($('.tab-i2c-addresses .i2c-devices'));
            GUI.content_ready(callback);
        });
    });
};
i2cAddressesTab.cleanup = function(callback) {
    epoch++;
    cleanupEditor?.();
    cleanupEditor = null;
    callback?.();
};
export default i2cAddressesTab;
