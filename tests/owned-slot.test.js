const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const O = require('../../monster-strike-toolbox/shared/owned.js');
const { planMigration, applyMigration } = require('../owned-migrate.js');
const slotApi = require('../owned-slot.js');

const unit = (id, options = {}) => ({ id, name: '雷姆', tags: [], state: 'owned', from: null, ...options });
const account = (id, options = {}) => ({ id, state: 'owned', order: 0, ...options });
const from = { rid: '1', name: '雷姆', k: 1 };

test('名稱及註記來自 unit，同名序號只用於畫面', () => {
    const units = [unit('u_one', { tags: ['同族', '友情'] }), unit('u_two'), unit('u_other', { name: '拉姆' })];
    const before = structuredClone(units);
    assert.equal(slotApi.unitLabel(units[0]), '雷姆(同族、友情)');
    assert.deepEqual([...slotApi.numberUnits(units)], [['u_one', '-1'], ['u_two', '-2'], ['u_other', '']]);
    assert.deepEqual(units, before);
});

test('四區分組包含已加入的倉庫、未連接與垃圾桶', () => {
    const data = { ...slotApi.empty('a_one'), units: ['u_main'], storageUnits: ['u_stored', 'u_trashed'] };
    const units = [unit('u_main'), unit('u_stored', { from }), unit('u_available', { from }),
        unit('u_manual'), unit('u_trashed', { from, state: 'trashed' })];
    const groups = slotApi.groupUnits(data, units);
    assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, rows.map(({ id }) => id)])), {
        available: ['u_available'], added: ['u_main', 'u_stored'], unlinked: ['u_manual'], trashed: ['u_trashed']
    });
});

test('批次加入只收帳號內可用角色，移除只影響該存檔的現用欄位', () => {
    const data = { ...slotApi.empty('a_one'), units: ['u_main'], characters: ['舊角色'],
        fruitAssignments: { 舊角色: ['兵消'] }, unitFruits: { u_main: ['兵消'] }, unitObtained: { u_main: [true] } };
    const roster = [unit('u_main'), unit('u_add'), unit('u_trash', { state: 'trashed' })];
    const added = slotApi.addUnits(data, roster, ['u_main', 'u_add', 'u_add', 'u_trash', 'u_unknown'], 'storage');
    const next = slotApi.removeUnit(added, 'u_main', 'main');
    assert.deepEqual(next.units, []);
    assert.deepEqual(next.storageUnits, ['u_add']);
    assert.deepEqual(next.unitFruits, {});
    assert.deepEqual(next.unitObtained, {});
    assert.deepEqual(next.characters, ['舊角色']);
    assert.deepEqual(next.fruitAssignments, { 舊角色: ['兵消'] });
    assert.deepEqual(data.units, ['u_main']);
    assert.equal(roster[0].state, 'owned');
});

test('只有未被其他 schema 2 存檔綁定的使用中帳號可選', () => {
    const roster = { accounts: [account('a_one'), account('a_two'), account('a_trash', { state: 'trashed' })] };
    const slots = [{ id: 'one', data: slotApi.empty('a_one') }, { id: 'two', data: { gachaAccount: 'a_two' } }];
    assert.deepEqual(slotApi.availableAccounts(roster, slots).map(({ id }) => id), ['a_two']);
    assert.deepEqual(slotApi.availableAccounts(roster, slots, 'one').map(({ id }) => id), ['a_one', 'a_two']);
    assert.equal(slotApi.activeAccount(roster, 'a_trash'), undefined);
    assert.equal(slotApi.activeAccount(roster, 'a_missing'), undefined);
});

test('schema 1 保持原樣，schema 2 操作代理把角色與果實索引寫到新欄位', () => {
    const legacy = { characters: ['舊角色'], fruitAssignments: { 舊角色: ['兵消'] }, gachaImports: [{ rid: '1' }] };
    assert.equal(slotApi.view(legacy), legacy);
    const data = { ...legacy, ...slotApi.empty('a_one') };
    const state = slotApi.view(slotApi.validate(data));
    state.characters.push('u_new');
    state.fruitAssignments = { u_new: ['速必'] };
    assert.deepEqual({ ...state }, { ...slotApi.empty('a_one'), units: ['u_new'], unitFruits: { u_new: ['速必'] } });
    assert.deepEqual(state.legacy, legacy);
    assert.throws(() => slotApi.validate({ ...data, units: ['u_new'], storageUnits: ['u_new'] }), /格式無效/);
    assert.throws(() => slotApi.validate({ ...data, unitFruits: { constructor: [] } }), /格式無效/);
    state.fruitObtained.u_new = [];
    state.fruitObtained.u_new[2] = true;
    assert.deepEqual(slotApi.pack(state).unitObtained.u_new, [null, null, true]);
});

test('第二個存檔寫入失敗後重跑，保留第一個存檔及已建立的帳號和 unit', async () => {
    let roster = O.emptyRoster();
    let slots = [
        { id: 'default', name: '主帳', data: { characters: ['雷姆'], fruitAssignments: { 雷姆: ['速必'] } } },
        { id: 'slot2', name: '手動帳號', data: { characters: ['雷姆(同族)'] } }
    ];
    const records = [{ id: 1, account: '主帳', date: '2026-01-01', notes: '獲得角色：雷姆' }];
    const selections = { 1: { create: true, gachaName: null } };
    const writes = [];
    let fail = true;
    const store = { async update(edit) {
        writes.push('持有清單');
        roster = edit(roster);
        return roster;
    } };
    const attempt = (idSeed) => {
        const originalSlots = slots.slice();
        const plan = planMigration({ slots: originalSlots, gachaRecords: records, existingRoster: roster, idSeed, accountSelections: selections });
        const result = applyMigration({ plan, slots: originalSlots });
        return { plan, run: () => slotApi.runMigration({
            store, base: roster, plan, result, originalSlots, sameRoster: (a, b) => a === b,
            async writeSlot(slot) {
                writes.push(slot.id);
                if (slot.id === 'slot2' && fail) throw new Error('模擬寫入失敗');
                slots = slots.map((saved) => saved.id === slot.id ? slot : saved);
            }
        }) };
    };
    await assert.rejects(attempt('first').run(), /寫入存檔「手動帳號」失敗（本次已寫入 1 個）/);
    assert.deepEqual(writes, ['持有清單', 'default', 'slot2']);
    assert.equal(slots[0].data.schema, 2);
    assert.equal(slots[1].data.schema, undefined);
    const first = slots[0];
    const firstRoster = structuredClone(roster);
    const retry = attempt('second');
    assert.equal(retry.plan.newAccounts.length, 0);
    assert.equal(retry.plan.newUnits.length, 0);
    fail = false;
    await retry.run();
    assert.deepEqual(writes, ['持有清單', 'default', 'slot2', '持有清單', 'slot2']);
    assert.deepEqual(roster, firstRoster);
    assert.equal(slots[0], first);
    assert.equal(slots[1].data.schema, 2);
    assert.deepEqual(slots[1].data.characters, ['雷姆(同族)']);
});

test('清單與預覽不同時停止，沒有寫入任何存檔', async () => {
    const base = O.emptyRoster();
    const latest = O.addAccount(base, { id: 'a_new', name: '其他分頁新增', now: 1 });
    await assert.rejects(slotApi.runMigration({
        store: { update: async (edit) => edit(latest) },
        base, plan: { roster: base }, result: { slots: [{}] }, originalSlots: [],
        sameRoster: (a, b) => a === b, writeSlot: () => assert.fail('存檔不應被寫入')
    }), /寫入持有清單失敗：持有清單已更新/);
});

test('部分搬移後選到另一個帳號會指出衝突，已建立的 unit 不會重複加入', () => {
    const slots = [{ id: 'default', name: '手動帳號', data: { characters: ['雷姆'] } }];
    const base = O.addAccount(O.emptyRoster(), { id: 'a_other', name: '另一個帳號', now: 1 });
    const inputs = { slots, gachaRecords: [] };
    const first = planMigration({ ...inputs, existingRoster: base, accountSelections: { 0: { create: true, gachaName: null } } });
    const changed = planMigration({ ...inputs, existingRoster: first.roster,
        accountSelections: { 0: { accountId: 'a_other', gachaName: null } } });
    assert.equal(changed.newUnits.length, 0);
    assert(changed.anomalies.some(({ type }) => type === 'existingUnitConflict'));
    assert.equal(applyMigration({ plan: changed, slots }).slots[0], slots[0]);
});

test('瀏覽器依 HTML 順序載入實際相依腳本，可直接規劃並套用搬移', () => {
    const root = path.join(__dirname, '..');
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const context = vm.createContext({});
    for (const [, source] of html.matchAll(/<script src="([^"]+)"/g)) {
        if (source === 'script.js') break;
        const file = path.resolve(root, source.startsWith('/') ? '..' + source : source);
        vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    }
    vm.runInContext(`
        const slots = [{ id: 'default', name: '帳號', data: { characters: ['雷姆'] } }];
        const plan = MSOwnedMigrate.planMigration({
            slots, gachaRecords: [], existingRoster: MSOwned.emptyRoster(),
            accountSelections: { 0: { create: true, gachaName: null } },
            roster: { nameFixes: CharacterPools.readNameFixes(null) }
        });
        const migrated = MSOwnedMigrate.applyMigration({ slots, plan });
        this.result = FruitOwnedSlot.validate(migrated.slots[0].data).schema;
    `, context);
    assert.equal(context.result, 2);
});
