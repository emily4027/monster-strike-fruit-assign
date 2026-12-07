// 執行：node --test tests/
// 角色名稱顯示 (display.js)：只換畫面文字，不可改到資料
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createNameDisplay } = require('../display.js');
const { DATA_FIELDS } = require('../storage.js');
const { matchesUnitName } = require('../owned-slot.js');
const pools = require('../../monster-strike-gacha-data/pools.js');

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ROSTER = {
    characters: [
        { id: 1, name: '莫比烏斯', forms: [{ form: '獸神化', name: '夢世界的「掌握者」 莫比烏斯' }, { form: '真獸神化', tr: '夢之王 莫比烏斯' }] },
        { id: 2, name: '惡意', forms: [{ form: '獸神化', name: '<img src=x onerror="a()">' }] },
        { id: 3, name: '亞森', forms: [] },
        { id: 4, name: '聖女貞德', aliases: ['Jeanne'], forms: [{ form: '獸神化', name: '救世之大聖女 貞德' }, { form: '真獸神化', tr: '貞德・真' }] }
    ]
};
function make(mode = 'final', lib = pools, roster = ROSTER) {
    const d = createNameDisplay(lib, esc);
    if (roster) d.setRoster(JSON.parse(JSON.stringify(roster)));
    d.setMode(mode);
    return d;
}
const source = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8').replace(/\r\n/g, '\n');

test('換名：保留同名編號與註記，含空白的形態名稱原樣顯示', () => {
    const d = make('獸神化');
    assert.equal(d.nameText('莫比烏斯-2(同族)'), '夢世界的「掌握者」 莫比烏斯-2(同族)');
    assert.equal(d.nameHtml('莫比烏斯-2(同族)'),
        '<span class="shown-name" title="原名：莫比烏斯-2(同族)">夢世界的「掌握者」 莫比烏斯-2(同族)</span>');
});

test('形態名稱裡看不到原名時，原名另外寫出來；看得到就不重複', () => {
    const d = make('獸神化');
    assert.match(d.nameHtml('聖女貞德(戰型)'), /<span class="orig-name">聖女貞德\(戰型\)<\/span>$/);
    assert.equal(d.nameText('聖女貞德(戰型)'), '救世之大聖女 貞德(戰型)（原名：聖女貞德(戰型)）');
    assert.doesNotMatch(d.nameHtml('莫比烏斯'), /orig-name/);
});

test('譯名標「譯」，官方名稱不標', () => {
    assert.match(make('final').nameHtml('莫比烏斯'), /夢之王 莫比烏斯<span class="name-tr-badge"[^>]*>譯<\/span>/);
    assert.equal(make('final').nameText('莫比烏斯'), '夢之王 莫比烏斯（譯）');
    assert.equal(make('final').nameText('聖女貞德'), '貞德・真（譯，原名：聖女貞德）');
    assert.doesNotMatch(make('獸神化').nameHtml('莫比烏斯'), /譯/);
});

test('base、不認得的模式、查不到、沒有該形態、空值：和原本完全一樣', () => {
    for (const mode of ['base', '不存在的模式', null]) {
        const d = make(mode);
        for (const n of ['莫比烏斯(同族)', '<b>自訂</b>', '4星角A', '']) {
            assert.equal(d.nameHtml(n), esc(n));
            assert.equal(d.nameText(n), n);
            assert.equal(d.shownName(n), null);
        }
    }
    for (const n of ['4星角A', '亞森', '']) assert.equal(make('final').nameHtml(n), n);
    assert.equal(make('神化').nameText('莫比烏斯'), '莫比烏斯');
});

test('pools.js 沒載入、舊版沒有函式、名冊沒讀到：和原本完全一樣且不丟錯', () => {
    const old = { splitCharacterName: pools.splitCharacterName, buildCharacterIndex: pools.buildCharacterIndex };
    for (const d of [make('final', null), make('final', old), make('final', pools, null), make('final', pools, {})]) {
        assert.equal(d.nameHtml('莫比烏斯'), '莫比烏斯');
        assert.equal(d.nameText('莫比烏斯'), '莫比烏斯');
    }
    assert.deepEqual(make('final', old).modes, []);
    assert.deepEqual(make('final', null).modes, []);
    assert.equal(make('final', null).readMode(() => 'final'), false);
});

test('角色搜尋：本名、形態和別名可互搜，保留註記與常駐名稱的搜尋', () => {
    const d = make('base');
    const matches = (name, query) => matchesUnitName(name, query, d.characterNames);
    assert.equal(matches('聖女貞德', '救世之大聖女 貞德'), true);
    assert.equal(matches('救世之大聖女貞德-2(同族)', '聖女貞德'), true);
    assert.equal(matches('救世之大聖女貞德-2(同族)', ' jeanne '), true);
    assert.equal(matches('救世之大聖女貞德-2(同族)', '同族'), true);
    assert.equal(matches('一休-2(同族)', '一休'), true);
    assert.equal(matches('一休', '聖德太子'), false);
    assert.equal(matches('一休', '聖女貞德'), false);
});

test('pools.js 有角色查詢但尚無搜尋名稱函式，沿用原名搜尋', () => {
    const d = make('獸神化', { ...pools, characterNames: undefined });
    assert.equal(d.shownName('聖女貞德').name, '救世之大聖女 貞德');
    assert.equal(matchesUnitName('聖女貞德', '聖女貞德', d.characterNames), true);
    assert.equal(matchesUnitName('聖女貞德', '救世之大聖女', d.characterNames), false);
});

test('名冊裡的名稱與自訂名稱都跳脫', () => {
    const html = make('final').nameHtml('惡意') + make('final').nameHtml('<script>');
    assert.doesNotMatch(html, /<img|<script/);
    assert.match(html, /&lt;img src=x onerror=&quot;a\(\)&quot;&gt;/);
});

test('讀設定：回傳有沒有變，讀取丟例外用 base', () => {
    const d = make('base');
    const get = (k) => (k === pools.NAME_MODE_KEY ? 'final' : null);
    assert.equal(d.readMode(get), true);
    assert.equal(d.readMode(get), false);
    assert.equal(d.getMode(), 'final');
    assert.equal(d.readMode(() => { throw new Error('blocked'); }), true);
    assert.equal(d.getMode(), 'base');
    assert.equal(d.modeKey, 'ms.shared.nameMode');
});

test('不寫回資料：每個模式都畫過，凍結的資料沒被改、存檔內容逐字相同，設定不在存檔欄位裡', () => {
    const data = { characters: ['莫比烏斯(同族)', '聖女貞德'], storageCharacters: ['惡意'], fruitAssignments: { '莫比烏斯(同族)': ['速必'] } };
    Object.values(data).forEach(Object.freeze);
    const saved = JSON.stringify(data);
    const d = make('base');
    for (const m of pools.NAME_MODES) {
        d.setMode(m.value);
        [...data.characters, ...data.storageCharacters].forEach((n) => { d.nameHtml(n); d.nameText(n); });
        assert.equal(JSON.stringify(data), saved, m.value);
    }
    assert.equal(JSON.stringify(DATA_FIELDS).includes('nameMode'), false);
});

test('script.js：切換顯示的程式不碰存檔、草稿、資料，也不重畫表格', () => {
    const from = source.indexOf('function refreshNames()');
    const to = source.indexOf('function bindEvents()');
    assert.ok(from > 0 && to > from);
    const code = source.slice(from, to).replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /commit\(|saveData\(|recordHistory|draft|store\.|state\.|editRev|renderAll|renderTable|renderStorageTable|removeItem/i);
    assert.equal((code.match(/localStorage\.setItem/g) || []).length, 1);
});

test('script.js：換名函式只產生文字，不寫輸入框、data 屬性、選項值', () => {
    for (const line of source.split('\n')) {
        if (!/nameHtml\(|nameText\(|setNameCell\(|shownName\(/.test(line)) continue;
        const code = line.replace(/\/\/.*$/, '');
        assert.doesNotMatch(code, /\.value\s*=[^=]|dataset|setAttribute|data-[a-z]+="\$\{name(Html|Text)|state\.|customInput|downloadJson|saveData/, line);
    }
    // 選項的值 (第二個參數) 一律是原名，換名只出現在文字函式裡
    const calls = source.match(/addNameOption\([^;]+;/g);
    assert.equal(calls.length, 3);
    for (const c of calls) assert.doesNotMatch(c.split(',')[1], /nameText|nameHtml/, c);
});
