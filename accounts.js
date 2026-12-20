'use strict';
/**
 * 계정 서비스: 잔액(원)·보관함·뽑기·보상·내기(에스크로)를 서버 DB에서만 관리한다.
 * ※ '원'은 게임 안에서만 쓰는 가상 재화이며 실제 결제/현금화와 무관합니다.
 */
const C = require('./catalog');
const K = require('./const');
const I = require('./inventory');
const T = require('./tier');
const crypto = require('crypto');
const scrypt = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 32, (e, k) => (e ? rej(e) : res(k))));
const normUser = (n) => String(n || '').normalize('NFC').trim().toLowerCase();
const validUser = (u) => u.length >= 2 && u.length <= 20 && !/[\u0000-\u001f\u007f]/.test(u);
const fails = new Map(); // 아이디별 로그인 실패 제한 { n, until }
const noLock = (u) => 'u-' + u === (process.env.ADMIN_ID || 'u-skmoon'); // 관리자는 몇 번 틀려도 잠기지 않는다

let clock = () => Date.now();
const setClock = (f) => { clock = f || (() => Date.now()); };
/** 한국 시간(KST) 기준 '일' 번호와 그 주(월요일 시작)의 첫 날 번호 */
const kstDay = (t = clock()) => Math.floor((t + K.ATTEND_TZ_H * 3600000) / 86400000);
const weekStart = (d) => d - ((d + 3) % 7); // 1970-01-01 은 목요일 → (d+3)%7 == 0 이 월요일
/** 이번 주 출석 현황 { n: 이번 주 출석 일수, today: 오늘 받았는지, next: 다음에 받을 금액(오늘 받았으면 0) } */
function attStatus(a) {
  const d = kstDay(), w = weekStart(d), at = a.att && a.att.w === w ? a.att : { w, n: 0, last: -1 };
  const today = at.last === d;
  return { n: at.n, today, next: today || at.n >= K.ATTEND.length ? 0 : K.ATTEND[at.n] };
}

const ADMIN_ID = process.env.ADMIN_ID || 'u-skmoon'; // 관리자 계정 (모든 계정의 돈 관리·계정 삭제 권한)
const isAdmin = (id) => id === ADMIN_ID;
// 삭제된 캐릭터가 보관함에 남아 있어도 화면에는 내려가지 않게 거른다
const knownInv = (inv) => { const o = {}; for (const k in inv || {}) if (C.BY_ID[k]) o[k] = inv[k]; return o; };
const nickOf0 = (a) => (a.nickSet && a.nick ? a.nick : a.id.startsWith('u-') ? a.id.slice(2) : a.nick || 'PLAYER');
const nickOf = (a) => { const n = nickOf0(a); return require('./profanity').nameBad(n) ? '모험가' : n; }; // 욕설·정치인·비하 닉네임은 「모험가」로 // 직접 바꾼 닉네임이 있으면 그것, 없으면 아이디

const STAKES = [0, 1000, 2000, 5000, 10000];
const MAX_BAL = 1e9;
const cleanNick = (n) => require('./profanity').clean(String(n || '').replace(/[^\p{L}\p{N} _\-]/gu, '').trim().slice(0, 12));

const pub = (a) => ({
  // 닉네임은 로그인 아이디로 고정
  id: a.id, email: a.email, nick: nickOf(a), bal: a.bal, inv: knownInv(a.inv), pulls: a.pulls,
  locked: a.locked ? a.locked.stake : 0,
  secret: C.secretFor(a.inv), // 보유한 숨김(초월) 캐릭터의 실제 정보
  att: attStatus(a),
  admin: isAdmin(a.id),
  pts: a.pts || 0, tier: T.tierOf(a.pts || 0), stk: a.stk || {},
});

class Accounts {
  constructor(store) { this.store = store; }

  /** 로그인(최초 1회는 계정 생성). legacyToken: 예전 버전(토큰 방식) 보관함을 최초 1회만 가져온다. */
  async login(profile, legacyToken) {
    const id = profile.sub;
    return this.store.txn([id], (map) => {
      let a = map[id];
      if (!a) {
        a = map[id] = { id, email: profile.email, name: profile.name, nick: cleanNick(profile.name) || 'PLAYER', bal: K.START_BAL, inv: {}, pulls: 0, locked: null, created: Date.now() };
        const old = legacyToken ? I.decode(legacyToken) : null;
        if (old) { a.inv = old.inv; a.pulls = old.pulls; a.bal = Math.min(old.bal, 20000); a.imported = true; }
      } else { a.email = profile.email || a.email; a.name = profile.name || a.name; }
      return pub(a);
    });
  }

  /** 아이디/비밀번호 회원가입. 비밀번호는 scrypt 해시로만 저장한다. */
  async register(username, password, legacyToken) {
    const u = normUser(username);
    if (!validUser(u)) return { error: 'bad_username' };
    if (require('./profanity').nameBad(u)) return { error: 'bad_name' };
    if (typeof password !== 'string' || password.length < 6 || password.length > 64) return { error: 'bad_password' };
    const salt = crypto.randomBytes(16);
    const hash = (await scrypt(password, salt)).toString('base64');
    const id = 'u-' + u;
    return this.store.txn([id], (m) => {
      if (m[id]) return { error: 'exists' };
      const a = m[id] = { id, email: '', name: u, nick: cleanNick(u) || 'PLAYER', bal: K.START_BAL, inv: {}, pulls: 0, locked: null, created: Date.now(), pw: { salt: salt.toString('base64'), hash } };
      const old = legacyToken ? I.decode(legacyToken) : null;
      if (old) { a.inv = old.inv; a.pulls = old.pulls; a.bal = Math.min(old.bal, 20000); a.imported = true; }
      return { acct: pub(a) };
    });
  }

  /** 아이디/비밀번호 로그인 (5회 연속 실패 시 5분 잠금) */
  async signin(username, password) {
    const u = normUser(username);
    if (!validUser(u) || typeof password !== 'string' || password.length > 64) return { error: 'bad_login' };
    const f = noLock(u) ? null : fails.get(u);
    if (f && f.until > Date.now()) return { error: 'locked' };
    const a = await this.store.get('u-' + u);
    const salt = a && a.pw ? Buffer.from(a.pw.salt, 'base64') : Buffer.alloc(16);
    const got = await scrypt(password, salt);
    const ok = !!(a && a.pw) && crypto.timingSafeEqual(got, Buffer.from(a.pw.hash, 'base64'));
    if (!ok) {
      const n = ((f && !(f.until && f.until <= Date.now()) ? f.n : 0) || 0) + 1;
      if (!noLock(u)) fails.set(u, { n, until: n >= 5 ? Date.now() + 300000 : 0 });
      if (fails.size > 5000) fails.clear();
      return { error: 'bad_login' };
    }
    fails.delete(u);
    return { acct: pub(a) };
  }

  async get(id) { const a = await this.store.get(id); return a ? pub(a) : null; }

  /** 관리자: 아이디/닉네임/캐릭터 이름으로 계정 찾기 (비밀번호는 절대 돌려주지 않는다) */
  async adminFind(q) {
    const low = String(q || '').normalize('NFC').trim().toLowerCase();
    const all = await this.store.listAll();
    const saves = new Map();
    for (const d of all) if (d && typeof d.id === 'string' && d.id.startsWith('__rpg:') && d.save && typeof d.save === 'object') saves.set(d.id.slice(6), { name: d.save.name, lv: d.save.lv, gold: d.save.gold, cls: d.save.cls, t: d.t });
    const out = [];
    for (const a of all) {
      if (!a || typeof a.id !== 'string' || a.id.startsWith('__')) continue;
      const user = a.id.startsWith('u-') ? a.id.slice(2) : a.id;
      const nick = nickOf(a);
      const sv = saves.get(a.id) || {};
      const hay = (user + ' ' + nick + ' ' + (sv.name || '')).toLowerCase();
      if (low && !hay.includes(low)) continue;
      out.push({ user, nick, hasPw: !!a.pw, created: a.created || 0, google: !a.pw && !!a.email, name: sv.name || null, lv: sv.lv || null, gold: sv.gold || null, cls: sv.cls || null, seen: sv.t || 0 });
      if (out.length >= 80) break;
    }
    out.sort((x, y) => (y.seen || 0) - (x.seen || 0));
    return out;
  }

  /** 관리자: 비밀번호 재설정 (원래 비번을 보지 않고 새 비번으로 덮어쓴다). 비번은 scrypt 해시로만 저장한다. */
  async adminSetPw(id, newPw) {
    if (typeof newPw !== 'string' || newPw.length < 6 || newPw.length > 64) return { error: 'bad_password' };
    const salt = crypto.randomBytes(16);
    const hash = (await scrypt(newPw, salt)).toString('base64');
    return this.store.txn([id], (m) => {
      const a = m[id];
      if (!a) return { error: 'no_account' };
      if (!a.pw) return { error: 'no_pw' };
      a.pw = { salt: salt.toString('base64'), hash };
      return { ok: true };
    });
  }
  async raw(id) { return this.store.get(id); }

  /** 닉네임 변경 (아이디는 그대로). 2~12자, 다른 사람의 닉네임/아이디와 겹치면 안 되고, 30초에 한 번만 바꿀 수 있다. */
  async setNick(id, raw) {
    if (require('./profanity').nameBad(raw)) return { error: 'bad_name' };
    const nick = cleanNick(raw);
    if (nick.length < 2) return { error: 'invalid' };
    const low = nick.toLowerCase();
    const all = (await this.store.listAll()).filter((x) => !String(x.id).startsWith('__') && x.id !== id);
    if (all.some((x) => nickOf(x).toLowerCase() === low || (x.id.startsWith('u-') && x.id.slice(2).toLowerCase() === low))) return { error: 'taken' };
    return this.store.txn([id], (m) => {
      const a = m[id]; if (!a) return { error: 'no_account' };
      if (nickOf(a) === nick) return { ok: true, account: pub(a) };
      const t = clock(); if (a.nickAt && t - a.nickAt < 30000) return { error: 'slow' };
      a.nick = nick; a.nickSet = true; a.nickAt = t;
      return { ok: true, account: pub(a) };
    });
  }

  /** n회 뽑기 (1회 PULL_COST 원). 서버 난수/서버 잔액으로만 결정 */
  async pull(id, n, rand01) {
    n = n === 10 ? 10 : 1;
    return this.store.txn([id], (m) => {
      const a = m[id]; if (!a) return { error: 'no_account' };
      const cost = K.PULL_COST * n;
      if (a.bal < cost) return { error: 'not_enough', bal: a.bal, cost };
      a.bal -= cost;
      const results = [];
      for (let i = 0; i < n; i++) {
        const p = C.pullOne(rand01);
        const before = a.inv[p.id] || 0;
        a.inv[p.id] = before + 1;
        results.push({ id: p.id, isNew: before === 0, count: before + 1, level: C.dupLevel(before + 1), maxed: before >= C.MAX_DUP_LEVEL });
      }
      a.pulls += n;
      return { results, acct: pub(a) };
    });
  }

  /** 일일 출석 보상: 하루 한 번(한국 시간 기준), 이번 주 N번째 출석에 ATTEND[N-1] 원. 매주 월요일 초기화. */
  async attend(id) {
    return this.store.txn([id], (m) => {
      const a = m[id]; if (!a) return { error: 'no_account' };
      const d = kstDay(), w = weekStart(d);
      let at = a.att && a.att.w === w ? a.att : { w, n: 0, last: -1 };
      if (at.last === d) return { error: 'already', acct: pub(a) };
      const amount = K.ATTEND[Math.min(at.n, K.ATTEND.length - 1)];
      at = { w, n: at.n + 1, last: d };
      a.att = at; a.bal = Math.min(MAX_BAL, a.bal + amount);
      return { amount, day: at.n, acct: pub(a) };
    });
  }

  /** 모든 계정 목록 (돈 많은 순). 아이디(id)는 관리자에게만 알려준다. */
  async players(viewerId) {
    const admin = isAdmin(viewerId);
    const list = (await this.store.listAll()).filter((a) => !String(a.id).startsWith('__')).map((a) => ({
      nick: nickOf(a), bal: a.bal || 0, pts: a.pts || 0, tier: T.tierOf(a.pts || 0).i, owned: Object.keys(a.inv || {}).filter((k) => a.inv[k] > 0).length,
      ...(admin ? { id: a.id, locked: !!a.locked } : {}), ...(a.id === viewerId ? { me: true } : {}),
    }));
    list.sort((x, y) => y.bal - x.bal || x.nick.localeCompare(y.nick));
    return { players: list, admin };
  }

  /** [관리자] 계정의 돈을 설정(set)하거나 더하고/빼기(add) */
  async adminMoney(adminId, targetId, mode, amount) {
    if (!isAdmin(adminId)) return { error: 'forbidden' };
    if (String(targetId).startsWith('__')) return { error: 'no_account' };
    amount = Math.trunc(Number(amount));
    if (!Number.isFinite(amount) || Math.abs(amount) > MAX_BAL || (mode !== 'set' && mode !== 'add')) return { error: 'bad_amount' };
    return this.store.txn([targetId], (m) => {
      const a = m[targetId]; if (!a) return { error: 'no_account' };
      const before = a.bal;
      a.bal = Math.max(0, Math.min(MAX_BAL, mode === 'set' ? amount : a.bal + amount));
      console.log(`[관리자] ${adminId} → ${targetId} 돈 ${mode} ${amount}: ${before} → ${a.bal}`);
      return { ok: true, id: targetId, nick: nickOf(a), before, bal: a.bal };
    });
  }

  /** [관리자] 계정 삭제 (본인/내기 진행 중인 계정은 삭제 불가) */
  /** 본인 계정 삭제 (플레이스토어 정책): 비밀번호 계정은 비밀번호 확인, 그 밖의 계정은 로그인된 상태로만. 관리자 계정은 지울 수 없다 */
  async selfDelete(id, password, viaSession) {
    if (!id || String(id).startsWith('__') || isAdmin(id)) return { error: 'forbidden' };
    const a = await this.store.get(id);
    if (!a) return { error: 'no_account' };
    if (a.pw) {
      if (typeof password !== 'string' || password.length > 64) return { error: 'bad_login' };
      const u = String(id).replace(/^u-/, ''); const f = noLock(u) ? null : fails.get(u);
      if (f && f.until > Date.now()) return { error: 'locked' };
      const got = await scrypt(password, Buffer.from(a.pw.salt, 'base64'));
      if (!crypto.timingSafeEqual(got, Buffer.from(a.pw.hash, 'base64'))) { const n = ((f && f.n) || 0) + 1; if (!noLock(u)) fails.set(u, { n, until: n >= 5 ? Date.now() + 300000 : 0 }); return { error: 'bad_login' }; }
    } else if (!viaSession) return { error: 'bad_login' };
    if (a.locked) return { error: 'locked' };
    await this.store.remove(id);
    console.log(`[계정] 본인 요청으로 계정 삭제: ${id}`);
    return { ok: true };
  }

  async adminDelete(adminId, targetId) {
    if (!isAdmin(adminId)) return { error: 'forbidden' };
    if (targetId === adminId) return { error: 'self' };
    if (String(targetId).startsWith('__')) return { error: 'no_account' };
    const a = await this.store.get(targetId);
    if (!a) return { error: 'no_account' };
    if (a.locked) return { error: 'locked' };
    await this.store.remove(targetId);
    console.log(`[관리자] ${adminId} 이(가) 계정 삭제: ${targetId}`);
    return { ok: true, id: targetId, nick: nickOf(a) };
  }

  /** 사람끼리 대결 결과를 티어 점수에 반영: 승자 +1, 패자 −1(0 미만 불가). 결과 { [uid]: { before, after, delta, acct } } */
  async ranked(winnerId, loserId) {
    if (!winnerId || !loserId || winnerId === loserId) return null;
    return this.store.txn([winnerId, loserId], (m) => {
      const w = m[winnerId], l = m[loserId]; const out = {};
      if (w) { const b = w.pts || 0; w.pts = b + 1; out[winnerId] = { before: b, after: w.pts, delta: 1, acct: pub(w) }; }
      if (l) { const b = l.pts || 0; l.pts = Math.max(0, b - 1); out[loserId] = { before: b, after: l.pts, delta: l.pts - b, acct: pub(l) }; }
      return out;
    });
  }

  /** 관리자를 이긴 사람에게 특별 캐릭터(문서경) 지급 — 이미 있으면 그대로. 결과 { first, acct } */
  async grantHidden(winnerId, loserId) {
    if (!winnerId || !loserId || winnerId === loserId || !isAdmin(loserId)) return null;
    return this.store.txn([winnerId], (m) => {
      const a = m[winnerId]; if (!a) return null;
      const first = !(a.inv[C.HIDDEN_ID] > 0); if (first) a.inv[C.HIDDEN_ID] = 1;
      return { first, acct: pub(a) };
    });
  }

  async reward(id, amount) {
    return this.store.txn([id], (m) => { const a = m[id]; if (!a) return null; a.bal = Math.min(MAX_BAL, a.bal + amount); return pub(a); });
  }

  async lineup(id, lineup) {
    const a = await this.store.get(id);
    return C.validateLineup(lineup, a ? a.inv : {});
  }

  /** 내기 시작: 두 사람의 판돈을 동시에 잠근다. 실패하면 아무것도 바뀌지 않는다. */
  async escrow(code, ids, stake) {
    if (!stake) return { ok: true };
    return this.store.txn(ids, (m) => {
      for (const id of ids) {
        const a = m[id];
        if (!a) return { ok: false, who: id, err: 'no_account' };
        if (a.locked) return { ok: false, who: id, err: 'locked' };
        if (a.bal < stake) return { ok: false, who: id, err: 'not_enough' };
      }
      for (const id of ids) { m[id].bal -= stake; m[id].locked = { code, stake }; }
      return { ok: true };
    });
  }

  /** 내기 정산: winnerId 가 있으면 판돈 전액, 없으면(무승부) 각자 환급. 여러 번 호출해도 한 번만 반영된다. */
  async settle(code, ids, winnerId) {
    return this.store.txn(ids, (m) => {
      const held = ids.filter((id) => m[id] && m[id].locked && m[id].locked.code === code);
      if (!held.length) return {};
      const stake = m[held[0]].locked.stake, pot = stake * held.length;
      for (const id of held) m[id].locked = null;
      if (winnerId && held.includes(winnerId)) m[winnerId].bal = Math.min(MAX_BAL, m[winnerId].bal + pot);
      else for (const id of held) m[id].bal = Math.min(MAX_BAL, m[id].bal + stake);
      const out = {};
      for (const id of ids) if (m[id]) out[id] = pub(m[id]);
      return { stake, pot, winnerId: winnerId && held.includes(winnerId) ? winnerId : null, accts: out };
    });
  }

  /** 운영자 요청 1회성 지급: 닉네임이 정확히 일치하는 계정이 '한 개'일 때만, 모든 캐릭터를 1장(Lv.1)씩 지급. (이미 지급했으면 건너뜀) */
  /** 운영자 요청 1회성: 계정의 티어 점수를 최소 pts 로 올린다 (flag 로 한 번만) */
  async grantTier(id, pts, flag) {
    return this.store.txn([id], (m) => {
      const a = m[id]; if (!a) return { ok: false };
      if (a[flag]) return { ok: true, already: true };
      a.pts = Math.max(a.pts || 0, pts); a[flag] = true; return { ok: true };
    });
  }

  /** 운영자 요청 1회성: 계정에 캐릭터 1장 지급 (flag 로 한 번만) */
  async grantItem(id, pid, flag) {
    return this.store.txn([id], (m) => {
      const a = m[id]; if (!a) return { ok: false };
      if (a[flag]) return { ok: true, already: true };
      if (!(a.inv[pid] > 0)) a.inv[pid] = 1; a[flag] = true; return { ok: true };
    });
  }

  /** 운영자 요청 1회성: 닉네임/아이디가 정확히 일치하는 계정에서 캐릭터를 회수 (flag 로 한 번만) */
  async revokeItemByNick(nick, pid, flag) {
    nick = String(nick).toLowerCase();
    let ids = await this.store.findByNick(nick);
    if (await this.store.get('u-' + nick) && !ids.includes('u-' + nick)) ids = [...ids, 'u-' + nick];
    ids = [...new Set(ids)]; if (ids.includes('u-' + nick)) ids = ['u-' + nick];
    if (ids.length !== 1) return { ok: false, found: ids.length };
    const id = ids[0];
    return this.store.txn([id], (m) => {
      const a = m[id]; if (!a) return { ok: false, found: 0 };
      if (a[flag]) return { ok: true, already: true, id };
      const had = a.inv[pid] > 0; delete a.inv[pid]; a[flag] = true;
      return { ok: true, id, had };
    });
  }

  /** 삭제된 캐릭터를 모든 계정 보관함과 이적시장 매물에서 치운다 (서버 시작 시 실행, 없으면 아무 일도 안 함) */
  async purgeRemoved(pids) {
    let n = 0;
    for (const a0 of await this.store.listAll()) {
      if (String(a0.id).startsWith('__') || !pids.some((p) => a0.inv && p in a0.inv)) continue;
      await this.store.txn([a0.id], (m) => { const a = m[a0.id]; if (a) for (const p of pids) if (p in a.inv) { delete a.inv[p]; n++; } });
    }
    await this.store.txn(['__market'], (m) => { const d = m['__market']; if (d && d.list) { const k = d.list.length; d.list = d.list.filter((l) => !pids.includes(l.pid)); n += k - d.list.length; } });
    return n;
  }

  /** 운영자 요청 1회성: 해당 등급에서 무작위 1명 지급 (아직 없는 캐릭터 우선, flag 로 한 번만). 결과 { ok, pid } */
  async grantRandomByNick(nick, rarity, flag) {
    nick = String(nick).toLowerCase();
    let ids = await this.store.findByNick(nick);
    if (await this.store.get('u-' + nick) && !ids.includes('u-' + nick)) ids = [...ids, 'u-' + nick];
    ids = [...new Set(ids)]; if (ids.includes('u-' + nick)) ids = ['u-' + nick];
    if (ids.length !== 1) return { ok: false, found: ids.length };
    const id = ids[0];
    return this.store.txn([id], (m) => {
      const a = m[id]; if (!a) return { ok: false, found: 0 };
      if (a[flag]) return { ok: true, already: true, id, pid: a[flag] };
      const pool = C.CATALOG.filter((p) => p.rarity === rarity && !p.starter && !p.hidden || (p.rarity === rarity && p.hidden === undefined));
      const fresh = pool.filter((p) => !(a.inv[p.id] > 0));
      const pick = (fresh.length ? fresh : pool)[require('crypto').randomInt(0, (fresh.length ? fresh : pool).length)];
      a.inv[pick.id] = Math.min(9999, (a.inv[pick.id] || 0) + 1); a[flag] = pick.id;
      return { ok: true, id, pid: pick.id };
    });
  }

  /** 운영자 요청 1회성: 닉네임/아이디가 정확히 일치하는 계정에 특정 캐릭터 1장 지급 (flag 로 한 번만) */
  async grantItemByNick(nick, pid, flag) {
    nick = String(nick).toLowerCase();
    if (!C.BY_ID[pid]) return { ok: false, found: -1 };
    let ids = await this.store.findByNick(nick);
    if (await this.store.get('u-' + nick) && !ids.includes('u-' + nick)) ids = [...ids, 'u-' + nick];
    ids = [...new Set(ids)]; if (ids.includes('u-' + nick)) ids = ['u-' + nick];
    if (ids.length !== 1) return { ok: false, found: ids.length };
    const id = ids[0];
    return this.store.txn([id], (m) => {
      const a = m[id]; if (!a) return { ok: false, found: 0 };
      if (a[flag]) return { ok: true, already: true, id };
      a.inv[pid] = Math.min(9999, (a.inv[pid] || 0) + 1); a[flag] = true;
      return { ok: true, id };
    });
  }

  async grantAllByNick(nick) {
    nick = String(nick).toLowerCase();
    let ids = await this.store.findByNick(nick);
    if (await this.store.get('u-' + nick) && !ids.includes('u-' + nick)) ids = [...ids, 'u-' + nick];
    ids = [...new Set(ids)]; if (ids.includes('u-' + nick)) ids = ['u-' + nick]; // 아이디가 정확히 일치하는 계정 우선
    if (ids.length !== 1) return { ok: false, found: ids.length };
    const id = ids[0];
    return this.store.txn([id], (m) => {
      const a = m[id]; if (!a) return { ok: false, found: 0 };
      if (a.grantedAll) return { ok: true, already: true, id };
      for (const p of C.CATALOG) if (!p.starter && !(a.inv[p.id] > 0)) a.inv[p.id] = 1;
      a.grantedAll = true;
      return { ok: true, id };
    });
  }

  /** 서버 시작 시: 재시작으로 끊긴 내기를 모두 환급 (방이 메모리에만 있으므로) */
  async refundAllLocked() {
    let n = 0;
    for (const id of await this.store.listLocked()) {
      await this.store.txn([id], (m) => { const a = m[id]; if (a && a.locked) { a.bal = Math.min(MAX_BAL, a.bal + a.locked.stake); a.locked = null; n++; } });
    }
    return n;
  }
}

module.exports = { Accounts, STAKES, pub, cleanNick, nickOf, setClock, isAdmin, ADMIN_ID };
