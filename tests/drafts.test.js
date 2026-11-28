const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, DATA_FIELDS } = require('../storage.js');
const {
    stampOf, versionOf, isSameVersion, stableStringify, sameContent, isKnownVersion,
    decideDraft, pickNewest, appendAttempt, createDraftStore, MAX_ATTEMPTS
} = require('../drafts.js');

function fakeStorage(entries = {}) {
    const data = new Map(Object.entries(entries));
    return {
        get length() { return data.size; },
        key(index) { return [...data.keys()][index] ?? null; },
        getItem(key) { return data.get(key) ?? null; },
        setItem(key, value) { data.set(key, String(value)); },
        removeItem(key) { data.delete(key); }
    };
}

// 模擬 Firestore 的 Timestamp
const timestamp = (ms) => ({ toMillis: () => ms });
const cloudDoc = (data, version, ms) => ({ ...data, version, lastUpdated: timestamp(ms) });
const baseOf = (version, ms) => ({ exists: true, version, stamp: ms });

const mine = { characters: ['甲', '乙'], fruitAssignments: { 甲: ['將消'] }, recordName: '我的存檔' };
const makeDraft = (extra = {}) => ({
    v: 1, uid: 'u1', slot: 'default', pageId: 'p1', rev: 3, base: baseOf(5, 1000), attempts: [],
    savedAt: 100, data: mine, ...extra
});
const writeArgs = (extra = {}) => ({ uid: 'u1', slot: 'default', pageId: 'p1', rev: 1, base: { exists: false }, attempts: [], data: mine, ...extra });

test('stampOf 認得 Timestamp、Date、ISO 字串、毫秒數與 seconds 物件，其餘回傳 null', () => {
    assert.equal(stampOf(timestamp(1234)), 1234);
    assert.equal(stampOf(new Date(2000)), 2000);
    assert.equal(stampOf(new Date(3000).toISOString()), 3000);
    assert.equal(stampOf(4000), 4000);
    assert.equal(stampOf({ seconds: 5, nanoseconds: 6000000 }), 5006);
    assert.equal(stampOf(null), null);
    assert.equal(stampOf(undefined), null);
    assert.equal(stampOf('不是日期'), null);
});

test('versionOf／isSameVersion：不同型別的時間戳記只要毫秒相同就算同一版', () => {
    const a = versionOf({ version: 2, lastUpdated: timestamp(9000) });
    const b = versionOf({ version: 2, lastUpdated: new Date(9000).toISOString() });
    assert.deepEqual(a, { exists: true, version: 2, stamp: 9000 });
    assert.equal(isSameVersion(a, b), true);
    assert.equal(isSameVersion(a, versionOf({ version: 3, lastUpdated: timestamp(9000) })), false);
    assert.equal(isSameVersion(a, versionOf({ version: 2, lastUpdated: timestamp(9001) })), false);
    assert.deepEqual(versionOf(null), { exists: false });
    assert.equal(isSameVersion(versionOf(null), versionOf(null)), true);
    assert.equal(isSameVersion(versionOf(null), a), false);
    assert.deepEqual(versionOf({ characters: [] }), { exists: true, version: null, stamp: null });
});

test('stableStringify 與鍵順序無關，陣列順序有關', () => {
    assert.equal(stableStringify({ a: 1, b: { c: [1, 2], d: 'x' } }), stableStringify({ b: { d: 'x', c: [1, 2] }, a: 1 }));
    assert.notEqual(stableStringify([1, 2]), stableStringify([2, 1]));
    assert.equal(stableStringify({ a: undefined, b: 1 }), stableStringify({ b: 1 }));
    assert.notEqual(stableStringify({ a: '1' }), stableStringify({ a: 1 }));
});

test('sameContent 只比資料欄位：忽略版本與時間，鍵順序無關，可套用正規化', () => {
    const a = { ...mine, version: 1, lastUpdated: timestamp(1) };
    const b = { recordName: '我的存檔', fruitAssignments: { 甲: ['將消'] }, characters: ['甲', '乙'], version: 9, other: 'x' };
    assert.equal(sameContent(a, b, DATA_FIELDS), true);
    assert.equal(sameContent(a, { ...b, characters: ['甲'] }, DATA_FIELDS), false);
    // 缺少的欄位與預設值視為相同 (applyData 會補預設值)
    const fill = (d) => ({ ...d, gachaAccount: d.gachaAccount || '' });
    assert.equal(sameContent({ characters: [] }, { characters: [], gachaAccount: '' }, DATA_FIELDS), false);
    assert.equal(sameContent({ characters: [] }, { characters: [], gachaAccount: '' }, DATA_FIELDS, fill), true);
    assert.equal(sameContent(null, null, DATA_FIELDS), false);
});

test('isKnownVersion：等於 base 或任一送出過的版本才算已知', () => {
    const cloud = versionOf(cloudDoc({}, 7, 7000));
    assert.equal(isKnownVersion(cloud, baseOf(7, 7000), []), true);
    assert.equal(isKnownVersion(cloud, baseOf(6, 6000), []), false);
    assert.equal(isKnownVersion(cloud, baseOf(6, 6000), [{ version: 7, stamp: 7000 }]), true);
    assert.equal(isKnownVersion(cloud, baseOf(6, 6000), [{ version: 7, stamp: 7001 }, { version: 8, stamp: 7000 }]), false);
    assert.equal(isKnownVersion({ exists: false }, { exists: false }, []), true);
    assert.equal(isKnownVersion({ exists: false }, baseOf(1, 1), [{ version: 1, stamp: 1 }]), false);
    assert.equal(isKnownVersion(cloud, null, undefined), false);
});

test('decideDraft：內容相同 → same（即使版本不同、鍵順序不同）', () => {
    const cloud = cloudDoc({ recordName: '我的存檔', characters: ['甲', '乙'], fruitAssignments: { 甲: ['將消'] } }, 99, 99000);
    assert.equal(decideDraft(makeDraft(), cloud), 'same');
});

test('decideDraft：雲端還是 base 的版本 → apply（Timestamp、ISO 字串、Date 都可）', () => {
    assert.equal(decideDraft(makeDraft(), cloudDoc({ characters: ['舊'] }, 5, 1000)), 'apply');
    const iso = { characters: ['舊'], version: 5, lastUpdated: new Date(1000).toISOString() };
    assert.equal(decideDraft(makeDraft(), iso), 'apply');
    const date = { characters: ['舊'], version: 5, lastUpdated: new Date(1000) };
    assert.equal(decideDraft(makeDraft(), date), 'apply');
});

test('decideDraft：雲端是這份修改自己送出過的版本 → apply；其他版本 → conflict', () => {
    const draft = makeDraft({ attempts: [{ version: 6, stamp: 2000 }, { version: 7, stamp: 3000 }] });
    assert.equal(decideDraft(draft, cloudDoc({ characters: ['舊'] }, 7, 3000)), 'apply');
    assert.equal(decideDraft(draft, cloudDoc({ characters: ['舊'] }, 8, 4000)), 'conflict');
    assert.equal(decideDraft(makeDraft(), cloudDoc({ characters: ['別人改的'] }, 6, 2000)), 'conflict');
});

test('decideDraft：雲端文件不存在的各種情況', () => {
    assert.equal(decideDraft(makeDraft({ base: { exists: false } }), null), 'apply');
    assert.equal(decideDraft(makeDraft(), null), 'conflict');   // 原本有、現在沒有：被別處刪除或初始化
    assert.equal(decideDraft(makeDraft({ base: { exists: false } }), cloudDoc({ characters: ['別人建的'] }, 1, 1)), 'conflict');
    assert.equal(decideDraft(makeDraft({ base: undefined }), cloudDoc({ characters: ['舊'] }, 5, 1000)), 'conflict');
});

test('pickNewest：取儲存時間最新的一份，其餘留在 rest；空清單回傳 null', () => {
    const a = makeDraft({ pageId: 'a', savedAt: 10, rev: 1 });
    const b = makeDraft({ pageId: 'b', savedAt: 30, rev: 1 });
    const c = makeDraft({ pageId: 'c', savedAt: 20, rev: 1 });
    const { chosen, rest } = pickNewest([a, b, c]);
    assert.equal(chosen, b);
    assert.deepEqual(rest.map((d) => d.pageId).sort(), ['a', 'c']);
    // 時間相同時比 rev
    const d = makeDraft({ pageId: 'd', savedAt: 30, rev: 5 });
    assert.equal(pickNewest([b, d]).chosen, d);
    assert.deepEqual(pickNewest([]), { chosen: null, rest: [] });
});

test('appendAttempt：只留最後 MAX_ATTEMPTS 筆、不重複', () => {
    let attempts = [];
    for (let i = 1; i <= MAX_ATTEMPTS + 3; i++) attempts = appendAttempt(attempts, { version: i, stamp: i * 10 });
    assert.equal(attempts.length, MAX_ATTEMPTS);
    assert.equal(attempts[0].version, 4);
    assert.equal(attempts.at(-1).version, MAX_ATTEMPTS + 3);
    assert.equal(appendAttempt(attempts, { version: 13, stamp: 130 }).length, MAX_ATTEMPTS);
});

test('草稿存取：寫入後可依 uid 列出，欄位以值為準', () => {
    const storage = fakeStorage();
    const drafts = createDraftStore(createStore(() => storage, assert.fail), () => 555);
    assert.equal(drafts.write(writeArgs({ slot: 'slot_1_ab', rev: 2, base: baseOf(1, 10) })), true);
    const [item] = drafts.list('u1');
    assert.equal(item.uid, 'u1');
    assert.equal(item.slot, 'slot_1_ab');
    assert.equal(item.pageId, 'p1');
    assert.equal(item.savedAt, 555);
    assert.deepEqual(item.data, mine);
    assert.notEqual(storage.getItem(`ms.fruit.${item.key}`), null);
    assert.equal(item.key, 'cloud_draft_p1_u1_slot_1_ab');
});

test('不同 uid 的草稿互相隔離；key 長得像也以值裡的 uid 為準', () => {
    const storage = fakeStorage();
    const drafts = createDraftStore(createStore(() => storage, assert.fail));
    drafts.write(writeArgs());
    drafts.write(writeArgs({ uid: 'u2', data: { characters: ['乙帳號'] } }));
    assert.equal(drafts.list('u1').length, 1);
    assert.deepEqual(drafts.list('u1')[0].data, mine);
    assert.deepEqual(drafts.list('u2')[0].data, { characters: ['乙帳號'] });
    assert.deepEqual(drafts.list('u3'), []);
    // 手動把 u2 的內容放到看起來是 u1 的 key：仍然只屬於 u2
    storage.setItem('ms.fruit.cloud_draft_px_u1_other', storage.getItem(`ms.fruit.${drafts.list('u2')[0].key}`));
    assert.equal(drafts.list('u1').length, 1);
    assert.equal(drafts.list('u2').length, 2);
});

test('壞資料：壞 JSON、欄位不對都略過，不丟例外也不刪除', () => {
    const good = JSON.stringify(makeDraft());
    const storage = fakeStorage({
        'ms.fruit.cloud_draft_p1_u1_a': '{壞掉的 json',
        'ms.fruit.cloud_draft_p1_u1_b': JSON.stringify({ v: 1, uid: 'u1' }),
        'ms.fruit.cloud_draft_p1_u1_c': JSON.stringify({ ...makeDraft(), v: 2 }),
        'ms.fruit.cloud_draft_p1_u1_d': JSON.stringify({ ...makeDraft(), data: 'x' }),
        'ms.fruit.cloud_draft_p1_u1_e': 'null',
        'ms.fruit.cloud_draft_p1_u1_f': good,
        'ms.fruit.other': '{}'
    });
    const drafts = createDraftStore(createStore(() => storage, assert.fail));
    let list;
    assert.doesNotThrow(() => { list = drafts.list('u1'); });
    assert.equal(list.length, 1);
    assert.equal(list[0].key, 'cloud_draft_p1_u1_f');
    assert.doesNotThrow(() => drafts.removeSlot('u1', 'default'));
    for (const suffix of ['a', 'b', 'c', 'd', 'e']) assert.notEqual(storage.getItem(`ms.fruit.cloud_draft_p1_u1_${suffix}`), null, suffix);
    assert.equal(storage.getItem('ms.fruit.cloud_draft_p1_u1_f'), null);   // 只有格式正確且屬於該存檔的草稿會被刪
});

test('寫入失敗回傳 false 且不丟例外，並呼叫傳入的 onWriteFailure 而不是別的訊息', (t) => {
    const storage = fakeStorage();
    const onFail = t.mock.fn();
    const drafts = createDraftStore(createStore(() => storage, onFail));
    t.mock.method(storage, 'setItem', () => { throw new Error('空間已滿'); });
    let ok;
    assert.doesNotThrow(() => { ok = drafts.write(writeArgs()); });
    assert.equal(ok, false);
    assert.equal(onFail.mock.callCount(), 1);
    assert.equal(onFail.mock.calls[0].arguments[0], 'cloud_draft_p1_u1_default');
});

test('草稿資料無法序列化時也只回傳 false', () => {
    const drafts = createDraftStore(createStore(() => fakeStorage(), () => {}));
    const circular = {};
    circular.self = circular;
    let ok;
    assert.doesNotThrow(() => { ok = drafts.write(writeArgs({ data: circular })); });
    assert.equal(ok, false);
});

test('localStorage 完全不能用：列出得到空陣列，寫入回傳 false，刪除不丟例外', () => {
    const getStorage = () => { throw new Error('不可用'); };
    const drafts = createDraftStore(createStore(getStorage, () => {}));
    assert.deepEqual(drafts.list('u1'), []);
    assert.equal(drafts.write(writeArgs()), false);
    assert.doesNotThrow(() => drafts.remove('cloud_draft_p1_u1_default'));
    assert.doesNotThrow(() => drafts.removeSlot('u1', 'default'));
});

test('write 時 attempts 最多留最後 10 筆；不改動傳入的物件', () => {
    const drafts = createDraftStore(createStore((() => { const s = fakeStorage(); return () => s; })(), assert.fail));
    const attempts = Array.from({ length: 15 }, (_, i) => ({ version: i, stamp: i }));
    const input = writeArgs({ attempts });
    drafts.write(input);
    assert.equal(drafts.list('u1')[0].attempts.length, MAX_ATTEMPTS);
    assert.equal(drafts.list('u1')[0].attempts[0].version, 5);
    assert.equal(input.attempts.length, 15);
});

test('removeSlot：只刪該 uid＋存檔的草稿（可限定 pageId），不影響其他存檔與帳號', () => {
    const drafts = createDraftStore(createStore((() => { const s = fakeStorage(); return () => s; })(), assert.fail));
    drafts.write(writeArgs());
    drafts.write(writeArgs({ pageId: 'p2' }));
    drafts.write(writeArgs({ slot: 'slot2' }));
    drafts.write(writeArgs({ uid: 'u2' }));
    assert.equal(drafts.removeSlot('u1', 'default', ['p1']), 1);
    assert.equal(drafts.list('u1').filter((d) => d.slot === 'default').length, 1);
    assert.equal(drafts.removeSlot('u1', 'default'), 1);
    assert.equal(drafts.list('u1').length, 1);
    assert.equal(drafts.list('u2').length, 1);
    drafts.remove(drafts.list('u1')[0].key);
    assert.equal(drafts.list('u1').length, 0);
});
