// Loading never invokes a flash transport. All sources share this transaction gate.
export function createFirmwareFileLoader({blocked, parse, onStart, onLoaded, onError, onCancel}) {
    let active = true, generation = 0, busy = false;
    const current = id => active && id === generation;
    return {
        get busy() { return busy; },
        get generation() { return generation; },
        isCurrent: current,
        invalidate() { generation++; busy = false; },
        dispose() { active = false; generation++; busy = false; },
        async load(select, options = {}) {
            if (!active || blocked()) return false;
            const id = ++generation;
            busy = true;
            onStart(options);
            try {
                const source = await select();
                if (!current(id)) return false;
                if (!source) { busy = false; onCancel?.(options); return false; }
                if (!/\.hex$/i.test(source.name)) throw new Error('extension');
                let text = await source.read();
                if (!current(id)) return false;
                if (typeof text !== 'string') throw new Error('read');
                text = text.replace(/^\uFEFF/, '');
                const parsed = await parse(text);
                if (!current(id)) return false;
                if (blocked()) { busy = false; return false; }
                if (!parsed || parsed.end_of_file !== true || !Number.isFinite(parsed.bytes_total) || parsed.bytes_total <= 0) throw new Error('hex');
                busy = false;
                onLoaded({text, parsed, name: source.name, options, isCurrent: () => current(id)});
                return true;
            } catch (error) {
                if (!current(id)) return false;
                busy = false;
                if (!blocked()) onError(error, options);
                return false;
            }
        },
    };
}

export function droppedFirmwareSource(transfer) {
    const files = Array.from(transfer?.files || []);
    if (files.length !== 1) throw new Error('count');
    const entries = Array.from(transfer?.items || []).filter(item => item.kind === 'file');
    if (entries.length > 1 || entries.some(item => item.webkitGetAsEntry?.()?.isDirectory)) throw new Error('count');
    const file = files[0];
    if (!/\.hex$/i.test(file.name)) throw new Error('extension');
    return {name: file.name, read: () => file.text()};
}

export function bindFirmwareDrop(root, {blocked, onDrop, onHover}) {
    const doc = root.ownerDocument, win = doc.defaultView;
    let depth = 0;
    const files = event => Array.from(event.dataTransfer?.types || []).includes('Files');
    const inside = event => root.contains(event.target);
    const hide = () => { depth = 0; root.classList.remove('firmware-drag-over'); };
    function hover(event) {
        if (!files(event)) return;
        event.preventDefault();
        if (!inside(event)) { hide(); return; }
        if (event.type === 'dragenter') depth++;
        if (event.dataTransfer) event.dataTransfer.dropEffect = blocked() ? 'none' : 'copy';
        onHover?.(blocked());
        root.classList.add('firmware-drag-over');
    }
    function leave(event) {
        if (!files(event)) return;
        if (event.relatedTarget && root.contains(event.relatedTarget)) return;
        depth = Math.max(0, depth - 1);
        if (!depth || event.target === root) hide();
    }
    function drop(event) {
        if (!files(event)) return;
        event.preventDefault();
        hide();
        if (inside(event) && !blocked()) onDrop(event.dataTransfer);
    }
    function escape(event) { if (event.key === 'Escape') hide(); }
    const listeners = [[doc,'dragenter',hover],[doc,'dragover',hover],[doc,'dragleave',leave],
        [doc,'drop',drop],[doc,'dragend',hide],[doc,'keydown',escape],[win,'blur',hide]];
    listeners.forEach(([target,type,fn]) => target.addEventListener(type,fn));
    return () => { hide(); listeners.forEach(([target,type,fn]) => target.removeEventListener(type,fn)); };
}
