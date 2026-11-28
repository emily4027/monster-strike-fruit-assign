// 登入後「還沒存到雲端」的修改，在這台裝置上的本機保底 (草稿)。
// 這裡只放純函式與可注入 storage 的草稿存取，不碰畫面與 Firebase，node 可直接測試 (tests/drafts.test.js)。
const FruitDrafts = (() => {
    const DRAFT_PREFIX = 'cloud_draft_';
    const DRAFT_VERSION = 1;
    const MAX_ATTEMPTS = 10;   // 送出過、但不確定成功與否的版本，只留最後這幾筆

    // 預設比對的欄位：和 storage.js 的 DATA_FIELDS 相同 (瀏覽器由 storage.js 先載入)
    const defaultFields = () => (typeof FruitStorage !== 'undefined' ? FruitStorage : require('./storage.js')).DATA_FIELDS;

    // ---- 雲端版本 (從 script.js 搬來，行為不變；多認得 Timestamp 轉成 JSON 後的 seconds 物件) ----
    const stampOf = (value) => {
        if (!value) return null;
        if (typeof value.toMillis === 'function') return value.toMillis();
        if (typeof value === 'object' && !(value instanceof Date)) {
            const seconds = typeof value.seconds === 'number' ? value.seconds : value._seconds;
            const nanos = typeof value.nanoseconds === 'number' ? value.nanoseconds : (value._nanoseconds || 0);
            if (typeof seconds === 'number') return seconds * 1000 + Math.floor(nanos / 1e6);
        }
        const ms = new Date(value).getTime();
        return Number.isNaN(ms) ? null : ms;
    };
    const versionOf = (data) => (data
        ? { exists: true, version: Number.isInteger(data.version) ? data.version : null, stamp: stampOf(data.lastUpdated) }
        : { exists: false });
    const isSameVersion = (a, b) => !!a && !!b && a.exists === b.exists && (!a.exists || (a.version === b.version && a.stamp === b.stamp));

    // ---- 內容比對 ----
    // 鍵順序無關的序列化 (undefined 的欄位視為不存在，和 JSON 一樣)
    const stableStringify = (value) => {
        if (Array.isArray(value)) return `[${value.map((item) => (item === undefined ? 'null' : stableStringify(item))).join(',')}]`;
        if (value && typeof value === 'object') {
            const parts = Object.keys(value).sort()
                .filter((key) => value[key] !== undefined)
                .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
            return `{${parts.join(',')}}`;
        }
        const text = JSON.stringify(value);
        return text === undefined ? 'null' : text;
    };

    // 只比資料欄位 (不含 version / lastUpdated)；normalize 用來套用和 applyData 相同的預設值補齊
    const sameContent = (a, b, fields = defaultFields(), normalize = (data) => data) => {
        if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
        const left = normalize(a);
        const right = normalize(b);
        return fields.every((field) => stableStringify(left[field]) === stableStringify(right[field]));
    };

    // ---- 判斷草稿能不能蓋回雲端 ----
    // 雲端現在的版本是不是「這份修改認得的」：等於修改當初的基底，或等於這份修改自己送出過的某一版
    const isKnownVersion = (cloudVersion, base, attempts) => {
        if (!cloudVersion) return false;
        if (base && isSameVersion(cloudVersion, base)) return true;
        if (!cloudVersion.exists || !Array.isArray(attempts)) return false;
        return attempts.some((a) => a && a.version === cloudVersion.version && a.stamp === cloudVersion.stamp);
    };

    // cloudData 為雲端目前的文件資料 (沒有這份文件時為 null)
    // same：內容已經一樣；apply：雲端沒被別人動過，可以套用草稿；conflict：雲端已被別處改過
    const decideDraft = (draft, cloudData, { fields, normalize } = {}) => {
        if (cloudData && sameContent(draft.data, cloudData, fields, normalize)) return 'same';
        return isKnownVersion(versionOf(cloudData), draft.base, draft.attempts) ? 'apply' : 'conflict';
    };

    // 同一個存檔有多份草稿 (不同分頁留下的)：取最後儲存的一份，其餘交給呼叫端當備份處理
    const pickNewest = (drafts) => {
        if (!drafts || drafts.length === 0) return { chosen: null, rest: [] };
        let chosen = drafts[0];
        for (const draft of drafts.slice(1)) {
            if (draft.savedAt > chosen.savedAt || (draft.savedAt === chosen.savedAt && (draft.rev || 0) > (chosen.rev || 0))) chosen = draft;
        }
        return { chosen, rest: drafts.filter((draft) => draft !== chosen) };
    };

    const appendAttempt = (attempts, attempt, max = MAX_ATTEMPTS) => {
        const list = Array.isArray(attempts) ? attempts : [];
        const merged = list.some((a) => a && a.version === attempt.version && a.stamp === attempt.stamp) ? [...list] : [...list, attempt];
        return merged.slice(-max);
    };

    // ---- 草稿存取 ----
    const draftKey = (pageId, uid, slot) => `${DRAFT_PREFIX}${pageId}_${uid}_${slot}`;

    // 以值裡的欄位為準，不從 key 反推；格式不對回傳 null
    const parseDraft = (key, raw) => {
        try {
            const value = JSON.parse(raw);
            if (!value || typeof value !== 'object' || value.v !== DRAFT_VERSION) return null;
            if (typeof value.uid !== 'string' || typeof value.slot !== 'string' || typeof value.pageId !== 'string') return null;
            if (!value.data || typeof value.data !== 'object' || Array.isArray(value.data)) return null;
            return {
                ...value,
                key,
                rev: Number.isInteger(value.rev) ? value.rev : 0,
                savedAt: Number.isFinite(value.savedAt) ? value.savedAt : 0,
                attempts: Array.isArray(value.attempts) ? value.attempts : [],
                base: value.base && typeof value.base === 'object' ? value.base : null
            };
        } catch (e) {
            return null;
        }
    };

    // store 是 storage.js createStore 的回傳值 (寫入失敗時由呼叫端傳入自己的 onWriteFailure)
    function createDraftStore(store, now = Date.now) {
        const list = (uid) => {
            const items = [];
            for (const key of store.keys()) {
                if (!key.startsWith(DRAFT_PREFIX)) continue;
                const raw = store.get(key);
                const draft = raw ? parseDraft(key, raw) : null;
                if (draft && draft.uid === uid) items.push(draft);
            }
            return items;
        };

        // 寫入失敗 (空間已滿、無法存取) 回傳 false，不丟例外
        const write = ({ uid, slot, pageId, rev, base, attempts, data }) => {
            try {
                const value = {
                    v: DRAFT_VERSION, uid, slot, pageId, rev, base,
                    attempts: (attempts || []).slice(-MAX_ATTEMPTS), savedAt: now(), data
                };
                return store.set(draftKey(pageId, uid, slot), JSON.stringify(value)) === true;
            } catch (e) {
                return false;
            }
        };

        const remove = (key) => store.remove(key);

        // 移除某帳號某存檔的草稿 (pageIds 有給時只刪那幾個分頁的)；回傳刪掉幾份
        const removeSlot = (uid, slot, pageIds) => {
            let count = 0;
            for (const draft of list(uid)) {
                if (draft.slot !== slot) continue;
                if (Array.isArray(pageIds) && !pageIds.includes(draft.pageId)) continue;
                store.remove(draft.key);
                count++;
            }
            return count;
        };

        return { list, write, remove, removeSlot };
    }

    return {
        DRAFT_PREFIX, DRAFT_VERSION, MAX_ATTEMPTS,
        stampOf, versionOf, isSameVersion, stableStringify, sameContent, isKnownVersion,
        decideDraft, pickNewest, appendAttempt, draftKey, createDraftStore
    };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = FruitDrafts;
