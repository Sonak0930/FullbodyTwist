import { fileURLToPath } from "node:url";
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// 수퍼바이저 실행 결과(backend/supervisor/output/<칸>/<실행>/)를 웹이 읽는 길 (4단계: 수퍼바이저가 짠 경로를 웹이 재생)
//   GET /supervisor-runs/<칸>          → 실행 목록 (최근 것부터)
//   GET /supervisor-runs/<칸>/<실행>   → 회차 폴더(<단계>_round<N>/paths.json)를 단계·회차 순서로 이은 경로 목록
//   GET /supervisor-runs/<칸>?detect=labels|base|finetune → 그 자리에서 수퍼바이저를 돌리고(backend.supervisor.run, 대시보드 칸 사진)
//                                       그 실행의 경로 목록을 돌려준다. 대시보드 '작업 시작'이 이걸 쓴다 (판단·경로 = 수퍼바이저)
const SUPERVISOR_OUT = fileURLToPath(new URL("../backend/supervisor/output", import.meta.url));
const SAFE = /^[A-Za-z0-9_\-]+$/;
function mergeRun(tile: string, run: string) {
  const runDir = join(SUPERVISOR_OUT, tile, run);
  const rounds = readdirSync(runDir, { withFileTypes: true })
    .map((d) => ({ d, m: d.isDirectory() ? /^(\d+)_\w+?_round(\d+)$/.exec(d.name) : null }))
    .filter((x) => x.m && existsSync(join(runDir, x.d.name, "paths.json")))
    .sort((a, b) => Number(a.m![1]) - Number(b.m![1]) || Number(a.m![2]) - Number(b.m![2]));
  const entries = rounds.flatMap(({ d, m }) =>
    (JSON.parse(readFileSync(join(runDir, d.name, "paths.json"), "utf-8")) as Array<Record<string, unknown>>)
      .map((e) => ({ ...e, round: Number(m![2]) })));
  const result = JSON.parse(readFileSync(join(runDir, "result.json"), "utf-8"));
  const detector = (result.events ?? []).find((e: { event?: string; kind?: string }) => (e.event ?? e.kind) === "detector");
  return { tile, run, image: result.image, stages: result.stages, detector: detector?.mode ?? null, entries };
}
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
          const py = existsSync(YOLO_PY) ? YOLO_PY : "python";
          execFile(py, ["-m", "backend.supervisor.run", img, "--tile", parts[0], "--detect", detect],
            { cwd: REPO, maxBuffer: 32 << 20, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } },
            (err, stdout, stderr) => {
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
        if (!existsSync(join(tileDir, parts[1], "result.json"))) return send(404, { error: "실행 없음" });
        return send(200, mergeRun(parts[0], parts[1]));
      });
    },
  };
}

// 대시보드 '탐지' 선택 → 수퍼바이저 객체 탐지 노드(backend/supervisor/nodes/detection.py DetectionNode)의 같은 모드
//   labels 정답 / base YOLO (기본, 다운받은 YOLO-World) / finetune YOLO (파인튜닝, 같은 YOLO-World 를 셀 라벨로 학습)
//   모드·가중치 고르는 규칙은 detection.py 한곳에 있고, 여기서는 backend.supervisor.tile_detect 를 부르기만 한다
//   GET /detection-node                        → {labels, base, finetune} 모드별 가중치 이름 (없으면 null)
//   GET /detection-node/<칸>?mode=labels|base|finetune → 칸 라벨과 같은 형식 (결과는 cv/pipeline/runs/_tile_detect 에 저장)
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

// 사람마다 다른 값(포트·백엔드 주소)은 frontend/.env.local 에 둔다 (git 에 안 올라감). 없으면 아래 기본값.
//   VITE_PORT=5180   VITE_API_TARGET=http://127.0.0.1:8000
const env = loadEnv(process.env.NODE_ENV ?? "development", fileURLToPath(new URL(".", import.meta.url)), "");

export default defineConfig({
  plugins: [react(), supervisorRuns(), detectionNode()],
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
    proxy: {
      "/ollama": {
        target: "http://localhost:11434",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/ollama/, ""),
      },
      "/api": {
        target: env.VITE_API_TARGET || "http://localhost:8000",
        changeOrigin: true,
        ws: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
