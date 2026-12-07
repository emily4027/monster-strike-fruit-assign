'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { planMigration } = require('../owned-migrate.js');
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
        slot('猜不到', {}), slot('梨花', { gachaAccount: '羽入' })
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
    const result = plan([slot('羽入', {}), slot('梨花', {})], [draw(1, ''), draw(2, '', '梨花')], existing);
    assert.deepEqual(result.decisions.map(({ reason }) => reason), ['sharedAccount', 'sharedAccount']);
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
    assert.deepEqual(result.newUnits.map(({ unit }) => unit.from), [null, null, null]);
    assert.equal(result.pendingGacha.reduce((sum, row) => sum + row.count, 0), 3);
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

test('瀏覽器全域匯出可產生搬移計畫', () => {
    const browser = { MSOwned: owned, CharacterPools: pools, GachaNotes: notes, GachaOwnedSync: sync };
    vm.runInNewContext(fs.readFileSync(require.resolve('../owned-migrate.js'), 'utf8'), browser);
    const result = browser.MSOwnedMigrate.planMigration({
        slots: [slot('羽入', { characters: ['雷姆'] })], gachaRecords: [draw(1, '')], roster
    });
    assert.equal(result.newUnits[0].unit.cid, 'c001');
});

