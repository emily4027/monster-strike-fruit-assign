// 抽卡紀錄改名的猜測要先問，與本機頭像 (取 script.js 標記之間的實際程式碼)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8').replace(/\r\n/g, '\n');
const pick = (name) => {
    const m = source.match(new RegExp(`${name}_BEGIN\\n([\\s\\S]*?)// ${name}_END`));
    assert.ok(m, `script.js 找不到 ${name} 標記`);
    return m[1];
};
const sandbox = {};
vm.runInNewContext(`${pick('GACHA_PARSE')}${pick('GACHA_GUESS')}
    this.find = findRenameGuesses; this.apply = applyRenameGuess; this.group = groupRenameGuesses;`, sandbox);
const { find, apply, group } = sandbox;

const entry = (rid, name, extra = {}) => ({ rid, name, linked: [{ n: name, t: 'main', d: '' }], trashed: 0, ...extra });
const brief = (guesses) => [...guesses].map((g) => `${g.rid}:${g.from}>${g.to}`);

test('一對一才列出來問，列出時不動任何狀態', () => {
    const imports = [entry('1', 'Alpha')];
    const before = JSON.stringify(imports);
    assert.deepEqual(brief(find([{ id: 1, notes: 'Beta' }], imports)), ['1:Alpha>Beta']);
    assert.equal(JSON.stringify(imports), before);
    assert.deepEqual(brief(find([{ id: 1, notes: 'Beta、Gamma' }], imports)), []);
    assert.deepEqual(brief(find([{ id: 1, notes: 'Alpha、Beta' }], imports)), []);
});

test('接回：對應移到新名字，之後不再問', () => {
    const imports = [entry('1', 'Alpha')];
    const records = [{ id: 1, notes: 'Beta' }];
    assert.ok(apply(imports, find(records, imports)[0], 'join'));
    assert.equal(imports.length, 1);
    assert.equal(imports[0].name, 'Beta');
    assert.equal(imports[0].linked[0].n, 'Alpha');
    assert.equal(find(records, imports).length, 0);
});

test('當成新角色：對應不動，同一組不再問，再改成別的名字會再問', () => {
    const imports = [entry('1', 'Alpha')];
    const records = [{ id: 1, notes: 'Beta' }];
    assert.ok(apply(imports, find(records, imports)[0], 'new'));
    assert.deepEqual(JSON.parse(JSON.stringify(imports)), [entry('1', 'Alpha'), { rid: '1', name: 'Beta', linked: [], trashed: 0 }]);
    assert.equal(find(records, imports).length, 0);
    assert.deepEqual(brief(find([{ id: 1, notes: 'Gamma' }], imports)), ['1:Alpha>Gamma']);
});

test('只丟過垃圾桶的也會問；空的狀態不算', () => {
    assert.equal(find([{ id: 1, notes: 'Beta' }], [entry('1', 'Alpha', { linked: [], trashed: 1 })]).length, 1);
    assert.equal(find([{ id: 1, notes: 'Beta' }], [entry('1', 'Alpha', { linked: [] })]).length, 0);
});

test('回答時狀態已被換掉：不寫入', () => {
    const guess = { rid: '1', from: 'Alpha', to: 'Beta' };
    assert.equal(apply([], guess, 'join'), false);
    const imports = [entry('1', 'Alpha'), entry('1', 'Beta')];
    assert.equal(apply(imports, guess, 'join'), false);
    assert.equal(imports[0].name, 'Alpha');
});

test('同樣的舊名與新名合成一組', () => {
    const groups = group([
        { rid: '1', from: 'A', to: 'B' }, { rid: '2', from: 'A', to: 'B' }, { rid: '3', from: 'A', to: 'C' }
    ]);
    assert.deepEqual([...groups].map((g) => g.length), [2, 1]);
});

test('沒頭像時在本機產生，不連外站、特殊字元會跳脫', () => {
    const box = { escapeHtml: (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') };
    vm.runInNewContext(`${pick('AVATAR')}; this.avatar = initialsAvatar;`, box);
    const svg = (name) => decodeURIComponent(box.avatar(name).replace('data:image/svg+xml,', ''));
    assert.match(svg('Ong Vic'), />OV<\/text>/);
    assert.match(svg('測試員'), />測試<\/text>/);
    assert.match(svg(''), />US<\/text>/);
    assert.match(svg('<b>'), />&lt;B<\/text>/);
    assert.match(svg('😀x'), />😀X<\/text>/);
    assert.ok(!source.includes('ui-avatars.com'));
});
