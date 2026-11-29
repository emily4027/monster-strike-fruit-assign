// 新增存檔：清單沒寫成功就不能切換、不能回報成功 (取 script.js 標記之間的實際程式碼)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8').replace(/\r\n/g, '\n');
const block = source.match(/SLOT_CREATE_BEGIN\n([\s\S]*?)\/\/ SLOT_CREATE_END/);
assert.ok(block, 'script.js 找不到 createSlot 標記');

// persist / confirms：依序使用的結果；onPersist / onChange 可在等待期間改狀態
function setup({ persist = [], confirms = [], ensure = 'saved', change = true, onPersist, onChange } = {}) {
    const log = { persist: [], confirms: 0, discards: 0, changed: [] };
    const sandbox = {};
    vm.createContext(sandbox);
    vm.runInContext(`
        let authEpoch = 1, editRev = 5, currentSlot = 'default', slotList = ['default'], slotListBase = { ids: ['default'] };
        const box = {
            get slotList() { return slotList; }, set slotList(v) { slotList = v; },
            get baseIds() { return [...slotListBase.ids]; },
            set currentSlot(v) { currentSlot = v; },
            bumpEpoch() { authEpoch++; }, edit() { editRev++; }
        };
        ${block[1]}
        this.box = box; this.createSlot = createSlot;
    `, sandbox);
    const { box } = sandbox;
    Object.assign(sandbox, {
        ensureSaved: async () => ensure,
        discardUnsaved: () => { log.discards++; },
        renderSlotOptions: () => {},
        persistSlotList: async () => {
            log.persist.push([...box.slotList]);
            if (onPersist) onPersist(box);
            return persist.length ? persist.shift() : true;
        },
        customConfirm: async () => { log.confirms++; return confirms.shift(); },
        changeSlotCore: async (slot) => {
            log.changed.push(slot);
            if (change) box.currentSlot = slot;
            if (onChange) onChange(box);
            return change;
        }
    });
    return { run: () => sandbox.createSlot('slot_new'), box, log };
}

test('清單寫成功才切換', async () => {
    const { run, box, log } = setup();
    assert.equal(await run(), 'ok');
    assert.deepEqual(log.changed, ['slot_new']);
    assert.deepEqual([...box.slotList], ['default', 'slot_new']);
});

test('清單寫入失敗、放棄重試：不切換、清單拿掉', async () => {
    const { run, box, log } = setup({ persist: [false], confirms: [false], ensure: 'discard' });
    assert.equal(await run(), 'list-failed');
    assert.deepEqual(log.changed, []);
    assert.equal(log.discards, 0, '沒有新增就不能放棄未上傳的修改');
    assert.deepEqual([...box.slotList], ['default']);
    assert.deepEqual(log.persist.at(-1), ['default']);
    assert.ok(box.baseIds.includes('slot_new'), '回應遺失時，合併要把它當成這台刪掉的');
});

test('清單寫入失敗後重試成功：同一個 ID 只出現一次', async () => {
    const { run, box, log } = setup({ persist: [false, false, true], confirms: [true, true] });
    assert.equal(await run(), 'ok');
    assert.equal(log.confirms, 2);
    assert.deepEqual([...box.slotList], ['default', 'slot_new']);
});

test('寫清單期間登入狀態變了：不切換', async () => {
    const { run, log } = setup({ onPersist: (box) => box.bumpEpoch() });
    assert.equal(await run(), 'interrupted');
    assert.deepEqual(log.changed, []);
});

test('切換期間登入狀態變了：不回報成功 (呼叫端不可寫入資料)', async () => {
    const { run } = setup({ onChange: (box) => box.bumpEpoch() });
    assert.equal(await run(), 'interrupted');
});

test('切換時使用者取消：拿掉新存檔，不回報成功', async () => {
    const { run, box } = setup({ change: false });
    assert.equal(await run(), 'cancelled');
    assert.deepEqual([...box.slotList], ['default']);
});

test('儲存確認時取消：什麼都不新增', async () => {
    const { run, log } = setup({ ensure: 'cancelled' });
    assert.equal(await run(), 'cancelled');
    assert.deepEqual(log.persist, []);
});

test('放棄未上傳的修改：清單寫好才放棄；期間又有新修改就不放棄', async () => {
    const a = setup({ ensure: 'discard' });
    assert.equal(await a.run(), 'ok');
    assert.equal(a.log.discards, 1);
    const b = setup({ ensure: 'discard', onPersist: (box) => box.edit() });
    await b.run();
    assert.equal(b.log.discards, 0);
});

test('同時有另一次清單合併換掉 slotList：補回新存檔', async () => {
    const { run, box } = setup({ onPersist: (b) => { b.slotList = ['default', 'slot_other']; } });
    assert.equal(await run(), 'ok');
    assert.deepEqual([...box.slotList], ['default', 'slot_other', 'slot_new']);
});
