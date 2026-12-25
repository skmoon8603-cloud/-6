// 「끝없는 들판」 중계: 두 사람이 서로 보이고, 이상한 값은 걸러지고, 6명이 차면 옆 들판으로 간다
const assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), { Server } = require('socket.io');
const field = require(fs.existsSync(path.join(__dirname, '../field.js')) ? '../field' : '../lib/field');
const p = field.pose({ in: true, nick: '<b>민수</b>병신', x: 1e99, z: NaN, yaw: '3', torch: 1, mon: [1, 2], evil: 'x' });
assert.deepStrictEqual([p.x, p.z, p.yaw, p.torch, p.mon, 'evil' in p, /[<>]|병신/.test(p.nick)], [1e6, 0, 0, false, null, false, false]);
const srv = http.createServer(), io = new Server(srv), { rooms } = field.attach(io), S = [];
class Sock { constructor(r) { this.got = []; S.push(this); this.ready = new Promise((ok) => {
  const ws = new WebSocket(`ws://127.0.0.1:${srv.address().port}/socket.io/?EIO=4&transport=websocket`); this.ws = ws;
  ws.onmessage = (e) => { const m = String(e.data); if (m[0] === '0') ws.send(`40/field,${JSON.stringify({ r: r || '' })}`); else if (m === '2') ws.send('3'); else if (m.startsWith('42/field,')) { const d = JSON.parse(m.slice(9)); this.got.push(d); if (d[0] === 'all') ok(); } }; }); }
  say(d) { this.ws.send('42/field,' + JSON.stringify(['s', d])); } }
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), me = (x) => ({ in: true, act: true, nick: '사람', x, z: 0, mon: [1, 2, 0, 1, 1] });
srv.listen(0, async () => {
  const a = new Sock(); await a.ready; a.say(me(5)); await wait(60); const b = new Sock(); await b.ready;
  assert.strictEqual(b.got[0][1][0][1].x, 5); b.say(me(7)); a.ws.send('42/field,["s",null]'); a.ws.send('42/field,["s",[1]]'); await wait(60);
  const m = a.got.find((d) => d[0] === 'p'); assert.strictEqual(m[2].x, 7); assert.deepStrictEqual(m[2].mon, [1, 2, 0, 1, 1]);
  const n0 = a.got.length; for (let i = 0; i < 80; i++) b.say(me(i)); await wait(80); assert(a.got.length - n0 <= 20, '초당 20번 제한');
  for (let i = 0; i < 5; i++) await new Sock().ready; assert.deepStrictEqual([...rooms.values()].map((r) => r.size), [6, 1]);
  b.ws.close(); await wait(80); assert(a.got.some((d) => d[0] === 'gone')); console.log('field tests: passed'); process.exit(0);
});
setTimeout(() => { console.error('field tests: timeout'); process.exit(1); }, 8000);
