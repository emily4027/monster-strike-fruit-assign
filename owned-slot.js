// 2.0 存檔邏輯。瀏覽器使用 FruitOwnedSlot，Node 可直接載入測試。
(function (root) {
    'use strict';

    const fields = ['schema', 'ownedAccountId', 'units', 'storageUnits', 'unitFruits', 'unitObtained', 'storageUnitFruits'];
    const aliases = {
        characters: 'units', storageCharacters: 'storageUnits', fruitAssignments: 'unitFruits',
        fruitObtained: 'unitObtained', storageAssignments: 'storageUnitFruits'
    };
    const legacyFields = [...Object.keys(aliases), 'gachaImports', 'gachaAccount'];
    const fruitFields = ['unitFruits', 'unitObtained', 'storageUnitFruits'];
    const isOwned = (data) => data?.schema === 2;
    const empty = (ownedAccountId) => ({
        schema: 2, ownedAccountId, units: [], storageUnits: [], unitFruits: {}, unitObtained: {}, storageUnitFruits: {}
    });

    function validate(data) {
        const validIds = (value) => Array.isArray(value) && value.every((id) => typeof id === 'string' && /^u_[\w-]+$/.test(id));
        if (!/^a_[\w-]+$/.test(data.ownedAccountId ?? '') || typeof data.ownedAccountId !== 'string'
            || !validIds(data.units) || !validIds(data.storageUnits)
            || new Set([...data.units, ...data.storageUnits]).size !== data.units.length + data.storageUnits.length
            || fruitFields.some((field) => {
                const map = data[field];
                const type = field === 'unitObtained' ? 'boolean' : 'string';
                return !map || typeof map !== 'object' || Array.isArray(map)
                    || Object.entries(map).some(([id, values]) => !/^u_[\w-]+$/.test(id) || !Array.isArray(values)
                        || values.some((value) => value != null && typeof value !== type));
            })) throw new Error('2.0 存檔格式無效');
        return data;
    }

    function pack(data) {
        if (!isOwned(data)) return data;
        const packed = { ...data };
        for (const field of fruitFields) {
            packed[field] = Object.fromEntries(Object.entries(data[field]).map(([id, values]) =>
                [id, Array.from(values, (value) => value ?? null)]));
        }
        return packed;
    }

    // 既有果實操作可沿用欄位，所有索引都是 unit id；舊欄位只供備份。
    function view(data) {
        if (!isOwned(data)) return data;
        const state = { ...data };
        const legacy = {};
        for (const field of legacyFields) {
            if (Object.hasOwn(state, field)) legacy[field] = state[field];
            delete state[field];
        }
        Object.defineProperty(state, 'legacy', { value: legacy });
        for (const [alias, field] of Object.entries(aliases)) {
            Object.defineProperty(state, alias, {
                get: () => state[field],
                set: (value) => { state[field] = value; }
            });
        }
        return state;
    }

    const activeAccount = (roster, id) => roster?.accounts.find((account) => account.id === id && account.state === 'owned');
    const hasBinding = (slots, accountId, exceptId) => slots.some(({ id, data }) =>
        id !== exceptId && isOwned(data) && data.ownedAccountId === accountId);
    const availableAccounts = (roster, slots, exceptId) => {
        const bound = new Set(slots.filter(({ id, data }) => id !== exceptId && isOwned(data)).map(({ data }) => data.ownedAccountId));
        return roster.accounts.filter(({ id, state }) => state === 'owned' && !bound.has(id)).sort((a, b) => a.order - b.order);
    };
    const unitLabel = (unit) => unit.name + (unit.tags.length ? '(' + unit.tags.join('、') + ')' : '');
    const referenceIds = (data) => [...new Set([...data.units, ...data.storageUnits,
        ...fruitFields.flatMap((field) => Object.keys(data[field]))])];
    const sourceKey = ({ rid, name, k }) => JSON.stringify([rid, name, k]);

    // 先解析全部引用，確認只有一個帳號且沒有兩隻併成同一隻，才產生可寫入的存檔。
    function resolveBinding(data, roster, local) {
        validate(data);
        const rows = Object.entries(roster.units).flatMap(([accountId, units]) =>
            units.map((unit) => ({ accountId, unit })));
        const byId = new Map();
        for (const row of rows) {
            const id = row.unit.id;
            if (!byId.has(id)) byId.set(id, []);
            byId.get(id).push(row);
        }
        const localUnits = new Map((local?.units[data.ownedAccountId] || []).map((unit) => [unit.id, unit]));
        const ids = new Map();
        const accounts = new Set();
        for (const id of referenceIds(data)) {
            let matches = byId.get(id) ?? [];
            if (!matches.length) {
                const original = localUnits.get(id);
                matches = original ? rows.filter(({ unit }) =>
                    (original.from && unit.from && sourceKey(original.from) === sourceKey(unit.from))
                    || (original.mig && original.mig === unit.mig)) : [];
            }
            if (matches.length !== 1) throw new Error('無法確認存檔的角色對應（' + id + '）。');
            const [{ accountId, unit }] = matches;
            accounts.add(accountId);
            ids.set(id, unit.id);
        }
        if (accounts.size > 1 || new Set(ids.values()).size !== ids.size) {
            throw new Error('存檔角色分屬不同帳號，或有多個角色對到同一隻。');
        }
        let accountId = accounts.values().next().value ?? data.ownedAccountId;
        if (!accounts.size && !activeAccount(roster, accountId)) {
            const names = local?.accounts.find(({ id }) => id === accountId)?.gachaNames ?? [];
            const matches = roster.accounts.filter((account) =>
                account.state === 'owned' && account.gachaNames.some((name) => names.includes(name)));
            if (matches.length === 1) accountId = matches[0].id;
        }
        if (!activeAccount(roster, accountId) || (!local && accountId !== data.ownedAccountId)) {
            throw new Error('目前的持有清單找不到此存檔綁定的帳號。');
        }
        if (accountId === data.ownedAccountId && [...ids].every(([from, to]) => from === to)) return data;
        const next = { ...data, ownedAccountId: accountId, units: data.units.map((id) => ids.get(id)),
            storageUnits: data.storageUnits.map((id) => ids.get(id)) };
        for (const field of fruitFields) {
            next[field] = Object.fromEntries(Object.entries(data[field]).map(([id, value]) => [ids.get(id), value]));
        }
        return next;
    }

    function withSnapshot(data, roster) {
        if (!isOwned(data)) return data;
        const account = roster?.accounts.find(({ id }) => id === data.ownedAccountId);
        return account ? { ...data, ownedSnapshot: { account, units: roster.units[account.id] || [] } } : data;
    }

    function readSnapshot(data) {
        const { account, units } = data.ownedSnapshot ?? {};
        const validRow = (row, pattern) => row && typeof row.id === 'string' && pattern.test(row.id)
            && typeof row.name === 'string' && row.name.trim() && ['owned', 'trashed'].includes(row.state)
            && Number.isFinite(row.updatedAt);
        const strings = (values) => Array.isArray(values) && values.every((value) => typeof value === 'string');
        if (!validRow(account, /^a_[\w-]+$/) || account.id !== data.ownedAccountId || account.state !== 'owned'
            || !strings(account.gachaNames) || !Number.isSafeInteger(account.order)
            || !Array.isArray(units) || units.some((unit) => !validRow(unit, /^u_[\w-]+$/)
                || !strings(unit.tags) || !Number.isFinite(unit.createdAt)
                || (unit.cid !== null && (typeof unit.cid !== 'string' || !/^c\d+$/.test(unit.cid)))
                || (unit.mig !== undefined && typeof unit.mig !== 'string')
                || (unit.from !== null && (!unit.from || typeof unit.from.rid !== 'string'
                    || typeof unit.from.name !== 'string' || !Number.isSafeInteger(unit.from.k) || unit.from.k < 1)))) {
            throw new Error('備份沒有可用的持有帳號與角色快照。');
        }
        const ids = new Set(units.map(({ id }) => id));
        if (ids.size !== units.length || referenceIds(data).some((id) => !ids.has(id))) {
            throw new Error('備份快照缺少存檔引用的角色，或角色識別字重複。');
        }
        const { id, name, state, order, gachaNames, updatedAt } = account;
        return { account: { id, name, state, order, gachaNames, updatedAt },
            units: units.map(({ id, name, cid, tags, from, state, createdAt, updatedAt, mig }) => ({
                id, name, cid, tags, from: from && { rid: from.rid, name: from.name, k: from.k },
                state, createdAt, updatedAt, ...(mig === undefined ? {} : { mig })
            })) };
    }

    function restoreSnapshot(owned, roster, snapshot) {
        const { account, units } = snapshot;
        if (roster.accounts.some(({ id }) => id === account.id)) return roster;
        const existing = new Set(Object.values(roster.units).flatMap((list) => list.map(({ id }) => id)));
        if (units.some(({ id }) => existing.has(id))) throw new Error('備份內的角色識別字已屬於其他帳號。');
        return owned.mergeRoster(roster, { accounts: [...roster.accounts, account],
            units: { ...roster.units, [account.id]: units } }, roster);
    }

    function trashUnboundAccount(owned, roster, slots, id, now) {
        if (!activeAccount(roster, id) || hasBinding(slots, id) || roster.units[id]?.length) return roster;
        return owned.trashAccount(roster, id, now);
    }

    function reloadLocalSlot(key, slotKey, unsaved, { reload, warn }) {
        if (key !== slotKey) return;
        if (unsaved) warn();
        else reload();
    }

    function numberUnits(units) {
        const counts = new Map();
        const totals = new Map();
        const key = ({ name, tags }) => JSON.stringify([name, [...tags].sort()]);
        for (const unit of units) {
            const label = key(unit);
            totals.set(label, (totals.get(label) || 0) + 1);
        }
        return new Map(units.map((unit) => {
            const label = key(unit);
            const count = (counts.get(label) || 0) + 1;
            counts.set(label, count);
            return [unit.id, totals.get(label) > 1 ? '-' + count : ''];
        }));
    }

    function joinUnitLabels(units, displayName) {
        const rows = units.map((unit) => ({ ...unit, name: displayName(unit.name) }));
        const numbers = numberUnits(rows.map((row) => ({ ...row, tags: [] })));
        return new Map(rows.map((row) => {
            const number = numbers.get(row.id);
            return [row.id, unitLabel(row) + (number ? `（第 ${number.slice(1)} 隻）` : '')];
        }));
    }

    function joinRecordTitle({ date, event }) {
        let name = String(event || '').trim();
        if (date) {
            const [year, month] = date.split('-');
            const prefix = new RegExp(`^${year}\\s*[-/年]\\s*0?${Number(month)}(?!\\d)\\s*月?\\s*[·:：-]?\\s*`);
            name = name.replace(prefix, '');
        }
        return [date?.replaceAll('-', '/'), name].filter(Boolean).join(' · ');
    }

    function joinMonths(units, draws) {
        const records = new Map();
        for (const unit of units) {
            const rid = unit.from ? String(unit.from.rid) : null;
            if (!records.has(rid)) {
                const draw = draws?.get(rid);
                const date = /^\d{4}-(?:0[1-9]|1[0-2])-\d{2}$/.test(draw?.date) ? draw.date : '';
                records.set(rid, { rid, date, title: joinRecordTitle({ date, event: draw?.event }), units: [] });
            }
            records.get(rid).units.push(unit);
        }
        const months = new Map();
        for (const record of [...records.values()].sort((a, b) => b.date.localeCompare(a.date))) {
            const month = record.date.slice(0, 7) || (record.rid === null ? '無抽卡來源' : '讀不到抽卡日期');
            if (!months.has(month)) months.set(month, []);
            months.get(month).push(record);
        }
        if (months.has('無抽卡來源')) {
            const unlinked = months.get('無抽卡來源');
            months.delete('無抽卡來源');
            months.set('無抽卡來源', unlinked);
        }
        return months;
    }

    // 回傳命中的名稱：本名或顯示名稱命中回傳 ''，靠形態名／別名命中回傳那個名稱，沒命中回傳 null
    function joinMatchName(unit, query, displayName, namesOf) {
        const term = query.trim().toLowerCase();
        const hit = (text) => typeof text === 'string' && text.toLowerCase().includes(term);
        if (hit(unit.name) || hit(displayName(unit.name))) return '';
        return (namesOf?.(unit.name) || []).find(hit) ?? null;
    }

    function matchesJoinUnit(unit, query, displayName, namesOf) {
        return joinMatchName(unit, query, displayName, namesOf) !== null;
    }

    function matchesUnitName(name, query, namesOf) {
        const term = query.trim().toLowerCase();
        return name.toLowerCase().includes(term)
            || (namesOf?.(name) || []).some((candidate) => candidate.toLowerCase().includes(term));
    }

    function groupUnits(data, units) {
        const added = new Set([...data.units, ...data.storageUnits]);
        const groups = { pending: [], added: [], trashed: [] };
        for (const unit of units) {
            const group = unit.state === 'trashed' ? 'trashed' : added.has(unit.id) ? 'added' : 'pending';
            groups[group].push(unit);
        }
        return groups;
    }

    const listField = (target) => target === 'storage' ? 'storageUnits' : 'units';

    function addUnits(data, units, ids, target) {
        const field = listField(target);
        const available = new Set(units.filter(({ state }) => state === 'owned').map(({ id }) => id));
        const added = new Set([...data.units, ...data.storageUnits]);
        const fresh = [...new Set(ids)].filter((id) => available.has(id) && !added.has(id));
        return { ...data, [field]: [...data[field], ...fresh] };
    }

    function removeUnit(data, id, target) {
        const field = listField(target);
        const next = { ...data, [field]: data[field].filter((unitId) => unitId !== id) };
        for (const fruitField of target === 'storage' ? ['storageUnitFruits'] : ['unitFruits', 'unitObtained']) {
            next[fruitField] = { ...data[fruitField] };
            delete next[fruitField][id];
        }
        return next;
    }

    async function runMigration({ store, base, plan, result, originalSlots, writeSlot, sameRoster }) {
        try {
            await store.update((latest) => {
                if (!sameRoster(latest, base)) throw new Error('持有清單已更新，請重新預覽。');
                return plan.roster;
            });
        } catch (error) {
            throw new Error('寫入持有清單失敗：' + error.message, { cause: error });
        }
        let saved = 0;
        for (const [index, slot] of result.slots.entries()) {
            const original = originalSlots[index];
            if (slot === original) continue;
            try {
                await writeSlot(slot, original);
                saved++;
            } catch (error) {
                throw new Error('寫入存檔「' + slot.name + '」失敗（本次已寫入 ' + saved + ' 個）：' + error.message, { cause: error });
            }
        }
    }

    const api = { fields, legacyFields, isOwned, empty, validate, pack, view, activeAccount, hasBinding, availableAccounts,
        resolveBinding, withSnapshot, readSnapshot, restoreSnapshot, trashUnboundAccount, reloadLocalSlot,
        unitLabel, numberUnits, joinUnitLabels, joinRecordTitle, joinMonths, joinMatchName, matchesJoinUnit, matchesUnitName,
        groupUnits, addUnits, removeUnit, runMigration };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.FruitOwnedSlot = api;
})(this);
