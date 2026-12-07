// 用唯讀備份產生搬移計畫及報告。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { planMigration } = require('../owned-migrate.js');
const { emptyRoster } = require('../../monster-strike-toolbox/shared/owned.js');
const roster = require('../../monster-strike-gacha-data/characters.json');
const nameFixes = require('../../monster-strike-gacha-data/backup/firestore/characters.json');

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
const cell = (value) => String(value).replace(/[\\|]/gu, '\\$&').replace(/[\r\n]+/gu, ' ');
const formatCounts = (counts) => [...counts].map(([name, count]) => cell(name) + ' × ' + count).join('、') || '無';
const position = (list, index) => (list === 'main' ? '主列表' : '暫存箱') + '第 ' + (index + 1) + ' 位';

function anomalyText(anomaly) {
    const { type, rid, name, original, list, count, link } = anomaly;
    const source = '紀錄 ' + rid + '「' + name + '」';
    switch (type) {
    case 'missingCid':
        return position(list, anomaly.position) + '「' + original + '」的名稱「' + name + '」對不到 cid';
    case 'trashedImport':
        return source + ' 在舊匯入垃圾桶有 ' + count + ' 隻';
    case 'missingTarget':
        return source + ' 指向不存在的' + (link.t === 'main' ? '主列表' : '暫存箱') + '角色「' + link.n + '」';
    case 'ambiguousTarget':
        return source + ' 的「' + link.n + '」對到多個位置（'
            + anomaly.positions.map((index) => position(link.t, index)).join('、') + '）';
    case 'multipleTargets':
        return source + ' 只抽到 ' + count + ' 隻，卻有 ' + anomaly.links.length + ' 個連結（'
            + anomaly.links.map(({ t, n }) => (t === 'main' ? '主列表' : '暫存箱') + '「' + n + '」').join('、') + '）';
    case 'multipleSources':
        return position(list, anomaly.position) + '「' + original + '」被重複連結（'
            + anomaly.sources.map((from) => '紀錄 ' + from.rid + '「' + from.name + '」').join('、') + '）';
    case 'missingSource':
        return source + ' 在抽卡備份找不到對應角色，舊來源名稱為「' + anomaly.originalName + '」';
    case 'differentGachaAccount':
        return source + ' 屬於「' + anomaly.account + '」，此存檔對應「' + anomaly.expectedAccount + '」';
    case 'existingUnitConflict':
        return position(list, anomaly.position) + '「' + original + '」的既有角色跨帳號或重複';
    case 'existingTrashedUnit':
        return position(list, anomaly.position) + '「' + original + '」的既有角色在持有清單垃圾桶';
    default:
        return '舊抽卡匯入格式異常（' + JSON.stringify(anomaly) + '）';
    }
}

function buildReport(plan, records, exportedAt) {
    const pending = new Map([...new Set(records.map(({ account }) => account))].map((name) => [name, 0]));
    for (const { account, count } of plan.pendingGacha) pending.set(account, pending.get(account) + count);
    const tags = new Map();
    const missing = new Map();
    const types = new Map();
    const labels = {
        missingCid: '對不到 cid', trashedImport: '舊匯入垃圾桶', missingTarget: '找不到果實角色',
        ambiguousTarget: '果實角色位置有歧義', multipleTargets: '抽卡來源連結超額', multipleSources: '果實角色重複連結',
        missingSource: '找不到抽卡來源', differentGachaAccount: '抽卡帳號不符', invalidImport: '舊匯入格式異常',
        existingUnitConflict: '既有角色衝突', existingTrashedUnit: '既有角色已丟垃圾桶'
    };
    for (const { unit } of plan.newUnits) for (const tag of unit.tags) tags.set(tag, (tags.get(tag) || 0) + 1);
    for (const { type, name } of plan.anomalies) {
        types.set(labels[type], (types.get(labels[type]) || 0) + 1);
        if (type === 'missingCid') missing.set(name, (missing.get(name) || 0) + 1);
    }
    const totalPending = [...pending.values()].reduce((sum, count) => sum + count, 0);
    const linked = plan.newUnits.filter(({ unit }) => unit.from).length;
    const lines = [
        '# 果實分配持有角色搬移試跑', '',
        '試跑起始持有清單為空。cid 使用本機名冊，抽卡名稱修正使用 gacha-data 的本機 Firestore 備份快照。', '',
        '## 帳號與角色', '',
        '| 果實存檔 | 抽卡帳號 | 持有帳號 ID | 舊角色 | 新建 | 有來源 | 無來源 | 註記 |',
        '| --- | --- | --- | ---: | ---: | ---: | ---: | --- |'
    ];
    for (const slot of plan.slots) {
        const units = plan.newUnits.filter(({ accountId }) => accountId === slot.accountId).map(({ unit }) => unit);
        const withSource = units.filter(({ from }) => from).length;
        const slotTags = new Map();
        for (const { tags } of units) for (const tag of tags) slotTags.set(tag, (slotTags.get(tag) || 0) + 1);
        lines.push('| ' + [cell(slot.slotName), cell(slot.gachaName ?? '待決'), slot.accountId ?? '待決',
            slot.positions.length, units.length, withSource, units.length - withSource, formatCounts(slotTags)].join(' | ') + ' |');
    }
    lines.push('', '共規劃新建 ' + plan.newAccounts.length + ' 個帳號、' + plan.newUnits.length + ' 隻角色，其中 '
        + linked + ' 隻有來源（含同名自動配對 ' + plan.pairings.filter(({ rejected }) => !rejected).length + ' 隻）、'
        + (plan.newUnits.length - linked) + ' 隻無來源。', '',
    '註記合計為 ' + formatCounts(tags) + '。', '',
    '## 抽卡紀錄有、果實沒有連結的角色', '',
    '預計「一次加入持有清單」會補 ' + totalPending + ' 隻。以抽卡來源計數（已扣除同名自動配對），包含舊匯入垃圾桶內尚未連結的角色。', '');
    for (const [account, count] of pending) lines.push('- ' + cell(account) + '有 ' + count + ' 隻。');
    const fruitDay = new Date(exportedAt).toISOString().slice(0, 10);
    lines.push('', '## 同名自動配對（待確認）', '',
        '果實裡沒有來源、名稱（去掉括號註記與 -2）和同帳號抽卡紀錄完全相同的角色，從最早的紀錄開始配。共 '
        + plan.pairings.length + ' 組，須整批確認，可勾掉個別項。標「晚」＝抽卡日期晚於果實存檔日（' + fruitDay
        + '），標「多」＝當時同名還有多個候選。', '');
    for (const slot of plan.slots) {
        const rows = plan.pairings.filter(({ slotIndex }) => slotIndex === slot.slotIndex);
        if (!rows.length) continue;
        lines.push('### ' + cell(slot.slotName) + '（' + rows.length + ' 組）', '',
            '| 果實位置 | 原字串 | 抽卡日期 | 活動 / tag | 名稱 | 第幾隻 | 備註 |', '| --- | --- | --- | --- | --- | ---: | --- |');
        for (const row of rows) {
            const notes = [row.date > fruitDay ? '晚' : '', row.candidates > 1 ? '多（' + row.candidates + '）' : ''].filter(Boolean);
            lines.push('| ' + [position(row.list, row.position), cell(row.original), row.date, cell(row.event || row.tag),
                cell(row.from.name), row.from.k, notes.join(' ')].join(' | ') + ' |');
        }
        lines.push('');
    }
    lines.push('## 對不到 cid 的名稱', '', formatCounts(missing), '',
        '## 異常明細', '', '共 ' + plan.anomalies.length + ' 項，' + formatCounts(types) + '。', '');
    for (const anomaly of plan.anomalies) {
        lines.push('- 「' + cell(plan.slots[anomaly.slotIndex].slotName) + '」' + cell(anomalyText(anomaly)) + '。');
    }
    lines.push('', '## 需要使用者決定', '', '正式搬移前須確認上表帳號對應。無法確認的帳號對應有 '
        + plan.decisions.length + ' 項。', '');
    const reasons = { unknownAccount: '找不到相符的抽卡帳號', ambiguousAccount: '存檔名稱和舊綁定指向不同帳號',
        sharedAccount: '多份存檔可能共用一個持有帳號，須選一個主存檔',
        multipleOwnedAccounts: '多個持有帳號都符合', trashedAccount: '符合的持有帳號在垃圾桶' };
    for (const decision of plan.decisions) {
        const competing = decision.competingSlots.map((i) => plan.slots[i].slotName);
        lines.push('- 「' + cell(decision.slotName) + '」' + reasons[decision.reason] + '。候選抽卡帳號 '
            + cell(decision.candidates.join('、') || '無') + '，競爭存檔 ' + cell(competing.join('、') || '無') + '。');
    }
    if (plan.anomalies.some(({ type }) => type !== 'missingCid')) {
        lines.push('- 確認異常明細中的舊連結及垃圾桶項目，再決定是否執行抽卡的「一次加入持有清單」。');
    }
    return lines.join('\n') + '\n';
}

function main([fruitPath, gachaPath, outputDir = process.cwd()]) {
    if (!fruitPath || !gachaPath) throw new Error('用法：node tools/migrate-dryrun.js <果實全部存檔.json> <抽卡紀錄.json> [輸出資料夾]');
    const fruit = readJson(fruitPath);
    const records = readJson(gachaPath);
    if (fruit?.type !== 'fruit_assign_all_slots' || !Array.isArray(fruit.slots) || !Array.isArray(records)) {
        throw new Error('備份格式無效，須提供果實全部存檔與抽卡紀錄陣列');
    }
    const plan = planMigration({ slots: fruit.slots, gachaRecords: records, existingRoster: emptyRoster(),
        roster: { ...roster, nameFixes }, now: Date.parse(fruit.exportedAt) || 0 });
    const outputs = [
        ['migration-plan.json', JSON.stringify(plan, null, 2) + '\n'],
        ['migration-report.md', buildReport(plan, records, fruit.exportedAt)]
    ];
    fs.mkdirSync(outputDir, { recursive: true });
    const output = fs.realpathSync(outputDir);
    const inputs = [fruitPath, gachaPath].map((file) => fs.statSync(file, { bigint: true }));
    for (const [name] of outputs) {
        const target = fs.statSync(path.join(output, name), { bigint: true, throwIfNoEntry: false });
        if (target && inputs.some(({ dev, ino }) => dev === target.dev && ino === target.ino)) {
            throw new Error('輸出位置與輸入備份相同：' + name);
        }
    }
    for (const [name, content] of outputs) fs.writeFileSync(path.join(output, name), content, 'utf8');
    console.log('試跑完成，結果位於 ' + output);
}

try {
    main(process.argv.slice(2));
} catch (error) {
    console.error('試跑失敗：' + error.message);
    process.exitCode = 1;
}

