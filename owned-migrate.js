// 搬移計畫與存檔轉換。瀏覽器：MSOwnedMigrate；Node：require('./owned-migrate.js')。
// 未連抽卡的 unit.mig 記錄 [存檔識別、原字串、該字串出現次序]，供重跑查找。
// roster 為 characters.json 格式，可附 nameFixes（shared/characters 文件）。now 由呼叫端提供。
// 瀏覽器呼叫前須載入 MSOwned、CharacterPools、GachaNotes 和 GachaOwnedSync。
(function (root) {
    'use strict';

    const isNode = typeof module !== 'undefined' && module.exports;
    const key = (...parts) => JSON.stringify(parts);
    const fields = { main: 'characters', storage: 'storageCharacters' };
    const fruitNoteTags = ['同族', '戰型', '擊種', '雙削', '熱友'];
    const needsMigration = (data) => data.schema !== 2 && (Boolean(data.gachaAccount)
        || Object.values(fields).some((field) => data[field] !== undefined
            && (!Array.isArray(data[field]) || data[field].length > 0)));

    function group(index, id, value) {
        if (!index.has(id)) index.set(id, []);
        index.get(id).push(value);
    }

    function indexDraws(records, notes, sync, rename) {
        const draws = new Map();
        for (const record of records) {
            if (!record || !['number', 'string'].includes(typeof record.id) || !String(record.id).trim()
                || typeof record.account !== 'string' || !record.account.trim()) throw new Error('抽卡紀錄的識別字或帳號無效');
            const rid = String(record.id);
            if (draws.has(rid)) throw new Error('抽卡紀錄識別字重複：' + rid);
            // owned-sync 未公開 counts，透過 pendingRecords 的回呼沿用它的角色篩選。
            const names = new Map();
            sync.pendingRecords([record], { units: {} }, (name) => {
                const fixed = rename(name);
                names.set(name, fixed);
                return fixed;
            });
            const counts = new Map();
            for (const { name, count } of notes.parseCharacterList(notes.getCleanNotes(record.notes), '')) {
                if (!names.has(name)) continue;
                const fixed = names.get(name);
                const total = (counts.get(fixed) || 0) + count;
                if (!Number.isSafeInteger(total)) throw new Error('抽卡紀錄的角色數量超出範圍：' + rid);
                counts.set(fixed, total);
            }
            draws.set(rid, { account: record.account, counts, date: String(record.date ?? ''),
                event: record.event ?? '', tag: record.tag ?? '', order: draws.size });
        }
        return draws;
    }

    function identifySlot(slot, slotIndex, occurrences) {
        if (typeof slot?.name !== 'string' || !slot.name.trim() || !slot.data || Array.isArray(slot.data)
            || typeof slot.data !== 'object') throw new Error('存檔格式無效：第 ' + (slotIndex + 1) + ' 個');
        const identity = slot.id == null ? key('name', slot.name) : key('id', slot.id);
        occurrences.set(identity, (occurrences.get(identity) || 0) + 1);
        return key(identity, occurrences.get(identity));
    }

    function inspectSlot(slot, slotIndex, slotKey, pools, lookupCid, anomalies) {
        const { name: slotName, data } = slot;
        const knownTags = new Set([...fruitNoteTags, ...pools.CHARACTER_NOTE_TAGS]);
        const originals = new Map();
        const positions = [];
        for (const [list, field] of Object.entries(fields)) {
            const values = data[field] === undefined ? [] : data[field];
            if (!Array.isArray(values)) throw new Error('角色清單格式無效：' + slotName + ' ' + field);
            values.forEach((original, position) => {
                if (typeof original !== 'string' || !original.trim()) throw new Error('角色名稱無效：' + slotName + ' ' + field + ' ' + (position + 1));
                const plain = original.trim().replace(/([)）])-\d+$/u, '$1');
                const suffix = plain.match(/(?:\(([^()（）]+)\)|（([^()（）]+)）)$/u);
                const tag = (suffix?.[1] ?? suffix?.[2])?.trim();
                const tags = knownTags.has(tag) ? [tag] : [];
                const name = (tags.length ? plain.slice(0, suffix.index) : plain).trim().replace(/-\d+$/u, '').trim();
                if (!name) throw new Error('角色沒有原名：' + slotName + ' ' + original);
                const cid = lookupCid(name);
                originals.set(original, (originals.get(original) || 0) + 1);
                positions.push({ list, position, original, name, tags, cid, from: null,
                    mig: key(slotKey, original, originals.get(original)), unitId: null });
                if (!cid) anomalies.push({ type: 'missingCid', slotIndex, list, position, original, name });
            });
        }
        return { slotIndex, slotName, slotKey, positions, accountId: null, gachaName: null };
    }

    function inspectLinks(plan, imports, draws, rename, anomalies) {
        const report = (type, details) => anomalies.push({ type, slotIndex: plan.slotIndex, ...details });
        if (imports === undefined) return;
        if (!Array.isArray(imports)) {
            report('invalidImport', { value: imports });
            return;
        }
        const targets = new Map();
        const byTarget = new Map();
        const bySource = new Map();
        for (const row of plan.positions) group(targets, key(row.list, row.original), row);
        imports.forEach((entry, importIndex) => {
            if (!entry || typeof entry.rid !== 'string' || !entry.rid || typeof entry.name !== 'string' || !entry.name.trim()) {
                report('invalidImport', { importIndex, value: entry });
                return;
            }
            const { rid, name } = entry;
            const canonical = rename(name);
            const draw = draws.get(rid);
            const count = draw?.counts.get(canonical) || 0;
            const source = { rid, name: canonical };
            if (Number.isSafeInteger(entry.trashed) && entry.trashed > 0) report('trashedImport', { ...source, count: entry.trashed });
            else if (entry.trashed !== undefined && entry.trashed !== 0) report('invalidImport', { importIndex, value: entry });
            if (!Array.isArray(entry.linked)) {
                if (entry.linked !== undefined) report('invalidImport', { importIndex, value: entry });
                return;
            }
            if (entry.linked.length && !count) report('missingSource', { ...source, originalName: name });
            if (entry.linked.length && draw && plan.gachaName && draw.account !== plan.gachaName) {
                report('differentGachaAccount', { ...source, account: draw.account, expectedAccount: plan.gachaName });
            }
            entry.linked.forEach((link, linkIndex) => {
                if (!link || !Object.hasOwn(fields, link.t) || typeof link.n !== 'string') {
                    report('invalidImport', { importIndex, linkIndex, value: link });
                    return;
                }
                const matches = targets.get(key(link.t, link.n)) || [];
                const item = { source, count, link, importIndex, linkIndex, matches, account: draw?.account };
                group(bySource, key(rid, canonical), item);
                if (!matches.length) report('missingTarget', { ...source, link, importIndex, linkIndex });
                if (matches.length > 1) report('ambiguousTarget', { ...source, link, positions: matches.map((row) => row.position) });
                if (matches.length === 1) group(byTarget, matches[0], item);
            });
        });
        for (const [row, items] of byTarget) {
            if (items.length > 1) report('multipleSources', { list: row.list, position: row.position, original: row.original,
                sources: items.map(({ source, importIndex, linkIndex }) => ({ ...source, importIndex, linkIndex })) });
        }
        for (const items of bySource.values()) {
            const { source, count, account } = items[0];
            if (count && items.length > count) {
                report('multipleTargets', { ...source, count, links: items.map(({ link }) => link) });
                continue;
            }
            if (!count || account !== plan.gachaName) continue;
            // 舊存檔只存連結陣列，依其順序為可確認的連結分配連續序號。
            let k = 0;
            for (const { matches } of items) {
                if (matches.length === 1 && byTarget.get(matches[0]).length === 1) matches[0].from = { ...source, k: ++k };
            }
        }
    }

    function matchAccounts(plans, slots, draws, accounts, decisions, accountSelections, scope) {
        const names = new Set([...draws.values()].map(({ account }) => account));
        const reserved = new Set(slots.filter(({ data }) => data.schema === 2).map(({ data }) => data.ownedAccountId));
        const selectedIds = new Set(reserved);
        const selectedNames = new Set(accounts.filter(({ id }) => reserved.has(id)).flatMap(({ gachaNames }) => gachaNames));
        const claims = new Map();
        for (const plan of plans) {
            const { slotIndex, slotName, slotKey } = plan;
            if (!needsMigration(slots[slotIndex].data) || !Object.hasOwn(accountSelections, slotIndex)) continue;
            const selection = accountSelections[slotIndex];
            if (selection === null) continue;
            const { gachaName, accountId, create } = selection;
            if (gachaName !== null && (!names.has(gachaName) || selectedNames.has(gachaName))) {
                throw new Error('抽卡帳號無效或已對應另一個存檔：' + slotName);
            }
            // 手動選擇新帳號時，以存檔識別重找已寫入的帳號，避免中斷重跑時再建一個。
            const manualId = 'a_migration_' + Array.from(key(scope, slotKey, gachaName), (char) => char.codePointAt(0).toString(16)).join('-');
            const matches = accounts.filter((account) => gachaName !== null && account.gachaNames.includes(gachaName));
            const id = create ? manualId : accountId;
            const existing = accounts.find((account) => account.id === id);
            if (selectedIds.has(id) || (existing ? existing.state !== 'owned' : !create)) {
                throw new Error('持有帳號無法使用或已綁定：' + slotName);
            }
            if (matches.length && !matches.some((account) => account.id === id)) {
                throw new Error('抽卡帳號已有對應的持有帳號：' + slotName);
            }
            plan.accountId = id;
            plan.gachaName = gachaName;
            if (!existing) plan.createName = gachaName ?? slotName;
            if (gachaName !== null) selectedNames.add(gachaName);
            selectedIds.add(id);
        }
        const mappings = plans.filter(({ slotIndex }) => needsMigration(slots[slotIndex].data)
            && !Object.hasOwn(accountSelections, slotIndex)).map((plan) => {
            const binding = slots[plan.slotIndex].data.gachaAccount;
            const candidates = [...new Set([binding, plan.slotName])].filter((name) => names.has(name));
            const matches = accounts.filter(({ gachaNames }) => candidates.some((name) => gachaNames.includes(name)));
            const claimKeys = candidates.map((name) => key('name', name)).concat(matches.map(({ id }) => key('id', id)));
            for (const claim of claimKeys) group(claims, claim, plan.slotIndex);
            return { plan, binding, candidates, matches, claimKeys };
        });
        for (const { plan, binding, candidates, matches, claimKeys } of mappings) {
            const { slotIndex, slotName } = plan;
            const competingSlots = [...new Set(claimKeys.flatMap((claim) => claims.get(claim)))].filter((i) => i !== slotIndex);
            const [match] = matches;
            const taken = selectedNames.has(candidates[0]) || selectedIds.has(match?.id);
            if (candidates.length !== 1 || matches.length > 1 || competingSlots.length || taken || (match && match.state !== 'owned')) {
                const reason = !candidates.length ? 'unknownAccount' : candidates.length > 1 ? 'ambiguousAccount'
                    : competingSlots.length || taken ? 'sharedAccount' : matches.length > 1 ? 'multipleOwnedAccounts' : 'trashedAccount';
                decisions.push({ slotIndex, slotName, reason, binding: binding ?? null, candidates,
                    accountIds: matches.map(({ id }) => id), competingSlots });
            } else {
                plan.gachaName = candidates[0];
                plan.accountId = match?.id ?? null;
            }
        }
    }

    function planMigration({ slots, gachaRecords, existingRoster, roster, now = 0, rejectedPairings = [],
        accountSelections = {}, scope = '', idSeed = 'migration' }) {
        const owned = isNode ? require('../monster-strike-toolbox/shared/owned.js') : root.MSOwned;
        const pools = isNode ? require('../monster-strike-gacha-data/pools.js') : root.CharacterPools;
        const notes = isNode ? require('../monster-strike-gacha/notes.js') : root.GachaNotes;
        const sync = isNode ? require('../monster-strike-gacha/owned-sync.js') : root.GachaOwnedSync;
        if (!Array.isArray(slots) || !Array.isArray(gachaRecords) || !Number.isFinite(now)) throw new Error('搬移輸入格式無效');
        const fixes = roster?.nameFixes?.renames instanceof Map ? roster.nameFixes : pools.readNameFixes(roster?.nameFixes);
        const index = pools.buildCharacterIndex(roster, { fixes });
        const rename = (name) => pools.fixCharacterName(fixes, name);
        const lookupCid = (name) => owned.characterId(index, name, pools.lookupCharacter);
        const fromKey = ({ rid, name, k }) => key(rid, rename(name), k);
        const draws = indexDraws(gachaRecords, notes, sync, rename);
        const rejected = new Set(rejectedPairings);
        // 同帳號、同名稱的抽卡來源，由最早的紀錄開始（同日依輸入順序）。
        const pairIndex = new Map();
        for (const [rid, draw] of draws) {
            for (const [name, count] of draw.counts) group(pairIndex, key(draw.account, name), { rid, count, draw });
        }
        for (const list of pairIndex.values()) {
            list.sort((a, b) => (a.draw.date < b.draw.date ? -1 : a.draw.date > b.draw.date ? 1 : a.draw.order - b.draw.order));
        }
        const pairings = [];
        let nextRoster = existingRoster ?? owned.emptyRoster();
        const anomalies = [];
        const decisions = [];
        const occurrences = new Map();
        const plans = slots.map((slot, slotIndex) => {
            const slotKey = identifySlot(slot, slotIndex, occurrences);
            return slot.data.schema === 2
                ? { slotIndex, slotName: slot.name, positions: [], accountId: slot.data.ownedAccountId, gachaName: null }
                : inspectSlot(slot, slotIndex, slotKey, pools, lookupCid, anomalies);
        });
        matchAccounts(plans, slots, draws, nextRoster.accounts, decisions, accountSelections, scope);

        const usedIds = new Set([...nextRoster.accounts.map(({ id }) => id),
            ...Object.values(nextRoster.units).flatMap((list) => list.map(({ id }) => id))]);
        let sequence = 0;
        const newId = (prefix) => {
            let id;
            do { id = owned.makeId(prefix, idSeed + '_' + (++sequence)); } while (usedIds.has(id));
            usedIds.add(id);
            return id;
        };
        const newAccounts = [];
        const newUnits = [];
        const updatedUnits = [];
        const sources = new Map();
        const byMigration = new Map();
        const usedFrom = new Set();
        for (const [accountId, units] of Object.entries(nextRoster.units)) {
            for (const unit of units) {
                if (unit.mig) group(byMigration, unit.mig, { accountId, unit });
                if (unit.from) {
                    group(sources, fromKey(unit.from), { accountId, unit });
                    usedFrom.add(fromKey(unit.from));
                }
            }
        }
        for (const plan of plans) {
            const { slotIndex, gachaName } = plan;
            if (!needsMigration(slots[slotIndex].data)) continue;
            inspectLinks(plan, slots[slotIndex].data.gachaImports, draws, rename, anomalies);
            if (gachaName === null && !plan.accountId) continue;
            if (!plan.accountId || plan.createName) {
                plan.accountId ??= newId('a');
                usedIds.add(plan.accountId);
                nextRoster = owned.addAccount(nextRoster, { id: plan.accountId, name: plan.createName ?? gachaName, now });
                const account = { ...nextRoster.accounts.at(-1), gachaNames: gachaName === null ? [] : [gachaName] };
                nextRoster = { ...nextRoster, accounts: [...nextRoster.accounts.slice(0, -1), account] };
                newAccounts.push(account);
            } else if (gachaName !== null) {
                nextRoster = { ...nextRoster, accounts: nextRoster.accounts.map((account) => account.id === plan.accountId
                    && !account.gachaNames.includes(gachaName)
                    ? { ...account, gachaNames: [...account.gachaNames, gachaName], updatedAt: now } : account) };
            }
            const { accountId } = plan;
            for (const row of plan.positions) if (row.from) usedFrom.add(fromKey(row.from));
            // 沒有 from 且尚未建立的果實角色，與同帳號同名、還沒被連走的抽卡角色配對。
            const paired = new Map();
            for (const row of plan.positions) {
                if (row.from || byMigration.has(row.mig)) continue;
                const free = [];
                for (const { rid, count, draw } of pairIndex.get(key(gachaName, row.name)) || []) {
                    for (let k = 1; k <= count; k++) {
                        if (!usedFrom.has(fromKey({ rid, name: row.name, k }))) free.push({ rid, k, draw });
                    }
                }
                if (!free.length) continue;
                const { rid, k, draw } = free[0];
                const from = { rid, name: row.name, k };
                usedFrom.add(fromKey(from));
                const pairing = { key: row.mig, accountId, unitId: null, unitName: row.name, slotIndex, list: row.list,
                    position: row.position, original: row.original, from, date: draw.date, event: draw.event,
                    tag: draw.tag, candidates: free.length, rejected: rejected.has(row.mig) };
                pairings.push(pairing);
                if (!pairing.rejected) {
                    row.from = from;
                    paired.set(row.mig, pairing);
                }
            }
            for (const row of plan.positions) {
                const { list, position, original, from } = row;
                const candidates = byMigration.get(row.mig) ?? (from && !paired.has(row.mig) ? sources.get(fromKey(from)) : null);
                const [found] = candidates || [];
                if (found && (candidates.length > 1 || found.accountId !== accountId)) {
                    anomalies.push({ type: 'existingUnitConflict', slotIndex, list, position, original, from,
                        matches: candidates.map(({ accountId, unit }) => ({ accountId, unitId: unit.id })) });
                    continue;
                }
                if (found) {
                    row.unitId = found.unit.id;
                    if (row.tags.some((tag) => !found.unit.tags.includes(tag))) {
                        nextRoster = owned.setUnitTags(nextRoster, accountId, row.unitId, [...found.unit.tags, ...row.tags], now);
                        updatedUnits.push({ accountId, unit: nextRoster.units[accountId].find(({ id }) => id === row.unitId) });
                    }
                    if (found.unit.state === 'trashed') anomalies.push({ type: 'existingTrashedUnit', slotIndex, list,
                        position, original, unitId: row.unitId });
                    continue;
                }
                const id = newId('u');
                nextRoster = owned.addUnit(nextRoster, accountId, { id, name: row.name, cid: row.cid, now });
                const units = nextRoster.units[accountId];
                const unit = { ...units.at(-1), tags: row.tags, from, ...(from && !paired.has(row.mig) ? {} : { mig: row.mig }) };
                nextRoster = { ...nextRoster, units: { ...nextRoster.units, [accountId]: [...units.slice(0, -1), unit] } };
                newUnits.push({ accountId, unit });
                row.unitId = id;
                if (paired.has(row.mig)) paired.get(row.mig).unitId = id;
            }
        }

        const seen = new Map();
        for (const list of Object.values(nextRoster.units)) {
            for (const { from } of list) {
                if (from?.k >= 1) {
                    const id = key(from.rid, rename(from.name));
                    seen.set(id, (seen.get(id) || 0) + 1);
                }
            }
        }
        const pendingGacha = [...draws].flatMap(([rid, { account, counts }]) => [...counts].flatMap(([name, count]) => {
            const missing = count - (seen.get(key(rid, name)) || 0);
            return missing > 0 ? [{ account, rid, name, count: missing }] : [];
        }));
        const applyToSlot = plans.map(({ slotIndex, slotName, accountId, positions }) => ({ slotIndex, slotName, accountId,
            characters: positions.filter(({ list }) => list === 'main').map(({ unitId }) => unitId),
            storageCharacters: positions.filter(({ list }) => list === 'storage').map(({ unitId }) => unitId)
        }));
        return { slots: plans, newAccounts, newUnits, updatedUnits, roster: nextRoster, applyToSlot, anomalies, decisions, pendingGacha, pairings };
    }

    function applyMigration({ plan, slots }) {
        const report = { slots: [], orphans: [] };
        const migratedSlots = slots.map((slot, slotIndex) => {
            const { name: slotName, data } = slot;
            const converted = { unitFruits: 0, unitObtained: 0, storageUnitFruits: 0 };
            const summary = { slotIndex, slotName, status: 'unchanged', converted };
            report.slots.push(summary);
            if (data.schema === 2) return slot;
            if (!needsMigration(data)) {
                summary.status = 'empty';
                return slot;
            }

            const mapping = plan.applyToSlot[slotIndex];
            const planned = plan.slots[slotIndex];
            const mismatch = () => new Error('搬移計畫與存檔不符：第 ' + (slotIndex + 1) + ' 個「' + slotName + '」');
            if (mapping?.slotIndex !== slotIndex || mapping.slotName !== slotName || planned?.slotName !== slotName) throw mismatch();
            const { accountId, characters: units, storageCharacters: storageUnits } = mapping;
            const byList = {};
            for (const [list, field] of Object.entries(fields)) {
                const originals = data[field] ?? [];
                const ids = mapping[field];
                const rows = planned.positions.filter((row) => row.list === list);
                if (!Array.isArray(originals) || rows.length !== originals.length || ids.length !== rows.length
                    || rows.some(({ position, original, unitId }, i) => position !== i || original !== originals[i]
                        || unitId !== ids[i])) throw mismatch();
                const byOriginal = new Map();
                for (const { original, unitId } of rows) group(byOriginal, original, unitId);
                byList[list] = byOriginal;
            }

            // 待決帳號或缺少角色對應的存檔維持舊版，避免寫出不完整的 2.0 存檔。
            const ids = [...units, ...storageUnits];
            const ready = accountId && ids.every((id) => typeof id === 'string' && id)
                && new Set(ids).size === ids.length;
            const next = { ...data, schema: 2, ownedAccountId: accountId, units: units.slice(), storageUnits: storageUnits.slice() };
            for (const [field, target, list] of [
                ['fruitAssignments', 'unitFruits', 'main'],
                ['fruitObtained', 'unitObtained', 'main'],
                ['storageAssignments', 'storageUnitFruits', 'storage']
            ]) {
                const old = data[field] ?? {};
                if (typeof old !== 'object' || Array.isArray(old)) throw new Error('果實欄位格式無效：' + slotName + ' ' + field);
                const entries = [];
                for (const [oldKey, value] of Object.entries(old)) {
                    // 完整原字串只在各自清單內比對。重複鍵無法判定屬於哪一隻。
                    const matches = byList[list].get(oldKey);
                    if (matches?.length !== 1 || !matches[0]) {
                        report.orphans.push({ slotIndex, slotName, field, key: oldKey, value });
                    } else if (ready) {
                        entries.push([matches[0], Array.isArray(value) ? value.slice() : value]);
                    }
                }
                next[target] = Object.fromEntries(entries);
                converted[target] = entries.length;
            }
            summary.status = ready ? 'migrated' : 'pending';
            return ready ? { ...slot, data: next } : slot;
        });
        return { roster: plan.roster, slots: migratedSlots, report };
    }

    if (isNode) module.exports = { planMigration, applyMigration, needsMigration };
    else root.MSOwnedMigrate = { planMigration, applyMigration, needsMigration };
})(this);

