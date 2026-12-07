const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const O = require('../../monster-strike-toolbox/shared/owned.js');
const GachaNotes = require('../../monster-strike-gacha/notes.js');
const { pendingRecords } = require('../../monster-strike-gacha/owned-sync.js');
const { sameContent } = require('../drafts.js');
const CharacterPools = require('../../monster-strike-gacha-data/pools.js');

const script = fs.readFileSync(require.resolve('../script.js'), 'utf8');
const block = (name, next) => {
    const declaration = script.indexOf('function ' + name + '(');
    assert.ok(declaration >= 0);
    const start = script.lastIndexOf('\n', declaration) + 1;
    const end = script.indexOf(next, start);
    assert.ok(start >= 0 && end > start);
    return script.slice(start, end);
};

function fixture({ cloud = false, failKey, displayName } = {}) {
    const accountId = 'a_main';
    const from = { rid: '42', name: '舊名', k: 1 };
    const records = [{ id: 42, notes: '舊名*2、新名', event: '活動' }, { id: 43, notes: '舊名' }];
    let base = O.addAccount(O.emptyRoster(), { id: accountId, name: '主帳', now: 1 });
    base = O.addGachaUnits(base, accountId, [
        { id: 'u_first', name: from.name, cid: null, from },
        { id: 'u_second', name: from.name, cid: null, from: { ...from, k: 2 } },
        { id: 'u_target', name: '新名', cid: null, from: { ...from, name: '新名', k: 8 } }
    ], 2);
    if (displayName) base = O.renameUnit(base, accountId, 'u_first', { name: displayName, cid: null, now: 3 });
    const unit = base.units[accountId][0];
    const docs = new Map([
        ['accounts', { accounts: base.accounts, version: 2 }],
        [accountId, { units: base.units[accountId], version: 3 }],
        ['gachaRecords', { records, version: 4, extra: '保留' }]
    ]);
    const values = new Map([['gachaRecords', JSON.stringify(records)], [O.LOCAL_KEY, JSON.stringify(base)]]);
    const localStorage = {
        getItem: (key) => values.get(key) ?? null,
        setItem(key, value) {
            if (key === failKey) throw new Error('儲存空間不足');
            values.set(key, value);
        }
    };
    const localOwnedStore = O.createLocalStore({ storage: localStorage });
    const context = { uid: cloud ? '使用者' : null, key: '["測試","使用者"]' };
    const sandbox = vm.createContext({
        O, localStorage, localOwnedStore, ownedStorage: localStorage, GACHA_LOCAL_KEY: 'gachaRecords', navigator: {},
        gachaCloudRef: () => 'gachaRecords', getOwnedDocRef: (_uid, name) => name,
        db: {}, checkOwnedContext() {}, sameContent, nextVersion: (snap) => snap.data().version + 1,
        window: { GachaNotes, CharacterPools, firebaseModules: {
            async runTransaction(_db, work) {
                // 第一次試算後模擬另一分頁寫入，再從新版重新讀取。
                for (const retry of [true, false]) {
                    const writes = new Map();
                    const result = await work({
                        async get(key) {
                            assert.equal(writes.size, 0);
                            return { exists: () => docs.has(key), data: () => docs.get(key) };
                        },
                        set(key, value, options) {
                            if (key === failKey) throw new Error('交易寫入失敗');
                            writes.set(key, options?.merge ? { ...docs.get(key), ...value } : value);
                        }
                    });
                    if (retry) {
                        const latest = docs.get('gachaRecords');
                        docs.set('gachaRecords', { ...latest, records: [...latest.records, { id: 44, notes: '其他修改' }], version: 5 });
                    } else {
                        for (const [key, value] of writes) docs.set(key, value);
                        return result;
                    }
                }
            }
        } }
    });
    vm.runInContext(block('cloudOwnedStore', '    function openOwnedStore')
        + block('renameDrawRecord', '    async function renameOwnedCharacter')
        + block('renameOwnedCharacter', '    async function openOwnedJoin')
        + 'this.rename = { renameDrawRecord, ownedStoreWithDrawRename, editOwnedUnit, renameOwnedCharacter };', sandbox);
    const { renameDrawRecord, ownedStoreWithDrawRename, editOwnedUnit } = sandbox.rename;
    const renameName = (name) => name;
    const run = ({ syncDraw = true, source = from } = {}) =>
        (syncDraw ? ownedStoreWithDrawRename(context, (rows) => renameDrawRecord(rows, source, '新名', renameName)) : localOwnedStore)
            .update((data) => editOwnedUnit(data, accountId, unit,
                { name: '新名', cid: 'c0030', tags: ['註記'], syncDraw, renameName, now: 9 }));
    async function runPage(name, choice) {
        const prompts = [];
        const inputs = [name, '變更註記'];
        Object.assign(sandbox, {
            ownedUnits: new Map([[unit.id, unit]]), editDisabled: () => false, editContext: () => context,
            stillEditing: () => true, characterLabel: () => unit.name, lookupOwnedCid: () => 'c0030',
            loadCharacterRenames: async () => CharacterPools.readNameFixes({ renames: [{ from: '舊別名', to: '舊名' }] }),
            customInput: async () => inputs.shift(),
            customChoice: async (_message, _title, choices) => {
                prompts.push(...choices.map(({ label }) => label));
                return choice;
            },
            updateOwned: (edit, _afterSave, rewriteDraw) => (rewriteDraw
                ? ownedStoreWithDrawRename(context, rewriteDraw) : localOwnedStore)
                .update((data) => edit(data, accountId, 9))
        });
        await sandbox.rename.renameOwnedCharacter(unit.id);
        return prompts;
    }
    return { run, runPage, base, accountId, records, docs, values, localOwnedStore };
}

test('本機同步只改一隻，接續目標序號且抽卡清單沒有待加入角色', async () => {
    const f = fixture();
    const data = await f.run();
    const rows = JSON.parse(f.values.get('gachaRecords'));
    assert.deepEqual(rows, [{ ...f.records[0], notes: '舊名、新名*2' }, f.records[1]]);
    assert.deepEqual(data.units[f.accountId][0], {
        ...f.base.units[f.accountId][0], name: '新名', cid: 'c0030', tags: ['註記'],
        from: { rid: '42', name: '新名', k: 9 }, updatedAt: 9
    });
    assert.equal(data.units[f.accountId].length, 3);
    assert.deepEqual(pendingRecords([rows[0]], data), []);
});

test('略過同步時保留抽卡紀錄與持有角色的抽卡來源', async () => {
    const f = fixture();
    const data = await f.run({ syncDraw: false });
    assert.equal(data.units[f.accountId][0].name, '新名');
    assert.deepEqual(data.units[f.accountId][0].from, f.base.units[f.accountId][0].from);
    assert.deepEqual(JSON.parse(f.values.get('gachaRecords')), f.records);
});

test('改名提供同步、只改持有與取消三個選項，關閉視窗也取消', async () => {
    for (const choice of ['sync', 'owned', 'cancel', null]) {
        const f = fixture();
        assert.deepEqual(await f.runPage('新名', choice), [
            '同步修改抽卡紀錄（建議）',
            '只改持有角色（抽卡紀錄不變，之後兩邊名稱可能對不上）',
            '取消，不改名'
        ]);
        const result = f.localOwnedStore.read();
        const rows = JSON.parse(f.values.get('gachaRecords'));
        if (choice === 'cancel' || choice === null) {
            assert.deepEqual(result, f.base);
            assert.deepEqual(rows, f.records);
            continue;
        }
        assert.equal(result.units[f.accountId][0].name, '新名');
        assert.equal(result.units[f.accountId][0].from.k, choice === 'sync' ? 9 : 1);
        assert.equal(rows[0].notes, choice === 'sync' ? '舊名、新名*2' : f.records[0].notes);
    }
});

test('新名稱與原抽卡來源相同或修正後相同時，只更新名稱與名冊編號', async () => {
    for (const name of ['舊名', '舊別名']) {
        const f = fixture({ displayName: '原顯示名' });
        assert.deepEqual(await f.runPage(name, 'sync'), []);
        assert.deepEqual(f.localOwnedStore.read().units[f.accountId][0], {
            ...f.base.units[f.accountId][0], name, cid: 'c0030', updatedAt: 9
        });
        assert.deepEqual(JSON.parse(f.values.get('gachaRecords')), f.records);
    }
});

test('本機找不到紀錄或任一份寫入失敗，兩份資料皆保留原樣', async () => {
    const missing = fixture();
    await assert.rejects(missing.run({ source: { rid: '不存在', name: '舊名' } }), /找不到這隻/);
    assert.deepEqual(missing.localOwnedStore.read(), missing.base);
    for (const failKey of [O.LOCAL_KEY, 'gachaRecords']) {
        const f = fixture({ failKey });
        await assert.rejects(f.run(), /儲存空間不足/);
        assert.deepEqual(f.localOwnedStore.read(), f.base);
        assert.deepEqual(JSON.parse(f.values.get('gachaRecords')), f.records);
    }
});

test('雲端交易重跑會保留其他分頁的紀錄，使用最新版本再提交兩份資料', async () => {
    const f = fixture({ cloud: true });
    const data = await f.run();
    const saved = f.docs.get('gachaRecords');
    assert.equal(saved.records[0].notes, '舊名、新名*2');
    assert.deepEqual(saved.records[2], { id: 44, notes: '其他修改' });
    assert.equal(saved.version, 6);
    assert.equal(saved.extra, '保留');
    assert.equal(f.docs.get(f.accountId).version, 4);
    assert.equal(f.docs.get(f.accountId).units[0].from.k, 9);
    assert.deepEqual(pendingRecords([saved.records[0]], data), []);
});

test('雲端抽卡紀錄寫入失敗時，不提交已準備好的持有清單', async () => {
    const f = fixture({ cloud: true, failKey: 'gachaRecords' });
    await assert.rejects(f.run(), /交易寫入失敗/);
    assert.deepEqual(f.docs.get(f.accountId).units, f.base.units[f.accountId]);
    assert.deepEqual(f.docs.get('gachaRecords').records, f.records);
});
