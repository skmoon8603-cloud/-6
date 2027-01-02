'use strict';
/**
 * 도파민 RPG 연동 (축구 게임 기능과는 완전히 분리)
 *  - 축구 게임 계정(아이디/비밀번호, 세션 토큰)을 그대로 사용한다.
 *  - 세이브는 계정 저장소의 별도 문서('__rpg:<계정 id>')에 저장한다. 축구 게임의 잔액·보관함은 건드리지 않는다.
 *  - /rpg/ 로 접속하면 GitHub Pages 에 있는 RPG 화면을 그대로 내려준다(같은 주소라 로그인·실시간 접속이 바로 된다).
 *  - Socket.IO 네임스페이스 '/rpg': 같은 맵에 있는 다른 플레이어의 위치를 0.1초마다 알려준다.
 */
const PAGES = (process.env.RPG_PAGES || 'https://skmoon8603-cloud.github.io/dobak-rpg/').replace(/\/*$/, '/');
const ORIGINS = (process.env.RPG_ORIGINS || 'https://skmoon8603-cloud.github.io').split(',').map((s) => s.trim()).filter(Boolean);
const MAX_SAVE = 600000; // 예전 24000 은 가방이 큰 캐릭터의 저장을 조용히 거절해서 레벨이 되돌아갔다
const ADMIN_ID = process.env.ADMIN_ID || 'u-skmoon'; // 관리자 계정 (RPG에서 관리자 보상을 받는다)
// 추가 관리자: 관리자 기능만 쓸 수 있다 (레벨·골드·아이템·저장 규칙은 보통 유저와 같다). 처음 켜질 때 한 번만 찾아서 계정 번호로 묶어 두므로, 나중에 같은 닉네임을 써도 관리자가 되지 않는다
const SUB = { nick: 'genius', until: Date.parse('2026-12-28T23:16:00+09:00'), doc: '__rpgadm2b', id: '', p: null };
const isAdm = (uid) => uid === ADMIN_ID || (!!SUB.id && uid === SUB.id);
function subLoad(store, note) {
  if (SUB.p || !store) return SUB.p;
  SUB.p = (async () => {
    const d = await store.get(SUB.doc); if (d) { SUB.id = d.uid || ''; return; }
    const nm = (x) => String(x || '').normalize('NFC').toLowerCase().replace(/\s+/g, ''), want = nm(SUB.nick), all = await store.listAll();
    const acc = all.filter((a) => a && typeof a.id === 'string' && !a.id.startsWith('__') && a.id !== ADMIN_ID && (+a.created || 0) < SUB.until);
    const hit = acc.filter((a) => a.id === 'u-' + want || (a.nickSet && nm(a.nick) === want && (+a.nickAt || 0) < SUB.until)).map((a) => a.id); // 아이디나 닉네임이 정확히 같은 계정이 하나일 때만
    const uid = hit.length === 1 ? hit[0] : '';
    await store.txn([SUB.doc], (m) => { m[SUB.doc] = { id: SUB.doc, uid, t: Date.now() }; }); SUB.id = uid;
    console.log('[rpg] 추가 관리자', uid ? '찾음' : '못 찾음 ' + hit.length);
    if (note) note(uid, hit.length);
  })().catch((e) => { SUB.p = null; console.error('[rpg] 추가 관리자 확인 실패', e.message); });
  return SUB.p;
}
const AWK_OPEN = true; // 스킬 각성: 모두 사용 (index.html 의 AWK_OPEN 과 함께)
const docId = (uid) => '__rpg:' + uid;
const REPORT_ID = '__rpgreports';
// 제재(채팅 금지·정지): { [uid]: { mute: 끝나는 시각, ban: 끝나는 시각 또는 -1(영구), why, name } }
const SANC_ID = '__rpgsanction'; let SANC = null;
async function sancLoad(store) { if (!SANC) { try { const d = await store.get(SANC_ID); SANC = (d && d.m) || {}; } catch (e) { SANC = {}; } } return SANC; }
async function sancSave(store) { try { await store.txn([SANC_ID], (m) => { m[SANC_ID] = { id: SANC_ID, m: SANC }; }); } catch (e) { console.error('[rpg] 제재 저장 실패', e.message); } }
const banLeft = (uid) => { const x = SANC && SANC[uid]; if (!x || !x.ban) return 0; return x.ban === -1 ? -1 : Math.max(0, x.ban - Date.now()); };
const muteLeft = (uid) => { const x = SANC && SANC[uid]; return x && x.mute ? Math.max(0, x.mute - Date.now()) : 0; };
const leftTxt = (ms) => ms === -1 ? '영구' : ms > 864e5 ? Math.ceil(ms / 864e5) + '일' : ms > 36e5 ? Math.ceil(ms / 36e5) + '시간' : Math.ceil(ms / 6e4) + '분';
const CONTACT = process.env.RPG_CONTACT || 'skmoon8603@gmail.com'; // 플레이스토어 등록 전에 Render 환경변수 RPG_CONTACT 에 문의 이메일을 넣는다
const PRIVACY_HTML = "<!DOCTYPE html><html lang=\"ko\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>도파민 RPG 개인정보처리방침</title><style>body{font-family:system-ui,sans-serif;max-width:720px;margin:0 auto;padding:24px;line-height:1.7;color:#222}h1{font-size:1.5em}h2{font-size:1.15em;margin-top:1.6em}</style></head><body>\n<h1>도파민 RPG 개인정보처리방침</h1><p>시행일: 2026년 11월 20일</p>\n<p>「도파민 RPG」(이하 \"게임\")는 이용자의 개인정보를 소중히 다루며, 게임 운영에 꼭 필요한 정보만 모읍니다. 이 게임에는 돈이나 골드를 거는 놀이가 없고, 게임 안의 골드는 현금으로 바꿀 수 없습니다.</p>\n<h2>1. 모으는 정보</h2><ul><li>계정 정보: 아이디, 비밀번호(복구할 수 없는 암호화 값으로만 저장), 닉네임. Google 로그인을 쓰면 Google이 넘겨주는 이메일 주소와 이름.</li><li>게임 기록: 캐릭터 이름·레벨·아이템·골드 등 저장 데이터, 결투·랭킹 기록.</li><li>이용자가 쓴 글: 채팅, 표지판 댓글, 신고 내용.</li><li>접속 기록: 접속 IP 주소(과도한 요청 차단용, 따로 보관하지 않음).</li></ul>\n<h2>2. 쓰는 목적</h2><ul><li>로그인과 게임 저장·불러오기</li><li>다른 이용자와 함께 하는 실시간 플레이(채팅·거래·파티·결투)와 랭킹</li><li>욕설·괴롭힘 신고 처리와 부정 이용 방지</li></ul>\n<h2>3. 보관 기간</h2><p>계정을 삭제할 때까지 보관합니다. 계정을 삭제하면 계정 정보와 게임 저장 데이터를 바로 지웁니다. 신고 기록은 처리 후 최대 90일까지 보관할 수 있습니다.</p>\n<h2>4. 다른 곳에 주는 정보</h2><p>개인정보를 팔거나 광고 목적으로 남에게 주지 않습니다. 서버 운영을 위해 호스팅 업체(Render, GitHub)의 서버에 데이터가 저장됩니다.</p>\n<h2>5. 계정 삭제</h2><p>게임 안 「상태 → ⚙ 계정」 메뉴에서, 또는 <a href=\"./delete\">계정 삭제 페이지</a>에서 언제든 계정을 지울 수 있습니다. 같은 계정을 쓰는 RANDOM FOOTBALL 기록도 함께 지워집니다.</p>\n<h2>6. 아동</h2><p>이 게임은 만 15세 미만을 대상으로 하지 않습니다. 게임 골드와 아이템은 현금으로 사거나 팔 수 없습니다.</p>\n<h2>7. 문의</h2><p>개인정보 관련 문의: {{CONTACT}}</p>\n</body></html>";
const DELETE_HTML = "<!DOCTYPE html><html lang=\"ko\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>도파민 RPG 계정 삭제</title><style>body{font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;line-height:1.6;color:#222}input,button{font-size:1em;padding:10px;width:100%;box-sizing:border-box;margin:6px 0}button{background:#c62828;color:#fff;border:0;border-radius:6px}#m{font-weight:bold}</style></head><body>\n<h1>도파민 RPG 계정 삭제</h1><p>아이디와 비밀번호를 넣으면 계정과 게임 저장 데이터가 <b>바로, 되돌릴 수 없게</b> 지워집니다. 같은 계정을 쓰는 RANDOM FOOTBALL 기록도 함께 지워집니다.</p>\n<p>Google 로그인 계정은 게임 안 「상태 → ⚙ 계정」에서 지우거나, {{CONTACT}} 으로 요청해 주세요.</p>\n<input id=\"u\" placeholder=\"아이디\" autocomplete=\"username\"><input id=\"p\" type=\"password\" placeholder=\"비밀번호\" autocomplete=\"current-password\"><label><input type=\"checkbox\" id=\"c\" style=\"width:auto\"> 되돌릴 수 없다는 것을 이해했어요</label><button id=\"b\">계정 영구 삭제</button><p id=\"m\"></p>\n<script>b.onclick=async()=>{if(!c.checked){m.textContent='확인란을 체크해 주세요';return;}b.disabled=true;m.textContent='처리 중…';try{const r=await fetch('/api/rpg/deleteweb',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({user:u.value,pw:p.value})});const j=await r.json().catch(()=>({}));m.textContent=r.ok?'계정이 삭제됐어요. 이용해 주셔서 고마워요.':j.error==='locked'?'잠시 후 다시 시도해 주세요':j.error==='forbidden'?'이 계정은 지울 수 없어요':'아이디 또는 비밀번호가 틀렸어요';}catch(e){m.textContent='서버에 연결하지 못했어요';}b.disabled=false;};</script></body></html>";
// 운영자 지급: 해당 계정이 다음에 게임을 시작할 때 한 번만 적용된다 (받은 기록은 '__rpggrant:<계정>' 에 남는다)
const BAIL = { t: 0, list: [] }; // 접속 안 한 강제노동자 목록 (15초 캐시)
const GRANTS = [
  { id: 'lv20-taeheeim-1115', nick: '이태희', name: '이태희임', lv: 20 }, // 계정 닉네임 「이태희」(캐릭터 이름 「이태희임」) 레벨 20
];
GRANTS.push({ id: 'title-lost-taeheeim', nick: '이태희', name: '이태희임', title: 'lost', keep: true }); // 칭호 「최초로 계정이 날라간 자」 (새 게임을 해도 유지)
GRANTS.push({ id: 'title-fav-otter-1116', nick: 'otter', name: 'otter', title: 'fav', keep: true }); // 칭호 「^관리자의 최애^」 (계정 닉네임이나 캐릭터 이름이 otter)
GRANTS.push({ id: 'lv60-jusiwan-1116', nick: '주시완', name: '주시완', setLv: 60, recalc: true }); // 주시완 Lv60 (스킬·능력치 포인트도 Lv60에 맞게 다시 계산)
// (취소) 「왕정훈 찐계」에 잘못 내린 조정. 이미 적용됐다면 아래 복구가 한 번 들어간다.
GRANTS.push({ id: 'restore-hanback-1116', nick: 'hanback0820', name: '왕정훈 찐계', requires: 'penalty-hanback-1115', setLv: 46, goldMul: 2, recalc: true });
const PK_ALWAYS = new Set([]); // PvP를 끌 수 없는 캐릭터 (12-06: 왕정훈 본계 해제)
// 「왕정훈 본계」: 레벨 -8 (그만큼 받은 스킬 1·능력치 3 포인트도 회수), 골드 절반
GRANTS.push({ id: 'penalty-wjh-main-1116', name: '왕정훈 본계', lvAdd: -8, spDown: 8, apDown: 24, goldMul: 0.5 });
GRANTS.push({ id: 'dalkong-choi-1117', nick: '최범규 vr2', name: '최범규 vr2', item: 'dalkong' }); // 최범규 vr2에게 달콩빔 (하루 10번)
const DK_NAMES = new Set(['최범규 vr2']); // 달콩빔을 하루 10번 쓸 수 있는 사람 (계정 닉네임 또는 캐릭터 이름)
GRANTS.push({ id: 'penalty-daege-1118', nick: '대게', name: '대게', lvAdd: -10, spDown: 10, apDown: 30, goldMul: 0.5 }); // 「대게」: 레벨 -10 (그만큼 받은 스킬 1·능력치 3 포인트도 회수), 골드 절반
GRANTS.push({ id: 'lv91-songdoha-1120', nick: '섹시한 송도하', name: '섹시한 송도하', setLv: 91 }); // 「섹시한 송도하」 레벨 91 (다른 건 그대로)
GRANTS.push({ id: 'lv90-baekbf-1121', nick: '백지헌남친', name: '백지헌남친', setLv: 90 }); // 「백지헌남친」 레벨 90
GRANTS.push({ id: 'title-nofind-baekbf', nick: '백지헌남친', name: '백지헌남친', title: 'nofind', keep: true }); // 칭호 「계정을 못 찾은 자」
GRANTS.push({ id: 'dweapon-baekbf-1122', nick: '백지헌남친', name: '백지헌남친', item: 'w_{cls}5' }); // 백지헌남친: 내 직업 드래곤 무기
GRANTS.push({ id: 'lv122-parkjm-1122', nick: '박종모', name: '박종모', setLv: 122 }); // 「박종모」 레벨 122
GRANTS.push({ id: 'pettake-seungrae2-1201', name: '승래부계', requires: 'pet-seungrae2-1201', petTake: { t: 'spider', lv: 20 } }); // 「승래부계」에 준 Lv20 아라크네 다시 회수 (받은 경우에만)
GRANTS.push({ id: 'debt-beomgyu-1128', nick: '뉴비도우미-범규', name: '뉴비도우미-범규', clearDebt: true }); // 「뉴비도우미-범규」 빚 없애기
GRANTS.push({ id: 'debt-parkjm-1122', nick: '박종모', name: '박종모', clearDebt: true }); // 「박종모」 빚 없애기
GRANTS.push({ id: 'debt-doyun-1202', nick: '도윤', name: '도윤', clearDebt: true }); // 「도윤」 빚 없애기
GRANTS.push({ id: 'debt-otter-1202', nick: 'otter', name: 'otter', clearDebt: true }); // 「otter」 빚 없애기
GRANTS.push({ id: 'gold-wjh-main-1121', name: '왕정훈 본계', goldAdd: 3000000 }); // 「왕정훈 본계」 +300만 골드
GRANTS.push({ id: 'wjh-title-1221', name: '왕정훈 본계', title: 'wjhself' }); // 본인 요청 칭호 (본인이 언제든 바꿀 수 있게 고정은 안 함)
GRANTS.push({ id: 'wjh-tlock-1221', name: '왕정훈 본계', lockTitle: 'wjhself' }); // 본인 요청으로 고정 · 풀 때는 lockTitle: '' 지급을 새 id로 추가
GRANTS.push({ id: 'wjh-orb-granny-1221', name: '왕정훈 본계', cons: { orbdark: 1, grannyt: 1 } }); // 「왕정훈 본계」 암흑의 구슬 + 할머니 소환권
// 칭호 wjhself 를 받은 계정 (이름을 바꿔도 찾는다): 골드 5000만으로 지정, 예금 0 (12/22)
const hasWjh = (sv, done) => !!((sv && ((Array.isArray(sv.gt) && sv.gt.includes('wjhself')) || sv.tlock === 'wjhself')) || (done && (done.includes('wjh-tlock-1221') || done.includes('wjh-title-1221'))));
GRANTS.push({ id: 'setgold-wjh-main-1222', wjh: 1, setGold: 50000000 });
GRANTS.push({ id: 'dep0-wjh-main-1222', wjh: 1, setDep: 0 });
// 9단계 무기와 함께 사라진 구슬 돌려주기 (12/21)
GRANTS.push({ id: 'orb-golem-cbg-1221', nick: '최범규본계', name: '최범규 본계', cons: { orbgolem: 1 } }); // 닉네임 「최범규본계」 또는 캐릭터 「최범규 본계」
GRANTS.push({ id: 'orb-golem-cbg-1225', nick: '최범규본계', name: '최범규 본계', cons: { orbgolem: 1 } }); // 한 번 더 (12/25)
GRANTS.push({ id: 'orb-poison-sr-1221', nick: '승래', name: '승래', cons: { orbpoison: 1 } });
GRANTS.push({ id: 'orb-frost-taehee-sub1-1221', nick: '이태희 부1계', name: '이태희 부1계', cons: { orbfrost: 1 } });
GRANTS.push({ id: 'orb-thunder-sga-1221', nick: '서경아수학학원와', name: '서경아수학학원와', cons: { orbthunder: 1 } });
GRANTS.push({ id: 'gone13-taehee-sub1-1221', nick: '이태희 부1계', name: '이태희 부1계', goldAdd: 22772589, mats: { dheart: 11, aheart: 11, yeye: 11 } }); // 9단계 무기 +13 환불 차액 (실패 포함 − 성공만)
GRANTS.push({ id: 'aq-fallen-taehee-fan-1220', name: '태희형 바라기', aqClear: 'fallen' }); // 타락천사를 잡았는데 퀘스트가 안 깨진 계정
GRANTS.push({ id: 'aq-fallen-taehee-fan2-1220', name: '태희형 바리기', aqClear: 'fallen' });
GRANTS.push({ id: 'dep0-parkjm-1215', nick: '박종모', name: '박종모 본계', setDep: 0 }); // 「박종모 본계」 은행 예금 없애기
GRANTS.push({ id: 'dep0-wjh-main-1215', name: '왕정훈 본계', setDep: 0 }); // 「왕정훈 본계」 은행 예금 없애기
GRANTS.push({ id: 'setgold-parkjm-1215', nick: '박종모', name: '박종모 본계', setGold: 1000000 }); // 「박종모 본계」 골드를 100만으로
GRANTS.push({ id: 'setgold-wjh-main-1215', name: '왕정훈 본계', setGold: 1000000 }); // 「왕정훈 본계」 골드를 100만으로
GRANTS.push({ id: 'gold-taehee-sub1-1213', nick: '이태희 부1계', name: '이태희 부1계', goldAdd: 500000000 }); // 「이태희 부1계」 +5억 골드 (계정 닉네임이나 캐릭터 이름이 같으면 한 번)
GRANTS.push({ id: 'admin-mats-1121', admin: true, mats: { aheart: 10, aspear: 10, dheart: 10 } }); // 관리자: 아누비스의 심장·아누비스의 창·드래곤 하트 10개씩
// 서버 복구 기념 (11/20): 칭호 「서버복구자」 + 경험치 2배권(1분) · 골드 2배권(1분) — 계정 닉네임이나 캐릭터 이름이 같으면 받는다
for (const [k, nick, name] of [['songdoha', '섹시한 송도하', '섹시한 송도하'], ['songdoha2', '섹시한도하', '섹시한도하'], ['songdoha3', '색시한도하', '색시한도하'], ['taehee', '이태희', '이태희임'], ['dohyun', '고트도현', '고트도현'], ['jsy', '정성윤석열이재명', '정성윤석열이재명']]) {
  GRANTS.push({ id: 'title-restorer-' + k, nick, name, title: 'restorer', keep: true });
  GRANTS.push({ id: 'cons-restorer-1120-' + k, nick, name, cons: { xp2: 1, gold2: 1 } });
}
// 열쇠·부적을 안 가진 사람에게 1개씩 (2026-12-30 이전에 만든 계정, 한 번). 부적은 모두, 하늘의 열쇠·고동은 전에 얻었던 사람만
const KEYB4 = Date.parse('2026-12-30T16:00:00+09:00');
const lackKey = (g, s, created) => {
  if (!s || created >= (g.lackB4 || KEYB4) || created < (g.lackFrom || 0)) return false;
  const k = g.lack, has = (o) => !!(o && +o[k] > 0);
  if (has(s.mats) || has(s.chest && s.chest.m)) return false;
  return k === 'ytalis' || (k === 'skykey' && !!(s.mq && s.mq.s === 'done')) || (k === 'conch' && !!(s.flags && s.flags.conch));
};
for (const k of ['ytalis', 'skykey', 'conch']) GRANTS.push({ id: 'key-' + k + '-1230', lack: k, mats: { [k]: 1 } });
// 상점·경매에 부적을 팔아 버린 사람에게 다시 1개 (한 번). 앞 지급을 이미 받은 사람 / 그 뒤에 만든 계정
const KEYB5 = Date.parse('2027-01-02T12:00:00+09:00');
GRANTS.push({ id: 'key-ytalis-0102', lack: 'ytalis', requires: 'key-ytalis-1230', mats: { ytalis: 1 } });
GRANTS.push({ id: 'key-ytalis-0102n', lack: 'ytalis', lackFrom: KEYB4, lackB4: KEYB5, mats: { ytalis: 1 } });
GRANTS.push({ id: 'cls-admin-spirit-1117', admin: true, setCls: 'spirit' }); // 관리자 직업 → 정령술사
GRANTS.push({ id: 'cls-admin-spirit-1118', admin: true, setCls: 'spirit' }); // (다시) 예전 화면이 받기만 하고 적용을 못 해서 한 번 더
GRANTS.push({ id: 'gold-admin-1117', admin: true, goldAdd: 200000000 }); // 관리자 +2억 골드
// 12/21: 타락천사 무기를 사전 안내 없이 없앤 사과 · 그 시각 악마의 뿔 250개 이상 가진 계정 (목록은 '__gonecomp' 에 한 번 고정)
const GONE_COMP = new Set();
// 12/22: 위 지급이 '받음' 처리가 안 돼 접속할 때마다 반복됐다 → 없애고 새로 정리. 이미 받은 사람은 열쇠를 3개로 맞추고, 아직 안 받은 사람은 5개 한 번.
const KEY_GOT = new Set(), KEY_WAIT = new Set(), OJW = new Set();
GRANTS.push({ id: 'hkey-set3-1222', uidSet: KEY_GOT, setMats: { hkey: 3 } });
GRANTS.push({ id: 'gone-sorry-1222', uidSet: KEY_WAIT, unless: 'gone-sorry-1221', mats: { hkey: 5 } }); // 사과 문구는 게임 화면이 이 id 를 보고 띄운다
GRANTS.push({ id: 'gone11-ojw-1222', uidSet: OJW, goldAdd: 6086395, mats: { imphorn: 250, fdfeather: 60, fheart: 3, dheart: 12 } }); // 「빛갚으리오주원」 9단계 무기 +11 환불 (제작 재료 + 강화비, 실패 포함)
// 거래·경매 금지: 퀘스트·열쇠 물건과 관리자만 줄 수 있는 물건 (게임 index.html 의 NOTR 과 같게)
const NOTR_M = new Set(['ytalis', 'skykey', 'hkey', 'conch', 'dhorn']), NOTR_I = new Set(['catsword', 'dalkong', 'baton']), NOTR_C = new Set(['grannyt', 'xp2', 'gold2', 'skreset']);
const grantDoc = (uid) => '__rpggrant:' + uid;
// ===== 보석: 개수는 서버에만 있다 (저장 데이터에 적힌 보석은 무시한다) =====
// 문서 { id, n: 지금 개수, x: 보석 상점에서만 나오는 물건을 몇 개까지 받아도 되는지, day, att, dq, h: 최근 기록 }
const gemDoc = (uid) => '__gem:' + uid;
const GEM_OPEN = false; // 출석·일일 의뢰로 보석 얻기 (게임의 GEMOPEN 과 같이 바꾼다)
const GEM_EARN = { att: [10, 1], dq: [5, 3] }; // 종류: [보석, 하루에 몇 번]
const GEM_SHOP = { 'xp2:1': 3, 'xp2:10': 25, 'gold2:1': 3, 'gold2:10': 25, 'statreset:1': 30, 'skreset:1': 50, 'jobticket:1': 100, 'protect:1': 10 }; // 게임의 GEMSHOP 과 같게
const GEM_ONLY = ['xp2', 'gold2', 'skreset']; // 보석 상점과 관리자 지급으로만 나오는 물건
const gemFresh = (d, uid) => { d = d || { id: gemDoc(uid), n: 0 }; d.n = Math.max(0, Math.floor(+d.n || 0)); d.x = d.x || {}; d.h = d.h || []; return d; };
const gemLog = (d, n, why) => { d.h = d.h.concat([{ t: Date.now(), n, why }]).slice(-50); };
// ===== 레벨업 속도 검사: 1레벨에 걸리는 분 (게임의 lvMin 과 같게) =====
const lvMin = (lv) => (lv <= 24 ? 3 : lv >= 400 ? 30 : 3 + 27 * (lv - 24) / 376);
const LVSUM = [0]; for (let l = 1; l <= 461; l++) LVSUM[l] = LVSUM[l - 1] + (l - 1 >= 24 ? lvMin(l - 1) : 0); // Lv24부터 그 레벨까지 정상으로 걸리는 분
const lvWork = (s) => { const lv = Math.max(1, Math.min(460, Math.floor(+s.lv || 1))); return LVSUM[lv] + (lv >= 24 && lv < 460 ? lvMin(lv) * Math.max(0, Math.min(1, (+s.exp || 0) / (30 * Math.pow(lv, 1.6)))) : 0); };
// 카페 「몬스터」로 줄어든 최대 체력 되돌리기 (한 번): 접속할 때 그때까지 마신 캔 수를 빼고, 줄어든 값이 저장되면 끝. 이후에 마신 것은 다시 줄어든다
const lowName = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
const MONFIX = new Set(['mcmh']);
const monFixFor = (a, s) => !!s && (MONFIX.has(lowName(a && a.nick)) || MONFIX.has(lowName(s.name)));
const MAPS = /^[a-z][a-z0-9]{1,11}$/; // 맵 이름 (shaft1 처럼 숫자도 됨)
// 탄광 제 1갱도 바위: 누가 깼는지 모두 함께 본다 (바위 번호 → 다시 생기는 시각). 속에 든 광석은 서버가 정한다.
const ROCKS = new Map();
const ROCK_MS = 30000;
const ORE_ODDS = [['diamond', .1], ['sapphire', 2], ['ruby', 3], ['gold', 5], ['silver', 10], ['coal', 30], ['stone', 50]];
const rollOre = () => { let r = Math.random() * 100.1; for (const [k, p] of ORE_ODDS) { if (r < p) return k; r -= p; } return 'stone'; };
const SEATS = { moto: 1, bonggu: 2, lambo: 2, heli: 2, sled3: 1, sled4: 1, sled5: 2 }; // 탈것 뒷자리
const VEH_OK = new Set(['kick', 'fixie', 'moto', 'bonggu', 'lambo', 'heli', 'sled1', 'sled2', 'sled3', 'sled4', 'sled5']);
const num = (v, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo; };
const word = (v) => (typeof v === 'string' && /^[a-z]{1,10}$/.test(v) ? v : '');
const itemId = (v) => (typeof v === 'string' && /^[a-z0-9_]{1,14}$/.test(v) ? v : '');
const PROF = require('./profanity');
const cleanChat = (t) => PROF.clean(String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60));
const cleanName = (n) => { const t = String(n || '').replace(/[^\p{L}\p{N} _\-]/gu, '').trim().slice(0, 8); return PROF.nameBad(t) ? '모험가' : t; }; // 욕설·정치인·비하 이름은 「모험가」로

const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now(); let h = hits.get(key);
  if (!h || now - h.t > windowMs) { h = { t: now, n: 0 }; hits.set(key, h); }
  h.n++;
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.t > windowMs) hits.delete(k);
  return h.n > max;
}

/**
 * 계정 연동(1회): 화면에 같은 닉네임으로 보이는 계정이 둘일 때, RPG 캐릭터가 있는 쪽의 세이브를
 * 축구 게임을 실제로 하던 계정(뽑기·보관함 기록이 더 많은 쪽)으로 옮긴다. 원래 세이브는 '__rpgbak:<계정>' 에 백업.
 */
let linkStatus = '';
const shownNick = (a) => String(a.nickSet && a.nick ? a.nick : a.id.startsWith('u-') ? a.id.slice(2) : a.nick || 'PLAYER');
async function linkByNick(store, nick) {
  const flag = '__rpglink:' + nick;
  const done = await store.get(flag);
  if (done) return done.result;
  const low = nick.toLowerCase();
  const cands = (await store.listAll()).filter((a) => a && typeof a.id === 'string' && !a.id.startsWith('__') && shownNick(a).toLowerCase() === low);
  const foot = (c) => (c.pulls || 0) + Object.keys(c.inv || {}).length;
  const docs = new Map();
  for (const c of cands) docs.set(c.id, await store.get(docId(c.id)));
  const lvOf = (c) => { const d = docs.get(c.id); return d && d.save ? Number(d.save.lv) || 1 : 0; };
  let result;
  if (!cands.length) return 'no_account';
  if (cands.length === 1) result = 'same_account';
  else {
    const src = cands.slice().sort((a, b) => lvOf(b) - lvOf(a))[0];
    const dst = cands.filter((c) => c !== src).sort((a, b) => foot(b) - foot(a) || (a.created || 0) - (b.created || 0))[0];
    if (!lvOf(src)) return 'no_save';
    if (foot(src) >= foot(dst)) result = 'already_on_football_account';
    else if (lvOf(dst) >= lvOf(src)) return 'ambiguous';
    else {
      const sId = docId(src.id), dId = docId(dst.id), b1 = '__rpgbak:' + src.id, b2 = '__rpgbak:' + dst.id, t = Date.now();
      await store.txn([sId, dId, b1, b2], (m) => {
        m[b1] = { id: b1, uid: src.id, save: m[sId].save, t };
        if (m[dId]) m[b2] = { id: b2, uid: dst.id, save: m[dId].save, t };
        m[dId] = { id: dId, uid: dst.id, save: m[sId].save, t };
      });
      await store.remove(sId);
      result = 'moved';
    }
  }
  await store.txn([flag], (m) => { m[flag] = { id: flag, result, t: Date.now() }; });
  return result;
}

// ===== 수업 시간 잠금: 평일 수업 시간에는 관리자와 관리자가 지정한 사람만 들어온다 =====
// 한국 시간 기준. 월·목·금은 6교시(오후 3시), 화·수는 7교시(오후 4시)까지
const SCHOOL = { doc: '__school', on: true, allow: [], start: 9 * 60, ends: { 1: 15 * 60, 2: 16 * 60, 3: 16 * 60, 4: 15 * 60, 5: 15 * 60 }, loaded: false };
async function schoolLoad(store) { if (SCHOOL.loaded || !store) return; SCHOOL.loaded = true; try { const d = await store.get(SCHOOL.doc); if (d) { SCHOOL.on = d.on !== false; SCHOOL.allow = Array.isArray(d.allow) ? d.allow : []; } } catch (e) {} }
function schoolNow(t = Date.now()) { const d = new Date(t + 9 * 3600e3), wd = d.getUTCDay(), m = d.getUTCHours() * 60 + d.getUTCMinutes(), end = SCHOOL.ends[wd]; if (process.env.SCHOOL_FORCE) return { lock: true, end: '15:00' }; // 테스트용
  return { lock: !!end && m >= SCHOOL.start && m < end, end: end ? String(Math.floor(end / 60)).padStart(2, '0') + ':' + String(end % 60).padStart(2, '0') : '' }; }
function schoolBlocked(uid) { if (!SCHOOL.on || isAdm(uid) || SCHOOL.allow.some((a) => a.id === uid)) return null; const n = schoolNow(); return n.lock ? n.end : null; }
const SCHOOLGRACE = { t: 0 }; // 잠금이 시작된 직후 잠깐은 마지막 저장을 받아 준다

/** REST + 화면 제공 */
const RPGX = {}; // http 쪽과 실시간 쪽이 함께 쓰는 것 (부계정 확인 등)
const GUILD = { by: new Map() }; // uid -> 길드 이름 (머리 위 이름표용)
const NOTE = { fn: null }; // 길드 소식을 접속 중인 사람에게 (attach 에서 채움)
const ALERT = { fn: null, add: null }; // 의심 기록이 생기면 접속 중인 관리자에게 바로 알림 (attach 에서 채움)
const GALLOW = new Map(); // uid -> { g, lv, t } 관리자 지급으로 생긴 골드·레벨 (의심 검사에서 빼 준다)
const GIFT = { fn: null }; // 관리자 지급을 접속 중인 사람에게 바로 보내기 (attach 에서 채움)
const TAKE = { fn: null }; // 다른 기기에 '저장하고 멈춰' 보내기 (attach 에서 채움)
function http(app, { store, auth, accounts }) {
  // 다른 주소(GitHub Pages)에서 열어도 로그인·저장이 되도록 허용 (쿠키가 아닌 토큰 방식이라 안전)
  const cors = (req, res, next) => {
    const o = req.headers.origin;
    if (o && ORIGINS.includes(o)) {
      res.setHeader('Access-Control-Allow-Origin', o);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  };
  app.use(['/api/rpg', '/api/register', '/api/signin'], cors);

  const subNote = async (uid, n) => {
    let a = null, d = null; try { if (uid) { a = await accounts.get(uid); d = await store.get(docId(uid)); } } catch (e) {}
    const sv = (d && d.save) || {}, msg = uid ? `추가 관리자 등록: 닉네임 ${a ? a.nick : '?'} · 캐릭터 ${cleanName(sv.name) || '?'} · Lv${+sv.lv || '?'}` : `추가 관리자 「${SUB.nick}」 계정을 ${n ? n + '개 찾아서 정하지 못했어요' : '못 찾았어요'}`;
    alertAdd([{ u: uid || '', n: a ? a.nick : SUB.nick, k: 'adm2', msg, t: Date.now() }]).catch(() => {});
  };
  if (store) subLoad(store, subNote);
  const who = (req) => { const h = req.headers.authorization || ''; const s = auth.verifySession(h.startsWith('Bearer ') ? h.slice(7) : ''); return s ? s.uid : null; };
  const wrap = (fn) => async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      if (limited('rpg:' + req.ip, 90, 10000)) return res.status(429).json({ error: 'too_many_requests' });
      const uid = who(req);
      if (!uid) return res.status(401).json({ error: 'unauthorized' });
      if (store) { await subLoad(store, subNote); await sancLoad(store); if (banLeft(uid) && !/delete/.test(req.path)) return res.status(403).json({ error: 'banned', left: leftTxt(banLeft(uid)) }); }
      if (store && /^\/api\/rpg\/save/.test(req.originalUrl || req.path)) { await schoolLoad(store); const se = schoolBlocked(uid); if (se && !(req.method === 'POST' && Date.now() - SCHOOLGRACE.t < 180e3)) return res.status(403).json({ error: 'school', end: se }); }
      const r = await fn(req, uid);
      res.status(r.status || 200).json(r.body);
    } catch (e) { console.error('[rpg]', e && e.stack || e); res.status(500).json({ error: 'server_error' }); }
  };

  app.get('/api/rpg/ping', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ rpg: true, link: linkStatus }); });
  app.get('/api/rpg/save', wrap(async (_req, uid) => {
    const a = await accounts.get(uid);
    if (!a) return { status: 401, body: { error: 'unauthorized' } };
    const d = await store.get(docId(uid));
    const got = (await store.get(grantDoc(uid))) || { done: [] };
    const created = Number((await store.get(uid).catch(() => null) || {}).created) || 0;
    const grants = GRANTS.filter((g) => ((g.admin && uid === ADMIN_ID) || (g.nick && g.nick === a.nick) || (g.nickHas && String(a.nick || '').includes(g.nickHas) && created && created < (g.madeBefore || 0)) || (g.name && d && d.save && d.save.name === g.name) || (g.uidSet && g.uidSet.has(uid)) || (g.lack && lackKey(g, d && d.save, created)) || (g.wjh && uid !== ADMIN_ID && hasWjh(d && d.save, got.done))) && !got.done.includes(g.id) && !(g.unless && got.done.includes(g.unless)) && (!g.requires || got.done.includes(g.requires))).map((g) => ({ id: g.id, lv: g.lv, title: g.title, setLv: g.setLv, lvAdd: g.lvAdd, sp: g.sp, ap: g.ap, spDown: g.spDown, apDown: g.apDown, goldMul: g.goldMul, goldAdd: g.goldAdd, setGold: g.setGold, setDep: g.setDep, aqClear: g.aqClear, lockTitle: g.lockTitle, setMats: g.setMats, item: g.item, setCls: g.setCls, setJob: g.setJob, recalc: g.recalc, cons: g.cons, mats: g.mats, clearDebt: g.clearDebt, pet: g.pet, petTake: g.petTake, house: g.house }));
    for (const g of (got.gifts || [])) if (!got.done.includes(g.id)) grants.push(g); // 관리자 탭에서 보낸 지급
    let save = d ? d.save : null;
    if (monFixFor(a, save) && +save.monN > 0) {
      let n0 = 0;
      await store.txn([grantDoc(uid)], (m) => { const g = m[grantDoc(uid)] || { id: grantDoc(uid), done: [] }; if (!g.monFix) g.monFix = { n: +save.monN, ok: 0 }; if (!g.monFix.ok) n0 = g.monFix.n; m[grantDoc(uid)] = g; });
      if (n0) save = { ...save, monN: Math.max(0, +save.monN - n0) };
    }
    return { body: { id: uid, admin: uid === ADMIN_ID, admin2: uid !== ADMIN_ID && isAdm(uid), grants, nick: a.nick, save, gem: gemFresh(await store.get(gemDoc(uid)), uid).n, t: d ? d.t : 0, now: Date.now() } };
  }));
  app.post('/api/rpg/save', wrap(async (req, uid) => {
    const save = req.body && req.body.save;
    if (!save || typeof save !== 'object' || Array.isArray(save)) return { status: 400, body: { error: 'bad_save' } };
    if (JSON.stringify(save).length > MAX_SAVE) return { status: 413, body: { error: 'too_big' } };
    if (uid !== ADMIN_ID) { // 조작 방지: 말이 안 되는 값은 정상 범위로 되돌린다
      const fix = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : d);
      save.lv = fix(save.lv, 1, 460, 1); save.gold = fix(save.gold, 0, 1e11, 0); delete save.gem; // 보석은 gemDoc 에만
      if (save.bank && typeof save.bank === 'object') save.bank.dep = fix(save.bank.dep, 0, 1e10, 0);
      if (save.eq && typeof save.eq === 'object') for (const k of Object.keys(save.eq)) { const e = save.eq[k]; if (e && typeof e === 'object') e.plus = fix(e.plus, 0, 20, 0); }
      if (Array.isArray(save.bag)) for (const e of save.bag) if (e && typeof e === 'object') e.plus = fix(e.plus, 0, 20, 0);
      if (save.flags && typeof save.flags === 'object') delete save.flags.admin;
      if (!AWK_OPEN) delete save.awk; // 스킬 각성: 아직 관리자만
      else if (save.awk && typeof save.awk === 'object') { for (const k of Object.keys(save.awk)) if (save.awk[k] !== 1) delete save.awk[k]; } // 2 = 관리자 시험용
    }
    const acc = await accounts.get(uid);
    if (!acc) return { status: 401, body: { error: 'unauthorized' } };
    const id = docId(uid), t = Date.now();
    // 다른 기기가 더 최근에 저장했으면 거절한다 (예전 데이터가 새 데이터를 덮어쓰지 않게)
    const base = req.body && Number.isFinite(req.body.base) ? req.body.base : null;
    const sid = req.body && typeof req.body.sid === 'string' ? req.body.sid.slice(0, 24) : ''; // 같은 창이 보낸 저장끼리는 충돌로 보지 않는다
    let conflict = false;
    const alerts = []; let only = null;
    await store.txn([id], (m) => {
      const cur = m[id]; if (base != null && cur && cur.t && cur.t !== base && !(sid && cur.sid === sid)) { conflict = true; return; }
      if (uid !== ADMIN_ID && cur && cur.save && typeof cur.save === 'object') audit(uid, cur.save, save, alerts);
      const lw = isAdm(uid) || !cur || !cur.save ? null : lvRate(uid, cur, save, t, alerts); only = isAdm(uid) || !cur || !cur.save ? null : gemOnlyUp(cur.save, save);
      m[id] = { id, uid, save, t, sid }; if (lw) m[id].lw = lw;
    });
    if (conflict) return { status: 409, body: { error: 'conflict' } };
    if (monFixFor(acc, save)) await store.txn([grantDoc(uid)], (m) => { const g = m[grantDoc(uid)], f = g && g.monFix; if (f && !f.ok && (+save.monN || 0) < f.n) { f.ok = 1; m[grantDoc(uid)] = g; } });
    if (only) await gemOnlyCheck(uid, cleanName(save.name) || '?', only, alerts).catch(() => {});
    if (alerts.length) alertAdd(alerts).catch(() => {});
    return { body: { ok: true, t } };
  }));

  // ===== 밭 압수: 밭(땅) 값이 모두 1억 G를 넘으면 밭 전부 압수 (관리자 제외) =====
  const landCost = (L) => { L = Math.max(0, Math.min(200, Math.floor(+L || 0))); return 20000 * (Math.pow(1.5, L) - 1); }; // 첫 땅 1만, 살 때마다 1.5배
  const LSZ = '__seize_land';
  function landSeize(uid, save, why) {
    const L = Math.floor(+save.land || 0), cost = Math.round(landCost(L)), nm = cleanName(save.name) || '?';
    const bk = { at: Date.now(), uid, name: nm, land: L, cost, farm: save.farm, why };
    save.land = 0; save.farm = [];
    store.txn([LSZ], (m) => { const d = m[LSZ] || { id: LSZ, list: [] }; d.list = (d.list || []).concat([bk]).slice(-500); m[LSZ] = d; }).catch(() => {});
    alertAdd([{ u: uid, n: nm, k: 'landx', msg: `🟫 밭 압수: ${L}평 (밭값 ${cost.toLocaleString()}G · 1억 초과)`, t: Date.now() }]).catch(() => {});
    if (RPGX.io) try { for (const s2 of RPGX.io.of('/rpg').sockets.values()) if (s2.data && s2.data.uid === uid) s2.emit('landx', { land: L }); } catch (e) {}
  }
  // 딱 한 번만 (12/21): 압수된 사람 중 밭값이 4억 G 이하(24평 이하)인 사람만 압수 전 밭을 전부 돌려준다. 4억이 넘던 사람은 압수 그대로.
  // (잠깐 올라갔던 「24평으로 정리」가 이미 돌았다면 그것도 되돌린다: 압수된 4억 초과는 다시 0평, 압수 안 됐는데 24평으로 줄어든 사람은 원래 평수로)
  // 한 번만: 아직 접속 안 해서 타락천사(9단계 악마) 무기를 그대로 가진 사람 목록을 관리자 알림에 남긴다
  setTimeout(async () => { try {
    if (await store.get('__gone_scan_once').catch(() => null)) return;
    await store.txn(['__gone_scan_once'], (m) => { m['__gone_scan_once'] = { id: '__gone_scan_once', at: Date.now() }; });
    const G = /^w_[a-z]+9$/, out = [];
    for (const d of await store.listAll()) {
      if (!d || typeof d.id !== 'string' || !d.id.startsWith('__rpg:') || !d.save) continue;
      const S = d.save, hit = [];
      for (const e of [...Object.values(S.eq || {}), ...(Array.isArray(S.bag) ? S.bag : [])]) if (e && typeof e.id === 'string' && G.test(e.id)) hit.push(e.id + ' +' + (e.plus | 0));
      if (hit.length) out.push({ u: d.uid, n: cleanName(S.name) || '모험가', k: 'gone', msg: '📦 타락천사 무기 보유(아직 미접속): ' + hit.join(', '), t: Date.now() });
    }
    if (!out.length) out.push({ u: '', n: '시스템', k: 'gone', msg: '📦 타락천사 무기를 아직 가진 계정 없음 (이미 다 접속해서 환불됨)', t: Date.now() });
    if (ALERT.add) await ALERT.add(out);
  } catch (e) { console.error('gone scan', e); } }, 9000);
  // 한 번만 (2): 세이브 말고 다른 기록(경매·백업·압수 백업·지급 기록·알림 등)에 남은 타락천사 무기 흔적 찾기
  setTimeout(async () => { try {
    if (await store.get('__gone_scan2_once').catch(() => null)) return;
    await store.txn(['__gone_scan2_once'], (m) => { m['__gone_scan2_once'] = { id: '__gone_scan2_once', at: Date.now() }; });
    const RX = /w_(?:sword|miner|mage|archer|ranger|msword|ninja|spirit)9|타락천사의 대검|타락천사의 곡괭이|마왕의 지팡이|악마 날개 장궁|지옥불 캐논|마신의 마검|악마 발톱 쿠나이|악마 정령의 홀/g;
    const out = [], nameOf = new Map();
    const all = await store.listAll();
    for (const d of all) if (d && typeof d.id === 'string' && d.id.startsWith('__rpg:') && d.save) nameOf.set(d.uid, cleanName(d.save.name) || '모험가');
    for (const d of all) {
      if (!d || typeof d.id !== 'string' || !d.id.startsWith('__') || d.id.startsWith('__rpg:') || d.id.startsWith('__gone_')) continue;
      const txt = JSON.stringify(d); if (!RX.test(txt)) continue; RX.lastIndex = 0;
      const hits = new Map(); // 문서 안에서 무기 흔적 근처의 계정 id 를 찾는다
      const walk = (o, owner) => { if (!o || typeof o !== 'object') return; const own = o.uid || o.u || o.s || o.b || owner; for (const k in o) { const v = o[k]; if (typeof v === 'string') { RX.lastIndex = 0; const mm = v.match(RX); if (mm) { const key = String(own || '?'); hits.set(key, (hits.get(key) || new Set())); mm.forEach((x) => hits.get(key).add(x)); } } else walk(v, own); } };
      walk(d, d.uid || (d.id.match(/^__[a-z]+:(.+)$/) || [])[1]);
      for (const [u, set] of hits) out.push({ u, n: nameOf.get(u) || u, k: 'gone', msg: '📦 기록(' + d.id.slice(0, 30) + ')에 타락천사 무기 흔적: ' + [...set].slice(0, 5).join(', '), t: Date.now() });
    }
    if (!out.length) out.push({ u: '', n: '시스템', k: 'gone', msg: '📦 다른 기록에서도 타락천사 무기 흔적 없음', t: Date.now() });
    if (ALERT.add) await ALERT.add(out.slice(0, 80));
  } catch (e) { console.error('gone scan2', e); } }, 12000);
  // 한 번만 (3): 천상 지역에 가 본 사람 목록 (타락천사 무기 후보) · 지금 무기·관련 재료 수와 함께
  setTimeout(async () => { try {
    if (await store.get('__gone_scan3_once').catch(() => null)) return;
    await store.txn(['__gone_scan3_once'], (m) => { m['__gone_scan3_once'] = { id: '__gone_scan3_once', at: Date.now() }; });
    const rows = [];
    for (const d of await store.listAll()) {
      if (!d || typeof d.id !== 'string' || !d.id.startsWith('__rpg:') || !d.save) continue;
      const S = d.save, F = S.flags || {}; if (!F.w2) continue;
      const M = S.mats || {}, w = S.eq && S.eq.weapon, aq = S.aq && Number.isFinite(+S.aq.i) ? +S.aq.i : 0;
      // 환불받은 사람은 무기를 끼고 있었다면 무기칸이 비고, 악마 뿔 250·타락 깃털 60·타락 심장 3 이상을 받았다
      const sus = (!w ? 2 : 0) + ((+M.imphorn || 0) >= 250 ? 1 : 0) + ((+M.fdfeather || 0) >= 60 ? 1 : 0) + ((+M.fheart || 0) >= 3 ? 1 : 0);
      rows.push({ sus, u: d.uid, n: cleanName(S.name) || '모험가', msg: `😇 천상 방문 Lv${Math.round(+S.lv || 1)} · 무기 ${w ? w.id + ' +' + (w.plus | 0) : '없음'} · 뿔 ${+M.imphorn || 0} 깃털 ${+M.fdfeather || 0} 심장 ${+M.fheart || 0} · 천상퀘 ${aq} · 의심 ${sus}/5` });
    }
    rows.sort((a, b) => b.sus - a.sus);
    const out = rows.slice(0, 60).map((r) => ({ u: r.u, n: r.n, k: 'gone', msg: r.msg, t: Date.now() }));
    if (!out.length) out.push({ u: '', n: '시스템', k: 'gone', msg: '😇 천상 지역에 간 계정 없음', t: Date.now() });
    if (ALERT.add) await ALERT.add(out);
  } catch (e) { console.error('gone scan3', e); } }, 15000);
  // 사과 지급 대상 고정: 처음 한 번 악마의 뿔 250개 이상인 계정을 저장해 두고, 재시작해도 같은 목록을 쓴다
  (async () => { try {
    let d = await store.get('__gonecomp').catch(() => null);
    if (!d) {
      const list = [];
      for (const x of await store.listAll()) if (x && typeof x.id === 'string' && x.id.startsWith('__rpg:') && x.save && x.uid !== ADMIN_ID && (+(x.save.mats && x.save.mats.imphorn) || 0) >= 250) list.push(x.uid);
      d = { id: '__gonecomp', list, at: Date.now() };
      await store.txn(['__gonecomp'], (m) => { if (!m['__gonecomp']) m['__gonecomp'] = d; else d = m['__gonecomp']; });
      if (ALERT.add) setTimeout(() => ALERT.add([{ u: '', n: '시스템', k: 'gone', msg: '🗝 사과 지급(심연의 열쇠 5개) 대상 ' + list.length + '명 고정', t: Date.now() }]).catch(() => {}), 16000);
    }
    for (const u of d.list || []) GONE_COMP.add(u);
    // 명단을 만든 뒤 저장 기록이 있으면 접속해서 이미 받은 것으로 본다 (한 번만 정해서 저장)
    let k = await store.get('__keyfix').catch(() => null);
    if (!k) {
      const got = [], wait = [], ojw = [], log = [], nn = (v) => String(v || '').normalize('NFC').replace(/\s+/g, '');
      const saves = (await store.listAll()).filter((x) => x && typeof x.id === 'string' && x.id.startsWith('__rpg:') && x.save);
      const by = new Map(saves.map((x) => [x.uid, x]));
      for (const u of d.list || []) { const x = by.get(u); if (!x) continue; if ((+x.t || 0) > (+d.at || 0)) { got.push(u); log.push(cleanName(x.save.name) + ' ' + (+(x.save.mats && x.save.mats.hkey) || 0)); } else wait.push(u); }
      let c = []; for (const x of saves) { const ac = await accounts.get(x.uid).catch(() => null); if (ac && nn(ac.nick) === '빛갚으리오주원') c.push(x); }
      if (!c.length) c = saves.filter((x) => nn(x.save.name) === '빛갚으리오주원');
      let om = '계정을 못 찾음';
      if (c.length > 1) om = '같은 이름이 ' + c.length + '개라 지급 안 함';
      else if (c.length) { const S = c[0].save; const has = [...Object.values(S.eq || {}), ...(Array.isArray(S.bag) ? S.bag : [])].some((e) => e && /^w_[a-z]+9$/.test(e.id)); if (has) om = '무기가 아직 있어서 접속하면 자동 환불됨 (따로 지급 안 함)'; else { ojw.push(c[0].uid); om = '+11 환불 지급 예약'; } }
      k = { id: '__keyfix', got, wait, ojw, at: Date.now() };
      await store.txn(['__keyfix'], (m) => { if (!m['__keyfix']) m['__keyfix'] = k; else k = m['__keyfix']; });
      setTimeout(() => { if (ALERT.add) ALERT.add([
        { u: '', n: '시스템', k: 'gone', msg: '🗝 열쇠 정리: 이미 받은 ' + got.length + '명 → 3개로, 아직 안 받은 ' + wait.length + '명 → 5개', t: Date.now() },
        { u: '', n: '시스템', k: 'gone', msg: ('🗝 정리 전 열쇠 수: ' + log.join(', ')).slice(0, 600), t: Date.now() },
        { u: '', n: '시스템', k: 'gone', msg: '📦 빛갚으리오주원: ' + om, t: Date.now() }]).catch(() => {}); }, 5000);
    }
    for (const u of k.got || []) KEY_GOT.add(u); for (const u of k.wait || []) KEY_WAIT.add(u); for (const u of k.ojw || []) OJW.add(u);
  } catch (e) { console.error('gonecomp', e); } })();
  const LAND_OK = 4e8;
  setTimeout(async () => { try {
    const once = await store.get('__landx3_once').catch(() => null); if (once) return;
    await store.txn(['__landx3_once'], (m) => { m['__landx3_once'] = { id: '__landx3_once', at: Date.now() }; });
    const bk = await store.get(LSZ).catch(() => null), seized = new Map();
    for (const e of (bk && bk.list) || []) if (e && e.uid && e.land > 0) seized.set(e.uid, e);
    const cut = new Map(); // landx2 가 줄인 사람 (압수 안 된 사람): 알림 기록에서 원래 평수를 찾는다
    const al = await store.get(ALD).catch(() => null);
    for (const a of (al && al.list) || []) { const mm = a && a.k === 'landx' && /밭 정리: (\d+)평 → 24평/.exec(a.msg || ''); if (mm && !seized.has(a.u)) cut.set(a.u, +mm[1]); }
    const done = [];
    for (const d0 of await store.listAll()) {
      if (!d0 || typeof d0.id !== 'string' || !d0.id.startsWith('__rpg:') || d0.uid === ADMIN_ID || !d0.save) continue;
      const e = seized.get(d0.uid), cL = cut.get(d0.uid);
      if (!e && !cL) continue;
      await store.txn([d0.id], (m) => {
        const d = m[d0.id]; if (!d || !d.save) return; const S = d.save, c = Math.floor(+S.land || 0); let L, farm, why;
        if (e && landCost(e.land) <= LAND_OK) { if (c >= e.land) return; L = e.land; farm = Array.isArray(e.farm) ? e.farm.slice(0, L) : []; why = '돌려줌'; }
        else if (e) { if (c === 0) return; L = 0; farm = []; why = '4억 초과라 압수 유지'; }
        else { if (c >= cL) return; L = cL; farm = (Array.isArray(S.farm) ? S.farm : []).slice(0, L); why = '줄었던 밭 원래대로'; }
        while (farm.length < L) farm.push(null);
        S.land = L; S.farm = farm; d.t = Date.now(); d.sid = 'landx3';
        done.push({ u: d.uid, n: cleanName(S.name) || '?', msg: `🟫 밭 ${why}: ${c}평 → ${L}평` + (e ? ` (압수 당시 ${e.land}평 · ${Math.round(landCost(e.land)).toLocaleString()}G)` : '') });
        if (RPGX.io) try { for (const s2 of RPGX.io.of('/rpg').sockets.values()) if (s2.data && s2.data.uid === d.uid) s2.emit('landset', { land: L, farm, why }); } catch (x) {}
      });
    }
    if (done.length) alertAdd(done.map((q) => ({ u: q.u, n: q.n, k: 'landx', msg: q.msg, t: Date.now() }))).catch(() => {});
    console.log('[rpg] 밭 돌려주기', done.length, '명');
  } catch (e) { console.error('[rpg] 밭 돌려주기 실패', e && e.message); } }, 20000);
  app.get('/api/rpg/admin/landx', wrap(async (req, uid) => { if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } }; const d = await store.get(LSZ).catch(() => null); return { body: { list: (d && d.list) || [] } }; }));
  // ===== 의심 기록: 저장할 때 이전 저장과 비교해서 말이 안 되게 늘어난 값을 잡는다 =====
  const ALD = '__alerts', alertLast = new Map();
  const wealth = (s) => Math.max(0, +s.gold || 0) + Math.max(0, +(s.bank && s.bank.dep) || 0);
  const petN = (s) => (s.pets && typeof s.pets === 'object' ? Object.values(s.pets).filter((p) => p && +p.lv >= 1).length : 0);
  function audit(uid, old, save, out) {
    const A = GALLOW.get(uid); const al = A && Date.now() - A.t < 86400e3 ? A : { g: 0, lv: 0 };
    const w0 = wealth(old), w1 = wealth(save), gain = w1 - w0 - al.g, nm = cleanName(save.name) || '?';
    const add = (k, msg) => { const key = uid + ':' + k, l = alertLast.get(key) || 0; if (Date.now() - l < 10 * 60e3) return; alertLast.set(key, Date.now()); out.push({ u: uid, n: nm, k, msg, t: Date.now() }); };
    if (gain > Math.max(2e10, w0 * 20)) { // 한 번에 200억 이상이면서 20배 넘게 → 되돌린다
      save.gold = Math.max(0, +old.gold || 0); if (save.bank && typeof save.bank === 'object') save.bank.dep = Math.max(0, +(old.bank && old.bank.dep) || 0);
      add('goldx', `💰 골드 급증을 되돌림 ${Math.round(w0).toLocaleString()} → ${Math.round(w1).toLocaleString()}G`);
    } else if (gain > Math.max(3e8, w0 * 2)) add('gold', `💰 골드 급증 ${Math.round(w0).toLocaleString()} → ${Math.round(w1).toLocaleString()}G`);
    if (A && gain < 0 && al.g > 0) A.g = Math.max(0, A.g + Math.min(0, w1 - w0 - al.g)); else if (A && w1 > w0) A.g = Math.max(0, A.g - (w1 - w0));
    const l0 = +old.lv || 1, l1 = +save.lv || 1;
    if (!al.lv && l1 - l0 > 30) add('lv', `⭐ 레벨 급증 Lv${l0} → Lv${l1}`);
    const p0 = petN(old), p1 = petN(save); if (p1 - p0 > 1) add('pet', `🐾 보스 펫 급증 ${p0} → ${p1}마리`);
  }
  // 레벨업 속도: 1시간 창마다 「정상으로 몇 분 걸릴 만큼 올랐는지」와 실제로 지난 시간을 견준다. 지금은 알림만 띄우고 되돌리지 않는다
  function lvRate(uid, cur, save, t, out) {
    const v0 = lvWork(cur.save), v1 = lvWork(save); let w = cur.lw;
    if (!w || !(t - w.t < 3600e3) || v1 < w.v) w = { t: Math.max(+cur.t || t, t - 3600e3), v: v0, lv: +cur.save.lv || 1 };
    const real = Math.max(0, t - w.t) / 60000, got = v1 - w.v, lv = +save.lv || 1, A = GALLOW.get(uid);
    if (A && A.lv && t - A.t < 86400e3) return { t, v: v1, lv };
    if (got > real * 4 + lvMin(lv) * 6 + 10) { // 정상의 4배 + 퀘스트 6개 몫까지는 봐준다
      const key = uid + ':lvr', l = alertLast.get(key) || 0;
      if (t - l > 10 * 60e3) { alertLast.set(key, t); out.push({ u: uid, n: cleanName(save.name) || '?', k: 'lv', msg: `⭐ 레벨이 너무 빨리 오름: ${Math.max(1, Math.round(real))}분 만에 Lv${w.lv} → Lv${lv} (정상이면 약 ${Math.round(got).toLocaleString()}분)`, t }); }
      return { t, v: v1, lv };
    }
    return w;
  }
  // 보석 상점에서만 나오는 물건이 늘었는데 사거나 받은 기록이 없으면 알린다
  const gemOnlyUp = (a, b) => { const o = {}; let n = 0; for (const k of GEM_ONLY) { const up = Math.floor(+(b.pots && b.pots[k]) || 0) - Math.floor(+(a.pots && a.pots[k]) || 0); if (up > 0) { o[k] = up; n++; } } return n ? o : null; };
  async function gemOnlyCheck(uid, nm, up, out) {
    const gd = gemDoc(uid); let bad = [];
    await store.txn([gd], (m) => { bad = []; const d = gemFresh(m[gd], uid); for (const k in up) { const ok = Math.max(0, +d.x[k] || 0); if (up[k] > ok) bad.push(`${{ xp2: '경험치 2배권', gold2: '골드 2배권', skreset: '스킬 초기화권' }[k]} ${up[k] - ok}개`); d.x[k] = Math.max(0, ok - up[k]); } m[gd] = d; });
    if (bad.length) out.push({ u: uid, n: nm, k: 'gem', msg: `보석 상점 물건이 산 기록 없이 늘어남: ${bad.join(', ')}`, t: Date.now() });
  }
  // 지급에 보석이나 보석 상점 물건이 있으면 서버 쪽 기록에 더한다
  const gemCredit = (uid, g, why) => { const C = g.cons || {}; if (!(g.gemAdd > 0) && !GEM_ONLY.some((k) => C[k] > 0)) return null; return (m) => { const gd = gemDoc(uid), d = gemFresh(m[gd], uid); if (g.gemAdd > 0) { d.n = Math.min(1e7, d.n + g.gemAdd); gemLog(d, g.gemAdd, why); } for (const k of GEM_ONLY) if (C[k] > 0) d.x[k] = (d.x[k] || 0) + C[k]; m[gd] = d; }; };
  app.get('/api/rpg/gem', wrap(async (_req, uid) => ({ body: { n: gemFresh(await store.get(gemDoc(uid)), uid).n } })));
  app.post('/api/rpg/gem/buy', wrap(async (req, uid) => {
    if (limited('gembuy:' + uid, 30, 60000)) return { status: 429, body: { error: 'too_many_requests' } };
    const key = String((req.body && req.body.k) || ''), price = Object.prototype.hasOwnProperty.call(GEM_SHOP, key) ? GEM_SHOP[key] : 0;
    if (!price) return { status: 400, body: { error: 'bad_item' } };
    if (!(await accounts.get(uid))) return { status: 401, body: { error: 'unauthorized' } };
    const [k, n] = key.split(':'), gd = gemDoc(uid), rd = grantDoc(uid); let left = -1, g = null;
    await store.txn([gd, rd], (m) => {
      left = -1; g = null; const d = gemFresh(m[gd], uid); if (d.n < price) return;
      d.n -= price; left = d.n; gemLog(d, -price, key); if (GEM_ONLY.includes(k)) d.x[k] = (d.x[k] || 0) + +n; m[gd] = d;
      g = { id: 'gift-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), cons: { [k]: +n }, buy: 1 }; // 받다가 끊겨도 다음 접속 때 다시 온다
      const x = m[rd] || { id: rd, done: [] }; x.gifts = (x.gifts || []).concat([g]).slice(-60); m[rd] = x;
    });
    return left < 0 ? { status: 400, body: { error: 'poor' } } : { body: { ok: true, n: left, g } };
  }));
  app.post('/api/rpg/gem/earn', wrap(async (req, uid) => {
    const k = String((req.body && req.body.k) || ''), E = Object.prototype.hasOwnProperty.call(GEM_EARN, k) ? GEM_EARN[k] : null;
    if (!GEM_OPEN || !E) return { status: 400, body: { error: 'closed' } };
    const gd = gemDoc(uid), day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); let n = 0, got = 0;
    await store.txn([gd], (m) => { got = 0; const d = gemFresh(m[gd], uid); if (d.day !== day) { d.day = day; d.att = 0; d.dq = 0; } if ((d[k] || 0) < E[1]) { d[k] = (d[k] || 0) + 1; d.n += E[0]; got = E[0]; gemLog(d, got, k); } n = d.n; m[gd] = d; });
    return { body: { ok: true, n, got } };
  }));
  async function alertAdd(list) {
    await store.txn([ALD], (m) => { const d = m[ALD] || { id: ALD, list: [] }; d.list = (d.list || []).concat(list).slice(-200); m[ALD] = d; });
    if (ALERT.fn) for (const a of list) ALERT.fn(a);
  }
  ALERT.add = alertAdd;
  app.get('/api/rpg/admin/alerts', wrap(async (_req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const d = await store.get(ALD); return { body: { list: ((d && d.list) || []).slice().reverse() } };
  }));
  // 관리자 전용: 모든 유저의 전체 재산(주머니 골드 + 은행 예금 - 빚) 순위
  app.get('/api/rpg/admin/wealth', wrap(async (_req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const rows = (await store.listAll()).filter((d) => d && typeof d.id === 'string' && d.id.startsWith('__rpg:') && d.save && typeof d.save === 'object').map((d) => {
      const S = d.save, B = S.bank && typeof S.bank === 'object' ? S.bank : {}; const gold = Math.round(num(S.gold, 0, 1e13)), dep = Math.round(num(B.dep, 0, 1e13)), loan = Math.round(num(B.loan, 0, 1e13));
      const homes = S.homes && typeof S.homes === 'object' ? Object.keys(S.homes).slice(0, 20).map(word) : [], veh = Array.isArray(S.veh) ? S.veh.slice(0, 20).map(word) : [];
      return { uid: d.uid, name: cleanName(S.name) || '모험가', lv: Math.round(num(S.lv, 1, 999)), gold, dep, loan, gw: Math.round(num(S.gw, 0, 1e9)), cw: Math.round(num(S.casinoWon, 0, 1e13)), homes, land: Math.round(num(S.land, 0, 99)), veh, tot: gold + dep }; });
    const hf = word(String((_req.query && _req.query.home) || ''));
    const top = rows.filter((r) => !hf || r.homes.includes(hf)).sort((a, b) => b.tot - a.tot).slice(0, 400);
    await Promise.all(top.map(async (r) => { try { const a = await accounts.get(r.uid); r.nick = a ? a.nick : ''; } catch (e) { r.nick = ''; } }));
    return { body: { list: top, total: rows.length, sum: rows.reduce((x, r) => x + r.tot, 0) } };
  }));
  app.post('/api/rpg/admin/alerts/clear', wrap(async (_req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    await store.txn([ALD], (m) => { m[ALD] = { id: ALD, list: [] }; }); return { body: { ok: true } };
  }));

  // ===== 길드 (최대 10명 · 매일 출석으로 길드 레벨 · 길드 순위) =====
  const GD = '__guilds', G_MAX = 10, G_LV = 30, gNeed = (lv) => 5 * lv, gDay = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const gFresh = (d) => { d = d || { id: GD }; d.g = d.g || {}; d.by = d.by || {}; return d; };
  const gCache = (d) => { GUILD.by = new Map(Object.entries(d.by || {}).filter(([, gid]) => d.g && d.g[gid]).map(([u, gid]) => [u, d.g[gid].n])); };
  store.get(GD).then((d) => { if (d) gCache(gFresh(d)); }).catch(() => {});
  const gToday = (g) => { if (g.day !== gDay()) { g.day = gDay(); g.att = []; } return g; };
  const meOf = async (uid) => { const d = await store.get(docId(uid)); const s = d && d.save; return { n: cleanName(s && s.name) || '모험가', lv: Math.round(num(s && s.lv, 1, 999)) }; };
  // 길드 퀘스트: 길드원 모두가 같은 진행도를 함께 채운다 (누가 하다 나가도 다른 사람이 이어서) · 깨면 길드 포인트
  const GQ = [['kill', 300, 10, '몬스터 300마리 잡기'], ['fish', 30, 10, '물고기 30마리 낚기'], ['boss', 5, 20, '보스 5번 잡기'], ['harv', 40, 10, '작물 40칸 수확하기'], ['daily', 10, 15, '일일 의뢰 10번 끝내기'], ['kill', 800, 25, '몬스터 800마리 잡기'], ['boss', 12, 40, '보스 12번 잡기']];
  const GQ_DAY = 3, GQ_CAP = { kill: 120, boss: 3, fish: 5, harv: 30, daily: 3 };
  const gQuest = (g) => { if (!g.q) g.q = { i: 0, c: 0, by: {} }; if (g.qday !== gDay()) { g.qday = gDay(); g.qn = 0; } g.gp = g.gp || 0; return g.q; };
  const gqView = (g) => { const q = gQuest(g), Q = GQ[q.i % GQ.length]; return { k: Q[0], n: Q[1], gp: Q[2], t: Q[3], c: q.c, by: q.by, left: GQ_DAY - g.qn }; };
  const gView = (g, uid) => { gToday(g); gQuest(g); return { id: g.id, n: g.n, lead: g.lead, lv: g.lv, xp: g.xp, gp: g.gp, need: g.lv >= G_LV ? 0 : gNeed(g.lv), max: G_MAX, m: g.m, att: g.att, req: g.lead === uid ? g.req || [] : [], did: g.att.includes(uid), q: gqView(g) }; };
  const gTop = (d) => Object.values(d.g).sort((a, b) => b.lv - a.lv || (b.gp || 0) - (a.gp || 0) || b.xp - a.xp || b.m.length - a.m.length || a.t - b.t).slice(0, 10).map((g) => ({ n: g.n, lv: g.lv, c: g.m.length, gp: g.gp || 0 }));
  app.get('/api/rpg/guild', wrap(async (_req, uid) => {
    const d = gFresh(await store.get(GD)); const gid = d.by[uid], g = gid && d.g[gid];
    const open = Object.values(d.g).filter((x) => x.m.length < G_MAX && x.id !== gid).sort((a, b) => b.lv - a.lv || b.m.length - a.m.length).slice(0, 20).map((x) => ({ id: x.id, n: x.n, lv: x.lv, c: x.m.length, lead: (x.m.find((q) => q.u === x.lead) || {}).n || '', asked: (x.req || []).some((r) => r.u === uid) }));
    return { body: { me: g ? gView(g, uid) : null, top: gTop(d), open, uid } };
  }));
  const gTx = async (uid, fn) => { let r; await store.txn([GD], (m) => { const d = gFresh(m[GD]); r = fn(d); m[GD] = d; gCache(d); }); return r; };
  app.post('/api/rpg/guild/make', wrap(async (req, uid) => {
    const n = cleanName(req.body && req.body.n); if (!n || n.length < 2) return { status: 400, body: { error: '길드 이름은 2~8글자로 지어 주세요' } };
    if (limited('gm:' + uid, 5, 60000)) return { status: 429, body: { error: '잠시 후 다시 해 주세요' } };
    const me = await meOf(uid);
    const r = await gTx(uid, (d) => {
      if (d.by[uid] && d.g[d.by[uid]]) return { error: '이미 길드에 들어가 있어요' };
      if (Object.values(d.g).some((g) => g.n.toLowerCase() === n.toLowerCase())) return { error: '같은 이름의 길드가 있어요' };
      const id = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      for (const g of Object.values(d.g)) g.req = (g.req || []).filter((q) => q.u !== uid);
      d.g[id] = { id, n, lead: uid, m: [{ u: uid, n: me.n, lv: me.lv }], lv: 1, xp: 0, day: gDay(), att: [], req: [], t: Date.now() }; d.by[uid] = id; return { ok: true };
    });
    return r.error ? { status: 400, body: r } : { body: r };
  }));
  app.post('/api/rpg/guild/ask', wrap(async (req, uid) => {
    const gid = String((req.body && req.body.id) || ''); const me = await meOf(uid);
    const r = await gTx(uid, (d) => {
      const g = d.g[gid]; if (!g) return { error: '길드가 없어요' };
      if (d.by[uid] && d.g[d.by[uid]]) return { error: '이미 길드에 들어가 있어요' };
      if (g.m.length >= G_MAX) return { error: '그 길드는 가득 찼어요 (' + G_MAX + '명)' };
      g.req = (g.req || []).filter((q) => q.u !== uid); g.req.push({ u: uid, n: me.n, lv: me.lv, t: Date.now() }); g.req = g.req.slice(-20); return { ok: true, lead: g.lead };
    });
    if (r.ok && r.lead && NOTE.fn) NOTE.fn(r.lead, '🛡 ' + me.n + ' 님이 길드 가입을 신청했어요');
    return r.error ? { status: 400, body: r } : { body: r };
  }));
  app.post('/api/rpg/guild/ans', wrap(async (req, uid) => {
    const who = String((req.body && req.body.u) || ''), yes = !!(req.body && req.body.yes);
    const r = await gTx(uid, (d) => {
      const g = d.g[d.by[uid]]; if (!g || g.lead !== uid) return { error: '길드장만 할 수 있어요' };
      const q = (g.req || []).find((x) => x.u === who); g.req = (g.req || []).filter((x) => x.u !== who); if (!q || !yes) return { ok: true };
      if (d.by[who] && d.g[d.by[who]]) return { error: '그 사람은 이미 다른 길드에 들어갔어요' };
      if (g.m.length >= G_MAX) return { error: '길드가 가득 찼어요 (' + G_MAX + '명)' };
      for (const x of Object.values(d.g)) x.req = (x.req || []).filter((z) => z.u !== who);
      g.m.push({ u: who, n: q.n, lv: q.lv }); d.by[who] = g.id; return { ok: true, n: g.n };
    });
    if (r.ok && r.n && NOTE.fn) NOTE.fn(who, '🛡 길드 「' + r.n + '」에 들어갔어요!');
    return r.error ? { status: 400, body: r } : { body: r };
  }));
  app.post('/api/rpg/guild/leave', wrap(async (req, uid) => {
    const kick = String((req.body && req.body.kick) || '');
    const r = await gTx(uid, (d) => {
      const g = d.g[d.by[uid]]; if (!g) return { error: '길드에 들어가 있지 않아요' };
      const out = kick || uid; if (kick && (g.lead !== uid || kick === uid)) return { error: '길드장만 내보낼 수 있어요' };
      if (!g.m.some((x) => x.u === out)) return { error: '길드원이 아니에요' };
      g.m = g.m.filter((x) => x.u !== out); delete d.by[out];
      if (!g.m.length) { delete d.g[g.id]; return { ok: true, gone: 1 }; }
      if (g.lead === out) g.lead = g.m[0].u; return { ok: true };
    });
    return r.error ? { status: 400, body: r } : { body: r };
  }));
  app.post('/api/rpg/guild/att', wrap(async (_req, uid) => {
    const me = await meOf(uid);
    const r = await gTx(uid, (d) => {
      const g = d.g[d.by[uid]]; if (!g) return { error: '길드에 들어가 있지 않아요' };
      gToday(g); const mm = g.m.find((x) => x.u === uid); if (mm) { mm.n = me.n; mm.lv = me.lv; }
      if (g.att.includes(uid)) return { error: '오늘은 이미 출석했어요' };
      g.att.push(uid); const lv0 = g.lv; let xp = 1; if (g.att.length === g.m.length && g.m.length >= 3) xp += 2; // 3명 이상 전원 출석 보너스
      if (g.lv < G_LV) { g.xp += xp; while (g.lv < G_LV && g.xp >= gNeed(g.lv)) { g.xp -= gNeed(g.lv); g.lv++; } if (g.lv >= G_LV) g.xp = 0; }
      return { ok: true, lv: g.lv, up: g.lv > lv0, xp, all: xp > 1 };
    });
    return r.error ? { status: 400, body: r } : { body: r };
  }));
  app.post('/api/rpg/guild/q', wrap(async (req, uid) => {
    const a = (req.body && req.body.a) || {}; if (typeof a !== 'object') return { status: 400, body: { error: 'bad' } };
    if (limited('gq:' + uid, 12, 60000)) return { status: 429, body: { error: 'too_many_requests' } };
    let done = null;
    const r = await gTx(uid, (d) => {
      const g = d.g[d.by[uid]]; if (!g) return { error: '길드에 들어가 있지 않아요' };
      const q = gQuest(g), Q = GQ[q.i % GQ.length]; if (g.qn >= GQ_DAY) return { ok: true, q: gqView(g) };
      const n = Math.max(0, Math.min(GQ_CAP[Q[0]] || 0, Math.floor(+a[Q[0]] || 0))); if (!n) return { ok: true, q: gqView(g) };
      q.c = Math.min(Q[1], q.c + n); q.by[uid] = (q.by[uid] || 0) + n;
      if (q.c >= Q[1]) { g.gp += Q[2]; g.qn++; done = { t: Q[3], gp: Q[2], m: g.m.map((x) => x.u), left: GQ_DAY - g.qn }; g.q = { i: q.i + 1, c: 0, by: {} }; }
      return { ok: true, q: gqView(g), done: done ? { t: done.t, gp: done.gp } : null };
    });
    if (done && NOTE.fn) for (const u of done.m) NOTE.fn(u, '🛡 길드 퀘스트 「' + done.t + '」 완료! 길드 포인트 +' + done.gp);
    return r.error ? { status: 400, body: r } : { body: r };
  }));
  app.get('/api/rpg/guildrank', wrap(async () => ({ body: { top: gTop(gFresh(await store.get(GD))) } })));

  // 본인 계정 삭제 (게임 안: 로그인된 상태 + 비밀번호 / 웹: 아이디 + 비밀번호)
  const wipe = async (id) => { try { await store.remove(docId(id)); await store.remove(gemDoc(id)); await store.remove('__hor:' + id); } catch (e) { console.error('[rpg] 저장 삭제 실패', e.message); } }; // 공포게임 저장도 같이 지운다
  app.post('/api/rpg/deleteme', wrap(async (req, uid) => {
    const r = await accounts.selfDelete(uid, req.body && req.body.pw, true);
    if (r.error) return { status: 400, body: r };
    await wipe(uid); return { body: { ok: true } };
  }));
  app.post('/api/rpg/deleteweb', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      if (limited('del:' + req.ip, 5, 60000)) return res.status(429).json({ error: 'locked' });
      const user = String((req.body && req.body.user) || '').normalize('NFC').trim().toLowerCase().slice(0, 20);
      if (!user) return res.status(400).json({ error: 'bad_login' });
      const r = await accounts.selfDelete('u-' + user, req.body && req.body.pw, false);
      if (r.error) return res.status(400).json(r);
      await wipe('u-' + user); res.json({ ok: true });
    } catch (e) { console.error('[rpg]', e); res.status(500).json({ error: 'server_error' }); }
  });
  // 관리자: 신고 목록
  app.get('/api/rpg/admin/reports', wrap(async (_req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const d = await store.get(REPORT_ID); return { body: { list: (d && d.list) || [] } };
  }));
  // 관리자: 계정 조회 (비밀번호는 돌려주지 않음) + 비밀번호 재설정
  app.get('/api/rpg/admin/lookup', wrap(async (req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const q = String((req.query && req.query.q) || '').slice(0, 40);
    return { body: { list: await accounts.adminFind(q) } };
  }));
  // 관리자: 유저에게 레벨·골드·장비·아이템 지급 (접속 중이면 바로, 아니면 다음 접속 때)
  const buildGift = (b) => {
    const id = 'gift-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const g = { id };
    const lv = Math.round(+b.setLv || 0); if (lv >= 1 && lv <= 460) { g.setLv = lv; g.recalc = true; }
    const gold = Math.round(+b.goldAdd || 0); if (gold > 0) g.goldAdd = Math.min(gold, 1e10);
    const gem = Math.round(+b.gemAdd || 0); if (gem > 0) g.gemAdd = Math.min(gem, 100000); // 보석
    if (typeof b.item === 'string' && /^[a-z0-9_{}]{1,30}$/.test(b.item)) g.item = b.item;
    if (Array.isArray(b.items)) { const L = b.items.filter((x) => typeof x === 'string' && /^[a-z0-9_{}]{1,30}$/.test(x)).slice(0, 20); if (L.length) g.items = L; }
    if (Array.isArray(b.veh)) { const L = b.veh.filter((x) => typeof x === 'string' && /^[a-z0-9]{1,20}$/.test(x)).slice(0, 10); if (L.length) g.veh = L; }
    const cnt = (o) => { if (!o || typeof o !== 'object' || Array.isArray(o)) return null; const r = {}; let n = 0; for (const k of Object.keys(o).slice(0, 10)) if (/^[a-z0-9]{1,20}$/.test(k)) { const v = Math.round(+o[k] || 0); if (v > 0) { r[k] = Math.min(v, 999); n++; } } return n ? r : null; };
    const c = cnt(b.cons); if (c) g.cons = c; const m = cnt(b.mats); if (m) g.mats = m;
    if (b.pet && typeof b.pet === 'object' && /^[a-z0-9]{1,20}$/.test(String(b.pet.t))) g.pet = { t: String(b.pet.t), lv: Math.max(0, Math.min(20, Math.round(+b.pet.lv || 0))), f: 1 }; // 보스 펫 (lv 0 = 알)
    return g;
  };
  const allowGift = (to, g) => { const A = GALLOW.get(to) || { g: 0, lv: 0, t: 0 }; if (g.goldAdd) A.g += g.goldAdd; if (g.setLv) A.lv = 260; A.t = Date.now(); GALLOW.set(to, A); };
  // ===== 보상 코드: 관리자가 만들고, 계정마다 코드 하나에 한 번만 받는다 =====
  const CODES = '__rpgcodes';
  const codeKey = (v) => String(v || '').normalize('NFC').replace(/\s/g, '').toUpperCase();
  const codeGet = (d, c) => (d && d.codes && Object.prototype.hasOwnProperty.call(d.codes, c) ? d.codes[c] : null);
  app.post('/api/rpg/code', wrap(async (req, uid) => {
    if (limited('rpgcode:' + uid, 8, 60000)) return { status: 429, body: { error: 'too_many_requests' } };
    const c = codeKey(req.body && req.body.code), gd = grantDoc(uid);
    if (!/^[\p{L}\p{N}]{2,20}$/u.test(c)) return { status: 404, body: { error: 'none' } };
    if (!(await accounts.get(uid))) return { status: 401, body: { error: 'unauthorized' } };
    let err = '', g = null;
    await store.txn([CODES, gd, gemDoc(uid)], (m) => {
      err = ''; g = null;
      const d = m[CODES], k = codeGet(d, c);
      if (!k) { err = 'none'; return; }
      if ((k.users || []).includes(uid)) { err = 'used'; return; }
      if (k.end && Date.now() > k.end) { err = 'end'; return; }
      if (k.max && (k.users || []).length >= k.max) { err = 'full'; return; }
      k.users = (k.users || []).concat([uid]); m[CODES] = d;
      g = Object.assign(JSON.parse(JSON.stringify(k.g)), { id: 'gift-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) });
      const x = m[gd] || { id: gd, done: [] }; x.gifts = (x.gifts || []).concat([g]).slice(-30); m[gd] = x;
      const f = gemCredit(uid, g, '코드 ' + c); if (f) f(m);
    });
    if (err) return { status: 400, body: { error: err } };
    allowGift(uid, g);
    return { body: { ok: true, live: GIFT.fn ? GIFT.fn(uid, g) : 0 } };
  }));
  app.get('/api/rpg/admin/codes', wrap(async (_req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const d = (await store.get(CODES)) || {}, C = d.codes || {};
    return { body: { list: Object.keys(C).map((c) => ({ code: c, n: (C[c].users || []).length, max: C[c].max || 0, end: C[c].end || 0, t: C[c].t || 0 })).sort((a, b) => b.t - a.t) } };
  }));
  app.post('/api/rpg/admin/code', wrap(async (req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const b = req.body || {}, A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const c = codeKey(b.code) || Array.from({ length: 8 }, () => A[Math.floor(Math.random() * A.length)]).join('');
    if (!/^[\p{L}\p{N}]{2,20}$/u.test(c)) return { status: 400, body: { error: 'bad_code' } };
    const g = buildGift(Object.assign({}, b, { setLv: 0 })); delete g.id;
    if (!Object.keys(g).length) return { status: 400, body: { error: 'empty' } };
    const max = Math.max(0, Math.min(100000, Math.round(+b.max || 0))), days = Math.max(0, Math.min(3650, +b.days || 0));
    let err = '';
    await store.txn([CODES], (m) => {
      err = ''; const d = m[CODES] || { id: CODES, codes: {} }; if (!d.codes) d.codes = {};
      if (codeGet(d, c)) { err = 'dup'; return; } if (Object.keys(d.codes).length >= 100) { err = 'many'; return; }
      d.codes[c] = { g, max, end: days ? Date.now() + days * 86400e3 : 0, t: Date.now(), users: [] }; m[CODES] = d;
    });
    return err ? { status: 400, body: { error: err } } : { body: { ok: true, code: c } };
  }));
  app.post('/api/rpg/admin/codedel', wrap(async (req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const c = codeKey(req.body && req.body.code);
    await store.txn([CODES], (m) => { const d = m[CODES]; if (codeGet(d, c)) { delete d.codes[c]; m[CODES] = d; } });
    return { body: { ok: true } };
  }));
  app.post('/api/rpg/admin/give', wrap(async (req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const b = req.body || {};
    const user = String(b.user || '').normalize('NFC').trim().toLowerCase();
    if (!user) return { status: 400, body: { error: 'bad_user' } };
    const to = 'u-' + user;
    if (!(await accounts.get(to))) return { status: 404, body: { error: 'no_user' } };
    const g = buildGift(b);
    if (Object.keys(g).length < 2) return { status: 400, body: { error: 'empty' } };
    allowGift(to, g);
    const gd = grantDoc(to);
    const gf = gemCredit(to, g, '관리자 지급');
    await store.txn(gf ? [gd, gemDoc(to)] : [gd], (mm) => { const d = mm[gd] || { id: gd, done: [] }; d.gifts = (d.gifts || []).concat([g]).slice(-30); mm[gd] = d; if (gf) gf(mm); });
    const live = GIFT.fn ? GIFT.fn(to, g) : 0;
    return { body: { ok: true, live } };
  }));
  // 관리자: 유저 인벤토리 보기 (마지막으로 저장된 상태)
  app.get('/api/rpg/admin/inv', wrap(async (req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const user = String((req.query && req.query.user) || '').normalize('NFC').trim().toLowerCase();
    const to = 'u-' + user; const d = await store.get(docId(to)); const s = d && d.save;
    if (!s) return { body: { none: 1 } };
    const pick = { name: s.name, lv: s.lv, cls: s.cls, job: s.job, job3: s.job3, gold: s.gold, bank: s.bank ? { dep: s.bank.dep, loan: s.bank.loan } : null, eq: s.eq, bag: s.bag, pots: s.pots, mats: s.mats, veh: s.veh, ride: s.ride, quick: s.quick, pets: s.pets, petOn: s.petOn };
    return { body: { save: pick, t: d.t || 0, online: !!(GIFT.on && GIFT.on(to)) } };
  }));
  // 관리자: 수업 시간 잠금 설정 (켜기/끄기, 들어올 수 있는 사람)
  app.get('/api/rpg/admin/school', wrap(async (_req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    await schoolLoad(store); return { body: { on: SCHOOL.on, allow: SCHOOL.allow, now: schoolNow() } };
  }));
  app.post('/api/rpg/admin/school', wrap(async (req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    await schoolLoad(store); const b = req.body || {};
    if (typeof b.on === 'boolean') SCHOOL.on = b.on;
    if (b.add) {
      const q = String(b.add).normalize('NFC').trim().toLowerCase(); if (!q) return { status: 400, body: { error: 'empty' } };
      const L = await accounts.adminFind(q); const hit = L.filter((a) => a.user.toLowerCase() === q || String(a.nick || '').toLowerCase() === q || String(a.name || '').toLowerCase() === q);
      if (!hit.length) return { status: 404, body: { error: 'not_found' } };
      if (hit.length > 1) return { status: 409, body: { error: 'many', list: hit.map((a) => a.user + '(' + (a.name || a.nick) + ')') } };
      const id = 'u-' + hit[0].user; if (!SCHOOL.allow.some((a) => a.id === id)) SCHOOL.allow.push({ id, label: hit[0].user + ' · ' + (hit[0].name || hit[0].nick || '') });
    }
    if (b.del) SCHOOL.allow = SCHOOL.allow.filter((a) => a.id !== String(b.del));
    await store.txn([SCHOOL.doc], (m) => { m[SCHOOL.doc] = { id: SCHOOL.doc, on: SCHOOL.on, allow: SCHOOL.allow }; });
    SCHOOLGRACE.t = Date.now(); if (SCHOOL.kick) SCHOOL.kick();
    return { body: { ok: true, on: SCHOOL.on, allow: SCHOOL.allow, now: schoolNow() } };
  }));
  // ===== 강제 로그아웃 (모든 기기) =====
  const RVD = '__revoke';
  store.get(RVD).then((d) => { for (const [u, t] of Object.entries((d && d.m) || {})) auth.setRevoked(u, t); }).catch(() => {});
  const logoutAll = async (id, kick = true) => {
    const t = Date.now() - 1; auth.setRevoked(id, t);
    await store.txn([RVD], (m) => { const d = m[RVD] || { id: RVD, m: {} }; d.m = d.m || {}; d.m[id] = t; m[RVD] = d; });
    const io = RPGX.io;
    try { if (io && kick) for (const ns of [io.of('/'), io.of('/rpg'), io.of('/horror')]) for (const s of ns.sockets.values()) if (s.data && s.data.uid === id) { s.emit('auth:revoked'); s.disconnect(true); } } catch (e) {}
  };
  // 내 비번 바꾸기: 지금 비번을 확인하고, 다른 기기는 모두 로그아웃 (이 기기는 새 로그인으로 이어서)
  app.post('/api/rpg/chpw', wrap(async (req, uid) => {
    if (limited('cp:' + uid, 5, 600000)) return { status: 429, body: { error: 'too_many' } };
    const o = String((req.body && req.body.old) || ''), n = String((req.body && req.body.pw) || '');
    const a = await accounts.raw(uid); if (!a) return { status: 400, body: { error: 'no_account' } };
    if (!a.pw) return { status: 400, body: { error: 'no_pw' } };
    if (n.length < 6 || n.length > 64) return { status: 400, body: { error: 'bad_password' } };
    const chk = await accounts.signin(uid.replace(/^u-/, ''), o); if (!chk || chk.error) return { status: 400, body: { error: 'wrong' } };
    const r = await accounts.adminSetPw(uid, n); if (r.error) return { status: 400, body: r };
    await logoutAll(uid, false);
    return { body: { ok: true, token: auth.signSession(uid) } };
  }));
  // 관리자: 특정 집(예: 대저택)을 가진 사람의 골드·은행·집·탈것 몰수 (되돌릴 수 있게 '__seize'에 백업)
  app.post('/api/rpg/admin/seize', wrap(async (req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const hf = word(String((req.body && req.body.home) || '')); if (!hf) return { status: 400, body: { error: 'bad_home' } };
    const ids = (await store.listAll()).filter((d) => d && typeof d.id === 'string' && d.id.startsWith('__rpg:') && d.uid !== ADMIN_ID && d.save && d.save.homes && typeof d.save.homes === 'object' && d.save.homes[hf]).map((d) => d.id);
    const done = [], SZ = '__seize', now = Date.now();
    for (const id of ids) {
      await store.txn([id, SZ], (m) => {
        const d = m[id]; if (!d || !d.save || !d.save.homes || !d.save.homes[hf]) return;
        const S = d.save, bk = m[SZ] || { id: SZ, list: [] };
        bk.list.push({ at: now, uid: d.uid, name: S.name, gold: S.gold, bank: S.bank, homes: S.homes, home: S.home, land: S.land, farm: S.farm, veh: S.veh, ride: S.ride }); if (bk.list.length > 500) bk.list.shift(); m[SZ] = bk;
        S.gold = 0; S.bank = { dep: 0, loan: 0, t: now }; S.homes = {}; S.home = null; S.veh = []; S.ride = ''; S.rideOn = null;
        d.t = now; d.sid = 'seize'; // 켜져 있는 기기의 옛 저장이 덮어쓰지 못하게 (다음 저장은 충돌로 멈춤)
        done.push(S.name || d.uid);
      });
      const u = id.slice(6); claims.delete(u); if (RPGX.io) try { for (const s2 of RPGX.io.of('/rpg').sockets.values()) if (s2.data && s2.data.uid === u) s2.disconnect(true); } catch (e) {}
    }
    homes.data = null;
    return { body: { ok: true, n: done.length, names: done } };
  }));
  // 1회성 (12/9): 관리자 빼고 모든 사람의 🚁 헬기·🏰 대저택 회수, 「김동우」는 🏎 람보르기니·🏡 저택도 회수 (환불 없음 · '__strip1209'에 백업)
  const STRIP = { id: '__strip1209', run: false };
  async function stripOnce() {
    if (STRIP.run) return; STRIP.run = true;
    try {
      const mark = await store.get(STRIP.id); if (mark && mark.done) return;
      const all = await store.listAll(), now = Date.now(), done = [], bk = [];
      for (const d0 of all) {
        if (!d0 || typeof d0.id !== 'string' || !d0.id.startsWith('__rpg:') || d0.uid === ADMIN_ID || !d0.save) continue;
        const u = d0.id.slice(6); let kim = d0.save.name === '김동우';
        if (!kim) { try { const a = await accounts.get(u); kim = !!(a && a.nick === '김동우'); } catch (e) {} }
        const vt = kim ? ['heli', 'lambo'] : ['heli'], ht = kim ? ['grand', 'mansion'] : ['grand'];
        const S0 = d0.save, hasV = Array.isArray(S0.veh) && S0.veh.some((k) => vt.includes(k)), hasH = S0.homes && typeof S0.homes === 'object' && ht.some((k) => S0.homes[k]);
        if (!hasV && !hasH) continue;
        await store.txn([d0.id], (m) => {
          const d = m[d0.id]; if (!d || !d.save) return; const S = d.save;
          bk.push({ uid: d.uid, name: S.name, veh: S.veh, homes: S.homes, home: S.home, ride: S.ride });
          if (Array.isArray(S.veh)) S.veh = S.veh.filter((k) => !vt.includes(k));
          if (vt.includes(S.ride)) { S.ride = ''; S.rideOn = null; }
          if (S.homes && typeof S.homes === 'object') {
            for (const k of ht) delete S.homes[k];
            if (S.home && ht.includes(S.home.t)) { const nt = ['mansion', 'small', 'cabin', 'container', 'tent'].find((k) => S.homes[k]); if (nt) S.home.t = nt; else S.home = null; } // 남은 집 중 제일 좋은 집으로 (자리는 그대로)
          }
          d.t = now; d.sid = 'strip1209'; // 켜져 있는 기기의 옛 저장이 덮어쓰지 못하게
          done.push(S.name || d.uid);
        });
        claims.delete(u); if (RPGX.io) try { for (const s2 of RPGX.io.of('/rpg').sockets.values()) if (s2.data && s2.data.uid === u) s2.disconnect(true); } catch (e) {}
      }
      await store.txn([STRIP.id], (m) => { m[STRIP.id] = { id: STRIP.id, done: true, at: now, names: done, list: bk.slice(0, 500) }; });
      homes.data = null; console.log('[rpg] strip1209:', done.length, done.join(', '));
    } catch (e) { STRIP.run = false; console.error('[rpg] strip1209', e); }
  }
  setTimeout(() => { stripOnce(); }, 8000);
  app.post('/api/rpg/admin/logoutall', wrap(async (req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const user = String((req.body && req.body.user) || '').normalize('NFC').trim().toLowerCase();
    if (uid !== ADMIN_ID && 'u-' + user === ADMIN_ID) return { status: 403, body: { error: 'forbidden' } };
    if (!user || !(await accounts.raw('u-' + user))) return { status: 400, body: { error: 'no_account' } };
    await logoutAll('u-' + user); return { body: { ok: true } };
  }));
  app.post('/api/rpg/admin/resetpw', wrap(async (req, uid) => {
    if (!isAdm(uid)) return { status: 403, body: { error: 'forbidden' } };
    const user = String((req.body && req.body.user) || '').normalize('NFC').trim().toLowerCase();
    const pw = String((req.body && req.body.pw) || '');
    if (uid !== ADMIN_ID && 'u-' + user === ADMIN_ID) return { status: 403, body: { error: 'forbidden' } };
    if (!user) return { status: 400, body: { error: 'bad_user' } };
    const r = await accounts.adminSetPw('u-' + user, pw);
    if (r.error) return { status: 400, body: r };
    await logoutAll('u-' + user); // 비번을 바꾸면 켜져 있던 모든 기기도 로그아웃
    return { body: { ok: true } };
  }));

  // 이어하기 직전: 같은 계정으로 켜져 있는 다른 기기에 지금까지 저장하고 멈추라고 알린다
  app.post('/api/rpg/takeover', wrap(async (_req, uid) => {
    if (!(await accounts.get(uid))) return { status: 401, body: { error: 'unauthorized' } };
    return { body: { ok: true, n: TAKE.fn ? TAKE.fn(uid) : 0 } };
  }));

  app.post('/api/rpg/grantdone', wrap(async (req, uid) => {
    const gid = String((req.body && req.body.id) || '');
    const gift = /^gift-[a-z0-9]{6,20}$/.test(gid);
    if (!gift && !GRANTS.some((g) => g.id === gid && !g.keep)) return { status: 400, body: { error: 'bad_grant' } };
    const id = grantDoc(uid);
    await store.txn([id], (m) => { const d = m[id] || { id, done: [] }; if (gift) { d.gifts = (d.gifts || []).filter((g) => g.id !== gid); d.done = d.done.filter((x) => !/^gift-/.test(x)); } else if (!d.done.includes(gid)) d.done.push(gid); m[id] = d; });
    return { body: { ok: true } };
  }));

  // 끝없는 평야의 집·밭: 모든 캐릭터 저장에서 모아 보여준다 (10초 캐시) — 주인이 접속하지 않아도 보인다
  const HOUSE_T = new Set(['tent', 'container', 'cabin', 'small', 'mansion', 'grand']);
  const CROP_T = new Set(['potato', 'carrot', 'tomato', 'corn', 'strawberry', 'watermelon', 'pumpkin', 'goldapple']);
  let homes = { t: 0, data: null };
  const ANIMAL_T = new Set(['pig', 'cow', 'chicken', 'dog']); // 농장 가축
  app.get('/api/rpg/homes', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      if (limited('hm:' + req.ip, 30, 10000)) return res.status(429).json({ error: 'too_many_requests' });
      if (!homes.data || Date.now() - homes.t > 10000) {
        const out = [];
        for (const d of await store.listAll()) {
          if (!d || typeof d.id !== 'string' || !d.id.startsWith('__rpg:') || !d.save || typeof d.save !== 'object') continue;
          const h = d.save.home; if (!h || typeof h !== 'object' || !HOUSE_T.has(h.t)) continue;
          if (!d.save.flags || !d.save.flags.homeRef1) continue; // 환불 전(옛 규칙) 집은 주인이 접속하면 사라지므로 빼 둔다
          const farm = Array.isArray(d.save.farm) ? d.save.farm.slice(0, 80).map((f) => (f && CROP_T.has(f.c) ? [f.c, Math.round(num(f.t, 0, 1e14)), f.w === 0 ? 0 : 1] : 0)) : [];
          out.push({ u: String(d.uid || d.id).slice(0, 40), n: cleanName(d.save.name) || '모험가', t: h.t, x: Math.round(num(h.x, 0, 200000)), y: Math.round(num(h.y, 0, 200000)), f: farm, a: d.save.animal && ANIMAL_T.has(d.save.animal.k) ? d.save.animal.k : '' });
        }
        for (const [u, c] of claims) if (Date.now() - c.t < 180000 && !out.some((o) => o.u === u)) out.push({ u, n: c.n, t: 'tent', x: c.x, y: c.y, f: [] });
        homes = { t: Date.now(), data: out };
      }
      res.json({ now: Date.now(), list: homes.data });
    } catch (e) { res.status(500).json({ error: 'server' }); }
  });
  // 집 자리 잡기: 서버가 최신 저장 + 방금 잡은 자리까지 보고 겹치는지 판정한다 (동시에 지어도 겹치지 않게)
  const claims = new Map(); // uid → { x, y, n, t }
  const homeRect = (x, y) => ({ x0: x - 158 - 16, x1: x + 158 + 30 + 6 * 32 + 16, y0: y - 208 - 16, y1: y + 9 * 32 }); // 대저택 + 밭 60평 크기
  app.post('/api/rpg/home/claim', wrap(async (req, uid) => {
    const b = req.body || {};
    const x = Math.round(num(b.x, 0, 200000)), y = Math.round(num(b.y, 0, 200000)), n = cleanName(b.n) || '모험가';
    if (limited('hc:' + uid, 20, 60000)) return { status: 429, body: { error: 'too_many_requests' } };
    const others = [];
    for (const d of await store.listAll()) {
      if (!d || typeof d.id !== 'string' || !d.id.startsWith('__rpg:') || d.uid === uid || !d.save || typeof d.save !== 'object') continue;
      const h = d.save.home; if (!h || typeof h !== 'object' || !HOUSE_T.has(h.t) || !d.save.flags || !d.save.flags.homeRef1) continue;
      others.push({ x: num(h.x, 0, 200000), y: num(h.y, 0, 200000), n: cleanName(d.save.name) || '모험가', u: d.uid });
    }
    const now = Date.now();
    for (const [u, c] of claims) { if (now - c.t > 180000) { claims.delete(u); continue; } if (u !== uid) { const i = others.findIndex((o) => o.u === u); if (i >= 0) others.splice(i, 1); others.push(c); } }
    const a = homeRect(x, y);
    for (const o of others) { const r = homeRect(o.x, o.y); if (a.x0 < r.x1 && r.x0 < a.x1 && a.y0 < r.y1 && r.y0 < a.y1) return { status: 409, body: { error: 'clash', n: o.n } }; }
    claims.set(uid, { x, y, n, t: now, u: uid }); homes.data = null; // 다른 사람 목록에도 바로 보이게
    return { body: { ok: true } };
  }));
  // ===== 경매장 =====
  // 물건은 올릴 때 서버가 맡고(올린 사람 가방에서 빠짐), 입찰한 돈도 그때 빠진다.
  // 더 높은 입찰이 오면 앞사람 돈은 돌려주고, 끝나면 낙찰자에게 물건·판 사람에게 돈(수수료 5%)을 지급으로 보낸다.
  let aucNext = 0;
  const AUC = '__auction', AUC_DUR = [60, 1200, 3600, 43200], AUC_FEE = 0.05, AUC_MAX = 10;
  const sendGift = async (to, g) => {
    g.id = 'gift-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const gd = grantDoc(to);
    await store.txn([gd], (mm) => { const d = mm[gd] || { id: gd, done: [] }; d.gifts = (d.gifts || []).concat([g]).slice(-150); mm[gd] = d; });
    if (GIFT.fn) GIFT.fn(to, g);
  };
  const aucItem = (it) => {
    if (!it || typeof it !== 'object') return null;
    const k = it.k, id = String(it.id || '');
    if (!/^[a-z0-9_]{1,30}$/.test(id)) return null;
    if (k === 'g') return { k, id, plus: Math.round(num(it.plus, 0, 20)), n: 1 };
    if (k === 'm' || k === 'p') { const n = Math.round(num(it.n, 1, 1e6)); return n >= 1 ? { k, id, n } : null; }
    return null;
  };
  // ===== 주간 보스 순위: 가장 빨리 잡은 파티 (이번 주 · 역대) =====
  const RRK = '__raidrank', rWeek = () => Math.floor((Date.now() + 9 * 3600e3 + 3 * 86400e3) / (7 * 86400e3));
  app.get('/api/rpg/raidrank', wrap(async () => { const d = (await store.get(RRK)) || {}; const w = rWeek(); return { body: { w, cur: d.w === w ? d.cur || {} : {}, best: d.best || {} } }; }));
  app.post('/api/rpg/raidrank', wrap(async (req, uid) => {
    const b = req.body || {}; const boss = b.b === 'tiger' ? 'tiger' : 'raid'; const t = Math.round(num(b.t, 5, 3600) * 10) / 10;
    const names = (Array.isArray(b.names) ? b.names : []).map(cleanName).filter(Boolean).slice(0, 4).sort();
    if (!names.length || !(t >= 5)) return { status: 400, body: { error: 'bad' } };
    if (limited('rr:' + uid, 10, 60000)) return { status: 429, body: { error: 'too_many_requests' } };
    const key = names.join(','), w = rWeek();
    await store.txn([RRK], (m) => {
      const d = m[RRK] || { id: RRK };
      if (d.w !== w) { d.w = w; d.cur = {}; }
      d.cur = d.cur || {}; d.best = d.best || {};
      const add = (L) => { L = Array.isArray(L) ? L : []; const o = L.find((r) => r.k === key); if (o) { if (t < o.t) { o.t = t; o.at = Date.now(); } } else L.push({ k: key, n: names, t, at: Date.now() }); return L.sort((x, y) => x.t - y.t).slice(0, 10); };
      d.cur[boss] = add(d.cur[boss]); d.best[boss] = add(d.best[boss]); m[RRK] = d;
    });
    return { body: { ok: true } };
  }));
  const aucBan = (it) => !!it && (it.k === 'm' && NOTR_M.has(it.id) || it.k === 'p' && NOTR_C.has(it.id) || it.k === 'g' && NOTR_I.has(it.id)); // 거래·경매 금지 물건
  const aucLoad = async () => { const d = await store.get(AUC); return d && Array.isArray(d.list) ? d.list : []; };
  app.get('/api/rpg/auc', wrap(async () => ({ body: { now: Date.now(), list: await aucLoad() } })));
  // 경매는 80레벨부터 (올리기 · 입찰). 저장된 레벨로 확인한다
  const AUC_LV = 80, aucLow = async (uid) => { if (uid === ADMIN_ID) return false; const d = await store.get(docId(uid)); return !(d && d.save && +d.save.lv >= AUC_LV); };
  app.post('/api/rpg/auc/list', wrap(async (req, uid) => {
    if (await aucLow(uid)) return { status: 409, body: { error: 'lv' } };
    const b = req.body || {}; const it = aucItem(b.it); const dur = Math.round(+b.dur || 0); const start = Math.round(num(b.start, 1, 1e10));
    if (!it || !AUC_DUR.includes(dur) || !(start >= 1)) return { status: 400, body: { error: 'bad' } };
    if (limited('al:' + uid, 15, 60000)) return { status: 429, body: { error: 'too_many_requests' } };
    if (aucBan(it)) return { status: 409, body: { error: 'ban' } };
    let err = '', row = null;
    await store.txn([AUC], (m) => {
      const d = m[AUC] || { id: AUC, list: [], seq: 0 };
      if (d.list.filter((x) => x.s === uid).length >= AUC_MAX) { err = 'max'; return; }
      d.seq = (d.seq || 0) + 1;
      row = { id: 'a' + d.seq.toString(36), s: uid, sn: cleanName(b.n) || '모험가', it, start, bid: 0, b: '', bn: '', end: Date.now() + dur * 1000 };
      d.list.push(row); m[AUC] = d;
    });
    if (row && !err) aucNext = Math.min(aucNext, row.end);
    if (err) return { status: 409, body: { error: err } };
    return { body: { ok: true, row } };
  }));
  app.post('/api/rpg/auc/bid', wrap(async (req, uid) => {
    if (await aucLow(uid)) return { status: 409, body: { error: 'lv' } };
    const b = req.body || {}; const id = String(b.id || ''); const amt = Math.round(num(b.amt, 1, 1e11));
    if (RPGX.devNote) await RPGX.devNote(uid, b.dv).catch(() => {});
    if (RPGX.tsubIs) { await RPGX.tsubIs(uid); try { const d0 = await store.get(AUC); const r0 = d0 && d0.list && d0.list.find((x) => x.id === id); if (r0) await RPGX.tsubIs(r0.s); } catch (e) {} }
    if (limited('ab:' + uid, 30, 60000)) return { status: 429, body: { error: 'too_many_requests' } };
    let err = '', prev = null, row = null;
    await store.txn([AUC], (m) => {
      const d = m[AUC]; const r = d && d.list.find((x) => x.id === id);
      if (!r || r.end <= Date.now()) { err = 'gone'; return; }
      if (r.s === uid) { err = 'self'; return; }
      if (aucBan(r.it)) { err = 'ban'; return; }
      if (RPGX.sameDev && RPGX.sameDev(uid, r.s)) { err = 'alt'; return; }
      if (r.b === uid) { err = 'top'; return; }
      const need = r.bid ? Math.ceil(r.bid * 1.05) : r.start;
      if (amt < need) { err = 'low'; return; }
      if (r.b) prev = { u: r.b, amt: r.bid };
      r.bid = amt; r.b = uid; r.bn = cleanName(b.n) || '모험가';
      if (r.end - Date.now() < 30000) r.end = Date.now() + 30000; // 끝나기 직전 입찰이면 30초 연장
      row = r; m[AUC] = d;
    });
    if (err) return { status: 409, body: { error: err } };
    if (prev) await sendGift(prev.u, { auc: { gold: prev.amt, msg: '더 높은 입찰이 들어와서 입찰금을 돌려받았어요' } });
    return { body: { ok: true, row } };
  }));
  app.post('/api/rpg/auc/cancel', wrap(async (req, uid) => {
    const id = String((req.body && req.body.id) || ''); let err = '', row = null;
    await store.txn([AUC], (m) => {
      const d = m[AUC]; const i = d ? d.list.findIndex((x) => x.id === id) : -1;
      if (i < 0) { err = 'gone'; return; } const r = d.list[i];
      if (r.s !== uid) { err = 'not_mine'; return; } if (r.b) { err = 'has_bid'; return; }
      d.list.splice(i, 1); row = r; m[AUC] = d;
    });
    if (err) return { status: 409, body: { error: err } };
    await sendGift(uid, { auc: { it: row.it, msg: '경매를 취소해서 물건을 돌려받았어요' } });
    return { body: { ok: true } };
  }));
  // 한 번만: 칭호 wjhself 를 가진 계정이 누구인지 관리자 알림에 남긴다
  setTimeout(async () => { try {
    const F = '__wjhwho1222'; if (await store.get(F).catch(() => null)) return;
    const all = await store.listAll(), dn = new Map(); for (const x of all) if (x && typeof x.id === 'string' && x.id.startsWith('__rpggrant:')) dn.set(x.id.slice(11), x.done || []);
    const L = all.filter((x) => x && typeof x.id === 'string' && x.id.startsWith('__rpg:') && x.save && x.uid !== ADMIN_ID && hasWjh(x.save, dn.get(x.uid)));
    let mine = false; await store.txn([F], (m) => { if (!m[F]) { m[F] = { id: F, at: Date.now() }; mine = true; } });
    if (mine && ALERT.add) await ALERT.add([{ u: L[0] ? L[0].uid : '', n: '시스템', k: 'gone', msg: ('💰 골드 5000만·예금 0 대상: ' + (L.map((x) => (cleanName(x.save.name) || '모험가') + ' (' + String(x.uid).replace(/^u-/, '') + ')').join(', ') || '없음')).slice(0, 400), t: Date.now() }]);
  } catch (e) { console.error('wjhwho', e); } }, 8000);
  // 한 번만 (12/22): 경매에 올라온 심연의 열쇠를 모두 없앤다 (입찰금은 전액 환불, 없앤 줄은 '__auchkey1222' 에 백업)
  setTimeout(async () => { try {
    const F = '__auchkey1222'; if (await store.get(F).catch(() => null)) return;
    let cut = null;
    await store.txn([AUC, F], (m) => {
      if (m[F]) return; const d = m[AUC], L = d && Array.isArray(d.list) ? d.list : [], hit = (x) => x && x.it && x.it.k === 'm' && x.it.id === 'hkey';
      cut = L.filter(hit); if (cut.length) { d.list = L.filter((x) => !hit(x)); m[AUC] = d; }
      m[F] = { id: F, list: cut, at: Date.now() };
    });
    if (!cut) return;
    for (const r of cut) {
      if (r.b) await sendGift(r.b, { auc: { gold: r.bid, msg: '심연의 열쇠 경매가 취소돼서 입찰금을 모두 돌려받았어요' } });
      await sendGift(r.s, { auc: { msg: '잘못 지급된 심연의 열쇠를 회수하면서 경매에 올린 열쇠를 없앴어요' } });
    }
    if (ALERT.add) await ALERT.add([{ u: '', n: '시스템', k: 'gone', msg: ('🗝 경매 열쇠 정리: ' + cut.length + '건 · ' + cut.reduce((a, r) => a + (r.it.n || 0), 0) + '개 없앰' + (cut.length ? ' (' + cut.map((r) => r.sn + ' ' + r.it.n).join(', ') + ')' : '')).slice(0, 600), t: Date.now() }]);
  } catch (e) { console.error('auchkey', e); } }, 7000);
  // 켜질 때마다: 금지되기 전에 경매에 올라온 거래 금지 물건을 내린다 (물건은 판 사람에게, 입찰금은 입찰한 사람에게 돌려준다)
  setTimeout(async () => { try {
    let cut = [];
    await store.txn([AUC], (m) => { cut = []; const d = m[AUC], L = d && Array.isArray(d.list) ? d.list : []; cut = L.filter((x) => x && aucBan(x.it)); if (cut.length) { d.list = L.filter((x) => !(x && aucBan(x.it))); m[AUC] = d; } });
    for (const r of cut) {
      if (r.b) await sendGift(r.b, { auc: { gold: r.bid, msg: '거래할 수 없는 물건이라 경매가 취소돼서 입찰금을 모두 돌려받았어요' } });
      await sendGift(r.s, { auc: { it: r.it, msg: '거래할 수 없는 물건이라 경매가 취소돼서 물건을 돌려받았어요' } });
    }
    if (cut.length && ALERT.add) await ALERT.add([{ u: '', n: '시스템', k: 'gone', msg: ('경매 금지 물건 내림: ' + cut.length + '건 (' + cut.map((r) => r.sn + ' ' + r.it.id + ' ' + r.it.n).join(', ') + ')').slice(0, 600), t: Date.now() }]);
  } catch (e) { console.error('aucban', e); } }, 6000);
  // 한 번만 (12/22): 「무아지경」 골드 1억 회수 (지갑에서 먼저, 모자라면 은행 예금에서)
  setTimeout(async () => { try {
    const F = '__mua1222'; if (await store.get(F).catch(() => null)) return;
    const nn = (v) => String(v || '').normalize('NFC').replace(/\s+/g, ''), W = '무아지경';
    const all = await store.listAll(), saves = all.filter((x) => x && typeof x.id === 'string' && x.id.startsWith('__rpg:') && x.save && x.uid !== ADMIN_ID);
    let c = []; for (const x of saves) { const a = await accounts.get(x.uid).catch(() => null); if (a && nn(a.nick) === W) c.push(x); }
    if (!c.length) c = saves.filter((x) => nn(x.save.name) === W);
    let mine = false; await store.txn([F], (m) => { if (!m[F]) { m[F] = { id: F, uids: c.map((x) => x.uid), at: Date.now() }; mine = true; } });
    if (!mine) return;
    let msg = '계정을 못 찾음';
    if (c.length > 1) msg = '같은 이름이 ' + c.length + '개라 회수 안 함: ' + c.map((x) => String(x.uid).replace(/^u-/, '')).join(', ');
    else if (c.length) { const S = c[0].save; await sendGift(c[0].uid, { goldSub: 1e8 }); msg = '1억 회수 예약 (지금 지갑 ' + Math.round(+S.gold || 0).toLocaleString() + 'G · 예금 ' + Math.round((S.bank && +S.bank.dep) || 0).toLocaleString() + 'G)'; }
    if (ALERT.add) await ALERT.add([{ u: c.length === 1 ? c[0].uid : '', n: '시스템', k: 'gone', msg: '💰 무아지경: ' + msg, t: Date.now() }]);
  } catch (e) { console.error('mua', e); } }, 10000);
  // 끝난 경매 정산 (5초마다)
  let aucBusy = false;
  setInterval(async () => {
    if (aucBusy || Date.now() < aucNext) return; aucBusy = true; // 끝날 경매가 없으면 데이터베이스를 건드리지 않는다 (DB가 잠들 수 있게)
    try {
      let done = [], nx = Infinity;
      await store.txn([AUC], (m) => { const d = m[AUC]; if (!d || !d.list || !d.list.length) return; const now = Date.now(); done = d.list.filter((x) => x.end <= now); d.list = d.list.filter((x) => x.end > now); for (const x of d.list) nx = Math.min(nx, x.end); if (!done.length) return; m[AUC] = d; });
      aucNext = Math.min(nx, Date.now() + 10 * 60000); // 다른 서버에서 올린 경매도 있을 수 있어 늦어도 10분마다 한 번은 확인
      for (const r of done) {
        if (r.b) {
          await sendGift(r.b, { auc: { it: r.it, msg: '경매에서 낙찰받았어요!' } });
          await sendGift(r.s, { auc: { gold: Math.floor(r.bid * (1 - AUC_FEE)), msg: `경매에 올린 물건이 ${r.bn} 님에게 팔렸어요 (수수료 5%)` } });
        } else await sendGift(r.s, { auc: { it: r.it, msg: '아무도 입찰하지 않아서 물건을 돌려받았어요' } });
      }
    } catch (e) { console.error('[rpg] 경매 정산 실패', e.message); }
    aucBusy = false;
  }, 5000);

  // 순위: 돈·레벨 상위 10명 (20초 캐시, 로그인 없이 볼 수 있다)
  let rank = { t: 0, data: null };
  app.get('/api/rpg/rank', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      if (limited('rk:' + req.ip, 30, 10000)) return res.status(429).json({ error: 'too_many_requests' });
      if (!rank.data || Date.now() - rank.t > 20000) {
        const rows = (await store.listAll())
          .filter((d) => d && typeof d.id === 'string' && d.id.startsWith('__rpg:') && d.save && typeof d.save === 'object')
          .filter((d) => d.uid !== ADMIN_ID) // 관리자는 순위에서 뺀다
          .map((d) => ({ uid: d.uid, name: cleanName(d.save.name) || '모험가', lv: Math.round(num(d.save.lv, 1, 999)), exp: num(d.save.exp, 0, 1e12), gold: Math.round(num(d.save.gold, 0, 1e12) + num(d.save.bank && d.save.bank.dep, 0, 1e12)), cls: word(d.save.cls), job: word(d.save.job), pvw: Math.round(num(d.save.pvw, 0, 1e6)), pvl: Math.round(num(d.save.pvl, 0, 1e6)), pw: Math.round(num(d.save.pw, 0, 1e9)), debt: Math.round(num(d.save.bank && d.save.bank.loan, 0, 1e12)) }));
        const gold = rows.slice().sort((a, b) => b.gold - a.gold || b.lv - a.lv).slice(0, 10);
        const lv = rows.slice().sort((a, b) => b.lv - a.lv || b.exp - a.exp).slice(0, 10);
        const pv = rows.filter((r) => r.pvw > 0).sort((a, b) => b.pvw - a.pvw || a.pvl - b.pvl).slice(0, 10);
        const pw = rows.filter((r) => r.pw > 0).sort((a, b) => b.pw - a.pw || b.lv - a.lv).slice(0, 10);
        const debt = rows.filter((r) => r.debt > 0).sort((a, b) => b.debt - a.debt).slice(0, 10);
        const nicks = new Map();
        for (const r of [...gold, ...lv, ...pv, ...pw, ...debt]) if (!nicks.has(r.uid)) { const a = await accounts.get(r.uid); nicks.set(r.uid, a ? a.nick : ''); }
        const out = (l) => l.map((r) => ({ name: r.name, nick: nicks.get(r.uid) || '', lv: r.lv, gold: r.gold, cls: r.cls, job: r.job, pvw: r.pvw, pvl: r.pvl, pw: r.pw, debt: r.debt }));
        rank = { t: Date.now(), data: { gold: out(gold), lv: out(lv), pv: out(pv), pw: out(pw), debt: out(debt), total: rows.length } };
      }
      res.json(rank.data);
    } catch (e) { console.error('[rpg]', e && e.stack || e); res.status(500).json({ error: 'server_error' }); }
  });

  // 화면: GitHub Pages 의 index.html 을 1분 캐시로 내려준다. 나머지 파일(음악 등)은 Pages 로 넘긴다.
  let page = { html: '', t: 0 };
  const loadPage = async () => {
    if (page.html && Date.now() - page.t < 60000) return page.html;
    try {
      const r = await fetch(PAGES + 'index.html?t=' + Date.now(), { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      page = { html: await r.text(), t: Date.now() };
    } catch (e) { console.error('[rpg] 화면 불러오기 실패:', e.message); }
    return page.html;
  };
  app.get('/rpg', async (req, res) => {
    // 게임 화면은 GitHub Pages에서 바로 받는다 (Render 전송량 절약). RPG_SERVE_HERE=1 이면 예전처럼 여기서 내려준다
    if (!process.env.RPG_SERVE_HERE) { const q = req.originalUrl.indexOf('?'); return res.redirect(302, PAGES + (q >= 0 ? req.originalUrl.slice(q) : '')); }
    if (!req.originalUrl.split('?')[0].endsWith('/')) return res.redirect('/rpg/'); // 끝에 / 가 있어야 음악 등 상대 경로가 맞는다
    const html = await loadPage();
    if (!html) return res.status(502).type('text/plain; charset=utf-8').send('도파민 RPG 화면을 불러오지 못했어요. 잠시 후 새로고침해 주세요.');
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(html);
  });
  // 플레이스토어용: 개인정보처리방침 · 계정 삭제 페이지
  app.get('/rpg/privacy', (_req, res) => { res.type('html').send(PRIVACY_HTML.replace(/{{CONTACT}}/g, CONTACT)); });
  app.get('/rpg/delete', (_req, res) => { res.type('html').send(DELETE_HTML.replace(/{{CONTACT}}/g, CONTACT)); });
  // 앱 설치용 파일(매니페스트·서비스 워커·아이콘)은 같은 주소에서 직접 내려준다 (서비스 워커는 다른 주소로 넘기면 안 된다)
  const APPF = { 'manifest.webmanifest': 'application/manifest+json', 'sw.js': 'application/javascript', 'icon-192.png': 'image/png', 'icon-512.png': 'image/png' }; const appCache = new Map();
  app.get('/rpg/:file', async (req, res, next) => {
    const f = req.params.file, type = APPF[f]; if (!type) return next();
    let c = appCache.get(f);
    if (!c || Date.now() - c.t > 300000) { try { const r = await fetch(PAGES + f); if (r.ok) { c = { b: Buffer.from(await r.arrayBuffer()), t: Date.now() }; appCache.set(f, c); } } catch (e) { console.error('[rpg] 앱 파일 실패', f, e.message); } }
    if (!c) return res.status(502).end();
    res.setHeader('Cache-Control', f === 'sw.js' ? 'no-cache' : 'public, max-age=3600'); res.type(type).send(c.b);
  });
  // 플레이스토어 앱(TWA)이 이 사이트의 주인임을 확인하는 파일. Render 환경변수 RPG_APP_SHA256 에 서명 지문을 넣는다
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const fp = String(process.env.RPG_APP_SHA256 || '').split(',').map((x) => x.trim()).filter(Boolean);
    res.json(fp.length ? [{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: process.env.RPG_APP_PKG || 'com.dobakrpg.app', sha256_cert_fingerprints: fp } }] : []);
  });
  app.get('/rpg/:file', (req, res) => {
    if (!/^[\w.\-]{1,60}$/.test(req.params.file)) return res.status(404).end();
    res.redirect(PAGES + req.params.file);
  });
}

/** 실시간: 같은 맵의 다른 플레이어 보여주기 */
function attach(io, { auth, accounts, store }) {
  RPGX.io = io;
  if (store) linkByNick(store, '주시완').then((r) => { linkStatus = r; console.log('[rpg] 주시완 계정 연동:', r); }).catch((e) => { linkStatus = 'error'; console.error('[rpg] 연동 오류', e.message); });
  const ns = io.of('/rpg');
  // ===== 서버 이벤트: 매일 23시 평화의 마을에 거대 슬라임 =====
  // 1마리 → 2 → 4 → 8 → 16 → 32 → 64 마리로 분열. 기여도(준 피해)에 따라 80만 골드 · 슬라임 점액 1만 개 · 레벨 9 만큼의 경험치를 나눈다.
  // 서버(채널)마다 따로 진행 — 다른 채널과는 아무것도 공유하지 않는다
  const EVTS = new Map(); const EVTW = { warned: '' };
  const evtOf = (ch) => { let E = EVTS.get(ch); if (!E) { E = { on: false, stage: 0, t: 0, stageT: 0, contrib: new Map(), names: new Map(), day: '', startedAt: '' }; EVTS.set(ch, E); } return E; };
  const chEmit = (ch, ev, d) => { for (const s of byUid.values()) if (s.data.ch === ch) s.emit(ev, d); };
  const kstNow = () => new Date(Date.now() + 9 * 3600e3);
  const evtStart = (ch) => { const E = evtOf(ch), d = kstNow(); Object.assign(E, { on: true, stage: 0, t: Date.now(), stageT: Date.now(), contrib: new Map(), names: new Map(), day: d.toISOString().slice(0, 10) }); chEmit(ch, 'evt', { on: 1, stage: 0, intro: 1 }); chEmit(ch, 'tr:msg', '🟢 서버 이벤트! 평화의 마을에 거대 슬라임이 나타났어요! (밤 11시 · 11시 15분)'); };
  const evtEnd = (ch, full) => {
    const E = evtOf(ch); if (!E.on) return; E.on = false; const f = full ? 1 : Math.min(1, E.stage / 7);
    const list = [...E.contrib.entries()].sort((a, b) => b[1] - a[1]); const total = list.reduce((a, x) => a + x[1], 0) || 1;
    chEmit(ch, 'evt', { on: 0, end: 1, full: full ? 1 : 0 });
    list.forEach(([u, c], i) => { const q = byUid.get(u); if (!q) return; const sh = c / total; q.emit('evt:reward', { gold: Math.round(800000 * sh * f), gel: Math.round(10000 * sh * f), lv: Math.round(9 * sh * f * 100) / 100, pct: Math.round(sh * 1000) / 10, rank: i + 1, n: list.length, full: full ? 1 : 0 }); });
  };
  const evtRank = (E) => { const list = [...E.contrib.entries()].filter(([u]) => u !== ADMIN_ID).sort((a, b) => b[1] - a[1]); const total = list.reduce((a, x) => a + x[1], 0) || 1; return list.slice(0, 40).map(([u, c]) => [u, E.names.get(u) || '?', Math.round(c / total * 1000) / 10]); };
  const EVT_MS = 12 * 60e3; // 한 판은 최대 12분
  // ===== 황금 돼지 이벤트: 관리자가 열면 모든 채널의 평화의 마을에 나타난다 (위치는 씨앗과 시간으로 화면마다 똑같이 계산) =====
  const PIG = { t0: 0, dur: 0, seed: 1 };
  const pigOn = () => PIG.dur > 0 && Date.now() - PIG.t0 < PIG.dur * 1000;
  const pigInfo = () => ({ on: 1, t: Date.now() - PIG.t0, dur: PIG.dur, seed: PIG.seed });
  const pigStart = (s) => { if (pigOn()) return; PIG.t0 = Date.now(); PIG.dur = s; PIG.seed = 1 + Math.floor(Math.random() * 2e9); ns.emit('pig', { ...pigInfo(), intro: 1 }); };
  const pigStop = () => { if (!pigOn()) return; PIG.dur = 0; ns.emit('pig', { on: 0, stop: 1 }); };
  setInterval(() => {
    const d = kstNow(), h = d.getUTCHours(), m = d.getUTCMinutes(), day = d.toISOString().slice(0, 10);
    if (h === 22 && m === 59 && EVTW.warned !== day + ':a') { EVTW.warned = day + ':a'; ns.emit('tr:msg', '⏰ 곧 밤 11시! 평화의 마을에 거대 슬라임이 나타나요 (서버 이벤트)'); }
    else if (h === 23 && m === 14 && EVTW.warned !== day + ':b') { EVTW.warned = day + ':b'; ns.emit('tr:msg', '⏰ 곧 11시 15분! 거대 슬라임이 한 번 더 나타나요'); }
    let slot = null;
    if (h === 23 && m === 0) slot = day + ':a';
    else if (h === 23 && m === 15) slot = day + ':b';
    for (let ch = 1; ch <= CH_N; ch++) {
      const E = evtOf(ch);
      if (slot && !E.on && E.startedAt !== slot) { E.startedAt = slot; evtStart(ch); }
      if (E.on && Date.now() - E.t > EVT_MS) evtEnd(ch, false);
      if (E.on) chEmit(ch, 'evt:rank', { stage: E.stage, list: evtRank(E) });
    }
  }, 2000).unref?.();
  // 달콩빔 하루 사용 횟수 (한국 시간 기준 날짜마다 10번)
  const dkCount = new Map(); const kstDay = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const dkLeft = (u) => { const day = kstDay(); let c = dkCount.get(u); if (!c || c.day !== day) { c = { day, n: 0 }; dkCount.set(u, c); } return Math.max(0, 10 - c.n); };
  // 마을 표지판: 관리자만 고칠 수 있고 모두에게 보인다 (계정 저장소의 '__rpgsigns' 문서에 저장)
  const SIGN_ID = '__rpgsigns'; const SIGN_MAPS = ['village', 'sea']; let signs = {};
  if (store) store.get(SIGN_ID).then((d) => { if (d && d.signs) signs = d.signs; }).catch(() => {});
  const signSave = async () => { try { if (store) await store.txn([SIGN_ID], (m) => { m[SIGN_ID] = { id: SIGN_ID, signs }; }); } catch (e) { console.error('[rpg] 표지판 저장 실패', e.message); } ns.emit('signs', signs); };
  const byUid = new Map(); // uid -> socket
  const TODAY = { day: '', m: new Map() }; // 오늘(한국 시간) 접속한 계정 uid -> 닉네임
  GIFT.on = (uid) => byUid.has(uid);
  NOTE.fn = (uid, msg) => { const o = byUid.get(uid); if (o) o.emit('g:note', msg); };
  ALERT.fn = (a) => { const o = byUid.get(ADMIN_ID); if (o) o.emit('adm:alert', a); };
  GIFT.fn = (uid, g) => { const o = byUid.get(uid); if (!o) return 0; o.emit('gift', g); return 1; };
  TAKE.fn = (uid) => { const o = byUid.get(uid); if (!o) return 0; o.emit('takeover'); return 1; };
  const duels = new Map(); let pend = []; let lobbies = []; const pads = new Map(); // 마을 결투장 발판: ch → { 0: uid, 1: uid, tm } // 결투 신청 · 1:다수 결투 대기실
  const CERR_LAST = new Map(); // 게임 화면 오류 알림 (사람마다 1분에 한 번)
  const trades = new Map(); // 거래
  // ===== 부계정 막기: 같은 기기(브라우저)에서 접속한 적 있는 계정끼리는 거래·경매를 못 한다 =====
  const DEVD = '__devs'; let DEV = null, devDirty = false;
  const devLoad = async () => { if (DEV) return DEV; const d = await store.get(DEVD).catch(() => null); DEV = new Map(Object.entries((d && d.m) || {})); return DEV; };
  const devNote = async (uid, dv) => { dv = String(dv || '').replace(/[^a-z0-9]/gi, '').slice(0, 32); if (dv.length < 8) return; const M = await devLoad(); const l = M.get(dv) || []; if (!l.includes(uid)) { l.push(uid); if (l.length > 30) l.shift(); M.set(dv, l); devDirty = true; } };
  setInterval(() => { if (!devDirty || !DEV) return; devDirty = false; store.txn([DEVD], (m) => { m[DEVD] = { id: DEVD, m: Object.fromEntries(DEV) }; }).catch(() => { devDirty = true; }); }, 20000);
  const sameDev = (a, b) => { if (!DEV || !a || !b || a === b) return false; for (const l of DEV.values()) if (l.includes(a) && l.includes(b)) return true; return false; };
  // 닉네임에 「이태희」가 들어간 계정끼리는 부계정 거래 제한을 받지 않는다
  const TSUB = new Map(); // uid -> 이태희 부계 여부
  const tsubNote = (uid, nick) => { if (uid) TSUB.set(uid, String(nick || '').includes('이태희')); };
  const tsubIs = async (uid) => { if (!uid) return false; if (!TSUB.has(uid)) { try { const a = await accounts.get(uid); tsubNote(uid, a && a.nick); } catch (e) { return false; } } return !!TSUB.get(uid); };
  const sameDevX = (a, b) => sameDev(a, b) && !(TSUB.get(a) && TSUB.get(b));
  RPGX.sameDev = sameDevX; RPGX.devNote = devNote; RPGX.devSame = async (a, b) => { try { await devLoad(); } catch (e) {} return sameDev(a, b); }; RPGX.tsubIs = tsubIs;
  const raidPend = new Map(); // 파티 id -> 레이드 준비 중
  const parties = new Map(); // 파티 id -> { lead, m: [uid...] }  (최대 4명)
  const partyOf = (u) => { for (const [id, T] of parties) if (T.m.includes(u)) return id; return null; };
  const ptSend = (id) => { const T = parties.get(id); if (!T) return; for (const u of T.m) { const q = byUid.get(u); if (q) q.emit('pt:upd', { id, lead: T.lead, m: T.m }); } };
  const ptLeave = (u) => { const id = partyOf(u); if (!id) return; const T = parties.get(id); T.m = T.m.filter((x) => x !== u); const q = byUid.get(u); if (q) q.emit('pt:upd', null);
    if (T.m.length < 2) { for (const x of T.m) { const z = byUid.get(x); if (z) z.emit('pt:upd', null); } parties.delete(id); return; }
    if (T.lead === u) T.lead = T.m[0]; ptSend(id); };
  // 같이 사냥: 맵마다 '방장' 한 명이 몬스터를 움직이고, 나머지는 방장이 보내주는 몬스터 상태를 보며 때린 내용을 방장에게 보낸다.
  const hosts = new Map(); // 방(채널|맵) -> uid
  // 방마다 마지막 몬스터 상태를 기억한다: 방장이 자리를 비운 사이 들어온 사람이 방장이 되면 이 상태를 이어받는다
  // (예전엔 새 사람 화면의 새 보스로 바뀌어서 체력이 100%로 돌아가고 보스가 안 죽었다)
  const esSnap = new Map(); // 방 -> Map(몬스터 id -> [id,종류,x,y,hp,max,표시,공격력])
  const snapIn = (m, l) => {
    if (Array.isArray(l)) { const M = new Map(); for (const a of l) if (Array.isArray(a) && a.length >= 8 && a.length < 12) M.set(String(a[0]), a.slice(0, 8)); esSnap.set(m, M); return; }
    const M = esSnap.get(m); if (!M) return;
    for (const a of l.d) { if (!Array.isArray(a)) continue; if (a.length >= 8) { if (a.length < 12) M.set(String(a[0]), a.slice(0, 8)); continue; } const o = M.get(String(a[0])); if (o) { o[2] = a[1]; o[3] = a[2]; o[4] = a[3]; o[6] = a[4]; } }
    for (const g of l.g) M.delete(String(g));
  };
  const snapOut = (m) => { const M = esSnap.get(m); return M && M.size ? [...M.values()] : undefined; };
  const snapGc = (m) => { for (const s of byUid.values()) if (s.data.room === m) return; esSnap.delete(m); }; // 아무도 없으면 잊는다 (다시 들어오면 새 보스)
  const esAt = new Map(); // 방 -> 방장이 마지막으로 몬스터 상태를 보낸 시각 (멈춘 방장 찾기)
  // ===== 채널(서버 #1~#15): 채널마다 최대 12명, 같은 채널 사람끼리만 같은 맵에서 보인다 =====
  const CH_N = 15, CH_MAX = 12, CH1_PW = process.env.RPG_CH1_PW || '잠신중';
  const baseOf = (r) => String(r || '').slice(String(r || '').indexOf('|') + 1);
  const roomOf = (ch, map) => ch + '|' + map; // 결투장·광산도 채널마다 따로
  const chCount = () => { const c = new Array(CH_N + 1).fill(0); for (const s of byUid.values()) if (s.data.ch) c[s.data.ch]++; return c; };
  const bossDead = new Map(); // map -> 보스가 쓰러진 시각 (다시 나타나기까지 10초)
  const bd = (m) => (bossDead.has(m) ? Date.now() - bossDead.get(m) : null);
  const hostOk = (m) => { const s = byUid.get(hosts.get(m)); return !!(s && s.data.room === m); };
  const stuckAt = new Map(); // 방 -> 굳은 보스를 넘겨준 시각
  const pickHost = (m, force) => {
    snapGc(m); const cur = hosts.get(m), list = [...byUid.values()].filter((s) => s.data.room === m);
    const vmax = list.reduce((a, s) => (String(s.data.v || '') > a ? String(s.data.v || '') : a), '');
    // 방장은 최신 버전 게임을 쓰는 사람 중에서 고른다 (옛날 화면이 방장이면 새 몬스터가 사라진다)
    // 쓰러진 사람이 방장이면 살아 있는 사람에게 넘긴다 (보스가 굳어 체력이 안 닳던 문제)
    const fresh = list.filter((s) => String(s.data.v || '') === vmax), alive = fresh.find((s) => !s.data.idle && !s.data.dead);
    if (!force && hostOk(m) && !byUid.get(cur).data.idle && String(byUid.get(cur).data.v || '') >= vmax && !(byUid.get(cur).data.dead && alive)) return;
    const next = (force && byUid.get(force) && byUid.get(force).data.room === m ? byUid.get(force) : null) || alive || fresh.find((s) => !s.data.idle) || list.find((s) => !s.data.idle) || (hostOk(m) ? null : list[0]);
    if (!next || next.data.uid === cur) return;
    const old = byUid.get(cur); if (old && old.data.room === m) old.emit('host', { m: baseOf(m), h: 0 });
    hosts.set(m, next.data.uid); esAt.set(m, Date.now()); next.emit('host', { m: baseOf(m), h: 1, bd: bd(m), es: snapOut(m) });
  };
  ns.use(async (socket, next) => {
    try {
      const s = auth.verifySession(socket.handshake.auth && socket.handshake.auth.token);
      if (!s) return next(new Error('unauthorized'));
      const a = await accounts.get(s.uid);
      if (!a) return next(new Error('unauthorized'));
      await sancLoad(store); const bl = banLeft(s.uid); if (bl) return next(new Error('banned:' + leftTxt(bl)));
      await schoolLoad(store); const se = schoolBlocked(s.uid); if (se) return next(new Error('school:' + se));
      socket.data.uid = s.uid; socket.data.nick = a.nick; tsubNote(s.uid, a.nick);
      try { const d = await store.get(docId(s.uid)); socket.data.dkOk = DK_NAMES.has(a.nick) || !!(d && d.save && DK_NAMES.has(d.save.name)); } catch (e) { socket.data.dkOk = false; }
      next();
    } catch (e) { next(new Error('server_error')); }
  });
  // 수업 시간이 되면 들어와 있던 사람도 저장시키고 내보낸다
  SCHOOL.kick = () => { for (const s2 of ns.sockets.values()) { const se = s2.data && schoolBlocked(s2.data.uid); if (se) { s2.emit('school', { end: se }); setTimeout(() => { try { s2.disconnect(true); } catch (e) {} }, 4000); } } };
  { let was = false; setInterval(() => { const n = schoolNow().lock && SCHOOL.on; if (n && !was) SCHOOLGRACE.t = Date.now(); if (n) SCHOOL.kick(); was = n; }, 20000).unref?.(); }
  ns.on('connection', (socket) => {
    const uid = socket.data.uid;
    socket.data.v = String((socket.handshake.auth && socket.handshake.auth.v) || '').slice(0, 20);
    devNote(uid, socket.handshake.auth && socket.handshake.auth.dv).catch(() => {});
    const old = byUid.get(uid);
    if (old && old !== socket) { old.emit('kicked'); old.disconnect(true); } // 같은 계정은 한 곳에서만
    byUid.set(uid, socket);
    { const day = kstDay(); if (TODAY.day !== day) { TODAY.day = day; TODAY.m.clear(); } TODAY.m.set(uid, socket.data.nick || ''); }
    socket.data.p = null; socket.data.map = ''; socket.data.room = '';
    { const c = chCount(); let ch = 0; for (let i = 2; i <= CH_N; i++) if (c[i] < CH_MAX) { ch = i; break; } // 1번 서버는 비밀번호가 있어야 들어간다
      { const A = socket.handshake.auth || {}, w = Math.floor(+A.ch); // 서버를 옮기고 새로고침했으면 그 서버로 바로 들어간다
        if (w >= 1 && w <= CH_N && c[w] < CH_MAX && (w !== 1 || String(A.pw || '') === CH1_PW)) ch = w; }
      if (!ch) { socket.emit('full'); setTimeout(() => socket.disconnect(true), 300); return; }
      socket.data.ch = ch; socket.emit('ch', { ch, n: CH_N, max: CH_MAX }); socket.emit('n', chCount()[ch]); }
    // 채널 목록 · 채널 옮기기
    socket.on('ch:list', () => { const c = chCount(); socket.emit('ch:list', { cur: socket.data.ch, c: c.slice(1), max: CH_MAX, lock: [1] }); });
    socket.on('ch:set', (n, pw) => {
      if (n && typeof n === 'object') { pw = n.pw; n = n.ch; }
      n = Math.floor(+n); if (!(n >= 1 && n <= CH_N) || n === socket.data.ch) return;
      if (n === 1 && String(pw || '') !== CH1_PW) return socket.emit('tr:msg', '🔒 1번 서버 비밀번호가 틀렸어요');
      if (chCount()[n] >= CH_MAX) return socket.emit('tr:msg', '그 채널은 꽉 찼어요 (' + CH_MAX + '명)');
      const oldRoom = socket.data.room; if (socket.data.endTrades) socket.data.endTrades('상대가 다른 채널로 옮겼어요');
      if (oldRoom) { socket.leave('m:' + oldRoom); socket.to('m:' + oldRoom).emit('vc', { t: 'bye', from: uid }); }
      for (const q of byUid.values()) if (q.data.ride === uid) { q.data.ride = null; q.emit('ride:off', { why: '운전자가 다른 채널로 옮겨서 내렸어요' }); }
      if (socket.data.ride) { const dr = byUid.get(socket.data.ride); if (dr) dr.emit('tr:msg', ((socket.data.p && socket.data.p[1]) || '누군가') + ' 님이 내렸어요'); }
      if (partyOf(uid)) { ptLeave(uid); socket.emit('tr:msg', '다른 서버로 옮겨서 파티에서 나왔어요'); }
      socket.data.ch = n; socket.data.room = ''; socket.data.map = ''; socket.data.ride = null; if (oldRoom) pickHost(oldRoom);
      socket.emit('ch', { ch: n, n: CH_N, max: CH_MAX, moved: 1 }); socket.emit('n', chCount()[n]);
    });
    socket.on('s', (d) => {
      if (!d || typeof d !== 'object') return;
      const map = typeof d.m === 'string' && MAPS.test(d.m) ? d.m : '';
      if (!map) return;
      const room = roomOf(socket.data.ch, map);
      if (room !== socket.data.room) {
        const old = socket.data.room;
        if (old) socket.leave('m:' + old);
        socket.join('m:' + room); socket.data.map = map; socket.data.room = room;
        for (const q of byUid.values()) if (q.data.ride === uid && q.data.ch === socket.data.ch) q.emit('ride:map', { m: map, x: Math.round(num(d.x, 0, 200000)), y: Math.round(num(d.y, 0, 200000)) }); // 뒤에 탄 사람도 같이 이동
        if (socket.data.ride) { const dr = byUid.get(socket.data.ride); if (!dr || dr.data.room !== room) { socket.data.ride = null; socket.emit('ride:off', {}); } }
        if (old) pickHost(old);
        if (socket.data.endTrades) socket.data.endTrades('상대가 다른 곳으로 이동했어요');
        if (old) socket.to('m:' + old).emit('vc', { t: 'bye', from: uid });
        if (![...byUid.values()].some((s) => s !== socket && s.data.room === room)) esSnap.delete(room);
        if (!hostOk(room) || byUid.get(hosts.get(room)).data.idle) { const o = byUid.get(hosts.get(room)); if (o && o !== socket && o.data.room === room) o.emit('host', { m: map, h: 0 }); hosts.set(room, uid); }
        { const h = hosts.get(room) === uid ? 1 : 0; socket.emit('host', { m: map, h, bd: bd(room), es: h ? snapOut(room) : undefined }); }
      }
      socket.data.labor = Math.round(num(d.lb, 0, 1e13)); // 강제노동 중이면 남은 빚 (0이면 노동 아님) · 거래 금지, 보석 대상
      if (d.n && PROF.nameBad(String(d.n)) && !socket.data.rnSent) { socket.data.rnSent = 1; socket.emit('rename', { n: '모험가' }); }
      socket.data.pk = d.pk || PK_ALWAYS.has(cleanName(d.n)) ? 1 : 0; // 정해진 캐릭터는 PvP 항상 켬
      socket.data.p = [
        uid, cleanName(d.n) || socket.data.nick, word(d.r), word(d.c), word(d.j), Math.round(num(d.l, 1, 999)),
        Math.round(num(d.x, 0, 200000)), Math.round(num(d.y, 0, 200000)), d.f < 0 ? -1 : 1, d.a ? 1 : 0, d.w ? 1 : 0, itemId(d.wp), itemId(d.ar), d.t === 'admin' && uid !== ADMIN_ID ? '' : itemId(d.t), // 칭호 (관리자 칭호는 관리자만)
        Math.round(num(d.hp, 0, 100)), // 체력 %
        VEH_OK.has(d.v) ? d.v : '', socket.data.ride ? 1 : 0, // 탈것 · 다른 사람 뒤에 탔는지
        Math.round(num(d.hd, -7, 7) * 100) / 100, // 픽시 진행 방향 (도는 모습)
        Array.isArray(d.sp) ? d.sp.slice(0, 5).map((a) => Array.isArray(a) ? [Math.round(num(a[0], 0, 9)), Math.round(num(a[1], 0, 200000)), Math.round(num(a[2], 0, 200000))] : [0, 0, 0]) : [], // 정령술사의 정령
        Math.round(num(d.wl, 0, 20)), // 무기 강화 단계 (5강마다 무기가 커진다)
        socket.data.pk, // PvP 켬
        Array.isArray(d.pt) && d.pt[0] ? [word(d.pt[0]), Math.round(num(d.pt[1], 0, 20)), d.pt[2] ? 1 : 0, Math.round(num(d.pt[3], 0, 200000)), Math.round(num(d.pt[4], 0, 200000))] : 0, // 보스 펫 [종류, 레벨, 탔는지, x, y]
        d.bg ? 1 : 0, // 우유를 마셔서 커졌는지
        GUILD.by.get(uid) || '', // 길드 이름
        Math.round(num(d.rl, 0, 1000)), // 구르기 횟수 (바뀌면 다른 사람 화면에서 한 바퀴 구른다)
        map, // 이 사람이 있는 맵 (맵을 옮기는 순간 늦게 도착한 다른 맵 사람이 겹쳐 보이지 않게)
        d.g === 'f' ? 'f' : 'm', // 성별 (머리 모양)
      ];
      { const dead = Math.round(num(d.hp, 0, 100)) === 0; if (dead !== !!socket.data.dead) { socket.data.dead = dead; pickHost(room); } }
      // 운전자가 탈것에서 내리거나 좌석이 줄면 뒤에 탄 사람을 내리게 한다
      { const seats = SEATS[socket.data.p[15]] || 0; let n = 0; for (const q of byUid.values()) if (q.data.ride === uid) { if (++n > seats) { q.data.ride = null; q.emit('ride:off', { why: seats ? '자리가 없어요' : '운전자가 내렸어요' }); } } }
    });
    socket.on('gone', (d) => { // 타락천사(9단계 악마) 무기 환불 기록 → 관리자 알림
      if (!ALERT.add || socket.data.goneSent) return; socket.data.goneSent = 1;
      const msg = String((d && d.m) || '').slice(0, 300); if (!msg) return;
      ALERT.add([{ u: uid, n: socket.data.nick || '?', k: 'gone', msg: '📦 타락천사 무기 환불: ' + msg, t: Date.now() }]).catch(() => {});
    });
    socket.on('cerr', (d) => { // 게임 화면에서 난 오류를 관리자 알림에 남긴다 (버그 찾기용)
      const k = 'cerr:' + uid, l = CERR_LAST.get(k) || 0; if (Date.now() - l < 60e3) return; CERR_LAST.set(k, Date.now());
      const msg = String((d && d.m) || '').slice(0, 300); if (!msg || !ALERT.add) return; ALERT.add([{ u: uid, n: socket.data.nick || '?', k: 'err', msg: '🐞 ' + msg + ' (v' + socket.data.v + ')', t: Date.now() }]).catch(() => {});
    });
    // 손님 화면에 몇 초째 몬스터 소식이 없다: 방장이 멈췄으면 신고한 사람이 방장을 맡고, 방장 정보를 놓쳤으면 다시 알려 준다 (피가 안 줄고 안 보이는 보스 문제)
    let hdT = 0;
    socket.on('hostdead', (o) => {
      const m = socket.data.room, now = Date.now(); if (!m || now - hdT < 4000 || socket.data.idle) return; hdT = now;
      // 소식은 오는데 보스가 굳었다 (때려도 안 닳음): 신고한 사람이 이어받는다. 방마다 5초에 한 번만
      if (o && o.s && !socket.data.dead && hosts.get(m) !== uid && now - (stuckAt.get(m) || 0) > 5000) { if (stuckAt.size > 500) stuckAt.clear(); stuckAt.set(m, now); pickHost(m, uid); return; }
      if (hosts.get(m) === uid) { socket.emit('host', { m: baseOf(m), h: 1, bd: bd(m) }); return; }
      if (!hostOk(m) || now - (esAt.get(m) || 0) > 4000) { pickHost(m, uid); return; }
      socket.emit('host', { m: baseOf(m), h: 0 });
    });
    socket.on('idle', (v) => { socket.data.idle = !!v; if (socket.data.room) pickHost(socket.data.room); }); // 다른 창을 보는 중
    // 실시간 음성: 같은 맵에서 음성을 켠 사람끼리 연결 신호를 중계한다
    socket.on('vc', (d) => {
      const m = socket.data.room; if (!m || !d || typeof d !== 'object' || Array.isArray(d)) return;
      try { if (JSON.stringify(d).length > 12000) return; } catch (e) { return; }
      d.from = uid;
      if (d.to) { const t = byUid.get(String(d.to)); if (t && t.data.room === m) t.emit('vc', d); }
      else socket.to('m:' + m).emit('vc', d);
    });
    // 파티
    socket.on('pt:inv', (d) => {
      const t = byUid.get(String((d && d.to) || ''));
      if (!t || t === socket || t.data.ch !== socket.data.ch) return socket.emit('tr:msg', '상대가 같은 서버에 없어요');
      const mine = partyOf(uid); if (mine && parties.get(mine).m.length >= 4) return socket.emit('tr:msg', '파티는 4명까지예요');
      if (partyOf(t.data.uid)) return socket.emit('tr:msg', '상대는 이미 다른 파티에 있어요');
      const now = Date.now(); if (now - (socket.data.pinv || 0) < 2000) return; socket.data.pinv = now;
      t.data.pask = { from: uid, t: now };
      t.emit('pt:ask', { from: uid, op: (socket.data.p && socket.data.p[1]) || socket.data.nick });
      socket.emit('tr:msg', '파티 초대를 보냈어요');
    });
    socket.on('pt:ans', (d) => {
      const A = socket.data.pask; socket.data.pask = null;
      if (!A || !d || A.from !== String(d.from) || Date.now() - A.t > 60000) return;
      const inv = byUid.get(A.from); if (!inv) return socket.emit('tr:msg', '초대한 사람이 나갔어요');
      if (!d.yes) return inv.emit('tr:msg', ((socket.data.p && socket.data.p[1]) || '상대') + ' 님이 파티 초대를 거절했어요');
      if (partyOf(uid)) return;
      let id = partyOf(A.from);
      if (!id) { id = Math.random().toString(36).slice(2, 8); parties.set(id, { lead: A.from, m: [A.from] }); }
      const T = parties.get(id); if (T.m.length >= 4) return socket.emit('tr:msg', '파티가 가득 찼어요');
      T.m.push(uid); ptSend(id);
    });
    // 파티 참가 요청: 상대 파티의 파티장(파티가 없으면 상대 본인)에게 묻는다
    socket.on('pt:req', (d) => {
      const t = byUid.get(String((d && d.to) || ''));
      if (!t || t === socket || t.data.ch !== socket.data.ch) return socket.emit('tr:msg', '상대가 같은 서버에 없어요');
      if (partyOf(uid)) return socket.emit('tr:msg', '이미 파티에 있어요. 먼저 파티를 나가 주세요');
      const now = Date.now(); if (now - (socket.data.preq || 0) < 3000) return socket.emit('tr:msg', '잠시 후 다시 요청해 주세요'); socket.data.preq = now;
      const pid = partyOf(t.data.uid); const T = pid && parties.get(pid);
      if (T && T.m.length >= 4) return socket.emit('tr:msg', '그 파티는 가득 찼어요');
      const L = T ? byUid.get(T.lead) : t; if (!L) return socket.emit('tr:msg', '파티장이 접속해 있지 않아요');
      L.data.preqs = (L.data.preqs || []).filter((x) => now - x.t < 60000 && x.from !== uid).slice(-5); L.data.preqs.push({ from: uid, t: now });
      L.emit('pt:rq', { from: uid, op: (socket.data.p && socket.data.p[1]) || socket.data.nick, lv: socket.data.p && socket.data.p[5] });
      socket.emit('tr:msg', '파티 참가 요청을 보냈어요');
    });
    socket.on('pt:rans', (d) => {
      const now = Date.now(); const L = socket.data.preqs || []; const i = L.findIndex((x) => d && x.from === String(d.from) && now - x.t < 60000);
      if (i < 0) return; const A = L.splice(i, 1)[0];
      const rq = byUid.get(A.from); if (!rq) return socket.emit('tr:msg', '요청한 사람이 나갔어요');
      if (!d.yes) return rq.emit('tr:msg', ((socket.data.p && socket.data.p[1]) || '상대') + ' 님이 파티 참가를 거절했어요');
      if (partyOf(A.from)) return socket.emit('tr:msg', '그 사람은 이미 다른 파티에 들어갔어요');
      let id = partyOf(uid);
      if (id && parties.get(id).lead !== uid) return;
      if (!id) { id = Math.random().toString(36).slice(2, 8); parties.set(id, { lead: uid, m: [uid] }); }
      const T = parties.get(id); if (T.m.length >= 4) return socket.emit('tr:msg', '파티가 가득 찼어요');
      T.m.push(A.from); ptSend(id);
    });
    socket.on('pt:leave', () => ptLeave(uid));
    // ===== 주간 레이드: 파티장이 신청 → 3명 모두 같은 곳에 있는지 확인 → 각자 강함을 받아 보스 세기를 정한다 =====
    socket.on('raid:ask', (q0) => {
      const pid = partyOf(uid), T = pid && parties.get(pid);
      if (!T) return socket.emit('tr:msg', '3명 파티를 먼저 만들어 주세요');
      if (T.lead !== uid) return socket.emit('tr:msg', '파티장만 레이드를 시작할 수 있어요');
      if (T.m.length !== 3) return socket.emit('tr:msg', '레이드는 꼭 3명이서만 들어갈 수 있어요 (지금 ' + T.m.length + '명)');
      const ss = T.m.map((u) => byUid.get(u));
      if (ss.some((q) => !q || q.data.room !== socket.data.room)) return socket.emit('tr:msg', '파티원 3명이 모두 같은 곳(제단지기 근처)에 있어야 해요');
      const R = { pid, got: new Map(), done: false, tg: Math.floor((Date.now() + 9 * 3600e3 + 3 * 86400e3) / (7 * 86400e3)) % 2 === 1 }; // 주마다 심연의 군주 ↔ 백호 (클라이언트와 같은 계산)
      raidPend.set(pid, R);
      ss.forEach((q) => q.emit('raid:pw?'));
      setTimeout(() => { if (raidPend.get(pid) === R && !R.done) { raidPend.delete(pid); for (const q of ss) if (q) q.emit('tr:msg', '레이드 준비가 끝나지 않았어요. 다시 시도해 주세요'); } }, 6000);
    });
    socket.on('raid:pw', (d) => {
      const pid = partyOf(uid), R = pid && raidPend.get(pid), T = pid && parties.get(pid);
      if (!R || !T || R.done || !d || typeof d !== 'object') return;
      R.got.set(uid, { p: num(d.p, 0, 1e7), dps: num(d.dps, 1, 1e9), hp: num(d.hp, 1, 1e8), def: num(d.def, 0, 1e6), no: d.no ? 1 : 0 });
      if (R.got.size < T.m.length) return;
      R.done = true; raidPend.delete(pid);
      const ss = T.m.map((u) => byUid.get(u)).filter(Boolean);
      const list = [...R.got.values()];
      const sumDps = list.reduce((a, c) => a + c.dps, 0), avgHp = list.reduce((a, c) => a + c.hp, 0) / list.length, avgDef = list.reduce((a, c) => a + c.def, 0) / list.length, pw = list.reduce((a, c) => a + c.p, 0);
      // 보통은 못 이기게: 4분(광폭화 전) 동안 예상 피해의 1.3배 체력, 한 대에 체력의 35%쯤 깎는 공격력
      const k = 'raid' + (R.tg ? 'z' : 'a') + Math.random().toString(36).slice(2, 7).replace(/[^a-z0-9]/g, 'x').padEnd(5, '0'); // raidz… = 백호, raida… = 심연의 군주
      const go = { k, p: Math.round(pw), hp: Math.round(sumDps * 240 * 1.3 * 0.25), atk: Math.round((avgHp * 0.35 + avgDef * 0.6) * 0.5), /* 체력 75%↓ · 공격력 50%↓ */ def: Math.round(60 + pw / 400) };
      for (const q of ss) q.emit('raid:go', go);
    });
    // 거래
    const offerBan = (o) => {
      const on = (v) => +v > 0;
      return Object.keys(o.m || {}).some((k) => on(o.m[k]) && NOTR_M.has(k)) || Object.keys(o.c || {}).some((k) => on(o.c[k]) && NOTR_C.has(k)) || (Array.isArray(o.it) ? o.it : []).some((r) => Array.isArray(r) && on(r[2]) && NOTR_I.has(r[0]));
    };
    const offerOk = (sv, o) => {
      if (!sv || typeof sv !== 'object') return false;
      const N = (v) => Math.max(0, Math.floor(+v || 0));
      if (N(o.g) > N(sv.gold)) return false;
      const bag = Array.isArray(sv.bag) ? sv.bag : [];
      for (const r of Array.isArray(o.it) ? o.it : []) { if (!Array.isArray(r)) return false; const have = bag.filter((e) => e && e.id === r[0] && N(e.plus) === N(r[1])).length; if (N(r[2]) > have) return false; }
      for (const [k, v] of Object.entries(o.m || {})) if (N(v) > N(sv.mats && sv.mats[k])) return false;
      for (const [k, v] of Object.entries(o.c || {})) if (N(v) > N(sv.pots && sv.pots[k])) return false;
      // 보스알: 아직 사용하지 않은 알만 (lv<1, 사용 표시 없음, 먹이 0)
      const pets = sv.pets && typeof sv.pets === 'object' ? sv.pets : {};
      for (const [t, v] of Object.entries(o.pe || {})) { const free = Object.entries(pets).filter(([k, p]) => String(k).split('#')[0] === t && p && N(p.lv) < 1 && !p.u && !(+p.xp > 0)).length; if (N(v) > free) return false; }
      return true;
    };
    const tOther = (T) => (T.a === uid ? T.b : T.a);
    const tEnd = (id, msg) => { const T = trades.get(id); if (!T) return; if (T.timer) clearTimeout(T.timer); trades.delete(id); for (const u of [T.a, T.b]) { const q = byUid.get(u); if (q) q.emit('tr:end', { id, msg: u === uid ? '' : msg }); } };
    socket.data.endTrades = (msg) => { for (const [id, T] of trades) if (T.a === uid || T.b === uid) tEnd(id, msg); };
    socket.on('tr:req', (d) => {
      const t = byUid.get(String((d && d.to) || ''));
      if (!t || t === socket || t.data.room !== socket.data.room) return socket.emit('tr:msg', '상대가 근처에 없어요');
      // 대답 없이 30초 넘게 남아 있는 신청은 지운다 (남아 있으면 '이미 거래 중'으로 막힌다)
      for (const [id0, T] of [...trades]) if (!T.ok && Date.now() - T.t > 30000) { trades.delete(id0); const q = byUid.get(T.a); if (q) q.emit('tr:end', { id: id0, msg: '' }); }
      // 새로 신청하면 내 예전 거래는 끝낸다. 상대의 거래가 3분 넘게 멈춰 있거나 그 거래 상대가 접속해 있지 않으면 그것도 끝낸다
      for (const [id0, T] of [...trades]) {
        const mine = T.a === uid || T.b === uid, theirs = T.a === t.data.uid || T.b === t.data.uid; if (!mine && !theirs) continue;
        const gone = !byUid.get(T.a) || !byUid.get(T.b), stale = Date.now() - (T.t || 0) > 180000;
        if (mine || gone || stale) { tEnd(id0, '거래가 끝났어요'); continue; }
        return socket.emit('tr:msg', '상대가 다른 사람과 거래 중이에요. 잠시 뒤에 다시 신청해 주세요');
      }
      if (socket.data.labor) return socket.emit('tr:msg', '강제노동 중에는 거래할 수 없어요');
      if (t.data.labor) return socket.emit('tr:msg', '상대가 강제노동 중이라 거래할 수 없어요');
      if (uid !== ADMIN_ID && sameDevX(uid, t.data.uid)) return socket.emit('tr:msg', '같은 기기에서 접속한 계정(부계정)끼리는 거래할 수 없어요');
      { const la = socket.data.p && socket.data.p[5], lb = t.data.p && t.data.p[5]; if (la && lb && Math.abs(la - lb) >= 60) return socket.emit('tr:msg', '레벨 차이가 60 이상이면 거래할 수 없어요'); }
      const id = Math.random().toString(36).slice(2, 9);
      trades.set(id, { a: uid, b: t.data.uid, off: {}, lk: new Set(), ok: false, t: Date.now() });
      t.emit('tr:ask', { id, from: uid, op: (socket.data.p && socket.data.p[1]) || socket.data.nick });
      socket.emit('tr:msg', '거래를 신청했어요. 상대의 대답을 기다리는 중…');
    });
    // 보석: 경찰에게 보석금(남은 빚의 1.5배)을 내면 강제노동 중인 사람을 풀어 준다 (접속 안 한 사람도)
    const bailWho = () => (socket.data.p && socket.data.p[1]) || socket.data.nick || '누군가';
    socket.on('bail:list', async () => {
      const L = [], add = (u, n, dbt, off) => L.push({ u, n, d: dbt, b: Math.ceil(dbt * 1.5), off });
      for (const q of byUid.values()) if (q !== socket && q.data.labor) add(q.data.uid, (q.data.p && q.data.p[1]) || q.data.nick || '?', q.data.labor, 0);
      try {
        if (Date.now() - BAIL.t > 15000) {
          const all = await store.listAll();
          BAIL.list = all.filter((x) => x && typeof x.id === 'string' && x.id.startsWith('__rpg:') && x.save && x.save.labor && x.save.bank && +x.save.bank.loan > 0)
            .map((x) => ({ u: x.uid, n: cleanName(x.save.name) || '모험가', d: Math.round(num(x.save.bank.loan, 0, 1e13)) }));
          BAIL.t = Date.now();
        }
        for (const x of BAIL.list) if (x.u !== uid && !byUid.has(x.u) && x.d > 0) add(x.u, x.n, x.d, 1);
      } catch (e) { console.error('bail list', e.message); }
      socket.emit('bail:list', { list: L.slice(0, 60) });
    });
    socket.on('bail:pay', async (d) => {
      const to = String((d && d.to) || ''), amt = Math.round(num(d && d.amt, 0, 1e14)), q = byUid.get(to);
      const fail = (msg) => socket.emit('bail:fail', { msg: msg + ' 보석금은 돌려받았어요' });
      if (!to || to === uid) return fail('그 사람은 풀어 줄 수 없어요.');
      if (q) {
        if (!q.data.labor) return fail('그 사람은 이미 풀려났어요.');
        if (amt < Math.ceil(q.data.labor * 1.5)) return fail('그 사이 빚이 늘어서 보석금이 모자라요.');
        q.data.labor = 0;
        q.emit('bail:free', { by: bailWho() });
        return socket.emit('bail:ok', {});
      }
      // 접속 안 한 사람: 저장된 빚을 지우고, 다음 접속 때 안내가 뜨도록 지급함에 넣는다
      let err = '';
      try {
        const sd = docId(to), gd = grantDoc(to);
        await store.txn([sd, gd], (m) => {
          const S = m[sd] && m[sd].save, B = S && S.bank;
          if (!S || !S.labor || !B || !(+B.loan > 0)) { err = '그 사람은 이미 풀려났어요.'; return; }
          if (amt < Math.ceil(Math.round(+B.loan) * 1.5)) { err = '그 사이 빚이 늘어서 보석금이 모자라요.'; return; }
          S.labor = 0; B.loan = 0; B.prin = 0; delete B.lt;
          const g = m[gd] || { id: gd, done: [] };
          g.gifts = (g.gifts || []).concat([{ id: 'gift-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), clearDebt: { by: bailWho() } }]).slice(-150); m[gd] = g;
        });
      } catch (e) { console.error('bail pay', e.message); err = '서버 오류로 처리하지 못했어요.'; }
      BAIL.t = 0;
      if (err) return fail(err);
      socket.emit('bail:ok', {});
    });
    socket.on('tr:ans', (d) => {
      const id = String((d && d.id) || ''), T = trades.get(id); if (!T || T.b !== uid || T.ok) { if (d && d.yes) socket.emit('tr:msg', '그 거래 신청은 이미 끝났어요. 다시 신청해 달라고 해 주세요'); return; }
      if (!byUid.get(T.a) || byUid.get(T.a).data.room !== socket.data.room) { tEnd(id, ''); return socket.emit('tr:msg', '상대가 근처에 없어서 거래를 열 수 없어요'); }
      if (!d.yes) return tEnd(id, '상대가 거래를 거절했어요');
      if (socket.data.labor || (byUid.get(T.a) && byUid.get(T.a).data.labor)) return tEnd(id, '강제노동 중에는 거래할 수 없어요');
      T.ok = true; T.t = Date.now();
      for (const u of [T.a, T.b]) { const q = byUid.get(u), o = byUid.get(u === T.a ? T.b : T.a); if (q) q.emit('tr:open', { id, op: (o && o.data.p && o.data.p[1]) || '?' }); }
    });
    socket.on('tr:offer', (d) => {
      const id = String((d && d.id) || ''), T = trades.get(id); if (!T || !T.ok || (T.a !== uid && T.b !== uid)) return;
      const o = d.offer; try { if (!o || typeof o !== 'object' || JSON.stringify(o).length > 4000) return; } catch (e) { return; }
      T.off[uid] = o; T.lk.clear(); T.t = Date.now(); if (T.timer) { clearTimeout(T.timer); T.timer = null; }
      const other = byUid.get(tOther(T)); if (other) other.emit('tr:offer', { id, offer: o });
      for (const u of [T.a, T.b]) { const q = byUid.get(u); if (q) q.emit('tr:st', { id, lk: [] }); }
    });
    socket.on('tr:lock', (d) => {
      const id = String((d && d.id) || ''), T = trades.get(id); if (!T || !T.ok || (T.a !== uid && T.b !== uid)) return;
      T.t = Date.now(); if (d.on) T.lk.add(uid); else T.lk.delete(uid);
      if (T.timer && T.lk.size < 2) { clearTimeout(T.timer); T.timer = null; }
      if (T.lk.size === 2 && !T.timer) {
        T.timer = setTimeout(async () => {
          if (trades.get(id) !== T || T.lk.size < 2) return;
          // 서버 확인: 올린 골드·물건이 마지막 저장에 정말 있는지 본다
          let bad = '', ban = '';
          try { for (const u of [T.a, T.b]) { const d = await store.get(docId(u)); if (offerBan(T.off[u] || {})) { ban = u; break; } if (!offerOk(d && d.save, T.off[u] || {})) { bad = u; break; } } } catch (e) { bad = ''; }
          if (trades.get(id) !== T || T.lk.size < 2) return;
          if (ban) { const q = byUid.get(ban), m = '거래할 수 없는 물건이 올라와 있어요'; trades.delete(id); for (const u of [T.a, T.b]) { const w = byUid.get(u); if (w) w.emit('tr:end', { id, msg: m }); } if (q) q.emit('tr:msg', m); return; }
          if (bad) { const q = byUid.get(bad); const nm = (q && q.data.p && q.data.p[1]) || bad; tEnd(id, '거래를 멈췄어요: 상대가 올린 물건이 실제로 가진 것과 달라요'); if (q) q.emit('tr:msg', '올린 물건이 저장된 것과 달라요. 잠시 뒤 다시 시도해 주세요'); if (ALERT.add) ALERT.add([{ u: bad, n: nm, k: 'trade', msg: '🤝 가진 것보다 많이 올린 거래를 막음', t: Date.now() }]).catch(() => {}); return; }
          trades.delete(id); for (const u of [T.a, T.b]) { const q = byUid.get(u); if (q) q.emit('tr:done', { id, give: T.off[u] || {}, get: T.off[u === T.a ? T.b : T.a] || {} }); }
        }, 5000);
        for (const u of [T.a, T.b]) { const q = byUid.get(u); if (q) q.emit('tr:st', { id, lk: [...T.lk], at: Date.now() + 5000 }); }
        return;
      }
      for (const u of [T.a, T.b]) { const q = byUid.get(u); if (q) q.emit('tr:st', { id, lk: [...T.lk] }); }
    });
    socket.on('tr:cancel', (d) => tEnd(String((d && d.id) || ''), '상대가 거래를 취소했어요'));
    const amHost = () => !!socket.data.room && hosts.get(socket.data.room) === uid;
    let evN = 0, evT = 0;
    const flood = () => { const now = Date.now(); if (now - evT > 1000) { evT = now; evN = 0; } return ++evN > 600; };
    // 방장 → 같은 맵 사람들: 몬스터 상태
    let esNo = 0;
    socket.on('es', (l) => {
      if (!amHost()) { const now = Date.now(); if (socket.data.room && now - esNo > 3000) { esNo = now; socket.emit('host', { m: baseOf(socket.data.room), h: 0 }); } return; } // 방장이 아닌데 방장인 줄 알고 있으면 알려 준다
      if (!l || flood()) return;
      esAt.set(socket.data.room, Date.now());
      if (Array.isArray(l)) { if (l.length > 150) return; }
      else if (typeof l === 'object') { const d = Array.isArray(l.d) ? l.d.slice(0, 150) : [], g = Array.isArray(l.g) ? l.g.slice(0, 150).map((x) => String(x).slice(0, 20)) : []; l = { d, g }; } // 바뀐 몬스터만 (전송량 절약)
      else return;
      snapIn(socket.data.room, l);
      socket.to('m:' + socket.data.room).volatile.emit('es', l);
    });
    // 전투 이벤트 중계
    socket.on('ev', (d) => {
      const m = socket.data.room;
      if (!m || !d || typeof d !== 'object' || Array.isArray(d) || flood()) return;
      try { if (JSON.stringify(d).length > (d.k === 'sk' ? 7000 : 2500)) return; } catch (e) { return; }
      if (d.k === 'hit') { if (amHost()) return; const h = byUid.get(hosts.get(m)); if (h && h.data.room === m) { d.from = uid; h.emit('ev', d); } }
      else if (d.k === 'kill' || d.k === 'ep') { if (amHost()) { if (d.k === 'kill') { const M = esSnap.get(m); if (M) M.delete(String(d.id)); if (d.bs) bossDead.set(m, Date.now()); } socket.to('m:' + m).emit('ev', d); } }
      else if (d.k === 'pvh') { const t = byUid.get(String(d.to)); if (!String(socket.data.map || '').startsWith('arena') && !(socket.data.pk && t && t.data.pk)) return; if (t && t.data.room === m) { d.from = uid; t.emit('ev', d); } } // 결투: 상대에게 피해
      else if (d.k === 'pvend') { if (String(socket.data.map || '').startsWith('arena')) socket.to('m:' + m).emit('ev', { k: 'pvend', from: uid }); } // 결투: 내가 졌다
      else if (d.k === 'sk') { d.from = uid; socket.to('m:' + m).volatile.emit('ev', d); } // 다른 사람에게 내 스킬 연출 보여주기
      else if (d.k === 'bf') { if (amHost()) socket.to('m:' + m).emit('ev', d); } // 보스 예고 표시·피하기 버튼을 같은 맵 사람들에게
      else if (d.k === 'pg') { if (pigOn() && socket.data.map === 'village') socket.to('m:' + m).volatile.emit('ev', { k: 'pg' }); } // 황금 돼지를 때림 → 다른 사람 화면에서도 흔들리게
      else if (d.k === 'gr') { socket.to('m:' + m).volatile.emit('ev', d); }
      else if (d.k === 'skd') { socket.to('m:' + m).emit('ev', { k: 'skd', on: d.on ? 1 : 0, a: Math.max(-7, Math.min(7, +d.a || 0)), from: uid }); } // 픽시 스키딩 (자국·소리) // 마을 할머니 추격 장면 공유
      else if (d.k === 'bd') { if (uid === ADMIN_ID) return; socket.to('m:' + m).emit('ev', { k: 'bd', id: d.id, v: +d.v || 0, from: uid }); } // 보스 기여도(내가 넣은 피해) 공유 (관리자는 빼기)
      else if (d.k === 'dmg') { if (!amHost()) return; const t = byUid.get(String(d.to)); if (t && t.data.room === m) t.emit('ev', d); }
      else if (d.k === 'pois') { if (!amHost()) return; const t = byUid.get(String(d.to)); if (t && t.data.room === m) t.emit('ev', d); } // 전갈 독 전달
    });
    // 결투 신청
    socket.on('duel:req', () => {
      if (socket.data.map !== 'village') return;
      const now = Date.now();
      for (const [k, D] of duels) if (now - D.t > 60000) duels.delete(k);
      pend = pend.filter((q) => now - q.t < 15000 && q.uid !== uid && byUid.get(q.uid) && byUid.get(q.uid).data.map === 'village' && byUid.get(q.uid).data.ch === socket.data.ch);
      const other = pend.shift();
      if (!other) { pend.push({ uid, t: now }); socket.emit('duel:wait'); return; }
      const id = Math.random().toString(36).slice(2, 8);
      duels.set(id, { a: other.uid, b: uid, yes: new Set(), t: now });
      const nameOf = (u) => { const q = byUid.get(u); return (q && q.data.p && q.data.p[1]) || (q && q.data.nick) || '?'; };
      byUid.get(other.uid).emit('duel:ask', { id, op: nameOf(uid) });
      socket.emit('duel:ask', { id, op: nameOf(other.uid) });
    });
    // 1:다수 결투: 한 명이 '혼자'로 열면 15초 동안 '여럿' 쪽 참가자를 받는다 (최대 4명)
    socket.on('duel:solo', () => {
      if (socket.data.map !== 'village') return;
      const now = Date.now(); lobbies = lobbies.filter((L) => !L.done);
      if (lobbies.some((L) => L.solo === uid || L.team.includes(uid))) return;
      const L = { id: Math.random().toString(36).slice(2, 8), solo: uid, team: [], t: now, done: false, ch: socket.data.ch }; lobbies.push(L);
      const nm = (socket.data.p && socket.data.p[1]) || socket.data.nick || '?';
      ns.to('m:' + socket.data.room).emit('tr:msg', '⚔ ' + nm + ' 님이 1:다수 결투를 열었어요! 15초 안에 결투 심판 바론에게 「여럿 쪽 참가」를 눌러 주세요');
      socket.emit('duel:lobby', { role: 'solo', n: 0 });
      setTimeout(() => {
        L.done = true; const s0 = byUid.get(L.solo); const team = L.team.filter((u) => { const q = byUid.get(u); return q && q.data.map === 'village' && q.data.ch === L.ch; });
        if (!s0 || s0.data.map !== 'village' || s0.data.ch !== L.ch) { team.forEach((u) => { const q = byUid.get(u); if (q) q.emit('duel:cancel'); }); return; }
        if (!team.length) { s0.emit('tr:msg', '아무도 참가하지 않아서 1:다수 결투가 취소됐어요'); s0.emit('duel:cancel'); return; }
        const key = 'arena' + Array.from({ length: 5 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join('');
        const sides = { [L.solo]: 0 }; team.forEach((u) => { sides[u] = 1; });
        s0.emit('duel:go', { arena: key, side: 0, idx: 0, sides });
        team.forEach((u, i) => { const q = byUid.get(u); if (q) q.emit('duel:go', { arena: key, side: 1, idx: i, sides }); });
      }, 15000);
    });
    socket.on('duel:team', () => {
      if (socket.data.map !== 'village') return;
      const L = lobbies.find((x) => !x.done && x.solo !== uid && x.ch === socket.data.ch && Date.now() - x.t < 15000);
      if (!L) return socket.emit('tr:msg', '지금 열린 1:다수 결투가 없어요');
      if (L.team.includes(uid)) return; if (L.team.length >= 4) return socket.emit('tr:msg', '여럿 쪽 자리가 꽉 찼어요 (최대 4명)');
      L.team.push(uid); const nm = (socket.data.p && socket.data.p[1]) || '?';
      socket.emit('duel:lobby', { role: 'team', n: L.team.length, left: Math.max(0, Math.ceil((15000 - (Date.now() - L.t)) / 1000)) });
      const s0 = byUid.get(L.solo); if (s0) s0.emit('tr:msg', '⚔ ' + nm + ' 님이 여럿 쪽에 참가했어요 (' + L.team.length + '명)');
    });
    // 마을 결투장: 양쪽 발판에 한 명씩 서면 3초 뒤 결투장으로
    socket.on('duel:pad', (d) => {
      const ch = socket.data.ch, side = d && (d.s === 0 || d.s === 1) ? d.s : -1;
      let P0 = pads.get(ch); if (!P0) { P0 = { 0: null, 1: null, tm: null }; pads.set(ch, P0); }
      const ok = (u) => { const q = u && byUid.get(u); return q && q.data.map === 'village' && q.data.ch === ch; };
      const stop = () => { if (P0.tm) { clearTimeout(P0.tm); P0.tm = null; [P0[0], P0[1]].forEach((u) => { const q = u && byUid.get(u); if (q) q.emit('duel:padx'); }); } };
      for (const k of [0, 1]) if (P0[k] === uid && k !== side) { P0[k] = null; stop(); }
      for (const k of [0, 1]) if (P0[k] && !ok(P0[k])) { P0[k] = null; stop(); }
      if (side < 0 || socket.data.map !== 'village') return;
      if (P0[side] && P0[side] !== uid) return socket.emit('tr:msg', '이 발판에는 이미 다른 사람이 서 있어요');
      P0[side] = uid;
      if (P0[0] && P0[1] && !P0.tm) {
        const a = P0[0], b = P0[1];
        [a, b].forEach((u) => { const q = byUid.get(u); if (q) q.emit('duel:padcd', { t: 3 }); });
        P0.tm = setTimeout(() => {
          P0.tm = null; if (P0[0] !== a || P0[1] !== b || !ok(a) || !ok(b)) return;
          P0[0] = null; P0[1] = null;
          const key = 'arena' + Array.from({ length: 5 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join('');
          [a, b].forEach((u, i) => { const q = byUid.get(u); if (q) q.emit('duel:go', { arena: key, side: i, ring: 1 }); });
        }, 3000);
      }
    });
    socket.on('duel:ans', (d) => {
      const id = String((d && d.id) || ''), D = duels.get(id);
      if (!D || (D.a !== uid && D.b !== uid)) return;
      const both = [D.a, D.b].map((u) => byUid.get(u));
      if (!d.yes) { duels.delete(id); both.forEach((q) => q && q.emit('duel:cancel')); return; }
      D.yes.add(uid);
      if (D.yes.size < 2) return;
      duels.delete(id);
      const key = 'arena' + Array.from({ length: 5 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join('');
      both.forEach((q, i) => q && q.emit('duel:go', { arena: key, side: i }));
    });
    // 지도: 접속한 모든 사람의 위치 (1초에 한 번까지)
    socket.on('who', (cb) => {
      const now = Date.now(); if (typeof cb !== 'function' || now - (socket.data.wt || 0) < 700) return; socket.data.wt = now;
      const list = [];
      for (const s of byUid.values()) { const q = s.data.p; if (q && s.data.map && s.data.ch === socket.data.ch && list.length < 80) { const pid = partyOf(s.data.uid); list.push([q[0], q[1], q[5], s.data.map, q[6], q[7], pid ? parties.get(pid).m.length : 0]); } }
      cb(list);
    });
    // 채팅: 같은 맵 사람들 머리 위에 뜬다 (0.8초에 한 번)
    // 관리자 공지: 접속한 모든 사람 화면 위에 5초 동안 크게 띄운다
    socket.emit('signs', signs);
    socket.on('sign:set', async (d) => {
      if (!isAdm(uid) || !d || !SIGN_MAPS.includes(d.m)) return;
      const t = String(d.t || '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').split('\n').slice(0, 6).map((x) => x.slice(0, 40)).join('\n').trim().slice(0, 200);
      signs = { ...signs, [d.m]: { ...(signs[d.m] || {}), t, by: (socket.data.p && socket.data.p[1]) || '관리자', at: Date.now() } };
      await signSave();
    });
    // 표지판 댓글: 한 사람당 표지판마다 1개 (다시 쓰면 수정), 본인 삭제 가능, 관리자는 아무 댓글이나 삭제
    socket.on('sign:cmt', async (d) => {
      if (!d || !SIGN_MAPS.includes(d.m) || flood()) return;
      const now = Date.now(); if (now - (socket.data.cmtT || 0) < 3000) return socket.emit('tr:msg', '잠시 후 다시 써 주세요'); socket.data.cmtT = now;
      if (muteLeft(uid)) return socket.emit('tr:msg', '🔇 채팅 금지 중이에요 (' + leftTxt(muteLeft(uid)) + ' 남음)');
      const t = cleanChat(d.t).slice(0, 60); if (!t) return;
      const S = { ...(signs[d.m] || { t: '' }) }; const c = { ...(S.c || {}) };
      if (!c[uid] && Object.keys(c).length >= 300) return socket.emit('tr:msg', '댓글이 너무 많아요');
      c[uid] = { n: (socket.data.p && socket.data.p[1]) || socket.data.nick || '?', t, at: now, ed: c[uid] ? 1 : 0 };
      S.c = c; signs = { ...signs, [d.m]: S }; await signSave();
    });
    socket.on('sign:del', async (d) => {
      if (!d || !SIGN_MAPS.includes(d.m)) return;
      const who = d.u && isAdm(uid) ? String(d.u) : uid;
      const S = signs[d.m]; if (!S || !S.c || !S.c[who]) return;
      const c = { ...S.c }; delete c[who]; signs = { ...signs, [d.m]: { ...S, c } }; await signSave();
    });
    // 관리자의 달콩빔: 맞은 사람 화면에 달콩이 사진 (관리자만, 같은 맵, 1초에 한 번)
    if (socket.data.dkOk && uid !== ADMIN_ID) socket.emit('dkleft', dkLeft(uid));
    socket.on('dk', (d) => {
      if (!d || !(uid === ADMIN_ID || socket.data.dkOk)) return; const t = byUid.get(String(d.to || '')); if (!t || t.data.room !== socket.data.room) return;
      const now = Date.now(); if (now - (t.data.dkT || 0) < 1000) return;
      if (uid !== ADMIN_ID) { const left = dkLeft(uid); if (left <= 0) return socket.emit('dkleft', 0); const c = dkCount.get(uid); c.n++; socket.emit('dkleft', dkLeft(uid)); }
      t.data.dkT = now; t.emit('dk');
    });
    // 탈것 뒤에 타기 (오토바이 1명, 봉구차·람보르기니 2명)
    socket.on('ride', (d) => {
      const dr = byUid.get(String((d && d.to) || '')); if (!dr || dr === socket || socket.data.ride) return;
      const me = socket.data.p, p = dr.data.p; if (!me || !p || dr.data.room !== socket.data.room) return;
      if (dr.data.ride) return socket.emit('tr:msg', '그 사람도 다른 사람 뒤에 타고 있어요');
      const seats = SEATS[p[15]] || 0; if (!seats) return socket.emit('tr:msg', '뒤에 탈 수 있는 탈것이 아니에요');
      if (Math.hypot(p[6] - me[6], p[7] - me[7]) > 120) return socket.emit('tr:msg', '더 가까이 가야 해요');
      let n = 0; for (const q of byUid.values()) if (q.data.ride === dr.data.uid) n++;
      if (n >= seats) return socket.emit('tr:msg', '자리가 꽉 찼어요');
      socket.data.ride = dr.data.uid; socket.emit('ride:ok', { to: dr.data.uid, seat: n });
      dr.emit('tr:msg', ((me && me[1]) || '누군가') + ' 님이 뒤에 탔어요!');
    });
    socket.on('ride:off', () => { if (socket.data.ride) { const dr = byUid.get(socket.data.ride); socket.data.ride = null; if (dr) dr.emit('tr:msg', ((socket.data.p && socket.data.p[1]) || '누군가') + ' 님이 내렸어요'); } });
    // 경찰봉: 맞은 사람을 파출소 감옥에 30초 가둔다 (관리자 · 이태희 계정만)
    socket.on('jail', (d) => {
      if (!(isAdm(uid) || socket.data.nick === '이태희') || !d) return;
      const t = byUid.get(String(d.to || '')); if (!t || t === socket || t.data.room !== socket.data.room) return;
      const now = Date.now(); if (now - (t.data.jailT || 0) < 31000) return; t.data.jailT = now;
      t.data.ride = null; t.emit('jailed', { by: (socket.data.p && socket.data.p[1]) || '경찰', s: 30 });
      socket.emit('tr:msg', ((t.data.p && t.data.p[1]) || '상대') + ' 님을 감옥에 가뒀어요 (30초)');
    });
    { const E = evtOf(socket.data.ch); if (E.on) socket.emit('evt', { on: 1, stage: E.stage }); }
    if (pigOn()) socket.emit('pig', pigInfo());
    socket.on('evt:pig', (d) => { if (!isAdm(uid)) return; const s = Math.round(+(d && d.s) || 0); if (s > 0) pigStart(Math.max(10, Math.min(600, s))); else pigStop(); }); // 황금 돼지: 관리자만 열고 닫는다
    socket.on('evt:dmg', (v) => { // 이벤트 슬라임에게 준 피해 (기여도)
      const E = evtOf(socket.data.ch); if (!E.on || socket.data.map !== 'village') return; const now = Date.now(); if (now - (socket.data.evdT || 0) < 700) return; socket.data.evdT = now;
      const n = Math.max(0, Math.min(2e7, Number(v) || 0)); if (!n) return; E.contrib.set(uid, (E.contrib.get(uid) || 0) + n); E.names.set(uid, (socket.data.p && socket.data.p[1]) || socket.data.nick || '?');
    });
    socket.on('evt:clear', (d) => { // 방장이 '이번 단계 슬라임을 다 잡았다'고 알린다
      const E = evtOf(socket.data.ch), ch = socket.data.ch;
      if (!E.on || socket.data.map !== 'village' || !d || +d.stage !== E.stage || Date.now() - E.stageT < 4000) return;
      E.stage++; E.stageT = Date.now(); if (E.stage > 6) return evtEnd(ch, true);
      chEmit(ch, 'evt', { on: 1, stage: E.stage, split: 1 });
    });
    socket.on('rock:sync', () => { const now = Date.now(), pre = socket.data.ch + ':'; const l = []; for (const [k, t] of ROCKS) { if (t <= now) ROCKS.delete(k); else if (k.startsWith(pre)) l.push([+k.slice(pre.length), t - now]); } socket.emit('rocks', l); });
    socket.on('rock:hit', (d) => {
      if (socket.data.map !== 'shaft1' || !d) return; const i = Math.floor(+d.i); if (!(i >= 0 && i < 3000)) return;
      const now = Date.now(); const rk = socket.data.ch + ':' + i; // 돌은 같은 채널끼리 공유
      if (now - (socket.data.rockT || 0) < (uid === ADMIN_ID ? 85 : 850)) { /* 관리자 곡괭이 10배 */ socket.emit('rock:no', { i, ms: Math.max(0, (ROCKS.get(rk) || 0) - now) }); return; }
      if ((ROCKS.get(rk) || 0) > now) { socket.emit('rock:no', { i, ms: ROCKS.get(rk) - now }); return; }
      socket.data.rockT = now; ROCKS.set(rk, now + ROCK_MS); if (ROCKS.size > 4000) for (const [k, t] of ROCKS) if (t <= now) ROCKS.delete(k);
      socket.emit('rock:ok', { i, o: rollOre(), ms: ROCK_MS });
      socket.to('m:' + socket.data.room).emit('rock', { i, ms: ROCK_MS, by: uid });
    });
    socket.on('admin:spawn', (d) => { // 관리자: /드래곤 — 지금 있는 맵의 방장에게 드래곤을 소환하게 한다
      const NM = { lich: '리치 모르간', leviathan: '레비아탄', dragon: '화염 드래곤', anubis: '아누비스', yeti: '예티', spider: '거대 거미 아라크네', raidboss: '심연의 군주', tiger: '백호', titan: '태고의 골렘', fangel: '타락한 수호자', cerb: '케르베로스', fallen: '타락천사', orbis: '오르비스', neva: '서리 여제 네바', iris: '프리즘의 여왕 이리스', nbclock: '태엽 거인', nbmush: '버섯 대왕', nbship: '유령선', nbturt: '용암 거북', nbfox: '구미호' };
      if (!isAdm(uid) || !d || typeof d.t !== 'string' || (d.t !== 'clear' && !Object.prototype.hasOwnProperty.call(NM, d.t))) return; const m = socket.data.room; if (!m) return;
      if (!socket.data.idle) pickHost(m, uid); // 관리자가 소환하면 관리자가 방장이 되어 그 몬스터를 직접 맡는다
      const h = byUid.get(hosts.get(m)); const tgt = h && h.data.room === m ? h : socket;
      setTimeout(() => tgt.emit('admin:spawn', { t: d.t, m: baseOf(m), x: Math.round(num(d.x, 0, 200000)), y: Math.round(num(d.y, 0, 200000)) }), 400);
      ns.to('m:' + m).emit('tr:msg', d.t === 'clear' ? '관리자가 소환한 보스를 돌려보냈어요' : '관리자가 보스 「' + NM[d.t] + '」 소환!');
    });
    socket.on('evt:admin', (d) => { if (!isAdm(uid)) return; const ch = socket.data.ch; if (d === 'start' && !evtOf(ch).on) evtStart(ch); if (d === 'stop') evtEnd(ch, false); }); // 관리자 테스트용
    socket.on('ann', (t) => {
      if (!isAdm(uid)) return;
      const now = Date.now(); if (now - (socket.data.annT || 0) < 3000) return; socket.data.annT = now;
      const msg = String(t || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60); if (!msg) return;
      ns.emit('ann', { t: msg, by: (socket.data.p && socket.data.p[1]) || '관리자' });
    });
    // 신고: 욕설·괴롭힘 등. 최근 채팅 몇 줄과 함께 저장 (관리자가 확인)
    socket.on('rep', async (d) => {
      if (!d || flood()) return; const now = Date.now(); if (now - (socket.data.repT || 0) < 10000) return socket.emit('tr:msg', '잠시 후 다시 신고해 주세요'); socket.data.repT = now;
      const to = String(d.to || '').slice(0, 60), t = byUid.get(to);
      const why = String(d.why || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 30), lines = (Array.isArray(d.log) ? d.log : []).slice(-8).map((x) => String(x).replace(/[\u0000-\u001f]/g, ' ').slice(0, 80));
      const rec = { at: now, by: uid, byName: (socket.data.p && socket.data.p[1]) || socket.data.nick, to, toName: t ? ((t.data.p && t.data.p[1]) || t.data.nick) : String(d.name || '').slice(0, 12), why, lines };
      try { await store.txn([REPORT_ID], (m) => { const x = m[REPORT_ID] || { id: REPORT_ID, list: [] }; x.list = [rec, ...(x.list || []).filter((r) => now - r.at < 90 * 864e5)].slice(0, 500); m[REPORT_ID] = x; }); } catch (e) { console.error('[rpg] 신고 저장 실패', e.message); }
      socket.emit('tr:msg', '🚩 신고가 접수됐어요. 관리자가 확인할게요');
      const adm = byUid.get(ADMIN_ID); if (adm) adm.emit('tr:msg', `🚩 신고: ${rec.byName} → ${rec.toName} (${why})`);
    });
    // 관리자: 신고 목록 · 처리 · 채팅 금지 · 정지
    // 관리자: 오늘 접속한 사람 수와 지금 플레이 중인 사람 목록
    socket.on('adm:who', () => {
      if (!isAdm(uid)) return;
      const day = kstDay(); if (TODAY.day !== day) { TODAY.day = day; TODAY.m.clear(); }
      const online = []; for (const q of byUid.values()) { const p = q.data.p; online.push({ nick: q.data.nick || '', name: p ? p[1] : '', lv: p ? p[5] : 0, cls: p ? p[3] : '', ch: q.data.ch || 0, map: q.data.map || '', idle: q.data.idle ? 1 : 0 }); }
      online.sort((a, b) => b.lv - a.lv);
      socket.emit('adm:who', { today: TODAY.m.size, todayList: [...TODAY.m.values()].slice(-300), online });
    });
    socket.on('adm:reps', async () => {
      if (!isAdm(uid)) return; await sancLoad(store);
      const d = await store.get(REPORT_ID); const list = ((d && d.list) || []).slice(0, 100);
      socket.emit('adm:reps', { list, sanc: Object.entries(SANC).filter(([u]) => banLeft(u) || muteLeft(u)).map(([u, x]) => ({ u, name: x.name, why: x.why, mute: muteLeft(u), ban: banLeft(u) })) });
    });
    socket.on('adm:done', async (d) => {
      if (!isAdm(uid) || !d) return; const at = +d.at;
      try { await store.txn([REPORT_ID], (m) => { const x = m[REPORT_ID]; if (x && x.list) x.list = x.list.filter((r) => r.at !== at); }); } catch (e) {}
      socket.emit('tr:msg', '✅ 신고를 처리 완료했어요');
    });
    socket.on('adm:sanc', async (d) => {
      if (!isAdm(uid) || !d) return; await sancLoad(store);
      const to = String(d.to || '').slice(0, 60), kind = String(d.kind || ''), min = Math.max(0, Math.min(5256000, +d.min || 0));
      if (!to || to === ADMIN_ID) return;
      const x = SANC[to] || {}; x.name = String(d.name || x.name || '?').slice(0, 12); x.why = String(d.why || '').slice(0, 30);
      const t = byUid.get(to);
      if (kind === 'mute') { x.mute = Date.now() + min * 6e4; if (t) t.emit('tr:msg', '🔇 운영 정책 위반으로 ' + leftTxt(min * 6e4) + ' 동안 채팅이 금지됐어요'); }
      else if (kind === 'ban') { x.ban = min ? Date.now() + min * 6e4 : -1; if (t) { t.emit('banned', { left: leftTxt(banLeft(to)), why: x.why }); setTimeout(() => { try { t.disconnect(true); } catch (e) {} }, 500); } }
      else if (kind === 'clear') { delete x.mute; delete x.ban; if (t) t.emit('tr:msg', '✅ 제재가 풀렸어요'); }
      else return;
      SANC[to] = x; if (!x.mute && !x.ban) delete SANC[to]; await sancSave(store);
      console.log(`[관리자] 제재 ${kind} ${to} ${min}분`);
      socket.emit('tr:msg', '⚖ ' + x.name + ' : ' + (kind === 'mute' ? '채팅 금지 ' + leftTxt(min * 6e4) : kind === 'ban' ? '정지 ' + (min ? leftTxt(min * 6e4) : '영구') : '제재 해제'));
    });
    socket.on('c', (t) => {
      const m = socket.data.room, now = Date.now(), text = cleanChat(t);
      if (!m || !text || now - (socket.data.ct || 0) < 800) return;
      if (muteLeft(uid)) return socket.emit('tr:msg', '🔇 채팅 금지 중이에요 (' + leftTxt(muteLeft(uid)) + ' 남음)');
      socket.data.ct = now;
      socket.to('m:' + m).emit('c', { u: uid, n: (socket.data.p && socket.data.p[1]) || socket.data.nick, t: text });
    });
    socket.on('disconnect', () => { const m = socket.data.room; for (const q of byUid.values()) if (q !== socket && q.data.ride === uid) { q.data.ride = null; q.emit('ride:off', { why: '운전자가 나가서 내렸어요' }); } if (byUid.get(uid) === socket) ptLeave(uid); if (socket.data.endTrades) socket.data.endTrades('상대가 접속을 끊었어요'); if (m) socket.to('m:' + m).emit('vc', { t: 'bye', from: uid }); if (byUid.get(uid) === socket) byUid.delete(uid); if (m) pickHost(m); });
  });
  let tick = 0; const psSig = new Map();
  const timer = setInterval(() => {
    if (++tick % 20 === 0) { const c = chCount(); for (const s of byUid.values()) s.volatile.emit('n', c[s.data.ch] || 0); } // 2초마다 같은 서버 접속자 수
    if (tick % 5 === 0) for (const T of parties.values()) { // 0.5초마다 파티원 위치·체력
      const info = T.m.map((u) => { const q = byUid.get(u), p = q && q.data.p; return p ? [u, p[1], p[5], q.data.map, p[6], p[7], p[14], q.data.ch || 0] : [u, '?', 0, '', 0, 0, 0, 0]; });
      for (const u of T.m) { const q = byUid.get(u); if (q) q.volatile.emit('pt:st', info); }
    }
    const maps = new Map();
    for (const s of byUid.values()) { if (!s.data.p || !s.data.room) continue; let l = maps.get(s.data.room); if (!l) maps.set(s.data.room, l = []); l.push(s.data.p); }
    // 전송량 줄이기: 1초마다 전체 목록, 그 사이엔 바뀐 사람만 ('pd')
    const full = tick % 10 === 0;
    for (const [m, list] of maps) {
      const L = list.slice(0, 40);
      if (full) { ns.to('m:' + m).volatile.emit('ps', L); for (const p of L) psSig.set(p[0], JSON.stringify(p)); continue; }
      const d = []; for (const p of L) { const sg = JSON.stringify(p); if (psSig.get(p[0]) !== sg) { psSig.set(p[0], sg); d.push(p); } }
      if (d.length) ns.to('m:' + m).volatile.emit('pd', d);
    }
    if (full && psSig.size > byUid.size * 2 + 100) { const live = new Set([...byUid.values()].map((s) => s.data.p && s.data.p[0])); for (const k of psSig.keys()) if (!live.has(k)) psSig.delete(k); }
  }, 100);
  if (timer.unref) timer.unref();
  return { stop() { clearInterval(timer); }, count: () => byUid.size };
}

module.exports = { http, attach, docId, linkByNick };
