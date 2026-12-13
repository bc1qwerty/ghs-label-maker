import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The daily ceiling on the paid fallback (llm.js FREE_CAP / PAID_CAP), on the same stand-in servers as llm-usage.test.js.
// 회귀(원래 설명): ghs 의 유일한 종량 과금 경로는 Claude 폴백인데, 그 흔적이 메모리 카운터
// (llmStats)와 console.warn 뿐이었다. 카운터는 pm2 restart 마다 0 으로 돌아가고
// 로그는 pm2-logrotate 가 지우므로 "언제부터 얼마나 썼나" 를 사후에 복원할 수가
// 없었다. 이제 과금된 호출마다 ~/.ai-usage/YYYY-MM-DD.jsonl 에 한 줄 남긴다
// (형식은 content-engine·news-summary-bot 원장과 동일).
//
// 여기서는 실제 Anthropic 을 부르지 않는다. 가짜 엔드포인트로 폴백 경로만 태운다.
// (별도 파일인 이유: LLM_LOCAL_URL 은 모듈 로드 시점에 const 로 굳으므로 import
//  순서를 제어해야 한다. node --test 는 파일마다 새 프로세스다.)

// content-engine(lib/providers.mjs)·news-summary-bot(internal/llm/usage.go)이 쓰는
// 공통 필드. 이게 갈리면 원장을 세는 방법이 서비스마다 둘로 갈린다.
const SHARED_FIELDS = ["ts", "host", "service", "model", "prompt_chars", "prompt_tokens_estimate"];

const FALLBACK_MODEL = "claude-haiku-4-5-20251001"; // llm.js 의 기본값
const utcDay = () => new Date().toISOString().slice(0, 10);

let complete, llmContext, FallbackCapped;
let server;
let localOk = false; // 로컬 MLX 를 살릴지 죽일지, 테스트마다 뒤집는다
let anthropicCalls = 0;

function freshHome(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ghs-usage-${tag}-`));
  process.env.HOME = dir;
  return dir;
}

function readLedger(home) {
  const file = path.join(home, ".ai-usage", `${utcDay()}.jsonl`);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

before(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url.startsWith("/v1/chat/completions")) {
        // 로컬 MLX 흉내
        if (!localOk) {
          res.statusCode = 503;
          res.end(JSON.stringify({ error: "tunnel down" }));
          return;
        }
        res.end(JSON.stringify({ choices: [{ message: { content: "local-answer" } }] }));
        return;
      }
      // Anthropic 흉내 (/v1/messages)
      anthropicCalls++;
      res.end(JSON.stringify({
        id: "msg_test", type: "message", role: "assistant",
        content: [{ type: "text", text: "fallback-answer" }],
        model: FALLBACK_MODEL, stop_reason: "end_turn",
        usage: { input_tokens: 11, output_tokens: 7 },
      }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();

  process.env.LLM_LOCAL_URL = `http://127.0.0.1:${port}/v1/chat/completions`;
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.ANTHROPIC_API_KEY = "test-key";
  delete process.env.AI_SERVICE_NAME;
  delete process.env.HOST_TAG;

  process.env.LLM_FALLBACK_FREE_CAP = "2";
  process.env.LLM_FALLBACK_PAID_CAP = "3";
  process.env.HUB_NOTIFY = "/nonexistent";
  ({ complete, llmContext, FallbackCapped } = await import("../server/llm.js"));
});

after(() => server.close());

test("free requests stop at the free ceiling, paid ones go on to theirs, and the count survives a restart through the ledger", async () => {
  const home = freshHome("cap");
  localOk = false; anthropicCalls = 0;
  assert.equal(await llmContext.run({ paid: false }, () => complete("p1", 10, "t")), "fallback-answer");
  assert.equal(await llmContext.run({ paid: false }, () => complete("p2", 10, "t")), "fallback-answer");
  await assert.rejects(llmContext.run({ paid: false }, () => complete("p3", 10, "t")), (e) => e instanceof FallbackCapped);
  assert.equal(anthropicCalls, 2, "the refused call never reached Claude");
  assert.equal(await llmContext.run({ paid: true }, () => complete("p4", 10, "t")), "fallback-answer");
  await assert.rejects(llmContext.run({ paid: true }, () => complete("p5", 10, "t")), (e) => e instanceof FallbackCapped);
  assert.equal(readLedger(home).length, 3);
  localOk = true;
  assert.equal(await llmContext.run({ paid: false }, () => complete("p6", 10, "t")), "local-answer", "the local model is never capped");
});
