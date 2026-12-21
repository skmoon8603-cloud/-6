'use strict';
// 채팅·이름 욕설 거르기 (플레이스토어 사용자 제작 콘텐츠 정책). 글자 사이에 숫자·기호·공백을 끼워 넣어도 잡는다.
const WORDS = [
  '씨발', '시발', '씨바', '쓰발', '씨팔', '시팔', 'ㅅㅂ', 'ㅆㅂ', 'ㅅ ㅂ', '샹년', '썅',
  '병신', '븅신', '빙신', 'ㅂㅅ', '등신', '지랄', 'ㅈㄹ', '좆', '존나', '졸라', 'ㅈㄴ', '좃',
  '개새끼', '개새', '이새끼', '저새끼', '니새끼', '쌔끼', '개색', 'ㄱㅅㄲ', '느금', '느그어매', '느그엄마', '느그애미', '니애미', '니엄마', '니어미', '애미', '애비', '엠창', '앰창', '느개비',
  '미친놈', '미친년', '미친새', '또라이', '닥쳐', '꺼져', '염병', '육시랄', '호로', '후레자식', '창녀', '창년', '걸레년', '보지', '자지', '섹스', '쎅스', '야동', '딸딸이',
  '한남충', '김치녀', '틀딱', '급식충', '맘충', '짱깨', '쪽바리', '흑형', '장애새끼', '정신병자',
  '병쉰', '븅쉰', '씨벌', '시벌', '씨빨', '시빨', '개년', '개놈', '좆밥', '좇', 'ㅄ', 'ㅁㅊ', 'ㄲㅈ', '니미', '니기미', '썅년', '썅놈', '강간', '창놈', '애자', '찐따', '홍어', '일베충', '메갈', '한남', '조센징', '깜둥이', '똥꼬충', '꼴페미', '페미충', '노인충', '장애인새끼', '병자새끼', '느금마', '느그부모', '고아새끼',
  'fuck', 'fuk', 'shit', 'bitch', 'asshole', 'dick', 'pussy', 'cunt', 'nigger', 'nigga', 'faggot', 'porn', 'sex', 'whore', 'slut', 'retard',
];
const norm = (c) => c.toLowerCase();
const keep = (c) => /[\p{L}]/u.test(c); // 글자만 비교 (숫자·기호·공백은 건너뛴다)
const LIST = WORDS.map((w) => [...w].filter(keep).map(norm).join('')).filter(Boolean).sort((a, b) => b.length - a.length);
function clean(text) {
  const s = [...String(text == null ? '' : text)];
  const idx = []; let flat = '';
  s.forEach((c, i) => { if (keep(c)) { idx.push(i); flat += norm(c); } });
  const hit = new Array(s.length).fill(false); let found = false;
  for (const w of LIST) {
    let p = flat.indexOf(w);
    while (p >= 0) { found = true; for (let k = p; k < p + w.length; k++) hit[idx[k]] = true; p = flat.indexOf(w, p + 1); }
  }
  return found ? s.map((c, i) => (hit[i] ? '*' : c)).join('') : s.join('');
}
const bad = (text) => clean(text) !== String(text == null ? '' : text);

// ----- 이름 검사 (닉네임·캐릭터 이름): 욕설 + 정치인 + 비하 -----
// 정치인 이름은 모음 하나만 바꾼 것(윤숙열 등)도 막는다.
const POL = ['윤석열', '이재명', '문재인', '박근혜', '이명박', '노무현', '김대중', '김영삼', '노태우', '전두환', '박정희', '이승만', '김건희', '한동훈', '이준석', '조국', '홍준표', '안철수', '추미애', '이낙연', '오세훈', '김문수', '김정은', '김정일', '김일성', '김여정', '시진핑', '마오쩌둥', '모택동', '푸틴', '트럼프', '바이든', '히틀러', '무솔리니', '스탈린', '아베', '기시다', '이시바', '심상정', '정청래', '나경원', '권성동', '박지원', '송영길', '최순실', '최서원', '고영태', '이해찬', '문재앙', '쥐박이', '닭근혜', '찢재명', '찢명', '윤두창', '굥',
  'yoonsukyeol', 'leejaemyung', 'moonjaein', 'trump', 'biden', 'putin', 'xijinping', 'hitler', 'kimjongun'];
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ', JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ', JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const VOW = new Set(JUNG);
const jamo = (t) => { let o = ''; for (const c of String(t)) { const k = c.charCodeAt(0) - 0xac00; if (k >= 0 && k < 11172) { o += CHO[Math.floor(k / 588)] + JUNG[Math.floor((k % 588) / 28)] + JONG[k % 28]; } else if (keep(c)) o += norm(c); } return o; };
const POLJ = POL.map((w) => [...jamo(w)]);
// 같은 길이 구간에서 모음 하나만 다르면 같은 이름으로 본다
function nearPol(j) { const a = [...j]; for (const w of POLJ) { const L = w.length; for (let i = 0; i + L <= a.length; i++) { let diff = 0, ok = true; for (let k = 0; k < L; k++) { if (a[i + k] !== w[k]) { if (!(VOW.has(a[i + k]) && VOW.has(w[k])) || ++diff > (L >= 7 ? 1 : 0)) { ok = false; break; } } } if (ok) return true; } } return false; }
const flat = (t) => [...String(t == null ? '' : t)].filter(keep).map(norm).join('');
// 이름에만 쓰는 금지어 (성적인 말, 똥꼬 같은 저속한 말) — 채팅에서는 안 가린다
const NAMEW = ['똥꼬', '똥구멍', '똥구녕', '항문', '애널', '자위', '딸딸이', '딸치', '섹스', '쎅스', '섹시', '야동', '포르노', '음란', '변태', '성기', '보지', '자지', '잠지', '꼬추', '꼬츄', '불알', '부랄', '젖꼭지', '유두', '가슴만져', '오르가즘', '사정해', '콘돔', '몸캠', '따먹', '먹버', '떡치', '떡방', '성폭행', '강간', '노출증', '페티시', '거유', '빨통', '봊', 'ㅅㅅ', 'ㅂㅈ', 'ㅈㅈ',
  'sex', 'sexy', 'porn', 'dick', 'pussy', 'penis', 'vagina', 'boob', 'tits', 'nude', 'horny', 'hentai', 'nsfw', 'milf'];
const NAMEWF = NAMEW.map((w) => [...w].filter(keep).map(norm).join(''));
function nameBad(text) { const t = String(text == null ? '' : text); if (!t) return false; if (bad(t)) return true; const f = flat(t); if (NAMEWF.some((w) => w && f.includes(w))) return true; return nearPol(jamo(f)); }
module.exports = { clean, bad, nameBad };
