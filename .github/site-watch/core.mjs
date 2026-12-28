// 사이트 확인과 알림 판단. 응답 내용은 기록하지 않는다(이 저장소와 이슈는 공개).
const ADMIN = 'https://conversation-study-admin.vercel.app';
const TALKFLOW = 'https://thebox-talkflow.vercel.app';
// 기준은 PC 감시(thebox-admin scripts/backup-recovery/site-watch.mjs)와 같게 둔다. 한쪽을 바꾸면 다른 쪽도 바꾼다.
export const SITES = [
  { id: 'admin', name: '관리자 앱', url: `${ADMIN}/`, type: 'text/html', contains: '회화스터디 관리자', header: 'content-security-policy' },
  { id: 'admin-js', name: '관리자 앱 스크립트', url: `${ADMIN}/shared-admin.js`, type: 'javascript', minBytes: 20000 },
  { id: 'lounge', name: '회원 라운지', url: `${ADMIN}/member.html`, type: 'text/html', contains: '멤버 라운지' },
  { id: 'academy', name: '아카데미 앱', url: `${ADMIN}/academy/`, type: 'text/html', contains: '아카데미' },
  { id: 'academy-help', name: '아카데미 도움말 파일', url: `${ADMIN}/academy/help-panel.js`, type: 'javascript', minBytes: 2000 },
  { id: 'go', name: '더박스 GO', url: 'https://thebox-go.vercel.app/', type: 'text/html', contains: 'THEBOX GO!' },
  { id: 'talkflow', name: 'TalkFlow', url: `${TALKFLOW}/talkflow/`, type: 'text/html', contains: 'TheBox Topic' },
  { id: 'talkflow-api', name: 'TalkFlow 토픽 API', url: `${TALKFLOW}/api/talkflow/board-topic/?date=2099-01-01`, type: 'application/json', status: [200, 404] },
  { id: 'home', name: '홈페이지', url: 'https://theboxis.com/', type: 'text/html', contains: 'THEBOX', minBytes: 20000 },
  { id: 'korean', name: '한국어 사이트', url: 'https://learnkorean.theboxis.com/', type: 'text/html', contains: 'Korean' },
  { id: 'landing-academy', name: '광고 랜딩(아카데미)', url: 'https://lccthebox.github.io/thebox/academy.html', type: 'text/html', contains: 'THE BOX', minBytes: 50000 },
  { id: 'landing-intro', name: '광고 랜딩(소개)', url: 'https://lccthebox.github.io/thebox/intro.html', type: 'text/html', contains: 'THE BOX', minBytes: 50000 },
  { id: 'message-tool', name: '메시지 생성기', url: 'https://lccthebox.github.io/thebox-message-generator/', type: 'text/html', contains: '더박스' },
];

export async function lookAt(site, timeoutMs = 15000) {
  const bad = (detail, blind = false) => ({ ok: false, blind, detail });
  try {
    const response = await fetch(site.url, {
      redirect: 'follow', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'THEBOX-Monitor/1.0', 'X-Thebox-Probe': 'uptime', 'Cache-Control': 'no-cache' },
    });
    const body = await response.text();
    // Vercel이 감시 요청만 막은 것이라 고장으로 보지 않는다.
    if (response.headers.get('x-vercel-mitigated')) return bad('접속 차단 화면이 나와 확인 못 함(사이트는 정상일 수 있음)', true);
    if (!(site.status ?? [200]).includes(response.status)) return bad(`응답 코드 ${response.status}`);
    if (new URL(response.url).host !== new URL(site.url).host) return bad('다른 주소로 넘어감');
    if (!(response.headers.get('content-type') ?? '').includes(site.type)) return bad('파일 형식이 다름');
    if (site.minBytes && body.length < site.minBytes) return bad(`내용이 너무 짧음(${body.length}자)`);
    if (site.contains && !body.includes(site.contains)) return bad('화면에 있어야 할 문구가 없음');
    if (site.header && !response.headers.get(site.header)) return bad(`보안 헤더 없음(${site.header})`);
    return { ok: true, blind: false, detail: '' };
  } catch (error) {
    return bad(['TimeoutError', 'AbortError'].includes(error?.name) ? `${Math.round(timeoutMs / 1000)}초 안에 응답 없음` : '연결 실패');
  }
}

/** 세 번 연속 실패한 곳만 문제로 본다(순간 끊김 거르기). */
export async function checkAll(sites, { waits = [20000, 60000], look = lookAt, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const results = await Promise.all(sites.map(site => look(site)));
  for (const wait of waits) {
    if (results.every(r => r.ok)) break;
    await sleep(wait);
    await Promise.all(sites.map(async (site, i) => { if (!results[i].ok) results[i] = await look(site); }));
  }
  return sites.map((site, i) => ({ ...results[i], id: site.id, name: site.name, url: site.url }));
}

export const MARKER = '<!-- site-watch -->';
const idsOf = body => (/<!-- ids:([^>]*) -->/.exec(body ?? '')?.[1] ?? '').split(',').filter(Boolean);

/** 열린 이슈 하나가 지금 문제 목록이다. 새 문제가 생길 때와 모두 나았을 때만 메일이 가게 한다. */
export function decide(results, openIssue, runUrl) {
  const failing = results.filter(r => !r.ok);
  if (!failing.length) return openIssue ? { action: 'close', comment: '모든 사이트가 정상으로 돌아왔습니다.' } : { action: 'none' };
  const lines = failing.map(r => `- **${r.name}**: ${r.detail}\n  ${r.url}`).join('\n');
  const title = failing.every(r => r.blind) ? `사이트 확인 못 함: ${failing.length}곳` : `사이트 문제: ${failing.map(r => r.name).join(', ')}`;
  const body = `${MARKER}\n<!-- ids:${failing.map(r => r.id).join(',')} -->\n세 번 확인해도 아래 문제가 있었습니다.\n\n${lines}\n\n확인 기록: ${runUrl}\n모두 정상이 되면 이 글은 저절로 닫힙니다.`;
  if (!openIssue) return { action: 'create', title, body };
  const known = idsOf(openIssue.body);
  const added = failing.filter(r => !known.includes(r.id));
  return { action: 'update', title, body, comment: added.length ? `새 문제: ${added.map(r => `${r.name}(${r.detail})`).join(', ')}` : null };
}
