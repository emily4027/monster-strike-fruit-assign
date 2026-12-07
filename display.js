// =====================================================
// 角色名稱顯示：把角色名稱換成要顯示的形態名稱 (純函式，只產生畫面文字，不改任何傳入的資料)
// 換名規則與模式清單由角色圖鑑的 pools.js (displayCharacterName、NAME_MODES) 提供，這裡不放副本
// 瀏覽器：window.FruitDisplay；Node (測試)：require('./display.js')
// =====================================================
(function (root) {
    'use strict';

    // lib：window.CharacterPools (可能沒載入或是沒有這些函式的舊版，此時一律不換名)
    function createNameDisplay(lib, escapeHtml) {
        const ready = !!lib && typeof lib.buildCharacterIndex === 'function' && typeof lib.displayCharacterName === 'function'
            && typeof lib.readNameMode === 'function' && Array.isArray(lib.NAME_MODES) && !!lib.NAME_MODE_KEY;
        let index = null;
        let mode = 'base';

        // 要換成的名稱 → { name, translated }；不用換 (base、沒有名冊、查不到、名稱一樣) 回傳 null
        function shownName(name) {
            if (!index || mode === 'base' || !name) return null;
            const shown = lib.displayCharacterName(index, name, mode);
            return shown && shown.name && shown.name !== name ? shown : null;
        }

        // 名稱的 HTML：不用換時就是跳脫後的原名
        //   形態名稱裡看不到原名時，下面多一行原名 (手機沒有滑鼠提示，也看得到)
        function nameHtml(name) {
            const shown = shownName(name);
            if (!shown) return escapeHtml(name);
            const badge = shown.translated ? '<span class="name-tr-badge" title="非官方譯名">譯</span>' : '';
            const original = shown.name.includes(name) ? '' : `<span class="orig-name">${escapeHtml(name)}</span>`;
            return `<span class="shown-name" title="原名：${escapeHtml(name)}">${escapeHtml(shown.name)}${badge}</span>${original}`;
        }

        // 名稱的純文字 (下拉選單選項、視窗訊息)：譯名與原名寫在後面的括號裡
        function nameText(name) {
            const shown = shownName(name);
            if (!shown) return name;
            const notes = [];
            if (shown.translated) notes.push('譯');
            if (!shown.name.includes(name)) notes.push(`原名：${name}`);
            return shown.name + (notes.length ? `（${notes.join('，')}）` : '');
        }

        return {
            modes: ready ? lib.NAME_MODES : [],
            modeKey: ready ? lib.NAME_MODE_KEY : null,
            hasRoster: () => !!index,
            getMode: () => mode,
            characterNames: (name) => lib?.characterNames?.(index, name) ?? [name],
            setRoster(roster) { index = ready && roster ? lib.buildCharacterIndex(roster) : null; },
            // get：讀設定的函式 (key → 字串或 null)。回傳模式有沒有變
            readMode(get) {
                const next = ready ? lib.readNameMode(get) : 'base';
                const changed = next !== mode;
                mode = next;
                return changed;
            },
            // 選了新的模式 (不認得就當 base)
            setMode(value) { mode = ready && lib.NAME_MODES.some((m) => m.value === value) ? value : 'base'; },
            shownName, nameHtml, nameText
        };
    }

    const api = { createNameDisplay };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.FruitDisplay = api;
})(this);
