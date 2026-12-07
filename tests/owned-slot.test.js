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
    const units = [unit('u_one', { tags: ['同族', '友情'] }), unit('u_two', { tags: ['友情', '同族'] }),
        unit('u_other', { name: '拉姆' }), unit('u_tagged', { tags: ['戰型'] }), unit('u_plain')];
    const before = structuredClone(units);
    assert.equal(slotApi.unitLabel(units[0]), '雷姆(同族、友情)');
    assert.deepEqual([...slotApi.numberUnits(units)],
        [['u_one', '-1'], ['u_two', '-2'], ['u_other', ''], ['u_tagged', ''], ['u_plain', '']]);
    assert.deepEqual(units, before);
});

test('登入併入後依抽卡來源改接雲端角色與帳號，三份果實資料同步改鍵', () => {
    let local = O.addAccount(O.emptyRoster(), { id: 'a_local', name: '本機', now: 1 });
    let cloud = O.addAccount(O.emptyRoster(), { id: 'a_cloud', name: '雲端', now: 2 });
    local = O.addGachaUnits(local, 'a_local', [{ id: 'u_local', name: '雷姆', cid: null, from },
        { id: 'u_storage', name: '雷姆', cid: null, from: { ...from, k: 2 } }], 1);
    cloud = O.addGachaUnits(cloud, 'a_cloud', [{ id: 'u_cloud', name: '雷姆', cid: null, from },
        { id: 'u_cloud_storage', name: '雷姆', cid: null, from: { ...from, k: 2 } }], 2);
    const roster = O.mergeLocalIntoCloud(local, cloud);
    const data = { ...slotApi.empty('a_local'), units: ['u_local'], storageUnits: ['u_storage'],
        unitFruits: { u_local: ['雙削'] }, unitObtained: { u_local: [true] }, storageUnitFruits: { u_storage: ['熱友'] } };
    assert.equal(roster.accounts.find(({ id }) => id === 'a_local').state, 'trashed');
    const resolved = slotApi.resolveBinding(data, roster, local);
    assert.deepEqual(resolved, { ...slotApi.empty('a_cloud'), units: ['u_cloud'], storageUnits: ['u_cloud_storage'],
        unitFruits: { u_cloud: ['雙削'] }, unitObtained: { u_cloud: [true] }, storageUnitFruits: { u_cloud_storage: ['熱友'] } });
    assert.deepEqual(data.units, ['u_local']);
    assert.equal(slotApi.resolveBinding(resolved, roster), resolved);
    assert.throws(() => slotApi.resolveBinding(data, cloud), /無法確認/);
});

test('可依 mig 或抽卡帳號別名改綁，缺失、歧義及重複引用會停止', () => {
    const local = { accounts: [account('a_local', { gachaNames: ['抽卡帳號'] })],
        units: { a_local: [unit('u_local', { mig: '來源' }), unit('u_second', { mig: '來源' })] } };
    const cloud = { accounts: [account('a_cloud', { gachaNames: ['抽卡帳號'] })],
        units: { a_cloud: [unit('u_cloud', { mig: '來源' })] } };
    const data = slotApi.empty('a_local');
    assert.equal(slotApi.resolveBinding(data, cloud, local).ownedAccountId, 'a_cloud');
    assert.throws(() => slotApi.resolveBinding(data, cloud), /找不到/);
    assert.deepEqual(slotApi.resolveBinding({ ...data, units: ['u_local'] }, cloud, local).units, ['u_cloud']);
    assert.throws(() => slotApi.resolveBinding({ ...data, unitFruits: { u_unknown: ['熱友'] } }, cloud, local), /u_unknown/);
    assert.throws(() => slotApi.resolveBinding({ ...data, units: ['u_local', 'u_second'] }, cloud, local), /同一隻/);
    cloud.units.a_cloud.push(unit('u_another', { mig: '來源' }));
    assert.throws(() => slotApi.resolveBinding({ ...data, units: ['u_local'] }, cloud, local), /無法確認/);
});

test('備份快照補建帳號與角色，可重跑並保留既有帳號、角色及標記', () => {
    let source = O.addAccount(O.emptyRoster(), { id: 'a_backup', name: '備份帳號', now: 1 });
    source = O.addGachaUnits(source, 'a_backup', [{ id: 'u_backup', name: '雷姆', cid: 'c001', from }], 1);
    source = O.setUnitTags(source, 'a_backup', 'u_backup', ['熱友'], 2);
    source = O.trashUnit(source, 'a_backup', 'u_backup', 3);
    const data = { ...slotApi.empty('a_backup'), units: ['u_backup'] };
    const backup = JSON.parse(JSON.stringify(slotApi.withSnapshot(data, source)));
    const snapshot = slotApi.readSnapshot(backup);
    assert.deepEqual(snapshot.units, source.units.a_backup);
    const other = O.addAccount(O.emptyRoster(), { id: 'a_other', name: '其餘帳號', now: 1 });
    const restored = slotApi.restoreSnapshot(O, other, snapshot);
    assert.equal(restored.accounts.length, 2);
    assert.equal(slotApi.resolveBinding(data, restored), data);
    const edited = O.setUnitTags(restored, 'a_backup', 'u_backup', ['同族'], 4);
    assert.equal(slotApi.restoreSnapshot(O, edited, snapshot), edited);
    assert.throws(() => slotApi.readSnapshot(data), /沒有可用/);
    assert.throws(() => slotApi.readSnapshot({ ...backup, units: ['u_missing'] }), /缺少/);
    const collided = O.addUnit(other, 'a_other', { id: 'u_backup', name: '既有角色', now: 1 });
    assert.throws(() => slotApi.restoreSnapshot(O, collided, snapshot), /其他帳號/);
});

test('跨分頁更新時，只重讀目前乾淨的存檔，有未存修改時提示並保留', () => {
    const actions = [];
    const handlers = { reload: () => actions.push('重讀'), warn: () => actions.push('提示') };
    slotApi.reloadLocalSlot('其他', '目前', false, handlers);
    slotApi.reloadLocalSlot('目前', '目前', true, handlers);
    slotApi.reloadLocalSlot('目前', '目前', false, handlers);
    assert.deepEqual(actions, ['提示', '重讀']);
});

test('新增存檔失敗，只回收仍空白且沒有存檔綁定的新帳號', () => {
    const roster = O.addAccount(O.emptyRoster(), { id: 'a_new', name: '新增帳號', now: 1 });
    const bound = [{ id: 'slot_new', data: slotApi.empty('a_new') }];
    const populated = O.addUnit(roster, 'a_new', { id: 'u_later', name: '角色', now: 2 });
    assert.equal(slotApi.trashUnboundAccount(O, roster, [], 'a_new', 3).accounts[0].state, 'trashed');
    assert.equal(slotApi.trashUnboundAccount(O, roster, bound, 'a_new', 3), roster);
    assert.equal(slotApi.trashUnboundAccount(O, populated, [], 'a_new', 3), populated);
});

test('加入角色按月份及日期由新到舊，同日同活動的不同紀錄各自成組', () => {
    const units = [unit('u_manual'), unit('u_one', { from }),
        unit('u_two', { from: { ...from, rid: '2' } }), unit('u_three', { from: { ...from, rid: '3' } }),
        unit('u_missing', { from: { ...from, rid: '4' } }), unit('u_four', { from: { ...from, rid: '5' } })];
    const months = slotApi.joinMonths(units, new Map([
        ['1', { date: '2023-09-01', event: '2023-09月 王者天下' }],
        ['2', { date: '2023-10-01', event: '某轉蛋' }],
        ['3', { date: '2023-09-01', event: '2023-09月 王者天下' }],
        ['5', { date: '2023-09-30', event: '另一轉蛋' }]
    ]));
    assert.deepEqual([...months.keys()], ['2023-10', '2023-09', '讀不到抽卡日期', '無抽卡來源']);
    assert.deepEqual(months.get('2023-09').map(({ rid, title }) => [rid, title]), [
        ['5', '2023/09/30 · 另一轉蛋'], ['1', '2023/09/01 · 王者天下'], ['3', '2023/09/01 · 王者天下']
    ]);
});

test('活動名稱移除與抽卡日期重複的年月前綴', () => {
    const title = (event) => slotApi.joinRecordTitle({ date: '2023-09-01', event });
    assert.equal(title('2023年9月：王者天下'), '2023/09/01 · 王者天下');
    assert.equal(title('2023/09月'), '2023/09/01');
    assert.equal(title('2023-10月 回顧'), '2023/09/01 · 2023-10月 回顧');
    assert.equal(title('2023-90天挑戰'), '2023/09/01 · 2023-90天挑戰');
});

test('組內同名角色才編號，並保留角色註記', () => {
    const units = [unit('u_one', { name: '信', from, tags: ['合作'] }),
        unit('u_two', { name: '信', from }), unit('u_three', { name: '王騎', from })];
    assert.deepEqual([...slotApi.joinUnitLabels(units, (name) => name).values()],
        ['信(合作)（第 1 隻）', '信（第 2 隻）', '王騎']);
    assert.equal(slotApi.joinUnitLabels([units[0]], (name) => name).get('u_one'), '信(合作)');
});

test('加入角色搜尋比對原名、顯示名稱及形態別名，忽略大小寫和首尾空白', () => {
    const character = unit('u_one', { name: 'Rx-78' });
    const matches = (query) => slotApi.matchesJoinUnit(character, query, () => '鋼彈', () => ['白色惡魔']);
    assert.equal(matches(' rx '), true);
    assert.equal(matches(' 鋼彈 '), true);
    assert.equal(matches('白色惡魔'), true);
    assert.equal(matches('某轉蛋'), false);
});

test('加入角色搜尋回傳命中名稱：本名或顯示名稱命中為空字串，形態名命中回傳該名稱', () => {
    const character = unit('u_one', { name: '羌瘣' });
    const namesOf = () => ['羌瘣', null, '飛信隊副隊長 羌瘣'];
    const matchName = (query, display = () => '羌瘣') => slotApi.joinMatchName(character, query, display, namesOf);
    assert.equal(matchName('羌'), '');
    assert.equal(matchName(' 信 '), '飛信隊副隊長 羌瘣');
    assert.equal(matchName('副隊長', () => '飛信隊副隊長 羌瘣'), '');
    assert.equal(matchName('桐人'), null);
    assert.equal(slotApi.joinMatchName(character, '信', () => '羌瘣'), null);
});

test('待加入合併有來源與無來源角色，已加入及垃圾桶各自分組', () => {
    const data = { ...slotApi.empty('a_one'), units: ['u_main'], storageUnits: ['u_stored', 'u_trashed'] };
    const units = [unit('u_main'), unit('u_stored', { from }), unit('u_available', { from }),
        unit('u_manual'), unit('u_trashed', { from, state: 'trashed' })];
    const groups = slotApi.groupUnits(data, units);
    assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, rows.map(({ id }) => id)])), {
        pending: ['u_available', 'u_manual'], added: ['u_main', 'u_stored'], trashed: ['u_trashed']
    });
});

async function openJoinFixture(units, drawDates) {
    const source = fs.readFileSync(path.join(__dirname, '../script.js'), 'utf8');
    const start = source.indexOf('    async function openOwnedJoin()');
    const end = source.indexOf('\n    }', start) + '\n    }'.length;
    const escapeStart = source.indexOf('    const escapeHtml =');
    const escapeEnd = source.indexOf('\n', source.indexOf('}[c]));', escapeStart));
    const elements = new Map();
    const $ = (id) => {
        if (!elements.has(id)) elements.set(id, {});
        return elements.get(id);
    };
    let sent;
    const open = vm.runInNewContext(source.slice(escapeStart, escapeEnd) + '\n' +
        source.slice(start, end) + '\nopenOwnedJoin', {
        $, ownedSlot: slotApi, state: slotApi.empty('a_one'), currentSlot: '存檔',
        ownedContext: { roster: { units: { a_one: units } }, drawDates },
        ownedAccount: () => account('a_one', { name: '測試帳號' }), editContext: () => ({}),
        refreshOwnedStore: async () => {}, refreshOwnedDates: async () => {}, stillEditing: () => true,
        slotLabelOf: String, nameText: String, nameDisplay: null, toggleModal: () => {},
        customAlert: assert.fail,
        updateOwned: async (_, after) => { after(units); return true; },
        addOwnedToSlot: (_, ids) => { sent = Array.from(ids); }
    });
    await open();
    return { $, sent: () => sent };
}

test('加入視窗保留被搜尋藏起來的勾選，送出依月份清單順序', async () => {
    const units = [unit('u_old', { name: '拉姆', from }), unit('u_new', { from: { ...from, rid: '2' } })];
    const { $, sent } = await openJoinFixture(units,
        new Map([['1', { date: '2023-09-01' }], ['2', { date: '2023-10-01' }]]));
    const list = $('ownedJoinList');
    const search = $('ownedJoinSearch');
    const selectedOnly = $('ownedJoinSelectedOnly');
    const check = (value, checked) => list.onchange({ target: { type: 'checkbox', value, checked } });
    const query = (value) => { search.value = value; search.oninput(); };
    assert.match(list.innerHTML, /value="u_new"/);
    assert.doesNotMatch(list.innerHTML, /value="u_old"/);
    query('拉姆');
    check('u_old', true);
    query('雷姆');
    check('u_new', true);
    assert.doesNotMatch(list.innerHTML, /value="u_old"/);
    selectedOnly.checked = true;
    selectedOnly.onchange();
    assert.match(list.innerHTML, /value="u_old" checked/);
    check('u_old', false);
    assert.equal($('ownedJoinMain').textContent, '加入主力（1）');
    assert.doesNotMatch(list.innerHTML, /value="u_old"/);
    selectedOnly.checked = false;
    query('拉姆');
    check('u_old', true);
    query('');
    assert.doesNotMatch(list.innerHTML, /value="u_old"/);
    assert.equal($('ownedJoinCount').textContent, '已選 2 隻');
    await $('ownedJoinMain').onclick();
    assert.deepEqual(sent(), ['u_new', 'u_old']);
});

test('加入視窗會跳脫角色名稱中的 HTML', async () => {
    const { $ } = await openJoinFixture([unit('u_markup', { name: '<b>拉姆</b>', from })],
        new Map([['1', { date: '2023-09-01' }]]));
    assert.match($('ownedJoinList').innerHTML, /&lt;b&gt;拉姆&lt;\/b&gt;/);
    assert.doesNotMatch($('ownedJoinList').innerHTML, /<b>/);
});

test('加入視窗可收合及重新展開月份，並還原清單捲動位置', async () => {
    const { $ } = await openJoinFixture([unit('u_one', { from })], new Map([['1', { date: '2023-09-01' }]]));
    const list = $('ownedJoinList');
    let html = list.innerHTML;
    Object.defineProperty(list, 'innerHTML', {
        get: () => html,
        set: (value) => { html = value; list.scrollTop = 0; }
    });
    const button = { dataset: { month: '2023-09' }, focus: () => {} };
    list.querySelectorAll = () => [button];
    const toggleMonth = () => list.onclick({ target: { closest: () => button } });

    assert.match(html, /data-month="2023-09" aria-expanded="true"/);
    list.scrollTop = 80;
    toggleMonth();
    assert.match(html, /data-month="2023-09" aria-expanded="false"/);
    assert.doesNotMatch(html, /value="u_one"/);
    assert.equal(list.scrollTop, 80);

    toggleMonth();
    assert.match(html, /data-month="2023-09" aria-expanded="true"/);
    assert.match(html, /value="u_one"/);
    assert.equal(list.scrollTop, 80);
});

test('加入視窗在有來源角色的抽卡日期缺失時顯示提示', async () => {
    const units = [unit('u_one', { from })];
    for (const [drawDates, hidden] of [
        [new Map(), false],
        [new Map([['2', { date: '2023-09-01' }]]), false],
        [new Map([['1', { date: '2023-09-01' }]]), true]
    ]) {
        const { $ } = await openJoinFixture(units, drawDates);
        assert.equal($('ownedJoinDatesNotice').hidden, hidden);
    }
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
