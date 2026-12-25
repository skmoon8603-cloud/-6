'use strict';
// 「끝없는 들판」 멀티플레이 중계. 로그인 없이 별명만으로 같은 들판에 모인다.
// 서버는 게임을 계산하지 않고, 각자의 위치·손전등·괴물 상태를 검사해서 같은 방에 나눠 주기만 한다.
const { clean: cleanWords } = require('./profanity');
const MAX = 6, TOTAL = 60;
const n = (v, a, b, k, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(b, Math.max(a, v)) * k) / k : d);
let lastRaw = '', lastNick = ''; // 별명은 거의 안 바뀌므로 방금 거른 것은 다시 거르지 않는다
const nick = (v) => { if (v === lastRaw && lastNick) return lastNick; const s = (typeof v === 'string' ? v : '').slice(0, 40).replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 10); lastRaw = v; return (lastNick = cleanWords(s)); };
const pose = (d) => ({
  in: d.in === true, nick: nick(d.nick), x: n(d.x, -1e6, 1e6, 100), z: n(d.z, -1e6, 1e6, 100), up: n(d.up, 0, 3, 100), yaw: n(d.yaw, -1e5, 1e5, 1000), pitch: n(d.pitch, -1.5, 1.5, 100),
  torch: d.torch === true, act: d.act === true, safe: d.safe === true, hf: n(d.hf, 0.2, 1.4, 100, 0.8), born: n(d.born, 1, 1e15, 1, 9e15), clock: n(d.clock, 0, 1e9, 10),
  mon: Array.isArray(d.mon) && d.mon.length === 5 ? [n(d.mon[0], -1e6, 1e6, 100), n(d.mon[1], -1e6, 1e6, 100), n(d.mon[2], -9, 9, 100), n(d.mon[3], 0, 3, 1), d.mon[4] === 1 ? 1 : 0] : null,
});
function attach(io) {
  const ns = io.of('/field'), rooms = new Map(); // 방 이름 -> Map<번호, { p: 마지막 상태 }>
  let next = 1;
  ns.use((socket, go) => (ns.sockets.size >= TOTAL ? go(new Error('full')) : go()));
  ns.on('connection', (socket) => {
    const ask = socket.handshake.auth && socket.handshake.auth.r, base = 'f' + String(typeof ask === 'string' ? ask : '').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 20);
    let code = base; for (let i = 2; rooms.has(code) && rooms.get(code).size >= MAX; i++) code = base + '#' + i; // 다 차면 옆 들판으로
    const me = (next++).toString(36); if (!rooms.has(code)) rooms.set(code, new Map());
    const room = rooms.get(code), my = { p: null }; room.set(me, my); socket.join(code);
    let t = 0, c = 0;
    socket.emit('all', [...room].filter(([id, m]) => id !== me && m.p).map(([id, m]) => [id, m.p]));
    socket.on('s', (d) => {
      const now = Date.now(); if (now - t > 1000) { t = now; c = 0; } if (++c > 20) return;
      if (!d || typeof d !== 'object' || Array.isArray(d)) return;
      my.p = pose(d); socket.volatile.to(code).emit('p', me, my.p);
    });
    socket.on('disconnect', () => { room.delete(me); if (!room.size) rooms.delete(code); ns.to(code).emit('gone', me); });
  });
  return { rooms };
}
module.exports = { attach, pose };
