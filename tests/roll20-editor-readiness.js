const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
function extract(source, name) {
    const start = source.indexOf('function '+name+'(');
    assert.ok(start >= 0, name);
    return source.slice(start, source.indexOf('\n}', start) + 2);
}
const script = read('src/roll20/page-script.js');
const utils = read('src/common/utils.js');
let polls = 0;
let warnings = 0;
const ctx = vm.createContext({
    window: {location: {href: ''}}, console: {warn: () => warnings++},
    document: {readyState:'complete',getElementById:()=>null},
    setInterval:()=>++polls, wayBeyond20StopTurnOrderMonitor(){}, wayBeyond20PollCurrentTurn(){}
});
vm.runInContext([
    extract(utils,'isRoll20EditorUrl'),
    extract(script,'wayBeyond20ReadCurrentTurn'),
    extract(script,'wayBeyond20StartTurnOrderMonitor'),
].join('\n'), ctx);
for (const [path, allowed] of [['/campaigns/details/123/example',false],['/editor/popout',false],
    ['/editor-other',false],['/editor',true],['/editor?viewas=',true],['/editor/?viewas=',true]]) {
    ctx.window.location.href = 'https://app.roll20.net'+path;
    const before = polls;
    ctx.wayBeyond20StartTurnOrderMonitor();
    assert.equal(polls - before, Number(allowed), path);
}
for (const value of [undefined, null, {}, {activePage:()=>null,get:()=>null}]) {
    ctx.Campaign = value;
    assert.equal(ctx.wayBeyond20ReadCurrentTurn(), null);
}
assert.equal(warnings,0);
console.log('PASS Roll20 polls only from the editor and waits quietly for Campaign');
