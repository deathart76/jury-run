# turn-worker

Jury Run! 이 연결 중계(TURN)에 쓰는 자격증명을 내려 주는 Cloudflare Worker.

- 주소: `https://jury-run-turn.deathart.workers.dev/ice` (GET, 허용 출처만)
- 허용 출처: `https://deathart76.github.io`, `http://127.0.0.1:8790`, `http://localhost:8790` (`ALLOWED_ORIGINS` 로 바꿀 수 있다)
- 유효 2시간, IP당 분당 30회(isolate 단위의 가벼운 제한)
- 비밀값은 저장소에 없다. `TURN_KEY_ID` 는 `wrangler.toml`(비밀 아님), `TURN_KEY_API_TOKEN` 은 `npx wrangler secret put` 으로 Cloudflare 에만 둔다.

배포: `npx wrangler login --scopes account:read user:read workers_scripts:write` → `npx wrangler deploy`. 끝나면 `npx wrangler logout`.
