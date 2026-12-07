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
    const availableAccounts = (roster, slots, exceptId) => {
        const bound = new Set(slots.filter(({ id, data }) => id !== exceptId && isOwned(data)).map(({ data }) => data.ownedAccountId));
        return roster.accounts.filter(({ id, state }) => state === 'owned' && !bound.has(id)).sort((a, b) => a.order - b.order);
    };
    const unitLabel = (unit) => unit.name + (unit.tags.length ? '(' + unit.tags.join('、') + ')' : '');

    function numberUnits(units) {
        const counts = new Map();
        const totals = new Map();
        for (const { name } of units) totals.set(name, (totals.get(name) || 0) + 1);
        return new Map(units.map((unit) => {
            const count = (counts.get(unit.name) || 0) + 1;
            counts.set(unit.name, count);
            return [unit.id, totals.get(unit.name) > 1 ? '-' + count : ''];
        }));
    }

    function groupUnits(data, units) {
        const added = new Set([...data.units, ...data.storageUnits]);
        const groups = { available: [], added: [], unlinked: [], trashed: [] };
        for (const unit of units) {
            const group = unit.state === 'trashed' ? 'trashed' : added.has(unit.id) ? 'added' : unit.from === null ? 'unlinked' : 'available';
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

    const api = { fields, legacyFields, isOwned, empty, validate, pack, view, activeAccount, availableAccounts,
        unitLabel, numberUnits, groupUnits, addUnits, removeUnit, runMigration };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.FruitOwnedSlot = api;
})(this);
