// Cloudflare TURN 단기 자격증명 발급 Worker.
// GitHub Pages 처럼 비밀값을 둘 곳이 없는 정적 사이트를 대신해, TURN 키로 만료되는 자격증명을 만들어 준다.
// 필요한 설정(저장소에 넣지 않는다):
//   TURN_KEY_ID        — 대시보드에서 만든 TURN 키의 ID(비밀은 아니다)
//   TURN_KEY_API_TOKEN — 그 키의 비밀값(반드시 Secret 으로 등록)
//   ALLOWED_ORIGINS    — 선택. 쉼표로 구분한 허용 출처. 없으면 아래 기본값을 쓴다.
const 기본허용출처 = ['https://deathart76.github.io', 'http://127.0.0.1:8790', 'http://localhost:8790'];
const 유효초 = 7200; // 방을 만들고 한 판을 마칠 때까지 충분한 길이. 길수록 복사된 자격증명이 오래 산다.
const 분당최대 = 30; // 같은 주소에서 1분에 받을 수 있는 횟수(Worker 인스턴스별 대략치)
const 요청기록 = new Map();

function 허용출처(env) {
  return (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(',') : 기본허용출처).map((v) => v.trim()).filter(Boolean);
}

function 응답(본문, 상태, 출처) {
  const 머리 = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', vary: 'Origin' };
  if (출처) {
    머리['access-control-allow-origin'] = 출처;
    머리['access-control-allow-methods'] = 'GET, OPTIONS';
  }
  return new Response(JSON.stringify(본문), { status: 상태, headers: 머리 });
}

// 한도를 넘었는지 본다. 인스턴스가 바뀌면 초기화되므로 남용을 막는 보조 장치일 뿐이다.
function 한도초과(주소) {
  const 지금 = Date.now();
  const 기록 = (요청기록.get(주소) || []).filter((t) => 지금 - t < 60000);
  기록.push(지금);
  요청기록.set(주소, 기록);
  if (요청기록.size > 5000) 요청기록.clear();
  return 기록.length > 분당최대;
}

export default {
  async fetch(request, env) {
    const 출처 = request.headers.get('origin');
    const 허용 = 출처 && 허용출처(env).includes(출처) ? 출처 : null;
    if (request.method === 'OPTIONS') return new Response(null, { status: 허용 ? 204 : 403, headers: 허용 ? { 'access-control-allow-origin': 허용, 'access-control-allow-methods': 'GET, OPTIONS' } : {} });
    if (request.method !== 'GET') return 응답({ error: '허용하지 않는 요청이에요.' }, 405, 허용);
    if (new URL(request.url).pathname !== '/ice') return 응답({ error: '없는 주소예요.' }, 404, 허용);
    if (!허용) return 응답({ error: '허용하지 않은 출처예요.' }, 403, null);
    if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return 응답({ error: '서버 설정이 비어 있어요.' }, 500, 허용);
    if (한도초과(request.headers.get('cf-connecting-ip') || 'unknown')) return 응답({ error: '요청이 너무 많아요. 잠시 뒤에 다시 시도해 주세요.' }, 429, 허용);
    try {
      const 결과 = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ttl: 유효초, customIdentifier: 'jury-run' }),
      });
      if (!결과.ok) return 응답({ error: '중계 서버가 자격증명을 주지 않았어요.' }, 502, 허용);
      const 자료 = await 결과.json();
      if (!Array.isArray(자료.iceServers)) return 응답({ error: '중계 서버 응답이 예상과 달라요.' }, 502, 허용);
      return 응답({ iceServers: 자료.iceServers, ttl: 유효초 }, 200, 허용);
    } catch {
      return 응답({ error: '중계 서버에 닿지 못했어요.' }, 502, 허용);
    }
  },
};
