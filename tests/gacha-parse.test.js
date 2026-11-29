// 抽卡紀錄解析：數量不截斷；待匯入列分批 (取 script.js 標記之間的實際程式碼)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8').replace(/\r\n/g, '\n');
const block = source.match(/GACHA_PARSE_BEGIN\n([\s\S]*?)\/\/ GACHA_PARSE_END/);
assert.ok(block, 'script.js 找不到 parseGachaCharacters 標記');
const sandbox = {};
vm.runInNewContext(`${block[1]}; this.parse = parseGachaCharacters; this.batch = pendingBatch;`, sandbox);
const parse = (notes) => JSON.parse(JSON.stringify(sandbox.parse(notes)));
const batch = (left) => ({ ...sandbox.batch(left) });

test('數量照實讀，不截到 99', () => {
    assert.deepEqual(parse('角色*99'), [{ name: '角色', count: 99 }]);
    assert.deepEqual(parse('角色*100'), [{ name: '角色', count: 100 }]);
    assert.deepEqual(parse('Alpha*250、Beta'), [{ name: 'Alpha', count: 250 }, { name: 'Beta', count: 1 }]);
    assert.deepEqual(parse('120新春'), [{ name: '新春', count: 120 }]);
    assert.deepEqual(parse('杏子α、*150'), [{ name: '杏子α', count: 150 }]);
    assert.deepEqual(parse('角色150隻'), [{ name: '角色', count: 150 }]);
});

test('原本的寫法結果不變', () => {
    assert.deepEqual(parse('虹夏*3、麒麟兒*2'), [{ name: '虹夏', count: 3 }, { name: '麒麟兒', count: 2 }]);
    assert.deepEqual(parse('3抽、11顆、無、9'), []);
    assert.deepEqual(parse('光屬8、9、*2'), [{ name: '光屬8', count: 1 }]);
    assert.deepEqual(parse('8號'), [{ name: '8號', count: 1 }]);
    assert.deepEqual(parse('甲、甲*2'), [{ name: '甲', count: 3 }]);
    assert.deepEqual(parse('甲*0'), []);
});

test('誇張的數量不會變成無限大', () => {
    const [{ count }] = parse(`甲*${'9'.repeat(400)}`);
    assert.equal(count, Number.MAX_SAFE_INTEGER);
});

test('待匯入列：一次最多 99 列，其餘記在 more', () => {
    assert.deepEqual(batch(-1), { rows: 0, more: 0 });
    assert.deepEqual(batch(99), { rows: 99, more: 0 });
    assert.deepEqual(batch(100), { rows: 99, more: 1 });
    assert.deepEqual(batch(1e9), { rows: 99, more: 1e9 - 99 });
});
