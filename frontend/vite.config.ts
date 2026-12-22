import { fileURLToPath } from "node:url";
import { readdirSync, readFileSync, existsSync, statSync, appendFileSync, mkdirSync } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { join } from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { decideTool, type ToolState } from "./relayTool";

// 수퍼바이저 실행 결과(backend/supervisor/output/<칸>/<실행>/)를 웹이 읽는 길 (4단계: 수퍼바이저가 짠 경로를 웹이 재생)
//   GET /supervisor-runs/<칸>          → 실행 목록 (최근 것부터)
//   GET /supervisor-runs/<칸>/<실행>   → 회차 폴더(<단계>_round<N>/paths.json)를 단계·회차 순서로 이은 경로 목록
//   GET /supervisor-runs/<칸>?detect=labels|base|finetune → 그 자리에서 수퍼바이저를 돌리고(backend.supervisor.run, 대시보드 칸 사진)
//                                       그 실행의 경로 목록을 돌려준다. 대시보드 '작업 시작'이 이걸 쓴다 (판단·경로 = 수퍼바이저)
//   ...&arm=real&port=COM5             → 실물 SO-101 까지 움직인다 (run.py --arm real, 보정은 backend/supervisor/nodes/control/real_arm.py).
//                                       없으면 지금처럼 기록만(stub) = 대시보드 화면에서만 재생. 실물은 한 번에 하나만 돌린다
const SUPERVISOR_OUT = fileURLToPath(new URL("../backend/supervisor/output", import.meta.url));
const SAFE = /^[A-Za-z0-9_\-]+$/;
const PORT_RE = /^(COM\d{1,3}|\/dev\/tty[A-Za-z0-9]+)$/;
let realArmBusy = false;                 // 실물 팔은 한 번에 실행 하나
function mergeRun(tile: string, run: string) {
  const runDir = join(SUPERVISOR_OUT, tile, run);
  const rounds = readdirSync(runDir, { withFileTypes: true })
    .map((d) => ({ d, m: d.isDirectory() ? /^(\d+)_\w+?_round(\d+)$/.exec(d.name) : null }))
    .filter((x) => x.m && existsSync(join(runDir, x.d.name, "paths.json")))
    .sort((a, b) => Number(a.m![1]) - Number(b.m![1]) || Number(a.m![2]) - Number(b.m![2]));
  const entries = rounds.flatMap(({ d, m }) =>
    (JSON.parse(readFileSync(join(runDir, d.name, "paths.json"), "utf-8")) as Array<Record<string, unknown>>)
      .map((e) => ({ ...e, round: Number(m![2]) })));
  const result = existsSync(join(runDir, "result.json")) ? JSON.parse(readFileSync(join(runDir, "result.json"), "utf-8")) : {}; // 실행 중이면 아직 없음
  const detector = (result.events ?? []).find((e: { event?: string; kind?: string }) => (e.event ?? e.kind) === "detector");
  // 끝까지 못 간 이유: 환경 미달이면 그 이유, 아니면 마지막으로 실패한 작업의 메모 (F4·정지·과부하 등)
  const events = (result.events ?? []) as Array<{ kind?: string; ok?: boolean; note?: string; reasons?: string[] }>;
  const bad = [...events].reverse().find((e) => e.kind === "env_wait" || (e.kind === "work" && e.ok === false));
  return { tile, run, unit_id: result.unit_id ?? tile, quadrant: result.quadrant ?? "full", image: result.image, stages: result.stages, detector: detector?.mode ?? null, entries, reason: bad?.reasons?.join(", ") ?? bad?.note?.replace(". 팔은 그 자리에 서 있음", "") ?? null };
}
// 대시보드 ↔ Kamvas 태블릿(다른 크롬 프로필) 화면 맞추기 (frontend tabletSync.ts).
// 상태 메시지는 종류마다 마지막 것만, 사건(획·조각·지우기)은 최근 500개를 번호 순으로 준다. since=-1 (새 창) 은 지금 상태만
const RELAY_EVENTS = new Set(["work_stroke", "defect_chips", "clear_work", "state_request", "work_request", "tablet_work"]);
function tabletRelay(): Plugin {
  const state = new Map<string, { n: number; msg: unknown }>();
  let events: { n: number; msg: unknown }[] = [];
  let n = 0;
  let tool: ToolState | null = null; // 현재 공구: 여기서 정한다 (relayTool.ts)
  return {
    name: "tablet-relay",
    configureServer(server) {
      server.middlewares.use("/tablet-log", (req, res) => {       // 공구 추적 로그 (tabletSync.ts traceTool)
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => { if (chunks.length < 8) chunks.push(c); });
        req.on("end", () => {
          try {
            const dir = join(REPO, "backend", "supervisor", "nodes", "control", "calib_data", "runs_real");
            mkdirSync(dir, { recursive: true });
            const t = new Date().toLocaleTimeString("ko-KR", { hour12: false });
            appendFileSync(join(dir, "tool_trace.log"), `${t} ${Buffer.concat(chunks).toString("utf-8").slice(0, 300)}\n`);
          } catch { /* 로그 실패는 무시 */ }
          res.end("{}");
        });
      });
      // 받은 메시지를 보관하고 번호를 붙인다. 공구 바꿈은 여기서 정한다 (거부하면 지금 공구로 모두 되돌림). 못 받으면 null
      const accept = (raw: unknown): { n: number; msg: unknown } | null => {
        let msg = raw as { type?: string; source?: string; toolId?: string; insp?: string };
        if (!msg || typeof msg.type !== "string") return null;
        if (msg.type === "tool_change") {
          const d = decideTool(tool, msg, [...liveRuns.values()].some((r) => r.running));
          if (d.accepted) tool = d.tool;
          else if (tool) msg = { type: "tool_change", source: "relay", toolId: tool.toolId, insp: tool.insp };
          else return null;
        }
        const item = { n: ++n, msg };
        if (RELAY_EVENTS.has(msg.type)) events = [...events.slice(-499), item];
        else state.set(msg.type, item);
        // 웹소켓으로 붙은 창에는 바로 보낸다 (HTTP 로 받은 것도)
        server.ws.send({ type: "custom", event: "tablet:relay", data: item });
        return item;
      };
      // 예전 공구가 박힌 scene_state 가 새 공구를 덮지 않게, 보낼 때 지금 공구로 맞춘다
      const fix = (m: unknown) => (tool && (m as { type?: string }).type === "scene_state" && "toolId" in (m as object) ? { ...(m as object), toolId: tool.toolId } : m);
      const since = (from: number) => {
        if (from > n) from = -1; // 서버가 다시 켜짐
        const items = [...state.values(), ...(from < 0 ? [] : events)].filter((i) => i.n > from).sort((x, y) => x.n - y.n);
        return { n, msgs: items.map((i) => fix(i.msg)) };
      };
      // 웹소켓 (Vite 개발 서버 연결): 브라우저가 한 서버에 여는 HTTP 연결 6개와 따로 가서, 큰 판 그림 올리기·로봇 상태 조회에 밀리지 않는다
      // (12-21 실물 3차: HTTP 로 받던 대시보드가 태블릿 획을 3~10초 늦게 받아 판 그림에 흔적이 없었다, R34)
      server.ws.on("tablet:relay", (data) => { accept(data); });
      server.ws.on("tablet:relay-hello", (data: { since?: number }, client) => {
        client.send("tablet:relay-batch", since(Number(data?.since ?? -1)));
      });
      server.middlewares.use("/tablet-relay", (req, res) => {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        if (req.method === "POST") {
          const chunks: Buffer[] = [];
          let size = 0;
          req.on("data", (c: Buffer) => { size += c.length; if (size <= 16 << 20) chunks.push(c); });
          req.on("end", () => {
            try {
              if (size > 16 << 20) throw new Error("too big");
              if (!accept(JSON.parse(Buffer.concat(chunks).toString("utf-8")))) throw new Error("msg");
              res.end("{}");
            } catch {
              res.statusCode = 400;
              res.end("{}");
            }
          });
          return;
        }
        res.end(JSON.stringify(since(Number(new URL(req.url ?? "/", "http://x").searchParams.get("since") ?? -1))));
      });
    },
  };
}

// 사람마다 다른 값(포트·백엔드 주소)은 frontend/.env.local 에 둔다 (git 에 안 올라감). 없으면 아래 기본값.
//   VITE_PORT=5180   VITE_API_TARGET=http://127.0.0.1:8000
const env = loadEnv(process.env.NODE_ENV ?? "development", fileURLToPath(new URL(".", import.meta.url)), "");
// 실물 팔 작업의 기록을 보낼 백엔드 (/api 프록시와 같은 곳). 가상 작업은 진행률·보고서에 섞이지 않게 보내지 않는다 (API 명세서). 꺼져 있으면 수퍼바이저가 경고만 내고 기록 없이 진행한다
// localhost 는 윈도우 파이썬이 IPv6 부터 시도해 느려서 127.0.0.1 로 바꿈
const API_TARGET = env.VITE_API_TARGET || "http://localhost:8000";
const BACKEND_ARGS = ["--backend", API_TARGET.replace("//localhost", "//127.0.0.1")];
const liveRuns = new Map<string, { running: boolean; error: string }>(); // "칸/실행" → 실물 실행 상태
function supervisorRuns(): Plugin {
  return {
    name: "supervisor-runs",
    configureServer(server) {
      server.middlewares.use("/supervisor-runs", (req, res) => {
        const send = (code: number, body: unknown) => {
          res.statusCode = code;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify(body));
        };
        const parts = (req.url ?? "").split("?")[0].split("/").filter(Boolean).map(decodeURIComponent);
        if (!parts.length || parts.length > 2 || !parts.every((p) => SAFE.test(p))) return send(400, { error: "칸/실행 이름" });
        const detect = new URL(req.url ?? "/", "http://x").searchParams.get("detect");
        if (parts.length === 1 && detect) {
          if (!DETECT_MODES.includes(detect)) return send(400, { error: `detect 는 ${DETECT_MODES.join("|")}` });
          const img = join(REPO, "frontend", "public", "assets", "rendered_tiles", parts[0].split("-")[0], `${parts[0]}_tab.jpg`);
          if (!existsSync(img)) return send(404, { error: "칸 사진 없음", tile: parts[0] });
          const q = new URL(req.url ?? "/", "http://x").searchParams;
          const real = q.get("arm") === "real";
          const port = q.get("port") ?? "";
          if (real && !PORT_RE.test(port)) return send(400, { error: "실물 팔 포트 (예: COM5)", port });
          const quad = q.get("quadrant") ?? "full"; // 태블릿이 보여 주는 구역: 팔·탐지를 그 구역 기준으로 (supervisor --quadrant)
          if (!["full", "q1", "q2", "q3", "q4"].includes(quad)) return send(400, { error: "구역은 full|q1|q2|q3|q4", quadrant: quad });
          if (real && realArmBusy) return send(409, { error: "실물 팔이 이미 다른 작업을 실행 중이에요" });
          const demo = q.get("demo"); // 녹화용 짧은 시연: 작업 N개 (supervisor --demo)
          if (demo && !/^[1-9]$/.test(demo)) return send(400, { error: "demo 는 1~9", demo });
          const armArgs = [...(real ? ["--arm", "real", "--port", port, "--quadrant", quad, ...BACKEND_ARGS, "--wait-review"] : []), ...(demo ? ["--demo", demo] : [])];
          if (real) realArmBusy = true;
          const py = existsSync(YOLO_PY) ? YOLO_PY : "python";
          if (real) {
            // 실물은 끝날 때까지 기다리지 않는다: 실행 폴더가 생기면 이름을 돌려주고, 웹은 ?live=1 로 라벨·경로를 읽어 간다
            const child = spawn(py, ["-u", "-m", "backend.supervisor.run", img, "--tile", parts[0], "--detect", detect, ...armArgs],
              { cwd: REPO, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
            let run = "", log = "", sent = false;
            const reply = (code: number, body: unknown) => { if (!sent) { sent = true; send(code, body); } };
            const read = (d: Buffer) => {
              log = (log + d.toString()).slice(-4000);
              const m = run ? null : /실행 폴더: (.+)/.exec(log);
              if (!m) return;
              run = m[1].trim().split(/[\\/]/).pop()!;
              liveRuns.set(`${parts[0]}/${run}`, { running: true, error: "" });
              reply(200, { tile: parts[0], run, live: true, detector: detect });
            };
            child.stdout.on("data", read);
            child.stderr.on("data", read);
            child.on("close", (code) => {
              realArmBusy = false;
              if (run) liveRuns.set(`${parts[0]}/${run}`, { running: false, error: code ? log.slice(-1500) : "" });
              reply(500, { error: "수퍼바이저 실행 실패", detail: log.slice(-1500) });
            });
            return;
          }
          // 가상 실행도 같은 구역으로 (예전에는 실물일 때만 --quadrant 를 넘겨 가상 실행은 칸 전체를 작업했다, R3)
          execFile(py, ["-m", "backend.supervisor.run", img, "--tile", parts[0], "--detect", detect, "--quadrant", quad, ...(demo ? ["--demo", demo] : [])],
            { cwd: REPO, maxBuffer: 32 << 20, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } },
            (err, stdout, stderr) => {
              if (real) realArmBusy = false;
              const m = /결과:\s*(.+)\s*$/.exec(stdout.trim());
              if (err || !m) return send(500, { error: "수퍼바이저 실행 실패", detail: String(stderr || err || stdout).slice(-1500) });
              const run = m[1].trim().split(/[\\/]/).pop()!;
              send(200, mergeRun(parts[0], run));
            });
          return;
        }
        const tileDir = join(SUPERVISOR_OUT, parts[0]);
        if (!existsSync(tileDir)) return send(404, { error: "실행 기록 없음", tile: parts[0] });
        if (parts.length === 1) {
          const runs = readdirSync(tileDir, { withFileTypes: true })
            .filter((d) => d.isDirectory() && existsSync(join(tileDir, d.name, "result.json")))
            .map((d) => d.name).sort().reverse();
          return send(200, { tile: parts[0], runs });
        }
        if (new URL(req.url ?? "/", "http://x").searchParams.get("live")) {
          const state = liveRuns.get(`${parts[0]}/${parts[1]}`);
          if (!state) return send(404, { error: "실행 중 기록 없음" });
          const det = join(tileDir, parts[1], "detections.json");
          try {
            return send(200, {
              ...state,
              detections: existsSync(det) ? JSON.parse(readFileSync(det, "utf-8")) : [],
              entries: mergeRun(parts[0], parts[1]).entries,
            });
          } catch {
            return send(200, { ...state, partial: true });     // 파일을 쓰는 중에 읽음 → 다음 번에 다시
          }
        }
        if (!existsSync(join(tileDir, parts[1], "result.json"))) return send(404, { error: "실행 없음" });
        return send(200, mergeRun(parts[0], parts[1]));
      });
    },
  };
}

// 대시보드 '탐지' 선택 → 수퍼바이저 객체 탐지 노드(backend/supervisor/nodes/detection/node.py DetectionNode)의 같은 모드
//   labels 정답 / base YOLO (기본, 다운받은 YOLO-World) / finetune YOLO (파인튜닝, 같은 YOLO-World 를 셀 라벨로 학습)
//   모드·가중치 고르는 규칙은 detection.py 한곳에 있고, 여기서는 backend.supervisor.tile_detect 를 부르기만 한다
//   GET /detection-node                        → {labels, base, finetune} 모드별 가중치 이름 (없으면 null)
//   GET /detection-node/<칸>?mode=labels|base|finetune → 칸 라벨과 같은 형식 (결과는 backend/supervisor/nodes/detection/training/runs/_tile_detect 에 저장)
const REPO = fileURLToPath(new URL("..", import.meta.url));
const YOLO_PY = join(REPO, ".venv_yolo", "Scripts", "python.exe");
const DETECT_MODES = ["labels", "base", "finetune"];
function tileDetect(args: string[], done: (err: string | null, stdout: string) => void) {
  const py = existsSync(YOLO_PY) ? YOLO_PY : "python";
  execFile(py, ["-m", "backend.supervisor.tile_detect", ...args], { cwd: REPO, maxBuffer: 16 << 20, windowsHide: true },
    (err, stdout, stderr) => done(err || !stdout.trim() ? String(stderr || err).slice(-800) : null, stdout));
}
function detectionNode(): Plugin {
  return {
    name: "detection-node",
    configureServer(server) {
      server.middlewares.use("/detection-node", (req, res) => {
        const send = (code: number, body: unknown) => {
          res.statusCode = code;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(typeof body === "string" ? body : JSON.stringify(body));
        };
        const url = new URL(req.url ?? "/", "http://x");
        const tile = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
        if (!tile) return tileDetect(["--modes"], (err, out) => (err ? send(500, { error: err }) : send(200, out)));
        if (!SAFE.test(tile)) return send(400, { error: "칸 이름" });
        const mode = url.searchParams.get("mode") ?? "";
        if (!DETECT_MODES.includes(mode)) return send(400, { error: `mode 는 ${DETECT_MODES.join("|")}` });
        tileDetect([tile, "--detect", mode, "--print"], (err, out) =>
          err ? send(500, { error: "탐지 실패", detail: err }) : send(200, out));
      });
    },
  };
}


export default defineConfig({
  plugins: [react(), supervisorRuns(), detectionNode(), tabletRelay()],
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        tablet: fileURLToPath(new URL("./tablet.html", import.meta.url)),
        render: fileURLToPath(new URL("./render.html", import.meta.url)),
      },
    },
  },
  server: {
    port: Number(env.VITE_PORT) || 5174,
    // 수퍼바이저와 같이 쓰는 계약(backend/supervisor/contract.json)을 읽으려면 저장소 루트까지 열어 둔다
    fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] },
    // 태블릿 크롬 프로필은 크롬이 파일을 잠가 두어, 감시하면 vite가 EBUSY로 죽는다
    watch: { ignored: ["**/.tablet_chrome/**"] },
    proxy: {
      "/ollama": {
        target: "http://localhost:11434",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/ollama/, ""),
      },
      // 실물 태블릿 화면 ↔ 로봇 연결 서버 8770 (control/robot/robot_server.py, /api 보다 먼저 와야 한다)
      "/api/robot": { target: "http://localhost:8770" },
      "/api/tablet_state": { target: "http://localhost:8770" },
      "/api": {
        target: API_TARGET,
        changeOrigin: true,
        ws: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
