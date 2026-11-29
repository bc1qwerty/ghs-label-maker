# GHS Label Maker

## Language
- Respond in Korean (한국어로 응답)

## Description
GHS (Globally Harmonized System) hazard label generator. Full-stack app with a React frontend and Express + SQLite backend. Uses Claude API for AI-assisted label generation from SDS/PDF documents.

## Tech Stack
- **Frontend**: React 19, TypeScript, Vite 7, Tailwind CSS 4, Radix UI, Framer Motion
- **Backend**: Express 5, better-sqlite3, Multer (file upload), pdf-parse
- **AI**: 로컬 MLX(mac, Qwen3.6-35B-A3B) 우선 + Claude Haiku 폴백 (`server/llm.js`)
- **Export**: jsPDF, html-to-image for label generation
- **Routing**: Wouter

## Key Files
- `src/` -- React frontend (App.tsx, components/, hooks/, pages/)
- `server/index.js` -- Express API server (port 3100, GHS 추출 로직 포함)
- `server/llm.js` -- 로컬 MLX + Claude 폴백 LLM 경로
- `server/payments.js` -- 요금제·배치 가격·크레딧 정산
- `server/db.js` -- SQLite 스키마 + prepared statements
- `server/client-ip.js` -- 클라이언트 IP 판정 (rate limit·무료한도 키)
- `server/ghs.db` -- SQLite database
- `vite.config.ts` -- Vite config with proxy to backend
- `public/` -- Static assets (GHS pictograms)

## Build & Run
```bash
npm run dev       # Vite dev server (port 5173, proxies /api to :3100)
                  # API 서버는 ALLOW_DEV_ORIGINS=1 npm run server, 상태를 바꾸는 /api 요청은 Origin 을 검사한다
npm run server    # Express backend (port 3100)
npm run build     # Production build
npm run start     # Build + start server
npm test          # node --test (deploy.sh 도 먼저 돌린다)
```
- Node 메이저는 `.nvmrc`(22), VPS·CI 와 같다. 맥 기본 node(26)에선 better-sqlite3 ABI 가 안 맞아
  테스트가 안 돈다: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm test` (맥엔 node@22 가 없다).
  `deploy.sh` 는 node@24 가 있으면 알아서 그것으로 돈다.

## Environment Variables
- `ANTHROPIC_API_KEY` -- 폴백 전용. 평소 추출은 로컬 MLX 로 돌아 호출되지 않는다
- `LLM_LOCAL_URL` -- 기본 `http://127.0.0.1:8080/v1/chat/completions`
- `LLM_LOCAL_TIMEOUT_MS` -- 기본 180000 (로컬은 생성이 직렬이라 넉넉히)
- `LLM_FALLBACK=off` -- 폴백을 끄고 로컬 전용으로 (기본은 켜짐)
- `GHS_IP_SECRET` -- 90일 지난 익명 사용 행의 IP 를 HMAC 가명으로 바꿀 때 쓰는 비밀값. 없으면 DB 옆 `server/.ghs-ip-secret`(0600)을 처음 기동 때 만들어 쓴다. **이 파일을 잃으면 가명 행이 안 맞아 그 IP 들의 무료 3건이 다시 열린다**: `~/backup-ghs-db.sh`(정본 ops-scripts `vps/home-ubuntu/`)가 백업 사본 안의 `_ghs_ip_secret` 표에 함께 싣는다(복구: `SELECT writefile('.ghs-ip-secret', v) FROM _ghs_ip_secret` 뒤 chmod 600). `.gitignore` 대상, `deploy.sh` 가 지우지 않는다. `GHS_IP_SECRET` env 로 줄 때는 그 값을 따로 보관할 것. «다른 요청이 무료분을 잡아 유료로 낸» 건의 환급 기록(`blockedPaid`)은 메모리라, 그 사이 재시작하면 그 몫(보통 1~2크레딧)은 환급되지 않는다(사용자에게 불리한 쪽, 배포 순간에만).
  - 2026-11-14 17:23~18:12 에는 `PHOENIXD_PASSWORD` 파생값으로 가명화했다. 그 몇 행은 지금도 옛 파생값으로 함께 대조하지만, 결제 비밀번호를 바꾸면 더는 맞지 않는다(한 번만 생긴 일이라 그대로 둔다).

## AI 경로 (2026-08-21)
추출은 **mac 의 로컬 MLX 서버**에서 돈다. 앱은 VPS 에 있으므로 mac 이 여는 SSH
역터널(`~/bin/mlx-tunnel.sh`, launchd `uk.txid.mlx-tunnel`)을 통해 VPS 의
`127.0.0.1:8080` 으로 보인다. 실패하면 Claude Haiku 로 폴백한다. 결제한
사용자가 mac 상태에 인질로 잡히지 않게 하려는 것이다.

⚠**폴백은 조용하다.** 로컬이든 Claude 든 정상 JSON 을 돌려주므로 응답만 봐서는
구분이 안 된다. `/api/health` 의 `llm` 카운터(`local`/`fallback`/`failed`)를 볼 것.
`fallback` 이 계속 오르고 있으면 터널이 끊긴 것이고, 그동안 과금되고 있다.
단 그 카운터는 메모리라 `pm2 restart` 마다 0 으로 돌아간다. 누적은 VPS 의 원장에
쌓인다 -- `ssh vps 'wc -l ~/.ai-usage/*.jsonl'` (한 줄 = 과금된 폴백 1회, 형식은
content-engine 원장과 동일). 폴백이 한 번도 없었으면 그 디렉토리 자체가 없다.

⚠**`deploy.sh` 는 서버 파일을 이름으로 하나씩 올린다.** `server/` 에 모듈을
추가하면 그 목록에 넣어야 한다. 안 그러면 VPS 가 import 실패로 못 뜬다.

## Status
- ghs.txid.uk 라이브 운영 (VPS pm2 ghs-label, port 3100, Lightning 결제 활성). 배포는 ./deploy.sh 단일 경로 (VPS는 non-git)
- **크레딧은 만료되지 않는다** (2026-08-21). 횟수제 팩을 사서 다 쓸 때까지 보유한다.
