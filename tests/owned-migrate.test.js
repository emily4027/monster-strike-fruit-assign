'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { planMigration, applyMigration } = require('../owned-migrate.js');
const owned = require('../../monster-strike-toolbox/shared/owned.js');
const pools = require('../../monster-strike-gacha-data/pools.js');
const notes = require('../../monster-strike-gacha/notes.js');
const sync = require('../../monster-strike-gacha/owned-sync.js');

const roster = {
    characters: [{ id: 'c001', name: '雷姆' }, { id: 'c002', name: '御坂美琴' }],
    nameFixes: { renames: [{ from: '砲姐', to: '御坂美琴' }] }
};
const draw = (id, notes, account = '羽入', tag = 'free') => ({ id, notes, account, tag });
const slot = (name, data) => ({ name, data });
const entry = (rid, name, ...linked) => ({ rid: String(rid), name, linked });
const link = (n, t = 'main') => ({ t, n });
const plan = (slots, gachaRecords, existingRoster = owned.emptyRoster()) =>
    planMigration({ slots, gachaRecords, existingRoster, roster });

test('拆解重複後綴和括號註記，主列表與暫存箱保留原字串及位置', () => {
    const result = plan([slot('果實', { gachaAccount: '羽入',
        characters: ['雷姆-2(同族)', '雷姆'], storageCharacters: ['雷姆（熱友）', '雷姆'] })], [draw(1, '')]);
    const units = result.newUnits.map(({ unit }) => unit);
    assert.deepEqual(units.map(({ name, cid, tags }) => [name, cid, tags]), [
        ['雷姆', 'c001', ['同族']], ['雷姆', 'c001', []], ['雷姆', 'c001', ['熱友']], ['雷姆', 'c001', []]
    ]);
    assert.equal(new Set(units.map(({ mig }) => mig)).size, 4);
    assert.deepEqual(result.applyToSlot[0].characters, units.slice(0, 2).map(({ id }) => id));
    assert.deepEqual(result.applyToSlot[0].storageCharacters, units.slice(2).map(({ id }) => id));
    assert.deepEqual(result.slots[0].positions.map(({ list, position, original }) => [list, position, original]), [
        ['main', 0, '雷姆-2(同族)'], ['main', 1, '雷姆'], ['storage', 0, '雷姆（熱友）'], ['storage', 1, '雷姆']
    ]);
});

test('改名合併、k 和待加入數與抽卡 owned-sync 實際加入結果一致', async () => {
    const records = [draw(1, '20抽 砲姐*2、御坂美琴、?、N連'), draw(2, '雷姆*10', '羽入', 'orb')];
    const slots = [slot('羽入', { characters: ['雷姆(同族)', '御坂美琴-2'],
        gachaImports: [entry(1, '砲姐', link('雷姆(同族)'), link('御坂美琴-2'))] })];
    const result = plan(slots, records);
    let data = { accounts: result.newAccounts, units: {} };
    let id = 0;
    const ownedSync = sync.createOwnedSync({
        owned, chooseAccount: async () => assert.fail('應沿用帳號'), confirmTrash: async () => false,
        lookupCid: () => null, newId: () => 'u_sync_' + ++id, now: () => 1,
        renameName: (name) => pools.fixCharacterName(pools.readNameFixes(roster.nameFixes), name)
    });
    const store = { read: () => data, update: (edit) => { data = edit(data); return data; } };
    const accountId = result.newAccounts[0].id;
    await ownedSync.apply(store, { after: records, manual: true });
    const actual = data.units[accountId];
    assert.deepEqual(result.roster.units[accountId].map(({ from }) => from), actual.slice(0, 2).map(({ from }) => from));
    assert.equal(result.roster.units[accountId][0].name, '雷姆');
    assert.deepEqual(result.pendingGacha, [{ account: '羽入', rid: '1', name: '御坂美琴', count: 1 }]);
    data = result.roster;
    await ownedSync.apply(store, { after: records, manual: true });
    assert.deepEqual(data.units[accountId].map(({ from }) => from), actual.map(({ from }) => from));
    assert.deepEqual(sync.pendingRecords(records, data,
        (name) => pools.fixCharacterName(pools.readNameFixes(roster.nameFixes), name)), []);
});

test('以第一次計畫的持有清單重跑不新建，保留既有標籤和輸入', () => {
    const slots = [slot('羽入', { characters: ['雷姆(同族)', '名冊外', '名冊外'],
        gachaImports: [entry(1, '雷姆', link('雷姆(同族)'))] })];
    const records = [draw(1, '雷姆')];
    const before = structuredClone({ slots, records });
    const first = plan(slots, records);
    const second = plan(slots, records, first.roster);
    assert.deepEqual({ slots, records }, before);
    assert.deepEqual(second.newAccounts, []);
    assert.deepEqual(second.newUnits, []);
    assert.deepEqual(second.applyToSlot, first.applyToSlot);
    const [account] = first.newAccounts;
    const [unit] = first.roster.units[account.id];
    const existing = owned.setUnitTags(first.roster, account.id, unit.id, ['其他'], 1);
    const update = plan(slots, records, existing);
    assert.deepEqual(update.newUnits, []);
    assert.deepEqual(update.updatedUnits.map(({ unit }) => unit.tags), [['其他', '同族']]);
    assert.deepEqual(existing.units[account.id][0].tags, ['其他']);
});

test('多個存檔競爭同一帳號、候選名稱衝突和未知帳號均待決', () => {
    const result = plan([
        slot('羽入', { characters: ['雷姆'] }), slot('另一份', { gachaAccount: '羽入' }),
        slot('猜不到', { characters: ['雷姆'] }), slot('梨花', { gachaAccount: '羽入' })
    ], [draw(1, ''), draw(2, '', '梨花')]);
    assert.deepEqual(result.decisions.map(({ reason }) => reason),
        ['sharedAccount', 'sharedAccount', 'unknownAccount', 'ambiguousAccount']);
    assert.deepEqual(result.newAccounts, []);
    assert.deepEqual(result.newUnits, []);
    assert.deepEqual(result.applyToSlot[0].characters, [null]);
});

test('既有持有帳號的兩個抽卡別名仍只可綁一個存檔', () => {
    const existing = owned.addAccount(owned.emptyRoster(), { id: 'a_shared', name: '主帳號', now: 1 });
    existing.accounts[0].gachaNames = ['羽入', '梨花'];
    const result = plan([slot('羽入', { characters: ['雷姆'] }), slot('梨花', { storageCharacters: ['雷姆'] })],
        [draw(1, ''), draw(2, '', '梨花')], existing);
    assert.deepEqual(result.decisions.map(({ reason }) => reason), ['sharedAccount', 'sharedAccount']);
});

test('保留名稱括號，僅拆已知註記與重複編號', () => {
    const slots = [slot('羽入', { characters: ['天手讓葉(瑪秋)', '天手讓葉(瑪秋)-2', '天手讓葉(瑪秋)-3(戰型)',
        '雷姆（熱友）-2', '雷姆（雙削）'] })];
    const result = plan(slots, [draw(1, '')]);
    assert.deepEqual(result.slots[0].positions.map(({ name, tags }) => [name, tags]), [
        ['天手讓葉(瑪秋)', []], ['天手讓葉(瑪秋)', []], ['天手讓葉(瑪秋)', ['戰型']],
        ['雷姆', ['熱友']], ['雷姆', ['雙削']]
    ]);
});

test('空白存檔即使與抽卡帳號同名或指定略過，也不待決、不新建帳號及不轉換', () => {
    const slots = [slot('羽入', { characters: [], storageCharacters: [], gachaAccount: '' }),
        slot('存檔 2', {}), slot('主存檔', { gachaAccount: '羽入' })];
    const result = planMigration({ slots, gachaRecords: [draw(1, '')], roster,
        accountSelections: { 0: { gachaName: '羽入', create: true }, 1: null } });
    assert.deepEqual(result.decisions, []);
    assert.equal(result.newAccounts.length, 1);
    const applied = applyMigration({ plan: result, slots });
    assert.deepEqual(applied.report.slots.map(({ status }) => status), ['empty', 'empty', 'migrated']);
    assert.equal(applied.slots[0], slots[0]);
    assert.equal(applied.slots[1], slots[1]);
});

test('逐條列出找不到角色、來源超額、重複認領、cid 和垃圾桶', () => {
    const result = plan([slot('羽入', { characters: ['雷姆', '雷姆-2', '名冊外'], gachaImports: [
        { ...entry(1, '雷姆', link('雷姆'), link('雷姆-2')), trashed: 1 },
        entry(2, '雷姆', link('雷姆')),
        entry(3, '雷姆', link('不存在')),
        entry(99, '雷姆', link('名冊外'))
    ] })], [draw(1, '雷姆'), draw(2, '雷姆'), draw(3, '雷姆')]);
    assert.deepEqual(result.anomalies.map(({ type }) => type).sort(),
        ['missingCid', 'missingSource', 'missingTarget', 'multipleSources', 'multipleTargets', 'trashedImport']);
    // 連結有異常的角色不給 from，但完全同名者會自動配對到最早、未被連走的紀錄。
    assert.deepEqual(result.newUnits.map(({ unit }) => unit.from), [{ rid: '1', name: '雷姆', k: 1 }, { rid: '2', name: '雷姆', k: 1 }, null]);
    assert.equal(result.pendingGacha.reduce((sum, row) => sum + row.count, 0), 1);
});

test('保留跨帳號的既有來源，不重複建立也不產生跨帳號引用', () => {
    let existing = owned.addAccount(owned.emptyRoster(), { id: 'a_other', name: '另一帳號', now: 1 });
    existing = owned.addGachaUnits(existing, 'a_other',
        [{ id: 'u_other', name: '雷姆', cid: 'c001', from: { rid: '1', name: '雷姆', k: 1 } }], 1);
    const result = plan([slot('羽入', { characters: ['雷姆'],
        gachaImports: [entry(1, '雷姆', link('雷姆'))] })], [draw(1, '雷姆')], existing);
    assert.deepEqual(result.newUnits, []);
    assert.deepEqual(result.applyToSlot[0].characters, [null]);
    assert.equal(result.anomalies[0].type, 'existingUnitConflict');
});

test('拒絕格式無效的角色清單與重複的抽卡紀錄識別字', () => {
    assert.throws(() => plan([slot('羽入', { characters: '雷姆' })], [draw(1, '')]), /角色清單格式無效/);
    assert.throws(() => plan([], [draw(1, ''), draw('1', '')]), /抽卡紀錄識別字重複/);
});

test('瀏覽器全域匯出可產生搬移計畫及轉換存檔', () => {
    const browser = { MSOwned: owned, CharacterPools: pools, GachaNotes: notes, GachaOwnedSync: sync };
    vm.runInNewContext(fs.readFileSync(require.resolve('../owned-migrate.js'), 'utf8'), browser);
    const slots = [slot('羽入', { characters: ['雷姆'] })];
    const result = browser.MSOwnedMigrate.planMigration({
        slots, gachaRecords: [draw(1, '')], roster
    });
    assert.equal(result.newUnits[0].unit.cid, 'c001');
    assert.equal(browser.MSOwnedMigrate.applyMigration({ plan: result, slots }).slots[0].data.schema, 2);
});

test('轉換使用各清單的完整舊鍵與位置，保留舊欄位且不修改輸入', () => {
    const data = {
        characters: ['雷姆', '雷姆(同族)-2', '雷姆（戰型）'],
        storageCharacters: ['雷姆', '1'],
        fruitAssignments: { 雷姆: ['速必'], '雷姆(同族)-2': ['同族加擊', '', '熱友'], '雷姆（戰型）': ['戰型加擊'] },
        fruitObtained: { '雷姆(同族)-2': [true, null, false], 舊角色: [true] },
        storageAssignments: { 雷姆: ['熱友'], 1: ['速必'], 2: ['戰型加擊'] },
        gachaImports: [entry(1, '雷姆', link('雷姆'))],
        gachaAccount: '羽入',
        fruitCategories: { 其他: ['速必'] },
        bankAssignments: ['速必'],
        recordName: '主存檔'
    };
    const slots = [{ ...slot('羽入', data), id: 'slot_1' }];
    const migration = plan(slots, [draw(1, '雷姆')]);
    const before = structuredClone({ slots, migration });
    const result = applyMigration({ plan: migration, slots });
    assert.equal(result.roster, migration.roster);
    assert.equal(result.slots[0].id, 'slot_1');
    const [mapping] = migration.applyToSlot;
    const [first, second, third] = mapping.characters;
    const [stored, numeric] = mapping.storageCharacters;
    const { schema, ownedAccountId, units, storageUnits, unitFruits, unitObtained, storageUnitFruits, ...legacy } = result.slots[0].data;
    assert.equal(schema, 2);
    assert.equal(ownedAccountId, mapping.accountId);
    assert.deepEqual(units, [first, second, third]);
    assert.deepEqual(storageUnits, [stored, numeric]);
    assert.deepEqual(unitFruits, { [first]: ['速必'], [second]: ['同族加擊', '', '熱友'], [third]: ['戰型加擊'] });
    assert.deepEqual(unitObtained, { [second]: [true, null, false] });
    assert.deepEqual(storageUnitFruits, { [stored]: ['熱友'], [numeric]: ['速必'] });
    assert.deepEqual(legacy, before.slots[0].data);
    assert.deepEqual(result.report.slots[0].converted, { unitFruits: 3, unitObtained: 1, storageUnitFruits: 2 });
    assert.deepEqual(result.report.orphans, [
        { slotIndex: 0, slotName: '羽入', field: 'fruitObtained', key: '舊角色', value: [true] },
        { slotIndex: 0, slotName: '羽入', field: 'storageAssignments', key: '2', value: ['戰型加擊'] }
    ]);
    unitFruits[second][0] = '速必';
    units.pop();
    assert.deepEqual({ slots, migration }, before);
});

test('2.0 存檔可重跑，原樣回傳並跳過舊位置比對', () => {
    const slots = [slot('羽入', { characters: ['雷姆'] })];
    const migration = plan(slots, [draw(1, '')]);
    const first = applyMigration({ plan: migration, slots });
    const migrated = first.slots[0];
    const current = { ...migrated, data: { ...migrated.data, characters: ['舊欄位已不同'] } };
    const second = applyMigration({ plan: migration, slots: [current] });
    assert.equal(second.slots[0], current);
    assert.equal(second.report.slots[0].status, 'unchanged');
    assert.deepEqual(second.report.slots[0].converted, { unitFruits: 0, unitObtained: 0, storageUnitFruits: 0 });
    assert.deepEqual(second.report.orphans, []);
});

test('重複舊名的角色位置都有 ID，無法判定歸屬的果實鍵列為孤立', () => {
    const slots = [slot('羽入', { characters: ['雷姆', '雷姆'], fruitAssignments: { 雷姆: ['速必'] } })];
    const migration = plan(slots, [draw(1, '')]);
    const result = applyMigration({ plan: migration, slots });
    assert.equal(new Set(result.slots[0].data.units).size, 2);
    assert.deepEqual(result.slots[0].data.unitFruits, {});
    assert.deepEqual(result.report.orphans, [
        { slotIndex: 0, slotName: '羽入', field: 'fruitAssignments', key: '雷姆', value: ['速必'] }
    ]);
});

test('待決存檔保留舊版，拒絕已換過角色位置的計畫', () => {
    const slots = [slot('未知', { characters: ['雷姆'], fruitAssignments: { 雷姆: ['速必'] } }),
        slot('羽入', { characters: ['雷姆', '御坂美琴'] })];
    const migration = plan(slots, [draw(1, '')]);
    const result = applyMigration({ plan: migration, slots });
    assert.equal(result.slots[0], slots[0]);
    assert.equal(result.report.slots[0].status, 'pending');
    assert.deepEqual(result.report.orphans, [
        { slotIndex: 0, slotName: '未知', field: 'fruitAssignments', key: '雷姆', value: ['速必'] }
    ]);
    assert.equal(result.slots[1].data.schema, 2);
    assert.throws(() => applyMigration({ plan: migration, slots: [slots[0],
        slot('羽入', { characters: ['御坂美琴', '雷姆'] })] }), /搬移計畫與存檔不符/);
});

const count = (rows) => rows.reduce((sum, row) => sum + row.count, 0);
const bare = (characters, extra = {}) => [slot('羽入', { characters, ...extra })];

test('同名自動配對：完全同名才配，從最早紀錄開始，不猜相似名稱', () => {
    const records = [{ ...draw(2, '雷姆', '羽入'), date: '2024-02-01' }, { ...draw(1, '雷姆*2、御坂美琴', '羽入'), date: '2024-01-01' },
        { ...draw(3, '雷姆', '別人'), date: '2023-01-01' }];
    const result = plan(bare(['雷姆(同族)', '雷姆', '雷姆', '雷姆', '御坂美琴α', '砲姐']), records);
    const units = result.newUnits.map(({ unit }) => unit);
    assert.deepEqual(units.map(({ from }) => from && [from.rid, from.k]), [['1', 1], ['1', 2], ['2', 1], null, null, null]);
    assert.deepEqual(result.pairings.map(({ key, from, date, unitName, list, position, original }) => [typeof key, from.rid, date, unitName, list, position, original]), [
        ['string', '1', '2024-01-01', '雷姆', 'main', 0, '雷姆(同族)'], ['string', '1', '2024-01-01', '雷姆', 'main', 1, '雷姆'],
        ['string', '2', '2024-02-01', '雷姆', 'main', 2, '雷姆']]);
    assert.deepEqual(result.pairings.map(({ unitId }) => unitId), units.slice(0, 3).map(({ id }) => id));
    assert.deepEqual(result.pendingGacha.filter(({ account }) => account === '羽入'),
        [{ account: '羽入', rid: '1', name: '御坂美琴', count: 1 }]);
});

test('rejectedPairings 的項目維持無來源，其他配對不變、抽卡角色留在待加入', () => {
    const records = [{ ...draw(1, '雷姆*2'), date: '2024-01-01' }];
    const first = plan(bare(['雷姆', '雷姆']), records);
    const rejectedKey = first.pairings[0].key;
    const result = planMigration({ slots: bare(['雷姆', '雷姆']), gachaRecords: records,
        existingRoster: owned.emptyRoster(), roster, rejectedPairings: [rejectedKey] });
    assert.deepEqual(result.newUnits.map(({ unit }) => unit.from && unit.from.k), [null, 2]);
    assert.equal(result.pairings.find(({ key }) => key === rejectedKey).rejected, true);
    assert.deepEqual(result.pendingGacha, [{ account: '羽入', rid: '1', name: '雷姆', count: 1 }]);
});

test('已被連結或既有持有清單用掉的 from 不再配給別隻', () => {
    const records = [{ ...draw(1, '雷姆*2'), date: '2024-01-01' }];
    const linked = plan(bare(['雷姆(連結)', '雷姆'], { gachaImports: [entry(1, '雷姆', link('雷姆(連結)'))] }), records);
    assert.deepEqual(linked.newUnits.map(({ unit }) => unit.from.k), [1, 2]);
    assert.equal(count(linked.pendingGacha), 0);
    let existing = owned.addAccount(owned.emptyRoster(), { id: 'a_x', name: '主帳號', now: 1 });
    existing.accounts[0].gachaNames = ['羽入'];
    existing = owned.addGachaUnits(existing, 'a_x', [{ id: 'u_x', name: '雷姆', cid: 'c001', from: { rid: '1', name: '雷姆', k: 1 } }], 1);
    const result = plan(bare(['雷姆', '雷姆']), records, existing);
    assert.deepEqual(result.newUnits.map(({ unit }) => unit.from && unit.from.k), [2, null]);
    assert.equal(result.anomalies.filter(({ type }) => type === 'existingUnitConflict').length, 0);
});

test('配對結果當 existingRoster 重跑：新建 0、無新配對；配過的不會被「一次加入」重複建立', async () => {
    const records = [{ ...draw(1, '雷姆*2、御坂美琴'), date: '2024-01-01' }];
    const slots = bare(['雷姆', '雷姆', '雷姆']);
    const first = plan(slots, records);
    assert.equal(first.pairings.length, 2);
    const second = plan(slots, records, first.roster);
    assert.deepEqual(second.newUnits, []);
    assert.deepEqual(second.newAccounts, []);
    assert.deepEqual(second.pairings, []);
    assert.deepEqual(second.applyToSlot, first.applyToSlot);
    let data = first.roster;
    let id = 0;
    const ownedSync = sync.createOwnedSync({ owned, chooseAccount: async () => assert.fail('應沿用帳號'),
        confirmTrash: async () => false, lookupCid: () => null, newId: () => 'u_sync_' + ++id, now: () => 1,
        renameName: (name) => pools.fixCharacterName(pools.readNameFixes(roster.nameFixes), name) });
    await ownedSync.apply({ read: () => data, update: (edit) => { data = edit(data); return data; } }, { after: records, manual: true });
    const accountId = first.newAccounts[0].id;
    // 雷姆 2 隻都已配對，一次加入只補御坂美琴。
    assert.deepEqual(data.units[accountId].slice(3).map(({ name }) => name), ['御坂美琴']);
    assert.equal(data.units[accountId].filter(({ name }) => name === '雷姆').length, 3);
});
