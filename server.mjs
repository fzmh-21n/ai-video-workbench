import { parseImageModelCatalog } from "./src/imageModelDiscovery.js";
import express from "express";
import multer from "multer";
import COS from "cos-nodejs-sdk-v5";
import path from "node:path";
import crypto from "node:crypto";
import { Readable, pipeline } from "node:stream";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import {
  clearedSessionCookie,
  cookieValue,
  createSessionToken,
  renewSessionToken,
  sessionCookie,
  verifyLoginCredentials,
  verifySessionToken,
} from "./serverAuth.mjs";
import {
  LWAIGC_VIDEO_MODELS,
  isLwaigcDqModel,
  lwaigcLimitIssue,
  lwaigcPromptIssue,
  lwaigcReferencePrompt,
  lwaigcSelectedResolution,
  lwaigcVideoPayload,
} from "./src/lwaigcCatalog.js";
import {
  MEAICC_VIDEO_MODELS,
  meaiccLimitIssue,
  meaiccVideoPayload,
} from "./src/meaiccCatalog.js";
import {
  AUTOMATIC_UPLOAD_SERVICES,
  configuredUploadRetryDelay,
  createUploadCircuitBreaker,
  isMaxforaiUploadedAssetUrl,
  mediaUploadMode,
  requiresProviderAssetUpload,
  tmpfilesDirectUrl,
} from "./src/uploadPolicy.js";
import { normalizeApiKey } from "./src/apiKey.js";
import { matchSeedanceSubmission, seedanceReplayAllowed, seedanceSubmissionJournal, seedanceTaskHistory } from "./src/seedanceSubmissionRecovery.js";
import { ziyuJobFrom, ziyuJobPayload, ziyuModels, ziyuTaskId } from "./src/ziyuCatalog.js";
import {
  GLOBAL_AIOPC_BASE_URL,
  GLOBAL_AIOPC_MODELS,
  globalAiOpcCreatePath,
  globalAiOpcPayload,
  globalAiOpcStatusPath,
} from "./src/globalAiOpcCatalog.js";
import {
  MAXFORAI_FT_933_MODEL,
  MAXFORAI_VIDEO_MODELS,
  maxforaiModels,
  maxforaiReferencePrompt,
  maxforaiVideoPayload,
} from "./src/maxforaiCatalog.js";
import {
  CANSEEDREAM_IMAGE_MODELS,
  FMGO_IMAGE_MODELS,
  QIQI_IMAGE_BASE_URL,
  QIQI_IMAGE_MODELS,
  canSeeDreamImagePayload,
  fmgoGeminiImagePayload,
  fmgoGptImagePayload,
  isFmgoGeminiImageModel,
  isFmgoGptImageModel,
  qiqiImagePayload,
} from "./src/imageCatalog.js";
import { CLMM_BASE_URL, CLMM_PRICING_URL, clmmLimitIssue, clmmModels, clmmVideoPayload } from "./src/clmmCatalog.js";
import { PIDOI_BASE_URL, PIDOI_MODELS, pidoiLimitIssue, pidoiVideoPayload } from "./src/pidoiCatalog.js";
import {
  FMGO_K20_FAST_MODEL,
  FMGO_V25_MODEL,
  fmgoK20FastPayload,
  fmgoV25ModelName,
  fmgoV25Payload,
  isFmgoK20FastModel,
  isFmgoV25Model,
} from "./src/fmgoCatalog.js";
import {
  AIYRX_BASE_URL,
  AIYRX_VIDEO_MODELS,
  aiyrxModels,
  aiyrxVideoPayload,
} from "./src/aiyrxCatalog.js";
import {
  PANDA626_BASE_URL,
  seedanceVideoBaseUrl,
  seedanceVideoRetryDelay,
  seedanceVideoModels,
  seedanceVideoPayload,
} from "./src/seedanceVideoCatalog.js";
import { UNMAU_BASE_URL, unmauCatalog, unmauVideoPayload } from "./src/unmauCatalog.js";
import {
  SUANLIAI_BASE_URL,
  SUANLIAI_VIDEO_MODELS,
  suanliaiCatalog,
  suanliaiReferencePrompt,
  suanliaiRoutes,
  suanliaiUploadPath,
  suanliaiVideoPayload,
} from "./src/suanliaiCatalog.js";
import { prepareUnmauImage } from "./src/unmauImage.js";
import { BAILING_BASE_URL, bailingModels, bailingVideoPayload } from "./src/bailingCatalog.js";
import { HUAJING_BASE_URL, huajingCapability, huajingInputIssue, huajingTaskForm, huajingTaskResult, huajingCreateWithRecovery } from "./src/huajingCatalog.js";
import { BAOJU_BASE_URL, baojuModels, baojuPayload, baojuInputIssue, baojuTaskResult } from "./src/baojuCatalog.js";
import { normalizedTaskProgress } from "./src/taskProgress.js";
import { taskFailureDetails } from "./src/upstreamTaskFailure.js";
import { friendlyUpstreamError } from "./src/upstreamError.js";
import {
  diagnosticIdentity,
  filterDiagnosticEntries,
  sanitizeDiagnostic,
} from "./serverDiagnostics.mjs";
import { capabilityLimitIssue, submissionTimeoutForAdapter } from "./src/providerCatalog.js";
import { buildCosSignedReadUrl, cosFingerprintKey, cosPublicUrl, cosSignedReadKey, normalizeCosConfig } from "./src/cosStorage.js";
import { faceScreenRouter } from "./serverFaceScreen.mjs";
import { textServiceRouter } from "./serverTextService.mjs";
import { createDramaTrafficService, dramaTrafficRouter } from "./serverDramaTraffic.mjs";
import {
  directTaskContentPaths,
  requiresOriginalTaskKey,
  shouldRejectUnfinishedVideo,
} from "./src/taskContent.js";

// 与飞猫最新插件保持一致：本地中转服务不继承梯子/环境代理。
// 只影响本工作台进程，不会改动 Windows 或浏览器的代理设置。
for (const key of [
  "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY",
  "http_proxy", "https_proxy", "all_proxy",
]) delete process.env[key];
process.env.NO_PROXY = "*";
process.env.no_proxy = "*";

const app = express();
const rootDir = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 8787);
const dataDir = path.join(rootDir, ".workbench-data");
const uploadDir = path.join(dataDir, "uploads");
const diagnosticLogPath = path.join(dataDir, "diagnostics.jsonl");
const cosConfigPath = path.join(dataDir, "cos-config.json");
const fmgoResultCachePath = path.join(dataDir, "fmgo-result-cache.json");
const imageTaskJournalPath = path.join(dataDir, "image-task-journal.jsonl");
const imageResultDir = path.join(dataDir, "image-results");
const unmauImageCacheDir = path.join(dataDir, "unmau-image-cache");
const automaticUploadServices = AUTOMATIC_UPLOAD_SERVICES;
const automaticUploadCircuit = createUploadCircuitBreaker({ failureThreshold: 2 });
mkdirSync(dataDir, { recursive: true });
mkdirSync(uploadDir, { recursive: true });
mkdirSync(imageResultDir, { recursive: true });

function cosConfig() {
  try { return normalizeCosConfig(JSON.parse(readFileSync(cosConfigPath, "utf8"))); } catch { return null; }
}

function recoveredFmgoVideoUrl(taskId) {
  try {
    const cache = JSON.parse(readFileSync(fmgoResultCachePath, "utf8"));
    const value = String(cache?.[taskId] || "").trim();
    return value ? publicUrl(value, "飞猫后台视频地址").toString() : null;
  } catch {
    return null;
  }
}

function imageTaskJournalEntries() {
  try {
    return readFileSync(imageTaskJournalPath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function saveImageTaskRecord(record) {
  appendFileSync(imageTaskJournalPath, `${JSON.stringify(record)}\n`);
}

function recentImageTaskRecords(config) {
  const fingerprint = apiKeyFingerprint(config.apiKey);
  const seen = new Set();
  const records = [];
  for (const record of imageTaskJournalEntries().reverse()) {
    if (record.adapter !== config.adapter || record.baseUrl !== config.baseUrl) continue;
    if (record.apiKeyFingerprint && record.apiKeyFingerprint !== fingerprint) continue;
    if (!record.id || seen.has(record.id)) continue;
    seen.add(record.id);
    const { apiKeyFingerprint: _fingerprint, baseUrl: _baseUrl, adapter: _adapter, ...publicRecord } = record;
    records.push(publicRecord);
    if (records.length >= 300) break;
  }
  return records;
}

function diagnosticEntries() {
  try {
    return readFileSync(diagnosticLogPath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function rotateDiagnosticLog() {
  try {
    if (statSync(diagnosticLogPath).size <= 8 * 1024 * 1024) return;
    const retained = diagnosticEntries().slice(-4000);
    writeFileSync(diagnosticLogPath, `${retained.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
  } catch {}
}

function writeDiagnostic(req, stage, details = {}) {
  const identity = diagnosticIdentity(req);
  const startedAt = Number(req.diagnostic?.startedAt || Date.now());
  const modelHeader = String(req.get("x-api-model") || "");
  let model = modelHeader;
  try { model = decodeURIComponent(modelHeader); } catch {}
  const knownSecrets = [req.get("x-api-key"), req.get("x-media-upload-key")]
    .map((value) => String(value || "").trim())
    .filter(Boolean);
  const normalizedApiKey = normalizeApiKey(req.get("x-api-key"));
  const entry = sanitizeDiagnostic({
    timestamp: new Date().toISOString(),
    source: "server",
    ...identity,
    stage,
    elapsedMs: Date.now() - startedAt,
    model,
    apiKeyFingerprint: normalizedApiKey
      ? crypto.createHash("sha256").update(normalizedApiKey).digest("hex").slice(0, 12)
      : "",
    ...details,
  }, "", knownSecrets);
  try {
    appendFileSync(diagnosticLogPath, `${JSON.stringify(entry)}\n`);
    rotateDiagnosticLog();
  } catch {}
  if (req.diagnostic) req.diagnostic.lastStage = stage;
  return entry;
}

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, callback) =>
      callback(null, `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${path.extname(file.originalname)}`),
  }),
  limits: { fileSize: 100 * 1024 * 1024, files: 50, fields: 200 },
});

const FMGO_MODELS = [
  "grok-1.5-fast",
  "grok-1.5",
  "sora-2",
  "sora-2-pro",
  "veo-3.1",
  "veo-3.1-fast",
  "omni",
  "feimiao-v2",
  "feimiao-v2-fast",
  "ss-v2",
  "ss-v2-fast",
  "feimiao-v2-431",
  "feimiao-v2-431-fast",
  FMGO_K20_FAST_MODEL,
  FMGO_V25_MODEL,
];

const FMGO_CHAT_MODELS = new Set([
  "sora-2",
  "sora-2-pro",
  "veo-3.1",
  "veo-3.1-fast",
  "feimiao-v2",
  "feimiao-v2-fast",
  "ss-v2",
  "ss-v2-fast",
]);

const FMGO_SORA_VIDEO_MODELS = new Set([
  "omni",
  "feimiao-v2-431",
  "feimiao-v2-431-fast",
  FMGO_V25_MODEL,
]);

const PAIPU_MODELS = [
  "lec-grok-video-1-5",
  "lec-seedance-2-0-933-stable",
  "lec-seedance-2-0-fast-431-720p",
  "lec-seedance-2-0-full-431-720p",
  "lec-seedance-2-0-mini-431-480p",
  "lec-seedance-2-0-fast-933-720p",
  "lec-seedance-2-0-full-933-480p",
  "lec-seedance-2-0-full-933-1080p",
  "lec-seedance-2-0-full-933-720p-mx",
  "lec-seedance-2-0-super-933-1080p",
  "lec-ac-seedance-900-720p",
  "lec-seedance-2-0",
  "lec-seedance-videos-standard",
  "lec-seedance-videos-fast",
  "lec-seedance-videos-mini",
  "lec-seedance-videos-stable",
  "lec-seedance-videos-stable-fast",
  "lec-seedance-videos-stable-mini",
  "lec-dj-video-v1",
  "lec-vm-sd2-full-night-720",
  "lec-vm-sd2-full-flex-720",
  "lec-seedance-2-5",
  "lec-vm-sd25-full-720",
];

const VIRALEE_MODELS = [
  "viraldance",
  "viraldance-fast",
  "viraldance900",
  "viralhorse-5s",
  "viralhorse-10s",
  "viraldance921",
  "viraldance921-fast",
  "viraldance921-2.0",
  "viraldance933",
  "viraldance933-fast",
  "viraldance2.5-30",
  "sora-2-landscape-8s",
  "sora-2-landscape-12s",
  "sora-2-portrait-8s",
  "sora-2-portrait-12s",
];

const CANSEEDREAM_ROUTES = ["kele_pool", "tc_pool", "shutiao_pool", "lajiao_pool", "yingtao_pool"];

const secretPath = path.join(dataDir, "job-secret");
if (!existsSync(secretPath))
  writeFileSync(secretPath, crypto.randomBytes(48).toString("hex"), { mode: 0o600 });
const jobSecret = readFileSync(secretPath, "utf8").trim();
const loginUsername = String(process.env.WORKBENCH_USERNAME || "").trim();
const loginPassword = String(process.env.WORKBENCH_PASSWORD || "");
const loginConfigured = Boolean(loginUsername && loginPassword);
const loginAttempts = new Map();
const completedVideoUrls = new Map();

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function isPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^(fc|fd|fe80):/i.test(host)
  );
}

function publicUrl(value, label = "URL") {
  let parsed;
  try {
    parsed = new URL(String(value || "").trim());
  } catch {
    throw httpError(400, `${label} 无效`);
  }
  if (!["https:", "http:"].includes(parsed.protocol) || isPrivateHost(parsed.hostname))
    throw httpError(400, `${label} 必须是公网 HTTP(S) 地址`);
  return parsed;
}

function baseUrl(value) {
  const parsed = publicUrl(value, "Base URL");
  if (parsed.protocol !== "https:") throw httpError(400, "Base URL 必须使用 HTTPS");
  return parsed.origin;
}

function inferAdapter(url) {
  const host = new URL(url).hostname.toLowerCase();
  if (host === "api.fmgo.top") return "fmgo";
  if (host === "api.paipu.net") return "paipu";
  if (host === "api.viralee.top") return "viralee";
  if (host === "canseedream.com" || host === "see.ximeiedu.org") return "canseedream";
  if (host === "ai.lwaigc.cn") return "lwaigc";
  if (host === "api.meaicc.com") return "meaicc";
  if (host === "ziyuai.vip" || host === "www.ziyuai.vip") return "ziyuai";
  if (host === "zcbservice.aizfw.cn" || host === "docs.globalaiopc.com" || host === "api.globalaiopc.com") return "globalaiopc";
  if (host === "maxforai.top" || host === "www.maxforai.top") return "maxforai";
  if (host === "clmm-mall.top" || host === "www.clmm-mall.top") return "clmm";
  if (host === "pidoi.com" || host === "www.pidoi.com") return "pidoi";
  if (host === "api.aiyrx.xyz") return "aiyrx";
  if (host === "772808.xyz") return "seedancevideo";
  if (host === "panda626.com" || host === "www.panda626.com") return "seedancevideo";
  if (host === "newapis.unmau.com") return "unmau";
  if (host === "suanliai.top" || host === "www.suanliai.top") return "suanliai";
  if (host === "bailingapi.top" || host === "www.bailingapi.top") return "bailing";
  if (host === "video.huajings.online") return "huajing";
  if (host === "aimjbbb.cn") return "baoju";
  return "newapi";
}

function providerConfig(req, requireModel = true, scope = "video") {
  let resolvedBaseUrl = baseUrl(req.get("x-api-base-url"));
  const apiKey = normalizeApiKey(req.get("x-api-key"));
  const encodedModel = String(req.get("x-api-model") || "").trim();
  let model = encodedModel;
  try { model = decodeURIComponent(encodedModel); } catch {}
  const requestedAdapter = String(req.get("x-api-adapter") || "").trim();
  const adapter = ["fmgo", "paipu", "viralee", "canseedream", "lwaigc", "meaicc", "ziyuai", "globalaiopc", "maxforai", "clmm", "pidoi", "aiyrx", "seedancevideo", "unmau", "suanliai", "bailing", "huajing", "baoju", "qiqi", "newapi"].includes(requestedAdapter)
    ? requestedAdapter
    : inferAdapter(resolvedBaseUrl);
  // canseedream.com 目前会 301 跳转至 see.ximeiedu.org。跨域跳转会按
  // Fetch 安全规则移除 Authorization，导致正确的 SK 也被上游判为缺失。
  // 同时兼容用户浏览器里已经保存的旧地址，直接改用当前官方接口域名。
  if (adapter === "canseedream" && new URL(resolvedBaseUrl).hostname === "canseedream.com")
    resolvedBaseUrl = "https://see.ximeiedu.org";
  if (adapter === "globalaiopc") resolvedBaseUrl = GLOBAL_AIOPC_BASE_URL;
  if (adapter === "clmm") resolvedBaseUrl = CLMM_BASE_URL;
  if (adapter === "pidoi") resolvedBaseUrl = PIDOI_BASE_URL;
  if (adapter === "aiyrx") resolvedBaseUrl = AIYRX_BASE_URL;
  if (adapter === "seedancevideo") resolvedBaseUrl = seedanceVideoBaseUrl(resolvedBaseUrl);
  if (adapter === "unmau") resolvedBaseUrl = UNMAU_BASE_URL;
  if (adapter === "suanliai") resolvedBaseUrl = SUANLIAI_BASE_URL;
  if (adapter === "bailing") resolvedBaseUrl = BAILING_BASE_URL;
  if (adapter === "huajing") resolvedBaseUrl = HUAJING_BASE_URL;
  if (adapter === "baoju") resolvedBaseUrl = BAOJU_BASE_URL;
  // Image profiles may override QIQI's public HTTPS origin, just like FMGO/CanSeeDream.
  // Keep the existing fixed-origin behavior for all video/general callers.
  if (adapter === "qiqi" && scope !== "image") resolvedBaseUrl = QIQI_IMAGE_BASE_URL;
  const rawUploadUrl = String(req.get("x-media-upload-url") || "").trim();
  const mediaUploadUrl = adapter === "maxforai"
    ? `${resolvedBaseUrl}/v1/assets`
    : rawUploadUrl
      ? publicUrl(rawUploadUrl, "素材上传地址").toString()
      : adapter === "lwaigc"
      ? `${resolvedBaseUrl}/v1/assets`
      : adapter === "ziyuai"
        ? `${resolvedBaseUrl}/api/v1/uploads`
      : adapter === "aiyrx"
        ? `${resolvedBaseUrl}/v1/assets`
      : adapter === "seedancevideo"
        ? `${resolvedBaseUrl}/v1/uploads/images`
      : adapter === "unmau"
        ? `${resolvedBaseUrl}/v1/materials`
      : adapter === "suanliai" && suanliaiUploadPath(model)
        ? `${resolvedBaseUrl}${suanliaiUploadPath(model)}`
      : "";
  const requestedMediaUploadKey = normalizeApiKey(req.get("x-media-upload-key"));
  const mediaUploadKey = ["lwaigc", "maxforai"].includes(adapter)
    ? apiKey
    : requestedMediaUploadKey || apiKey;
  if (!apiKey) throw httpError(400, "请填写 API Key");
  if (requireModel && !model) throw httpError(400, "请选择模型");
  return { baseUrl: resolvedBaseUrl, apiKey, model, adapter, mediaUploadUrl, mediaUploadKey };
}

function authHeaders(config, extra = {}) {
  return { Authorization: `Bearer ${config.apiKey}`, ...extra };
}

const retryableStatuses = new Set([408, 425, 429, 433, 500, 502, 503, 504, 520, 522, 523, 524]);
const retryableMethods = new Set(["GET", "HEAD", "OPTIONS"]);

function retryDelay(attempt, response, url) {
  if (url && new URL(url).origin === PANDA626_BASE_URL) return seedanceVideoRetryDelay(response?.headers?.get("retry-after"), Math.min(15000, 2000 * (2 ** attempt)));
  const retryAfter = Number(response?.headers?.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(10_000, retryAfter * 1000);
  return Math.min(5000, 500 * (2 ** attempt));
}

let pandaNextRequestAt = 0;

async function upstream(url, options = {}, timeoutMs = 180_000) {
  const method = String(options.method || "GET").toUpperCase();
  const maxAttempts = retryableMethods.has(method) ? 3 : 1;
  let lastError;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      // Panda626 的上传、提交和查询共用账号限流；本机将鉴权请求错开。
      if (new URL(url).origin === PANDA626_BASE_URL && options.headers?.Authorization) {
        const now = Date.now();
        const wait = Math.max(0, pandaNextRequestAt - now);
        pandaNextRequestAt = Math.max(now, pandaNextRequestAt) + 550;
        if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      }
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
      if (attempt + 1 < maxAttempts && retryableStatuses.has(response.status)) {
        await response.body?.cancel().catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, retryDelay(attempt, response, url)));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt + 1 >= maxAttempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelay(attempt, undefined, url)));
    }
  }
  throw lastError || new Error("上游请求失败");
}

async function readJson(response) {
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { message: text || `HTTP ${response.status}` };
  }
  if (!response.ok) {
    let message =
      body?.error?.message || body?.error || body?.message || body?.detail || `上游返回 HTTP ${response.status}`;
    if (response.status === 433) {
      message = `HTTP 433：网络代理或连接链路异常。工作台已启用直连防丢包，请稍后重试。${message ? ` ${message}` : ""}`;
    }
    const error = httpError(response.status, friendlyUpstreamError(message));
    if (response.headers.get("retry-after")) error.retryAfterMs = seedanceVideoRetryDelay(response.headers.get("retry-after"), 0);
    throw error;
  }
  return body;
}

function fallbackModels(adapter) {
  return adapter === "fmgo"
    ? FMGO_MODELS
    : adapter === "paipu"
      ? PAIPU_MODELS
      : adapter === "viralee"
        ? VIRALEE_MODELS
        : adapter === "canseedream"
          ? CANSEEDREAM_ROUTES
          : adapter === "lwaigc"
            ? LWAIGC_VIDEO_MODELS
            : adapter === "meaicc"
              ? MEAICC_VIDEO_MODELS
              : adapter === "globalaiopc"
                ? GLOBAL_AIOPC_MODELS
                : adapter === "maxforai"
                  ? MAXFORAI_VIDEO_MODELS
                : adapter === "pidoi"
                  ? PIDOI_MODELS
                : adapter === "aiyrx"
                  ? AIYRX_VIDEO_MODELS
                : adapter === "seedancevideo"
                  ? []
                : adapter === "suanliai"
                  ? SUANLIAI_VIDEO_MODELS
        : [];
}

function sign(value) {
  return crypto.createHmac("sha256", jobSecret).update(value).digest("base64url");
}

function apiKeyFingerprint(apiKey) {
  const normalized = normalizeApiKey(apiKey);
  return normalized ? crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 12) : "";
}

function encodeJob(job) {
  const payload = Buffer.from(JSON.stringify(job)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function decodeJob(token) {
  try {
    const [payload, signature, extra] = String(token).split(".");
    if (!payload || !signature || extra) throw new Error();
    const expected = Buffer.from(sign(payload));
    const actual = Buffer.from(signature);
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) throw new Error();
    const job = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!job?.taskId || !job?.baseUrl || !job?.adapter || !String(job.statusPath).startsWith("/"))
      throw new Error();
    return job;
  } catch {
    throw httpError(400, "任务 ID 无效或已被修改");
  }
}

function taskIdFrom(body) {
  return String(
    body?.id ||
      body?.task_id ||
      body?.cstask ||
      body?.task?.id ||
      body?.task?.cstask ||
      body?.data?.id ||
      body?.data?.task_id ||
      body?.data?.cstask ||
      body?.jobId ||
      body?.data?.jobId ||
      "",
  ).trim();
}

function normalizeStatus(value) {
  const status = String(value || "queued").toLowerCase();
  if (["completed", "succeeded", "success"].includes(status)) return "completed";
  if (["failed", "error", "cancelled", "canceled"].includes(status) || status.startsWith("failed:")) return "failed";
  if (["queued", "pending", "waiting", "submitted"].includes(status)) return "queued";
  return "processing";
}

function videoUrlsFrom(body, base) {
  const candidates = [
    body?.video?.url,
    body?.data?.video?.url,
    body?.video_url,
    body?.result_url,
    body?.url,
    body?.file_url,
    body?.download_url,
    body?.result?.video_url,
    typeof body?.object === "string" && /^https?:\/\//i.test(body.object) ? body.object : null,
    body?.metadata?.url,
    typeof body?.content === "string" ? body.content : null,
    body?.content?.video_url,
    body?.output?.url,
    body?.result?.url,
    body?.data?.video_url,
    body?.data?.result_url,
    body?.data?.url,
    body?.data?.metadata?.url,
    typeof body?.data?.content === "string" ? body.data.content : null,
    body?.data?.[0]?.url,
    body?.data?.[0]?.video_url,
    body?.previewUrl,
    body?.data?.previewUrl,
    body?.media?.download_url,
    body?.media?.preview_url,
  ];
  return [...new Set(candidates.flatMap((candidate) => {
    if (typeof candidate !== "string" || !candidate.trim()) return [];
    try { return [new URL(candidate, base).toString()]; } catch { return []; }
  }))];
}

function videoUrlFrom(body, base) {
  return videoUrlsFrom(body, base)[0] || null;
}

function imageUrlsFrom(body, base) {
  const direct = [
    body?.content?.image_url,
    body?.image_url,
    body?.result?.url,
    body?.result?.data,
    body?.data,
    body?.output?.url,
    body?.url,
  ].flatMap((candidate) => Array.isArray(candidate) ? candidate : [candidate]);
  const values = direct.flatMap((candidate) => {
    if (typeof candidate === "string") return [candidate];
    return [candidate?.url, candidate?.image_url, candidate?.b64_json ? `data:image/png;base64,${candidate.b64_json}` : null];
  });
  const message = body?.result?.choices?.[0]?.message?.content || body?.choices?.[0]?.message?.content;
  if (typeof message === "string") {
    values.push(...(message.match(/https?:\/\/[^\s)"']+|data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+/gi) || []));
  }
  return [...new Set(values.flatMap((candidate) => {
    if (typeof candidate !== "string" || !candidate.trim()) return [];
    if (/^data:image\//i.test(candidate)) return [candidate];
    try { return [new URL(candidate, base).toString()]; } catch { return []; }
  }))];
}

function dateText(value) {
  if (!value) return undefined;
  const date = typeof value === "number" ? new Date(value > 1e12 ? value : value * 1000) : new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleString("zh-CN", { hour12: false });
}

function safeNumber(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

function validateLwaigcLimits(config, meta, duration) {
  if (config.adapter !== "lwaigc") return;
  const issue = lwaigcLimitIssue(config.model, meta, duration);
  if (issue) throw httpError(400, issue);
}

function validateMeaiccLimits(config, meta, duration) {
  if (config.adapter !== "meaicc") return;
  const issue = meaiccLimitIssue(config.model, meta, duration);
  if (issue) throw httpError(400, issue);
}

function validateProviderLimits(config, meta, duration) {
  // 这些中转的能力由带当前 Key 的实时模型接口返回，服务端在创建阶段
  // 拿不到浏览器保存的动态表；保留前端实时校验并交给上游复核。
  if (["lwaigc", "meaicc", "newapi", "canseedream", "ziyuai", "aiyrx", "unmau", "bailing", "huajing", "baoju", "seedancevideo"].includes(config.adapter)) return;
  const issue = capabilityLimitIssue({ adapter: config.adapter, model: config.model }, meta, duration);
  if (issue) throw httpError(400, issue);
  if (config.adapter === "maxforai" && config.model === MAXFORAI_FT_933_MODEL) {
    const imageCount = meta.filter((item) => item.kind === "image").length;
    const audioCount = meta.filter((item) => item.kind === "audio").length;
    if (audioCount && !imageCount)
      throw httpError(400, `${MAXFORAI_FT_933_MODEL} 使用音频参考时必须同时提供至少 1 张图片`);
  }
}

function cleanupFiles(files) {
  for (const file of files || []) {
    try {
      unlinkSync(file.path);
    } catch {}
  }
}

function fileBytes(file) {
  if (Buffer.isBuffer(file?.buffer)) return file.buffer;
  if (!file?.path || !existsSync(file.path))
    throw httpError(400, `本地素材临时文件已丢失：${file?.originalname || "未知文件"}。请重新添加素材后再提交。`);
  const bytes = readFileSync(file.path);
  file.buffer = bytes;
  return bytes;
}

async function temporaryUploadAttempt(service, bytes, file, displayName) {
  const mimeType = file.mimetype || "application/octet-stream";
  if (service === "Uguu") {
    const form = new FormData();
    form.set("files[]", new Blob([bytes], { type: mimeType }), displayName);
    const response = await upstream("https://uguu.se/upload", { method: "POST", body: form }, 180_000);
    const text = await response.text();
    let body = {};
    try { body = JSON.parse(text); } catch {}
    const value = body?.files?.[0]?.url;
    if (response.ok && body?.success && /^https:\/\/[^/]+\.uguu\.se\//i.test(String(value || ""))) {
      return { status: response.status, url: publicUrl(value, "自动素材 URL").toString() };
    }
    throw Object.assign(new Error(`HTTP ${response.status}${body?.description ? ` ${body.description}` : ""}`), { status: response.status });
  }
  if (service === "Litterbox") {
    const form = new FormData();
    form.set("reqtype", "fileupload");
    form.set("time", "1h");
    form.set("fileToUpload", new Blob([bytes], { type: mimeType }), displayName);
    const response = await upstream(
      "https://litterbox.catbox.moe/resources/internals/api.php",
      { method: "POST", body: form },
      180_000,
    );
    const value = (await response.text()).trim();
    if (response.ok && /^https:\/\/litter\.catbox\.moe\//i.test(value)) {
      return { status: response.status, url: publicUrl(value, "自动素材 URL").toString() };
    }
    throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  }
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: mimeType }), displayName);
  const response = await upstream("https://tmpfiles.org/api/v1/upload", { method: "POST", body: form }, 180_000);
  const text = await response.text();
  let body = {};
  try { body = JSON.parse(text); } catch {}
  const value = body?.data?.url;
  if (response.ok && /^https:\/\/tmpfiles\.org\//i.test(String(value || ""))) {
    return { status: response.status, url: publicUrl(tmpfilesDirectUrl(value), "自动素材 URL").toString() };
  }
  throw Object.assign(new Error(`HTTP ${response.status}${body?.status ? ` ${body.status}` : ""}`), { status: response.status });
}

async function uploadTemporaryMedia(file, material = {}, req) {
  const displayName = String(material.name || file.originalname || "本地素材");
  const bytes = fileBytes(file);
  const errors = [];

  for (const service of automaticUploadServices) {
    if (automaticUploadCircuit.isOpen(service)) {
      writeDiagnostic(req, "temporary_upload_service_skipped", {
        service,
        fileName: displayName,
        reason: "本次服务运行中连续失败，已自动熔断",
      });
      errors.push(`${service}: 已熔断跳过`);
      continue;
    }
    const attemptStartedAt = Date.now();
    writeDiagnostic(req, "temporary_upload_attempt_started", { service, fileName: displayName, bytes: bytes.length });
    try {
      const result = await temporaryUploadAttempt(service, bytes, file, displayName);
      automaticUploadCircuit.recordSuccess(service);
      writeDiagnostic(req, "temporary_upload_attempt_completed", {
        service,
        fileName: displayName,
        durationMs: Date.now() - attemptStartedAt,
        status: result.status,
      });
      return result.url;
    } catch (error) {
      const circuitOpened = automaticUploadCircuit.recordFailure(service);
      writeDiagnostic(req, "temporary_upload_attempt_failed", {
        service,
        fileName: displayName,
        durationMs: Date.now() - attemptStartedAt,
        status: error?.status,
        error: error?.message || "连接失败",
        circuitOpened,
      });
      errors.push(`${service}: ${error?.message || "连接失败"}`);
    }
  }

  throw httpError(
    502,
    `自动临时转链失败：${displayName}。已尝试 ${automaticUploadServices.join("、")}。${errors.join("；")}。可以稍后重试，或填写自己的上传地址。`,
  );
}

const pandaAudioCosUploads = new Map();

async function uploadCosMedia(storage, file, material = {}, req, pandaAudioFormat) {
  const bytes = fileBytes(file);
  const displayName = String(material.name || file.originalname || "本地素材");
  const kind = ["image", "audio", "video"].includes(material.kind) ? material.kind : "file";
  const extension = pandaAudioFormat?.extension ?? path.extname(displayName || file.originalname || "").toLowerCase().replace(/[^.a-z0-9]/g, "");
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  const key = cosFingerprintKey({ kind, digest, extension });
  const url = cosPublicUrl(storage, key);
  if (!pandaAudioFormat) {
    await ensureCosObject(storage, file.mimetype, { key, digest, kind, displayName, bytes }, req);
    return url;
  }
  let pending = pandaAudioCosUploads.get(url);
  if (!pending) {
    pending = ensureCosObject(storage, pandaAudioFormat.contentType, { key, digest, kind, displayName, bytes }, req);
    pandaAudioCosUploads.set(url, pending);
  }
  try {
    await pending;
    return buildCosSignedReadUrl(storage, key, { now: Date.now() });
  } finally {
    if (pandaAudioCosUploads.get(url) === pending) pandaAudioCosUploads.delete(url);
  }
}

async function ensureCosObject(storage, contentType, { key, digest, kind, displayName, bytes }, req) {
  const startedAt = Date.now();
  writeDiagnostic(req, "cos_upload_started", { service: "Tencent COS", fileName: displayName, kind, bytes: bytes.length });
  try {
    const client = new COS({ SecretId: storage.secretId, SecretKey: storage.secretKey, Timeout: 300_000 });
    const exists = await new Promise((resolve, reject) => client.headObject({
      Bucket: storage.bucket,
      Region: storage.region,
      Key: key,
    }, (error) => {
      const status = Number(error?.statusCode || error?.status || 0);
      if (!error) return resolve(true);
      if (status === 404 || error?.code === "NoSuchKey" || error?.code === "NotFound") return resolve(false);
      return reject(error);
    }));
    if (exists) {
      writeDiagnostic(req, "cos_upload_reused", {
        service: "Tencent COS",
        fileName: displayName,
        kind,
        bytes: bytes.length,
        fingerprint: digest,
        durationMs: Date.now() - startedAt,
      });
      return;
    }
    await new Promise((resolve, reject) => client.putObject({
      Bucket: storage.bucket,
      Region: storage.region,
      Key: key,
      Body: bytes,
      ContentType: contentType || "application/octet-stream",
    }, (error, data) => error ? reject(error) : resolve(data)));
    writeDiagnostic(req, "cos_upload_completed", {
      service: "Tencent COS",
      fileName: displayName,
      kind,
      bytes: bytes.length,
      fingerprint: digest,
      durationMs: Date.now() - startedAt,
    });
  } catch (error) {
    const status = Number(error?.statusCode || error?.status || 500);
    const message = error?.error?.Message || error?.message || error?.code || "COS 上传失败";
    writeDiagnostic(req, "cos_upload_failed", {
      service: "Tencent COS",
      fileName: displayName,
      kind,
      durationMs: Date.now() - startedAt,
      status,
      error: message,
    });
    throw httpError(status, `腾讯云 COS 上传失败：${message}`);
  }
}

function isPandaAudio(config, kind, file) {
  return config.adapter === "seedancevideo" && config.baseUrl === PANDA626_BASE_URL
    && (kind === "audio" || String(file?.mimetype || "").startsWith("audio/"));
}

function pandaAudioFormat(bytes) {
  const header = (start, end) => bytes.toString("latin1", start, end);
  if (["RIFF", "RF64", "BW64", "RIFX"].includes(header(0, 4)) && header(8, 12) === "WAVE")
    return { extension: ".wav", contentType: "audio/wav" };
  if (header(0, 4) === "fLaC") return { extension: ".flac", contentType: "audio/flac" };
  if (header(0, 4) === "FORM" && ["AIFF", "AIFC"].includes(header(8, 12)))
    return { extension: ".aiff", contentType: "audio/aiff" };
  if (header(4, 8) === "ftyp" && ["M4A ", "M4B "].includes(header(8, 12)))
    return { extension: ".m4a", contentType: "audio/mp4" };
  if (header(0, 4) === "OggS" && bytes[26]) {
    const packet = 27 + bytes[26];
    if (header(packet, packet + 8) === "OpusHead" || (bytes[packet] === 1 && header(packet + 1, packet + 7) === "vorbis")
      || header(packet, packet + 8) === "Speex   ")
      return { extension: ".ogg", contentType: "audio/ogg" };
  }
  if (bytes.length >= 7 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0 && (bytes[2] & 0x3c) < 0x34)
    return { extension: ".aac", contentType: "audio/aac" };
  const mp3Frame = bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2
    && (bytes[1] & 0x18) !== 0x08 && (bytes[2] & 0xf0) !== 0xf0 && (bytes[2] & 0x0c) !== 0x0c;
  const mp3Tag = bytes.length >= 10 && header(0, 3) === "ID3" && bytes[3] >= 2 && bytes[3] <= 4
    && bytes.subarray(6, 10).every((byte) => byte < 0x80);
  if (mp3Frame || mp3Tag) return { extension: ".mp3", contentType: "audio/mpeg" };
  return null;
}

async function verifyPandaAudioUrl(url, extension) {
  let response;
  let reader;
  try {
    response = await fetch(url, {
      redirect: "manual",
      headers: { Range: "bytes=0-511" },
      signal: AbortSignal.timeout(10_000),
    });
    if (![200, 206].includes(response.status))
      throw httpError(response.status, `COS 直链读取失败（HTTP ${response.status}）`);
    if (!/^audio\//i.test(response.headers.get("content-type") || "") || !response.body)
      throw httpError(422, "COS 直链返回的内容类型不是音频");
    reader = response.body.getReader();
    const bytes = Buffer.alloc(512);
    let length = 0;
    while (length < bytes.length) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, bytes.length - length);
      bytes.set(chunk, length);
      length += chunk.length;
    }
    if (pandaAudioFormat(bytes.subarray(0, length))?.extension !== extension)
      throw httpError(422, "COS 直链返回的文件头与音频格式不符");
  } catch (error) {
    if (error.status) throw error;
    throw httpError(502, error.name === "TimeoutError" ? "COS 音频直链读取超时" : "COS 音频直链无法读取");
  } finally {
    await (reader ? reader.cancel() : response?.body?.cancel())?.catch(() => {});
  }
}

async function preparePandaAudio(storage, file, material, req) {
  const name = material.name || file?.originalname || material.tag || "未命名音频";
  try {
    if (!storage) throw httpError(400, "请先在工作台配置腾讯云 COS");
    const cached = material.url && cosSignedReadKey(storage, material.url);
    let link;
    let extension;
    if (cached && /^workbench\/audio\/[a-f0-9]{64}\.(wav|mp3|m4a|aac|flac|ogg|aiff)$/.test(cached.key)) {
      extension = path.extname(cached.key);
      link = cached.expiresAt > Date.now() + 5 * 60_000
        ? { url: material.url, expiresAt: cached.expiresAt }
        : buildCosSignedReadUrl(storage, cached.key, { now: Date.now() });
      try {
        await verifyPandaAudioUrl(link.url, extension);
      } catch (error) {
        if (link.url !== material.url || ![401, 403].includes(error.status)) throw error;
        link = buildCosSignedReadUrl(storage, cached.key, { now: Date.now() });
        await verifyPandaAudioUrl(link.url, extension);
      }
    } else {
      if (!file) throw httpError(400, "请重新添加本地音频文件");
      const format = pandaAudioFormat(fileBytes(file));
      if (!format) throw httpError(422, "无法识别音频文件格式");
      extension = format.extension;
      link = await uploadCosMedia(storage, file, { ...material, kind: "audio" }, req, format);
      await verifyPandaAudioUrl(link.url, extension);
    }
    writeDiagnostic(req, "panda_audio_cos_verified", { fileName: name, extension });
    return { ...link, uploadMode: "panda-audio-cos" };
  } catch (error) {
    throw httpError(error.status >= 400 && error.status < 500 ? 422 : 502,
      `Panda 参考音频「${name}」：${error.message}。本次未提交生成`);
  }
}

async function uploadAiyrxAsset(config, file, material = {}, req) {
  const bytes = fileBytes(file);
  const displayName = String(material.name || file.originalname || "本地素材");
  const kind = ["image", "audio", "video"].includes(material.kind) ? material.kind : "image";
  const idempotencyKey = `asset_${crypto.createHash("sha256")
    .update(kind)
    .update("\0")
    .update(displayName)
    .update("\0")
    .update(bytes)
    .digest("hex")}`;
  const request = () => {
    const form = new FormData();
    form.set("kind", kind);
    form.set("file", new Blob([bytes], { type: file.mimetype || "application/octet-stream" }), displayName);
    return upstream(config.mediaUploadUrl, {
      method: "POST",
      headers: authHeaders(config, { "Idempotency-Key": idempotencyKey }),
      body: form,
    }, 180_000);
  };
  const startedAt = Date.now();
  writeDiagnostic(req, "configured_upload_started", {
    service: "aiyrx",
    fileName: displayName,
    bytes: bytes.length,
    kind,
  });
  try {
    let response;
    try {
      response = await request();
    } catch {
      response = await request();
    }
    const body = await readJson(response);
    const assetId = String(body?.id || body?.asset_id || body?.data?.id || body?.data?.asset_id || "").trim();
    if (!assetId) throw httpError(502, `AIYRX 素材上传成功但没有返回 asset_id：${displayName}`);
    writeDiagnostic(req, "configured_upload_completed", {
      service: "aiyrx",
      fileName: displayName,
      durationMs: Date.now() - startedAt,
      status: response.status,
    });
    return { assetId };
  } catch (error) {
    writeDiagnostic(req, "configured_upload_failed", {
      service: "aiyrx",
      fileName: displayName,
      durationMs: Date.now() - startedAt,
      status: error?.status || 500,
      error: error?.message || "素材上传失败",
    });
    throw error;
  }
}

async function importAiyrxAsset(config, value, material = {}, req) {
  const source = publicUrl(value, "素材 URL");
  const kind = ["image", "audio", "video"].includes(material.kind) ? material.kind : "image";
  const maximumBytes = { image: 64, audio: 128, video: 512 }[kind] * 1024 * 1024;
  const response = await upstream(source, { headers: { Accept: "*/*" } }, 180_000);
  if (!response.ok) {
    const status = response.status;
    await response.body?.cancel().catch(() => {});
    throw httpError(status, `AIYRX 无法读取公网素材（HTTP ${status}）：${material.name || source.pathname}`);
  }
  const declaredBytes = Number(response.headers.get("content-length") || 0);
  if (declaredBytes > maximumBytes) {
    await response.body?.cancel().catch(() => {});
    throw httpError(413, `AIYRX ${kind === "image" ? "图片" : kind === "audio" ? "音频" : "视频"}素材超过上传大小上限`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maximumBytes) throw httpError(413, "AIYRX 公网素材超过上传大小上限");
  const fileName = String(material.name || path.basename(source.pathname) || `${kind}-reference`);
  return uploadAiyrxAsset(config, {
    buffer: bytes,
    originalname: fileName,
    mimetype: response.headers.get("content-type")?.split(";")[0] || "application/octet-stream",
  }, { ...material, kind, name: fileName }, req);
}

const huajingFolderPromises = new Map();

async function huajingLiveCapability(config, model = config.model) {
  const body = await readJson(await upstream(`${config.baseUrl}/v1/capabilities?model=${encodeURIComponent(model)}`, { headers: authHeaders(config) }));
  if (body.ok !== true || !body.capabilities) throw httpError(502, body.message || body.error || "华镜没有返回模型能力");
  return body.capabilities;
}

async function uploadHuajingMaterial(config, file, material) {
  const bytes = fileBytes(file);
  if (material.kind && material.kind !== "image") return { file: { buffer: bytes, size: bytes.length, originalname: file.originalname, mimetype: file.mimetype }, bytes: bytes.length };
  const cacheKey = `${config.baseUrl}\n${apiKeyFingerprint(config.apiKey)}`;
  if (!huajingFolderPromises.has(cacheKey)) {
    const promise = (async () => {
      const library = await readJson(await upstream(`${config.baseUrl}/v1/library?limit=1`, { headers: authHeaders(config) }));
      if (library.ok === false) throw httpError(502, library.error || "华镜素材库查询失败");
      const existing = library.folders?.find((folder) => folder.name === "AI视频工作台");
      if (existing?.id) return existing.id;
      const body = await readJson(await upstream(`${config.baseUrl}/v1/library/folders`, {
        method: "POST", headers: authHeaders(config, { "Content-Type": "application/json" }), body: JSON.stringify({ name: "AI视频工作台" }),
      }));
      if (!body.ok || !body.id) throw httpError(502, body.error || "华镜素材文件夹创建失败");
      return body.id;
    })();
    huajingFolderPromises.set(cacheKey, promise);
    promise.catch(() => huajingFolderPromises.delete(cacheKey));
  }
  const form = new FormData();
  form.append("folderId", await huajingFolderPromises.get(cacheKey));
  form.append("image", new Blob([bytes], { type: file.mimetype }), file.originalname);
  const body = await readJson(await upstream(`${config.baseUrl}/v1/library/assets`, { method: "POST", headers: authHeaders(config), body: form }, 120_000));
  if (!body.ok || !body.asset?.id) throw httpError(502, body.error || "华镜图片上传没有返回素材 ID");
  return { assetId: body.asset.id, bytes: bytes.length, url: "" };
}

async function uploadMedia(config, file, material = {}, req) {
  if (config.adapter === "huajing") return uploadHuajingMaterial(config, file, material);
  if (config.adapter === "aiyrx") return uploadAiyrxAsset(config, file, material, req);
  const storage = cosConfig();
  if (isPandaAudio(config, material.kind, file)) return preparePandaAudio(storage, file, material, req);
  if (storage && !requiresProviderAssetUpload(config.adapter)) return uploadCosMedia(storage, file, material, req);
  if (mediaUploadMode(config, file.mimetype) === "temporary") {
    return uploadTemporaryMedia(file, material, req);
  }
  const displayName = String(material.name || file.originalname || "本地素材");
  const originalBytes = fileBytes(file);
  if (config.adapter === "seedancevideo" && config.baseUrl === PANDA626_BASE_URL && originalBytes.length > 8 * 1024 * 1024)
    throw httpError(413, `Panda626 单张参考图片不能超过 8 MiB：${displayName}`);
  let uploadBytes = originalBytes;
  let uploadName = displayName;
  let uploadMimeType = file.mimetype || "application/octet-stream";
  if (config.adapter === "unmau" && (material.kind === "image" || uploadMimeType.startsWith("image/"))) {
    let prepared;
    try {
      prepared = await prepareUnmauImage({
        bytes: originalBytes,
        fileName: displayName,
        mimeType: uploadMimeType,
        cacheDir: unmauImageCacheDir,
      });
    } catch (error) {
      throw httpError(400, `Unmau 图片自动压缩失败：${displayName}。${error?.message || "无法读取图片"}`);
    }
    uploadBytes = prepared.bytes;
    uploadName = prepared.fileName;
    uploadMimeType = prepared.mimeType;
    if (prepared.compressed) {
      writeDiagnostic(req, "unmau_image_compressed", {
        service: config.adapter,
        fileName: displayName,
        originalBytes: originalBytes.length,
        compressedBytes: uploadBytes.length,
        cached: prepared.cached,
      });
    }
  } else if (config.adapter === "unmau" && originalBytes.length > 20 * 1024 * 1024) {
    throw httpError(413, `Unmau 单个素材不能超过 20 MB：${displayName}`);
  }
  const uploadStartedAt = Date.now();
  let uploadAttemptCount = 0;
  writeDiagnostic(req, "configured_upload_started", {
    service: config.adapter,
    fileName: displayName,
    bytes: uploadBytes.length,
    kind: material.kind || "",
  });
  try {
    if (config.adapter === "ziyuai") {
      const kind = ["image", "audio", "video"].includes(material.kind) ? material.kind : "image";
      const data = `data:${uploadMimeType};base64,${uploadBytes.toString("base64")}`;
      const payload = JSON.stringify({ files: [{ type: kind, name: displayName, data }] });
      const maxAttempts = 4;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        uploadAttemptCount = attempt;
        writeDiagnostic(req, "configured_upload_attempt_started", {
          service: config.adapter,
          fileName: displayName,
          attempt,
          maxAttempts,
        });
        const response = await upstream(config.mediaUploadUrl, {
          method: "POST",
          headers: authHeaders(config, { "Content-Type": "application/json" }),
          body: payload,
        }, 180_000);
        let body;
        try {
          body = await readJson(response);
        } catch (error) {
          if (response.status === 429 && attempt < maxAttempts) {
            const delayMs = configuredUploadRetryDelay(response.headers.get("retry-after"), attempt - 1);
            writeDiagnostic(req, "configured_upload_retry_wait", {
              service: config.adapter,
              fileName: displayName,
              status: response.status,
              attempt,
              nextAttempt: attempt + 1,
              delayMs,
              retryAfter: response.headers.get("retry-after") || "",
            });
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            continue;
          }
          throw error;
        }
        const value = body?.assets?.[0]?.url || body?.data?.assets?.[0]?.url;
        if (!value) throw httpError(502, `紫域 AI 素材上传成功但没有返回 URL：${displayName}`);
        writeDiagnostic(req, "configured_upload_completed", {
          service: config.adapter,
          fileName: displayName,
          durationMs: Date.now() - uploadStartedAt,
          status: response.status,
          attemptCount: attempt,
        });
        return publicUrl(value, "紫域 AI 素材 URL").toString();
      }
    }
    const form = new FormData();
    form.set("file", new Blob([uploadBytes], { type: uploadMimeType }), uploadName);
    if (config.adapter === "seedancevideo") form.set("originalName", displayName);
    const headers = { Authorization: `Bearer ${config.mediaUploadKey}` };
    const maxAttempts = config.adapter === "maxforai" || config.baseUrl === PANDA626_BASE_URL ? 4 : 1;
    let response;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      uploadAttemptCount = attempt;
      response = await upstream(
        config.mediaUploadUrl,
        { method: "POST", headers, body: form },
        180_000,
      );
      if (response.status !== 429 || attempt === maxAttempts) break;
      const delayMs = config.baseUrl === PANDA626_BASE_URL
        ? seedanceVideoRetryDelay(response.headers.get("retry-after"), 15000)
        : configuredUploadRetryDelay(response.headers.get("retry-after"), attempt - 1);
      writeDiagnostic(req, "configured_upload_retry_wait", {
        service: config.adapter,
        fileName: displayName,
        status: response.status,
        attempt,
        nextAttempt: attempt + 1,
        delayMs,
        retryAfter: response.headers.get("retry-after") || "",
      });
      await response.body?.cancel().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const body = await readJson(response);
    const value = body?.url || body?.data?.url || body?.data?.[0]?.url;
    if (!value) throw httpError(502, `素材上传成功但没有返回 URL：${displayName}`);
    const uploadedUrl = publicUrl(config.adapter === "unmau" ? new URL(value, config.baseUrl) : value, "素材 URL");
    if (config.adapter === "lwaigc") {
      const probe = await upstream(uploadedUrl, {
        headers: { Accept: "*/*", Range: "bytes=0-0" },
      }, 30_000);
      const probeStatus = probe.status;
      await probe.body?.cancel().catch(() => {});
      if (!probe.ok) throw httpError(502, `LWAIGC 返回的素材地址不可访问（HTTP ${probeStatus}）：${displayName}`);
    }
    writeDiagnostic(req, "configured_upload_completed", {
      service: config.adapter,
      fileName: displayName,
      durationMs: Date.now() - uploadStartedAt,
      status: response.status,
      attemptCount: uploadAttemptCount,
      sameCredential: config.mediaUploadKey === config.apiKey,
      assetUrlShape: {
        host: uploadedUrl.host,
        pathPrefix: uploadedUrl.pathname.split("/").filter(Boolean).slice(0, 3).join("/"),
        extension: path.extname(uploadedUrl.pathname).toLowerCase(),
        hasQuery: Boolean(uploadedUrl.search),
        expiresAt: signedUrlExpiresAt(uploadedUrl),
      },
      mediaType: String(body?.media_type || body?.data?.media_type || ""),
      temporary: Boolean(body?.temporary || body?.data?.temporary),
    });
    return uploadedUrl.toString();
  } catch (error) {
    writeDiagnostic(req, "configured_upload_failed", {
      service: config.adapter,
      fileName: displayName,
      durationMs: Date.now() - uploadStartedAt,
      status: error?.status || 500,
      error: error?.message || "素材上传失败",
      attemptCount: uploadAttemptCount,
    });
    throw error;
  }
}

async function importUnmauImage(config, value, material = {}, req) {
  const source = publicUrl(value, "素材 URL");
  if (source.origin === config.baseUrl && /^\/v1\/materials\//.test(source.pathname)) return source.toString();
  const response = await upstream(source, { headers: { Accept: "image/*" } }, 180_000);
  if (!response.ok) {
    const status = response.status;
    await response.body?.cancel().catch(() => {});
    throw httpError(status, `Unmau 无法读取公网图片（HTTP ${status}）：${material.name || source.pathname}`);
  }
  const declaredBytes = Number(response.headers.get("content-length") || 0);
  if (declaredBytes > 100 * 1024 * 1024) {
    await response.body?.cancel().catch(() => {});
    throw httpError(413, `Unmau 公网图片超过本地处理上限：${material.name || source.pathname}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 100 * 1024 * 1024) throw httpError(413, "Unmau 公网图片超过本地处理上限");
  const fileName = String(material.name || path.basename(source.pathname) || "reference-image");
  return uploadMedia(config, {
    buffer: bytes,
    originalname: fileName,
    mimetype: response.headers.get("content-type")?.split(";")[0] || "image/png",
  }, { ...material, kind: "image", name: fileName }, req);
}

async function importMaxforaiMedia(config, value, material = {}, req) {
  const source = publicUrl(value, "素材 URL");
  if (isMaxforaiUploadedAssetUrl(source, config.baseUrl)) return source.toString();
  const kind = ["image", "audio", "video"].includes(material.kind) ? material.kind : "image";
  const maximumBytes = { image: 64, audio: 128, video: 512 }[kind] * 1024 * 1024;
  const response = await upstream(source, { headers: { Accept: "*/*" } }, 180_000);
  if (!response.ok) {
    const status = response.status;
    await response.body?.cancel().catch(() => {});
    throw httpError(status, `MaxForAI 无法读取公网素材（HTTP ${status}）：${material.name || source.pathname}`);
  }
  const declaredBytes = Number(response.headers.get("content-length") || 0);
  if (declaredBytes > maximumBytes) {
    await response.body?.cancel().catch(() => {});
    throw httpError(413, "MaxForAI 公网素材超过本地转存上限");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maximumBytes) throw httpError(413, "MaxForAI 公网素材超过本地转存上限");
  const fileName = String(material.name || path.basename(source.pathname) || `${kind}-reference`);
  return uploadMedia(config, {
    buffer: bytes,
    originalname: fileName,
    mimetype: response.headers.get("content-type")?.split(";")[0] || "application/octet-stream",
  }, { ...material, kind, name: fileName }, req);
}

async function importLwaigcMedia(config, value, material = {}, req) {
  const source = publicUrl(value, "素材 URL");
  if (
    source.origin === config.baseUrl &&
    /^\/v1\/(?:assets|media-references)\//.test(source.pathname)
  ) {
    const probe = await upstream(source, {
      headers: { Accept: "*/*", Range: "bytes=0-0" },
    }, 30_000);
    const status = probe.status;
    await probe.body?.cancel().catch(() => {});
    if (!probe.ok) throw httpError(410, `LWAIGC 素材地址已失效或不可访问（HTTP ${status}）：${material.name || source.pathname}`);
    return source.toString();
  }

  const kind = ["image", "audio", "video"].includes(material.kind) ? material.kind : "image";
  const maximumBytes = { image: 64, audio: 128, video: 512 }[kind] * 1024 * 1024;
  const response = await upstream(source, { headers: { Accept: "*/*" } }, 180_000);
  if (!response.ok) {
    const status = response.status;
    await response.body?.cancel().catch(() => {});
    throw httpError(status, `LWAIGC 无法读取公网素材（HTTP ${status}）：${material.name || source.pathname}`);
  }
  const declaredBytes = Number(response.headers.get("content-length") || 0);
  if (declaredBytes > maximumBytes) {
    await response.body?.cancel().catch(() => {});
    throw httpError(413, "LWAIGC 公网素材超过本地转存上限");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maximumBytes) throw httpError(413, "LWAIGC 公网素材超过本地转存上限");
  const fileName = String(material.name || path.basename(source.pathname) || `${kind}-reference`);
  return uploadMedia(config, {
    buffer: bytes,
    originalname: fileName,
    mimetype: response.headers.get("content-type")?.split(";")[0] || "application/octet-stream",
  }, { ...material, kind, name: fileName }, req);
}

function imageDataUrl(file) {
  const bytes = fileBytes(file);
  return `data:${file.mimetype || "image/png"};base64,${bytes.toString("base64")}`;
}

async function prepareMaterials(config, files, meta, req) {
  const materials = new Array(meta.length);
  let cursor = 0;
  const concurrency = ["ziyuai", "maxforai", "huajing"].includes(config.adapter) ? 1 : 4;
  const workers = Array.from({ length: Math.min(concurrency, meta.length) }, async () => {
    while (cursor < meta.length) {
      const index = cursor;
      cursor += 1;
      const item = meta[index];
      const kind = ["image", "audio", "video"].includes(item.kind) ? item.kind : "image";
      const file = files[Number(item.fileIndex)];
      const pandaFile = item.fileIndex == null || item.fileIndex === "" ? undefined : file;
      if (isPandaAudio(config, kind, pandaFile)) {
        const prepared = await uploadMedia(config, pandaFile, { ...item, kind }, req);
        materials[index] = { ...item, kind: "audio", ...prepared };
        continue;
      }
      if ((config.adapter === "aiyrx" || (config.adapter === "huajing" && kind === "image")) && item.assetId) {
        materials[index] = { ...item, kind, assetId: String(item.assetId) };
        continue;
      }
      if (item.url) {
        if (config.adapter === "huajing") {
          const response = await upstream(publicUrl(item.url, "参考素材 URL").toString());
          if (!response.ok) throw httpError(400, `华镜无法读取参考素材：${item.name}`);
          const chunks = [];
          let byteCount = 0;
          for await (const chunk of Readable.fromWeb(response.body)) {
            byteCount += chunk.length;
            if (byteCount > 220 * 1024 * 1024) throw httpError(413, "参考素材超过工作台上传大小上限");
            chunks.push(chunk);
          }
          const prepared = await uploadHuajingMaterial(config, {
            buffer: Buffer.concat(chunks), originalname: item.name || `${kind}.bin`,
            mimetype: response.headers.get("content-type")?.split(";")[0] || "application/octet-stream",
          }, { ...item, kind });
          materials[index] = { ...item, kind, ...prepared, url: "" };
          continue;
        }
        if (config.adapter === "aiyrx") {
          const prepared = await importAiyrxAsset(config, item.url, { ...item, kind }, req);
          materials[index] = { ...item, kind, ...prepared, url: "" };
          continue;
        }
        const url = config.adapter === "lwaigc"
          ? await importLwaigcMedia(config, item.url, { ...item, kind }, req)
          : config.adapter === "maxforai"
            ? await importMaxforaiMedia(config, item.url, { ...item, kind }, req)
            : config.adapter === "unmau" && kind === "image"
              ? await importUnmauImage(config, item.url, { ...item, kind }, req)
            : publicUrl(item.url, "素材 URL").toString();
        materials[index] = { ...item, kind, url };
        continue;
      }
      if (!file) throw httpError(400, `找不到素材文件：${item.name || item.tag}`);
      let prepared;
      if (kind === "image" && config.adapter === "newapi" && !config.mediaUploadUrl && !cosConfig()) {
        prepared = imageDataUrl(file);
      } else {
        prepared = await uploadMedia(config, file, item, req);
      }
      materials[index] = typeof prepared === "string"
        ? { ...item, kind, url: prepared }
        : { ...item, kind, ...prepared };
    }
  });
  await Promise.all(workers);
  return materials;
}

function withReferenceMapping(prompt, materials, enabled) {
  if (!enabled || !materials.length) return prompt;
  const lines = materials.map(
    (item, index) => item.noAutoMention === true ? "" : `${item.tag || `@Reference${index + 1}`} = ${item.kind} 参考素材（${item.name || "网络素材"}）`,
  ).filter(Boolean);
  return lines.length ? `${prompt}\n\n参考素材映射：\n${lines.join("\n")}` : prompt;
}

function paipuPayload(config, input) {
  const images = input.materials.filter((item) => item.kind === "image").map((item) => item.url);
  const videos = input.materials.filter((item) => item.kind === "video").map((item) => item.url);
  const audios = input.materials.filter((item) => item.kind === "audio").map((item) => item.url);
  const model = config.model.toLowerCase();
  const payload = { model: config.model, prompt: input.prompt };
  const attachImages = () => {
    if (images.length) payload.images = images;
  };
  const attachMixed = () => {
    attachImages();
    if (videos.length) payload.videos = videos;
    if (audios.length) payload.audios = audios;
    payload.generate_audio = input.syncAudio;
  };

  if (model === "lec-grok-video-1-5") {
    payload.duration = input.duration;
    payload.size = {
      "9:16": "720x1280",
      "1:1": "1024x1024",
    }[input.aspectRatio] || "1280x720";
    if (images.length) payload.images = images.slice(0, 1);
    return payload;
  }

  if (model === "lec-seedance-2-0" || model === "lec-dj-video-v1" || model === "lec-ac-seedance-900-720p") {
    payload.duration = input.duration;
    payload.aspect_ratio = input.aspectRatio;
    attachMixed();
    return payload;
  }

  if (model === "lec-vm-sd25-full-720" || model === "lec-vm-sd2-full-night-720") {
    attachMixed();
    return payload;
  }

  if (model === "lec-vm-sd2-full-flex-720") {
    payload.duration = input.duration;
    attachMixed();
    return payload;
  }

  payload.duration = input.duration;
  payload.aspect_ratio = input.aspectRatio;
  const fixedResolutionModel = /^lec-seedance-2-0-(?:fast|full|mini|super)-(?:431|933)-(?:480p|720p|1080p)(?:-mx)?$/.test(model);
  if (!fixedResolutionModel && model !== "lec-seedance-videos-fast")
    payload.resolution = input.resolution;
  if (model === "lec-seedance-2-0-933-stable") payload.watermark = false;
  attachMixed();
  return payload;
}

function viraleePayload(config, input) {
  const model = config.model.toLowerCase();
  const images = input.materials.filter((item) => item.kind === "image");
  const videos = input.materials.filter((item) => item.kind === "video");
  const audios = input.materials.filter((item) => item.kind === "audio");
  const payload = { model: config.model, prompt: input.prompt, generate_audio: input.syncAudio };
  if (model === "viraldance" || model === "viraldance-fast") {
    payload.duration = input.duration;
    payload.ratio = input.aspectRatio;
    payload.generate_audio = input.syncAudio;
    if (input.seed !== null) payload.seed = input.seed;
    payload.content = [
      ...images.map((item) => ({ type: "image_url", image_url: { url: item.url }, sub_type: item.subType || "reference" })),
      ...videos.map((item) => ({ type: "video_url", video_url: { url: item.url }, sub_type: "reference" })),
      ...audios.map((item) => ({ type: "audio_url", audio_url: { url: item.url }, sub_type: "reference" })),
    ];
  } else if (model === "viraldance900") {
    payload.duration = input.duration;
    payload.ratio = input.aspectRatio;
    if (images.length) payload.images = images.slice(0, 9).map((item) => item.url);
  } else if (model.startsWith("viralhorse-")) {
    if (images.length) payload.images = images.slice(0, 4).map((item) => item.url);
  } else if (model.startsWith("viraldance921")) {
    payload.duration = input.duration;
    payload.ratio = input.aspectRatio;
    payload.content = [
      ...images.map((item) => ({ type: "image_url", image_url: { url: item.url }, sub_type: "reference" })),
      ...videos.map((item) => ({ type: "video_url", video_url: { url: item.url }, sub_type: "reference" })),
      ...audios.map((item) => ({ type: "audio_url", audio_url: { url: item.url }, sub_type: "reference" })),
    ];
  } else if (model === "viraldance933" || model === "viraldance933-fast" || model === "viraldance2.5-30") {
    payload.duration = input.duration;
    payload.ratio = input.aspectRatio;
    payload.resolution = "720p";
    payload.generate_audio = true;
    if (images.length) payload.image_urls = images.map((item) => item.url);
    if (videos.length) payload.video_urls = videos.map((item) => item.url);
    if (audios.length) payload.audio_urls = audios.map((item) => item.url);
  } else if (model.startsWith("sora-2-")) {
    if (images[0]) payload.image_url = images[0].url;
  } else {
    payload.duration = input.duration;
    payload.aspect_ratio = input.aspectRatio;
    payload.resolution = input.resolution;
    if (images.length) payload.images = images.map((item) => item.url);
  }
  return payload;
}

function genericPayload(config, input) {
  const payload = {
    model: config.model,
    prompt: input.prompt,
    duration: input.duration,
    aspect_ratio: input.aspectRatio,
    resolution: input.resolution,
    generate_audio: input.syncAudio,
  };
  for (const kind of ["image", "video", "audio"]) {
    const values = input.materials.filter((item) => item.kind === kind).map((item) => item.url);
    if (values.length) payload[`${kind}s`] = values;
  }
  if (input.seed !== null) payload.seed = input.seed;
  return payload;
}

function canSeeDreamPayload(config, input) {
  const images = input.materials.filter((item) => item.kind === "image");
  const videos = input.materials.filter((item) => item.kind === "video");
  const audios = input.materials.filter((item) => item.kind === "audio");
  const timedAsset = (item, label) => {
    const durationSeconds = Number(item.durationSeconds);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0)
      throw httpError(400, `无法读取${label}“${item.name || item.tag}”的时长，请重新添加本地文件或使用可直接访问的素材 URL`);
    return { url: item.url, durationSeconds: Math.ceil(durationSeconds) };
  };
  const payload = {
    model: "video",
    provider_route: config.model,
    prompt: input.prompt,
    aspect_ratio: input.aspectRatio,
    generate_audio: input.syncAudio,
    number_of_runs: 1,
  };
  if (config.model !== "tc_pool") payload.duration = input.duration;
  if (images.length) payload.image_urls = images.map((item) => item.url);
  if (audios.length) payload.audio_urls = audios.map((item) => timedAsset(item, "音频"));
  if (videos.length) payload.video_urls = videos.map((item) => timedAsset(item, "视频"));
  return payload;
}

function fmgoModelName(model, duration, resolution) {
  if (model === "grok-1.5") return `grok-video-1.5-${duration}s`;
  if (model === "grok-1.5-fast") return `grok-video-${duration}s`;
  if (model === "omni") return "gemini-omni-flash";
  if (model === "feimiao-v2" || model === "feimiao-v2-fast")
    return `${model}-${resolution}-${duration}s`;
  if (isFmgoV25Model(model)) return fmgoV25ModelName(model, duration, resolution);
  return model;
}

function openAiMessage(prompt, materials, useImageUrlForAllMaterials = false) {
  if (!materials.length) return { role: "user", content: prompt };
  return {
    role: "user",
    content: [
      { type: "text", text: prompt },
      ...materials.map((item) => {
        if (useImageUrlForAllMaterials) {
          return { type: "image_url", image_url: { url: item.url } };
        }
        if (item.kind === "audio") {
          return { type: "audio_url", audio_url: { url: item.url } };
        }
        if (item.kind === "video") {
          return { type: "video_url", video_url: { url: item.url } };
        }
        return { type: "image_url", image_url: { url: item.url } };
      }),
    ],
  };
}

function signedUrlExpiresAt(value) {
  const url = value instanceof URL ? value : new URL(value);
  const raw = url.searchParams.get("expires") || url.searchParams.get("Expires");
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const numeric = Number(raw);
    return numeric < 1e12 ? numeric * 1000 : numeric;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function materialCacheExpiresAt(materials) {
  const signedExpiries = materials
    .map((item) => item.url && signedUrlExpiresAt(item.url))
    .filter((value) => Number.isFinite(value));
  const defaultExpiry = Date.now() + 50 * 60 * 1000;
  return signedExpiries.length ? Math.min(defaultExpiry, ...signedExpiries) : defaultExpiry;
}

async function createSeedanceVideo(config, input) {
  const idempotencyKey = /^[0-9a-f-]{36}$/i.test(input.clientSubmissionKey || "") ? input.clientSubmissionKey : crypto.randomUUID();
  const bodyText = JSON.stringify(seedanceVideoPayload(config.model, input, config.baseUrl));
  if (Buffer.byteLength(bodyText) > 1024 * 1024) throw httpError(413, "Seedance 视频请求体不能超过 1 MiB");
  const journalPath = path.join(dataDir, "seedance-video-submissions.jsonl");
  appendFileSync(journalPath, `${JSON.stringify({
    idempotencyKey, baseUrl: config.baseUrl, model: config.model,
    apiKeyFingerprint: apiKeyFingerprint(config.apiKey), createdAt: new Date().toISOString(),
    state: "submitting", request: JSON.parse(bodyText),
  })}\n`);
  let traceId = "";
  const recordState = (state, extra = {}) => {
    try { appendFileSync(journalPath, `${JSON.stringify({ idempotencyKey, state, ...extra })}\n`); } catch {}
  };
  const unknown = async (message) => {
    recordState("unknown", { traceId });
    // 恢复原始请求；补救时仅复用原幂等编号和原请求体，绝不换编号重建。
    if (config.baseUrl === "https://772808.xyz" || config.baseUrl === PANDA626_BASE_URL) {
      try {
        const recovered = await recoverSeedanceSubmissions(config, [idempotencyKey]);
        if (recovered[0]?.job) return recovered[0].job;
      } catch {}
    }
    const error = httpError(502, `${message}。为避免重复扣费，本条不会自动重新提交；请核对中转后台。幂等编号：${idempotencyKey}${traceId ? `；追踪编号：${traceId}` : ""}`);
    error.submissionUnknown = true;
    error.idempotencyKey = idempotencyKey;
    throw error;
  };
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    let response;
    try {
      response = await upstream(`${config.baseUrl}/v1/videos`, {
        method: "POST",
        headers: authHeaders(config, {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        }),
        body: bodyText,
      }, 120_000);
    } catch (cause) {
      recordState("unknown", { connectionError: cause?.name, connectionCode: cause?.cause?.code || cause?.code });
      return unknown("Seedance 视频提交连接中断，创建结果仍待确认");
    }

    const body = await response.clone().json().catch(() => ({}));
    const code = String(body?.error?.code || body?.code || "");
    traceId = String(body?.local_task_id || traceId).trim();
    if ((!response.ok && body?.retryable === false) || ["request_state_uncertain", "idempotency_outcome_unknown", "idempotency_task_expired", "task_deleted"].includes(code) || response.status === 410) {
      recordState("unknown", { stopReplay: true });
      return unknown(String(body?.error?.message || body?.message || "中转要求停止重试并核对原请求"));
    }
    if (response.status === 409 && code === "request_in_progress") {
      recordState("waiting", { traceId });
      await new Promise((resolve) => setTimeout(resolve, seedanceVideoRetryDelay(response.headers.get("retry-after"))));
      continue;
    }
    if (response.status >= 500 || response.status === 408) return unknown("Seedance 视频上游返回异常，创建结果仍待确认");
    if (!response.ok) {
      recordState("rejected", { code, status: response.status });
      await readJson(response);
    }
    // local_task_id 是错误追踪号，不是已受理的任务 ID。
    const taskId = String(body?.id || "").trim();
    if (!taskId) return unknown("Seedance 视频没有返回正式任务 ID");
    recordState("accepted", { taskId });
    const status = body.result_pending ? "processing" : normalizeStatus(body.status);
    return {
      adapter: "seedancevideo",
      baseUrl: config.baseUrl,
      taskId,
      statusPath: `/v1/videos/${encodeURIComponent(taskId)}`,
      model: config.model,
      status,
      progress: normalizedTaskProgress(status, body.progress || 0),
      videoUrl: status === "completed" ? videoUrlFrom(body, config.baseUrl) : null,
      error: status === "failed" ? taskFailureDetails(body)?.reason : undefined,
    };
  }
  return unknown("Seedance 视频创建结果仍待确认");
}

async function recoverSeedanceSubmissions(config, keys) {
  const journalPath = path.join(dataDir, "seedance-video-submissions.jsonl");
  const journal = seedanceSubmissionJournal(existsSync(journalPath) ? readFileSync(journalPath, "utf8") : "");
  const submissions = keys.map((key) => journal.get(key));
  if (submissions.some((row) => !row || row.baseUrl !== config.baseUrl || row.apiKeyFingerprint !== apiKeyFingerprint(config.apiKey)))
    throw httpError(400, "原始提交记录不存在，或不属于当前中转和 API Key；未修改任务");
  let history = [], historyError;
  if (submissions.some((row) => !row.taskId)) {
    try {
      history = await seedanceTaskHistory(config.baseUrl, async (url) => readJson(await upstream(url, {
        headers: authHeaders(config, { "Cache-Control": "no-cache, no-store" }), cache: "no-store",
      }, 30000)));
    } catch (error) { historyError = error; }
  }
  const claimed = new Set();
  const results = [];
  for (const submission of submissions) {
    const match = matchSeedanceSubmission(submission, history);
    if (historyError && !match.taskId) {
      match.reason = `中转任务列表查询失败${historyError.status ? `（HTTP ${historyError.status}）` : ""}：${historyError.message}；不能据此认定未创建`;
      // 仅恢复未收到响应的请求。原 Key、原 JSON 不变；明确停止或超过保留期的请求不回放。
      if (seedanceReplayAllowed(submission)) {
        try {
          const response = await upstream(`${config.baseUrl}/v1/videos`, {
            method: "POST", headers: authHeaders(config, { "Content-Type": "application/json", "Idempotency-Key": submission.idempotencyKey }),
            body: JSON.stringify(submission.request),
          }, 120000);
          const body = await response.json().catch(() => ({}));
          const code = String(body?.error?.code || body?.code || "");
          if (body.retryable === false || ["request_state_uncertain", "idempotency_outcome_unknown", "idempotency_task_expired", "task_deleted"].includes(code) || response.status === 410) {
            appendFileSync(journalPath, `${JSON.stringify({ idempotencyKey: submission.idempotencyKey, state: "unknown", stopReplay: true })}\n`);
            match.reason = "中转要求停止原请求回放；继续只读核对，未新建任务";
          } else if (response.ok && String(body.id || "").trim()) {
            match.taskId = String(body.id).trim();
            match.reason = undefined;
          } else {
            match.reason += `；原编号恢复暂未返回任务 ID（HTTP ${response.status}），未换编号重建`;
          }
        } catch (error) { match.reason += `；原编号恢复连接暂时失败，未换编号重建`; }
      }
    }
    const result = { idempotencyKey: submission.idempotencyKey, reason: match.reason };
    if (match.taskId && !claimed.has(match.taskId)) {
      const job = { adapter: "seedancevideo", baseUrl: config.baseUrl, taskId: match.taskId,
        statusPath: `/v1/videos/${encodeURIComponent(match.taskId)}`, model: submission.model };
      // ID 一旦确认先落盘，不让下一次状态查询失败把关联关系丢掉。
      appendFileSync(journalPath, `${JSON.stringify({ idempotencyKey: submission.idempotencyKey, state: "accepted", taskId: match.taskId, recoveredAt: new Date().toISOString() })}\n`);
      claimed.add(match.taskId);
      result.createdAt = submission.createdAt;
      result.submittedPrompt = submission.request.input.prompt;
      result.parameters = submission.request.parameters;
      try {
        const status = await pollJob(config, job);
        result.job = { ...job, status: status.status, progress: status.progress,
          videoUrl: status.status === "completed" ? status.videoUrl : null,
          error: status.status === "failed" ? taskFailureDetails(status.body)?.reason : undefined };
      } catch (error) {
        result.job = { ...job, status: "processing", progress: 0, videoUrl: null };
        result.reason = `对应原任务查询失败：${error.message}；未重新提交`;
      }
    } else if (match.taskId) result.reason = "同一后台任务对应多个提交，保留待确认以免串错";
    results.push(result);
  }
  return results;
}

function isFmgoFeimiaoChatModel(model) {
  return (
    /^(?:feimiao-v2(?:-fast)?|ss-v2(?:-fast)?)(?:-(?:480p|720p|1080p)-\d+s)?$/i.test(model)
  );
}

function isFmgoChatModel(model) {
  return (
    FMGO_CHAT_MODELS.has(model) ||
    isFmgoFeimiaoChatModel(model)
  );
}

function isFmgoSoraVideoModel(model) {
  return (
    FMGO_SORA_VIDEO_MODELS.has(model) ||
    /^feimiao-v2-431(?:-fast)?-(?:480p|720p|1080p)-\d+s$/i.test(model) ||
    isFmgoV25Model(model)
  );
}

function safeStatusPath(base, candidate, fallback) {
  if (!candidate) return fallback;
  try {
    const resolved = new URL(candidate, base);
    if (resolved.origin !== new URL(base).origin) return fallback;
    return `${resolved.pathname}${resolved.search}`;
  } catch {
    return fallback;
  }
}

async function createFmgo(config, input) {
  const maxImages = config.model.startsWith("sora-")
    ? 1
    : config.model.startsWith("veo-3.1")
      ? 3
      : config.model === "omni"
        ? 7
        : isFmgoV25Model(config.model)
          ? 30
        : isFmgoK20FastModel(config.model)
          ? 9
        : isFmgoFeimiaoChatModel(config.model)
            ? 9
            : 7;
  const images = input.materials
    .filter((item) => item.kind === "image")
    .slice(0, maxImages)
    .map((item) => item.url);
  const chatMaterials = input.materials.filter((item) => {
    if (item.kind === "image") return images.includes(item.url);
    return item.kind === "audio" || item.kind === "video";
  });
  const model = config.model;
  const upstreamModel = fmgoModelName(model, input.duration, input.resolution);

  if (isFmgoChatModel(model)) {
    const videoConfig = {
      duration: input.duration,
      aspectRatio: input.aspectRatio,
    };
    if (!/^ss-v2(?:-fast)?$/i.test(model)) videoConfig.generateAudio = input.syncAudio;
    if (!model.startsWith("sora-")) videoConfig.resolution = input.resolution;
    const payload = {
      model: upstreamModel,
      messages: [openAiMessage(input.prompt, chatMaterials, isFmgoFeimiaoChatModel(model))],
      generationConfig: { videoConfig },
      async: true,
    };
    if (model === "veo-3.1" && images.length > 1) payload.reference_mode = "image";
    const response = await upstream(
      `${config.baseUrl}/v1/chat/completions`,
      {
        method: "POST",
        headers: authHeaders(config, {
          "Content-Type": "application/json",
          Prefer: "respond-async",
        }),
        body: JSON.stringify(payload),
      },
      180_000,
    );
    const body = await readJson(response);
    const taskId = taskIdFrom(body);
    if (!taskId) throw httpError(502, "FMGO 创建成功但没有返回任务 ID");
    return {
      adapter: "fmgo",
      baseUrl: config.baseUrl,
      taskId,
      kind: "fmgo-chat",
      statusPath: safeStatusPath(
        config.baseUrl,
        body?.task?.status_url,
        `/v1/tasks/${encodeURIComponent(taskId)}`,
      ),
      model: config.model,
    };
  }

  const soraStyle = isFmgoSoraVideoModel(model);
  const structuredFmgoModel = isFmgoV25Model(model) || isFmgoK20FastModel(model);
  const payload = isFmgoK20FastModel(model)
    ? fmgoK20FastPayload(upstreamModel, input)
    : isFmgoV25Model(model)
    ? fmgoV25Payload(upstreamModel, input)
    : soraStyle
    ? {
        model: upstreamModel,
        prompt: input.prompt,
        aspect_ratio: input.aspectRatio,
        resolution: input.resolution,
        seconds: String(input.duration),
      }
    : {
        model: upstreamModel,
        prompt: input.prompt,
        ratio: input.aspectRatio,
        resolution: input.resolution,
        duration: input.duration,
        response_format: "url",
      };
  if (images.length && !structuredFmgoModel) {
    if (soraStyle) {
      payload.image_url = images[0];
      if (images.length > 1) payload.images = images.slice(1);
    } else {
      payload.reference_images = images;
    }
  }
  if (!structuredFmgoModel) payload.generate_audio = input.syncAudio;
  const response = await upstream(
    `${config.baseUrl}/v1/videos`,
    {
      method: "POST",
      headers: authHeaders(config, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    },
    180_000,
  );
  const body = await readJson(response);
  const taskId = taskIdFrom(body);
  if (!taskId) throw httpError(502, "FMGO 创建成功但没有返回任务 ID");
  return {
    adapter: "fmgo",
    baseUrl: config.baseUrl,
    taskId,
    kind: "fmgo-videos",
    statusPath: `/v1/videos/${encodeURIComponent(taskId)}`,
    model: config.model,
  };
}

async function createLwaigc(config, input) {
  const clientTaskId = `workbench_${crypto.randomUUID()}`;
  const bodyText = JSON.stringify(lwaigcVideoPayload(config.model, input, clientTaskId));
  const request = () => upstream(`${config.baseUrl}/v1/videos`, {
    method: "POST",
    headers: authHeaders(config, {
      "Content-Type": "application/json",
      "Idempotency-Key": clientTaskId,
    }),
    body: bodyText,
  }, 180_000);

  let response;
  try {
    response = await request();
  } catch {
    response = await request();
  }
  if (response.status >= 500) {
    await response.body?.cancel().catch(() => {});
    response = await request();
  }
  const body = await readJson(response);
  const taskId = taskIdFrom(body);
  if (!taskId) throw httpError(502, "LWAIGC 创建成功但没有返回任务 ID");
  return {
    adapter: "lwaigc",
    baseUrl: config.baseUrl,
    taskId,
    statusPath: `/v1/videos/${encodeURIComponent(taskId)}`,
    model: config.model,
  };
}

async function createBaojuVideo(config, input) {
  const saved = input.recoverySubmission;
  let request = saved?.request;
  if (!request) {
    const catalog = baojuModels(await readJson(await upstream(`${config.baseUrl}/api/v1/models`, { headers: authHeaders(config) })));
    const cap = catalog.capabilities[config.model];
    if (!cap) throw httpError(400, "Baoju 当前 Key 没有这个已上架模型，请重新读取模型列表");
    const issue = baojuInputIssue(cap, input, config.model);
    if (issue) throw httpError(400, issue);
    request = baojuPayload(config.model, input, cap);
  }
  const bodyText = JSON.stringify(request);
  if (Buffer.byteLength(bodyText) > 256 * 1024) throw httpError(413, "Baoju 视频请求体不能超过 256 KiB");
  const idempotencyKey = saved?.idempotencyKey || (/^[0-9a-f-]{36}$/i.test(input.clientSubmissionKey || "") ? input.clientSubmissionKey : crypto.randomUUID());
  const journalPath = path.join(dataDir, "baoju-video-submissions.jsonl");
  const record = (state, extra = {}) => appendFileSync(journalPath, `${JSON.stringify({ idempotencyKey, state, ...extra })}\n`);
  if (!saved) record("submitting", { baseUrl: config.baseUrl, model: config.model, apiKeyFingerprint: apiKeyFingerprint(config.apiKey), createdAt: new Date().toISOString(), request });
  let lastMessage = "提交响应未确认", stopReplay = false, retryAfterMs = 2000;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response;
    try {
      response = await upstream(`${config.baseUrl}/api/v1/videos`, {
        method: "POST", headers: authHeaders(config, { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey }), body: bodyText,
      }, 120000);
    } catch (error) {
      lastMessage = "提交连接中断";
      if (attempt < 2) { await new Promise((resolve) => setTimeout(resolve, 2000)); continue; }
      break;
    }
    const body = await response.clone().json().catch(() => ({}));
    const code = String(body?.error?.code || "");
    if (response.ok && typeof body.id === "string" && body.id.trim()) {
      const taskId = String(body.id).trim();
      record("accepted", { taskId });
      const result = baojuTaskResult(body, config.baseUrl);
      return { adapter: "baoju", baseUrl: config.baseUrl, taskId, model: request.model,
        statusPath: `/api/v1/videos/${encodeURIComponent(taskId)}`, contentPath: `/api/v1/videos/${encodeURIComponent(taskId)}/content?index=0`,
        status: result.status, progress: result.progress, videoUrl: result.videoUrl,
        error: result.status === "failed" ? taskFailureDetails(result)?.reason : undefined,
        retryAfterMs: result.retryAfterMs, autoRetryBlocked: result.autoRetryBlocked };
    }
    const transient = [408, 429].includes(response.status) || response.status >= 500 || (response.status === 409 && code === "request_in_progress");
    if (!response.ok && !transient) {
      record("rejected", { status: response.status });
      await readJson(response);
    }
    lastMessage = response.ok ? "未返回正式任务 ID" : `提交结果暂未确认（HTTP ${response.status}${code ? ` · ${code}` : ""}）`;
    retryAfterMs = seedanceVideoRetryDelay(response.headers.get("retry-after"), 2000);
    stopReplay = body?.error?.retryable === false || body?.retryable === false;
    if (stopReplay || !transient || attempt === 2) break;
    await new Promise((resolve) => setTimeout(resolve, retryAfterMs));
  }
  record("unknown", { stopReplay, nextRecoveryAt: Date.now() + retryAfterMs });
  const error = httpError(502, `Baoju ${lastMessage}；工作台保留原请求继续核对，请勿换编号重新生成。幂等编号：${idempotencyKey}`);
  error.submissionUnknown = true;
  error.idempotencyKey = idempotencyKey;
  throw error;
}

async function recoverBaojuSubmissions(config, keys) {
  const journalPath = path.join(dataDir, "baoju-video-submissions.jsonl");
  const journal = seedanceSubmissionJournal(existsSync(journalPath) ? readFileSync(journalPath, "utf8") : "");
  const results = [];
  for (const key of keys) {
    const row = journal.get(key);
    if (!row || row.baseUrl !== config.baseUrl) throw httpError(400, "找不到当前中转的原始提交记录，未重新提交");
    const result = { idempotencyKey: key, createdAt: row.createdAt, submittedPrompt: row.request.prompt,
      parameters: { duration: row.request.duration_seconds, resolution: row.request.resolution, ratio: row.request.aspect_ratio } };
    try {
      let job;
      if (row.taskId) {
        job = { adapter: "baoju", baseUrl: config.baseUrl, taskId: row.taskId, model: row.model,
          statusPath: `/api/v1/videos/${encodeURIComponent(row.taskId)}`, contentPath: `/api/v1/videos/${encodeURIComponent(row.taskId)}/content?index=0` };
        const status = await pollJob(config, job);
        job = { ...job, status: status.status, progress: status.progress, videoUrl: status.videoUrl, autoRetryBlocked: status.body?.autoRetryBlocked,
          error: status.status === "failed" ? taskFailureDetails(status.body)?.reason : undefined };
      } else {
        if (row.stopReplay || row.state === "rejected") throw httpError(409, "中转已明确拒绝或要求停止重试，未新建任务");
        if (Number(row.nextRecoveryAt) > Date.now()) throw httpError(429, "中转要求稍后恢复，正在等待 Retry-After；未新建任务");
        if (row.apiKeyFingerprint !== apiKeyFingerprint(config.apiKey)) throw httpError(409, "恢复未确认的原请求需要原 API Key，避免跨账号新建任务");
        job = await createBaojuVideo(config, { recoverySubmission: row });
      }
      result.job = job;
    } catch (error) { result.reason = error.message; }
    results.push(result);
  }
  return results;
}

async function createHuajingVideo(config, input) {
  const cap = await huajingLiveCapability(config);
  const issue = huajingInputIssue(cap, input);
  if (issue) throw httpError(400, issue);
  let form;
  try { form = huajingTaskForm(config.model, input, cap, fileBytes); }
  catch (error) { throw httpError(400, error.message); }
  const idempotencyKey = `huajing_${crypto.randomUUID()}`;
  const journalPath = path.join(dataDir, "huajing-task-journal.jsonl");
  const record = { idempotencyKey, model: config.model, apiKeyFingerprint: apiKeyFingerprint(config.apiKey), createdAt: new Date().toISOString() };
  // Persist the recovery key before the paid request; never retry creation with a new key.
  appendFileSync(journalPath, `${JSON.stringify(record)}\n`, "utf8");
  const task = await huajingCreateWithRecovery(async (route, options) => readJson(await upstream(`${config.baseUrl}${route}`, {
    ...options, headers: authHeaders(config, options.headers),
  }, options.method === "POST" ? 300_000 : 20_000)), idempotencyKey, form, config.baseUrl);
  appendFileSync(journalPath, `${JSON.stringify({ ...record, taskId: task.id })}\n`, "utf8");
  return { adapter: "huajing", baseUrl: config.baseUrl, taskId: task.id, model: config.model,
    statusPath: `/v1/tasks/${encodeURIComponent(task.id)}`, contentPath: `/v1/tasks/${encodeURIComponent(task.id)}/video` };
}

async function createVideo(config, input) {
  if (config.adapter === "baoju") return createBaojuVideo(config, input);
  if (config.adapter === "huajing") return createHuajingVideo(config, input);
  if (config.adapter === "fmgo") return createFmgo(config, input);
  if (config.adapter === "lwaigc") return createLwaigc(config, input);
  if (config.adapter === "seedancevideo") return createSeedanceVideo(config, input);
  if (config.adapter === "suanliai") {
    const routes = suanliaiRoutes(config.model);
    const response = await upstream(`${config.baseUrl}${routes.createPath}`, {
      method: "POST",
      headers: authHeaders(config, {
        "Content-Type": "application/json",
        "Idempotency-Key": `video_${crypto.randomUUID()}`,
      }),
      body: JSON.stringify(suanliaiVideoPayload(config.model, input)),
    }, 180_000);
    const body = await readJson(response);
    const taskId = taskIdFrom(body);
    if (!taskId) throw httpError(502, "算力AI 创建成功但没有返回任务 ID");
    return {
      adapter: "suanliai",
      baseUrl: config.baseUrl,
      taskId,
      statusPath: `${routes.statusBasePath}/${encodeURIComponent(taskId)}`,
      contentPath: routes.content ? `/v1/videos/${encodeURIComponent(taskId)}/content` : "",
      model: config.model,
    };
  }
  if (config.adapter === "aiyrx") {
    const idempotencyKey = `video_${crypto.randomUUID()}`;
    const bodyText = JSON.stringify(aiyrxVideoPayload(config.model, input));
    const request = () => upstream(`${config.baseUrl}/v1/videos`, {
      method: "POST",
      headers: authHeaders(config, {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      }),
      body: bodyText,
    }, 180_000);
    let response;
    try {
      response = await request();
    } catch {
      response = await request();
    }
    const body = await readJson(response);
    const taskId = taskIdFrom(body);
    if (!taskId) throw httpError(502, "AIYRX 创建成功但没有返回任务 ID");
    return {
      adapter: "aiyrx",
      baseUrl: config.baseUrl,
      taskId,
      statusPath: `/v1/videos/${encodeURIComponent(taskId)}`,
      model: config.model,
    };
  }
  if (config.adapter === "clmm") {
    const response = await upstream(`${CLMM_BASE_URL}/v1/videos`, {
      method: "POST",
      headers: authHeaders(config, { "Content-Type": "application/json" }),
      body: JSON.stringify(clmmVideoPayload(config.model, input)),
    }, 180_000);
    const body = await readJson(response);
    const taskId = taskIdFrom(body);
    if (!taskId) throw httpError(502, "CLMM Mall 创建成功但没有返回 task_id");
    return {
      adapter: "clmm",
      baseUrl: CLMM_BASE_URL,
      taskId,
      statusPath: `/v1/videos/${encodeURIComponent(taskId)}`,
      model: config.model,
    };
  }
  if (config.adapter === "globalaiopc") {
    const response = await upstream(`${config.baseUrl}${globalAiOpcCreatePath(config.model)}`, {
      method: "POST",
      headers: authHeaders(config, { "Content-Type": "application/json" }),
      body: JSON.stringify(globalAiOpcPayload(config.model, input)),
    }, 180_000);
    const body = await readJson(response);
    const taskId = taskIdFrom(body);
    if (!taskId) throw httpError(502, "全球 AI 创建成功但没有返回任务 ID");
    return {
      adapter: "globalaiopc",
      baseUrl: config.baseUrl,
      taskId,
      statusPath: globalAiOpcStatusPath(config.model, taskId),
      model: config.model,
    };
  }
  if (config.adapter === "canseedream") {
    const response = await upstream(`${config.baseUrl}/api/v3/contents/generations/tasks`, {
      method: "POST",
      headers: authHeaders(config, {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      }),
      body: JSON.stringify(canSeeDreamPayload(config, input)),
    }, 180_000);
    const body = await readJson(response);
    const taskId = taskIdFrom(body);
    if (!taskId) throw httpError(502, "CanSeeDream 创建成功但没有返回任务 ID");
    return {
      adapter: config.adapter,
      baseUrl: config.baseUrl,
      taskId,
      statusPath: `/api/v3/contents/generations/tasks/${encodeURIComponent(taskId)}`,
      model: config.model,
    };
  }
  if (config.adapter === "ziyuai") {
    const response = await upstream(`${config.baseUrl}/api/v1/jobs`, {
      method: "POST",
      headers: authHeaders(config, { "Content-Type": "application/json" }),
      body: JSON.stringify(ziyuJobPayload(config.model, input)),
    }, 180_000);
    const body = await readJson(response);
    const taskId = ziyuTaskId(body);
    if (!taskId) throw httpError(502, "紫域 AI 创建成功但没有返回任务 ID");
    return {
      adapter: "ziyuai",
      baseUrl: config.baseUrl,
      taskId,
      statusPath: `/api/v1/jobs/${encodeURIComponent(taskId)}`,
      model: config.model,
    };
  }
  const payload =
    config.adapter === "paipu"
      ? paipuPayload(config, input)
      : config.adapter === "viralee"
        ? viraleePayload(config, input)
        : config.adapter === "meaicc"
          ? meaiccVideoPayload(config.model, input)
        : config.adapter === "maxforai"
          ? maxforaiVideoPayload(config.model, input)
        : config.adapter === "pidoi"
          ? pidoiVideoPayload(config.model, input)
        : config.adapter === "unmau"
          ? unmauVideoPayload(config.model, input)
        : config.adapter === "bailing"
          ? bailingVideoPayload(config.model, input)
        : genericPayload(config, input);
  const response = await upstream(`${config.baseUrl}/v1/videos`, {
    method: "POST",
    headers: authHeaders(config, { "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  }, submissionTimeoutForAdapter(config.adapter));
  const body = await readJson(response);
  const taskId = taskIdFrom(body);
  if (!taskId) throw httpError(502, "上游创建成功但没有返回任务 ID");
  return {
    adapter: config.adapter,
    baseUrl: config.baseUrl,
    taskId,
    statusPath: `/v1/videos/${encodeURIComponent(taskId)}`,
    model: config.model,
  };
}

function imageTaskStatusPath(body, fallbackPath, baseUrl) {
  const value = body?.task?.status_url || body?.status_url;
  if (typeof value === "string" && value.trim()) {
    try {
      const url = new URL(value, baseUrl);
      if (url.origin === new URL(baseUrl).origin) return `${url.pathname}${url.search}`;
    } catch {}
  }
  return fallbackPath;
}

async function createImage(config, input, files) {
  const images = files.map(imageDataUrl);
  const idempotencyKey = `image_${crypto.randomUUID()}`;
  if (config.adapter === "fmgo") {
    if (!FMGO_IMAGE_MODELS.includes(config.model)) throw httpError(400, "请选择 FMGO 图片模型");
    const asyncHeaders = {
      Accept: "application/json",
      Prefer: "respond-async",
      "X-Flow-Async": "1",
      "Idempotency-Key": idempotencyKey,
    };
    let response;
    if (isFmgoGptImageModel(config.model)) {
      const payload = fmgoGptImagePayload(config.model, input);
      if (files.length) {
        const form = new FormData();
        for (const [key, value] of Object.entries(payload)) form.set(key, String(value));
        for (const file of files) {
          form.append("image", new Blob([fileBytes(file)], { type: file.mimetype || "image/png" }), file.originalname || "reference.png");
        }
        response = await upstream(`${config.baseUrl}/v1/images/edits`, {
          method: "POST",
          headers: authHeaders(config, asyncHeaders),
          body: form,
        }, 360_000);
      } else {
        response = await upstream(`${config.baseUrl}/v1/images/generations`, {
          method: "POST",
          headers: authHeaders(config, { ...asyncHeaders, "Content-Type": "application/json" }),
          body: JSON.stringify(payload),
        }, 360_000);
      }
    } else if (isFmgoGeminiImageModel(config.model)) {
      response = await upstream(`${config.baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: authHeaders(config, { ...asyncHeaders, "Content-Type": "application/json" }),
        body: JSON.stringify(fmgoGeminiImagePayload(config.model, { ...input, images })),
      }, 360_000);
    } else {
      throw httpError(400, "请选择 FMGO 图片模型");
    }
    const body = await readJson(response);
    const taskId = taskIdFrom(body);
    if (!taskId) throw httpError(502, "FMGO 图片任务创建成功但没有返回任务 ID");
    return {
      adapter: "fmgo",
      baseUrl: config.baseUrl,
      taskId,
      statusPath: imageTaskStatusPath(body, `/v1/tasks/${encodeURIComponent(taskId)}`, config.baseUrl),
      model: config.model,
      mediaType: "image",
    };
  }

  if (config.adapter === "canseedream") {
    if (!CANSEEDREAM_IMAGE_MODELS.includes(config.model)) throw httpError(400, "请选择 CanSeeDream 图片模型");
    const response = await upstream(`${config.baseUrl}/api/v3/images/generations/tasks`, {
      method: "POST",
      headers: authHeaders(config, {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      }),
      body: JSON.stringify(canSeeDreamImagePayload({ ...input, images, model: config.model })),
    }, 360_000);
    const body = await readJson(response);
    const taskId = taskIdFrom(body);
    if (!taskId) throw httpError(502, "CanSeeDream 图片任务创建成功但没有返回任务 ID");
    return {
      adapter: "canseedream",
      baseUrl: config.baseUrl,
      taskId,
      statusPath: `/api/v3/images/generations/tasks/${encodeURIComponent(taskId)}`,
      model: config.model,
      mediaType: "image",
    };
  }

  if (config.adapter === "qiqi") {
    if (!QIQI_IMAGE_MODELS.includes(config.model)) throw httpError(400, "请选择 QIQI 图片模型");
    const payload = qiqiImagePayload(input, files.length > 0);
    let response;
    if (files.length) {
      const form = new FormData();
      for (const [key, value] of Object.entries(payload)) form.set(key, String(value));
      for (const file of files) {
        form.append("image[]", new Blob([fileBytes(file)], { type: file.mimetype || "image/png" }), file.originalname || "reference.png");
      }
      response = await upstream(`${config.baseUrl}/v1/images/edits`, {
        method: "POST",
        headers: authHeaders(config, { Accept: "application/json" }),
        body: form,
      }, 600_000);
    } else {
      response = await upstream(`${config.baseUrl}/v1/images/generations`, {
        method: "POST",
        headers: authHeaders(config, { Accept: "application/json", "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      }, 600_000);
    }
    const body = await readJson(response);
    const imageValue = imageUrlsFrom(body, config.baseUrl)[0];
    if (!imageValue) throw httpError(502, "QIQI 图片生成成功但没有返回图片数据");
    let bytes;
    let mimeType = "image/png";
    if (/^data:image\//i.test(imageValue)) {
      const match = imageValue.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
      if (!match) throw httpError(502, "QIQI 返回的图片 Base64 无效");
      mimeType = match[1];
      bytes = Buffer.from(match[2], "base64");
    } else {
      const resultUrl = publicUrl(imageValue, "QIQI 图片地址");
      const resultResponse = await upstream(resultUrl, { headers: { Accept: "image/*,*/*" } }, 360_000);
      if (!resultResponse.ok) {
        const status = resultResponse.status;
        await resultResponse.body?.cancel().catch(() => {});
        throw httpError(status, `读取 QIQI 生成图片失败（HTTP ${status}）`);
      }
      mimeType = resultResponse.headers.get("content-type")?.split(";")[0] || mimeType;
      bytes = Buffer.from(await resultResponse.arrayBuffer());
    }
    if (!bytes.length) throw httpError(502, "QIQI 返回了空图片数据");
    const taskId = crypto.randomUUID();
    writeFileSync(path.join(imageResultDir, `${taskId}.bin`), bytes);
    return {
      adapter: "qiqi",
      baseUrl: config.baseUrl,
      taskId,
      statusPath: `/local-image-results/${taskId}`,
      model: config.model,
      mediaType: "image",
      resultMime: mimeType,
      status: "completed",
    };
  }
  throw httpError(400, "图片生成目前仅支持 FMGO、CanSeeDream 和 QIQI");
}

function verifyJobConfig(config, job) {
  if (config.baseUrl !== job.baseUrl || config.adapter !== job.adapter)
    throw httpError(400, "任务所属中转站与当前配置不一致");
  if (config.baseUrl !== PANDA626_BASE_URL && requiresOriginalTaskKey(config.adapter) && job.apiKeyFingerprint && job.apiKeyFingerprint !== apiKeyFingerprint(config.apiKey))
    throw httpError(409, "这条任务是用另一把 API Key 创建的；请切回原 KEY 查询，或用当前 KEY 重新提交新任务");
}

async function pollJob(config, job) {
  const response = await upstream(`${config.baseUrl}${job.statusPath}`, {
    headers: authHeaders(config, ["fmgo", "huajing", "seedancevideo", "baoju"].includes(config.adapter)
      ? { "Cache-Control": "no-cache, no-store", Pragma: "no-cache" }
      : {}),
    ...(["fmgo", "huajing", "seedancevideo", "baoju"].includes(config.adapter) ? { cache: "no-store" } : {}),
  });
  if (config.adapter === "seedancevideo" && [202, 409].includes(response.status)) {
    const pending = await response.clone().json().catch(() => ({}));
    if (response.status === 202 || pending?.error?.code === "video_result_pending" || pending?.code === "video_result_pending" || pending?.result_pending) return {
      body: pending, status: "processing", progress: 99, videoUrl: null,
      retryAfterMs: seedanceVideoRetryDelay(response.headers.get("retry-after") || pending.retry_after, 20000),
    };
  }
  const responseBody = await readJson(response);
  const body = config.adapter === "baoju" ? baojuTaskResult(responseBody, config.baseUrl)
    : config.adapter === "huajing" ? huajingTaskResult(responseBody, config.baseUrl)
    : config.adapter === "ziyuai" ? ziyuJobFrom(responseBody) : responseBody;
  const status = config.adapter === "seedancevideo" && body.result_pending ? "processing" : normalizeStatus(
    body?.status || body?.state || body?.task_status || body?.data?.status || body?.data?.state,
  );
  const result = {
    body,
    status,
    progress: normalizedTaskProgress(
      status,
      body?.progress ?? body?.percentage ?? body?.data?.progress ?? body?.data?.percentage ?? 0,
    ),
    videoUrl: ["huajing", "baoju"].includes(config.adapter) ? body.videoUrl : videoUrlFrom(body, config.baseUrl),
    ...(config.adapter === "baoju" ? { retryAfterMs: body.retryAfterMs } : {}),
    ...(config.adapter === "seedancevideo" ? { retryAfterMs: seedanceVideoRetryDelay(response.headers.get("retry-after") || body.retry_after, 15000) } : {}),
  };
  if (result.status === "completed" && result.videoUrl) {
    const cacheKey = `${config.baseUrl}\n${job.taskId}`;
    completedVideoUrls.set(cacheKey, result.videoUrl);
    if (completedVideoUrls.size > 1000) {
      completedVideoUrls.delete(completedVideoUrls.keys().next().value);
    }
  }
  return result;
}

function streamResponse(response, res) {
  res.status(response.status);
  for (const header of ["content-type", "content-length", "content-range", "accept-ranges", "content-disposition"]) {
    const value = response.headers.get(header);
    if (value) res.setHeader(header, value);
  }
  if (!response.body) return res.end();
  pipeline(Readable.fromWeb(response.body), res, (error) => {
    if (!error || !res.req) return;
    writeDiagnostic(res.req, error.code === "ERR_STREAM_PREMATURE_CLOSE" ? "media_stream_cancelled" : "media_stream_failed", {
      error: error.name || "媒体传输失败",
      code: error.code || error.cause?.code,
      statusCode: res.statusCode,
    });
  });
}

function sameSiteHost(leftUrl, rightUrl) {
  const left = leftUrl.hostname.toLowerCase();
  const right = rightUrl.hostname.toLowerCase();
  if (left === right) return true;
  const site = (host) => host.split(".").slice(-2).join(".");
  return site(left) === site(right);
}

app.use((req, _res, next) => {
  const length = Number(req.get("content-length") || 0);
  if (length > 220 * 1024 * 1024) return next(httpError(413, "上传素材总大小不能超过 220 MB"));
  next();
});

const parseSmallJson = express.json({ limit: "16kb" });
app.use((req, res, next) => /^\/api\/text(?:\/|$)/.test(req.path) ? next() : parseSmallJson(req, res, next));

app.get("/api/health", (_req, res) => res.json({ ok: true }));

function secureCookie(req) {
  return (
    process.env.NODE_ENV === "production" ||
    req.secure ||
    String(req.get("x-forwarded-proto") || "").split(",")[0].trim() === "https"
  );
}

function renewSession(req, res) {
  if (!loginConfigured) return null;
  const token = cookieValue(req.get("cookie"), "workbench_session");
  const renewed = renewSessionToken(token, jobSecret);
  if (!renewed) return null;
  res.setHeader("Set-Cookie", sessionCookie(renewed, secureCookie(req)));
  return verifySessionToken(renewed, jobSecret);
}

app.get("/api/auth/session", (req, res) => {
  const session = renewSession(req, res);
  if (!session) return res.status(401).json({ authenticated: false });
  return res.json({ authenticated: true, username: session.username });
});

app.post("/api/auth/login", (req, res) => {
  if (!loginConfigured) {
    return res.status(503).json({ message: "服务器尚未配置工作台登录账号" });
  }
  const address = req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const previous = loginAttempts.get(address);
  const recent = previous && now - previous.startedAt < 15 * 60 * 1000
    ? previous
    : { count: 0, startedAt: now };
  if (recent.count >= 5) return res.status(429).json({ message: "登录失败次数过多，请 15 分钟后再试" });

  const valid = verifyLoginCredentials(
    req.body?.username,
    req.body?.password,
    loginUsername,
    loginPassword,
  );
  if (!valid) {
    loginAttempts.set(address, { ...recent, count: recent.count + 1 });
    return res.status(401).json({ message: "用户名或密码错误" });
  }

  loginAttempts.delete(address);
  const token = createSessionToken(loginUsername, jobSecret);
  res.setHeader("Set-Cookie", sessionCookie(token, secureCookie(req)));
  return res.json({ authenticated: true, username: loginUsername });
});

app.post("/api/auth/logout", (req, res) => {
  res.setHeader("Set-Cookie", clearedSessionCookie(secureCookie(req)));
  res.json({ authenticated: false });
});

app.use("/api", (req, res, next) => {
  if (!renewSession(req, res)) return res.status(401).json({ message: "请先登录工作台" });
  return next();
});

app.use("/api/text", textServiceRouter());

app.use("/api", (req, res, next) => {
  req.diagnostic = {
    requestId: String(req.get("x-diagnostic-request-id") || "").trim() || crypto.randomUUID(),
    startedAt: Date.now(),
    lastStage: "request_received",
  };
  res.on("close", () => {
    if (!res.writableEnded && ["POST", "PUT", "PATCH"].includes(req.method)) {
      writeDiagnostic(req, "client_connection_closed", { statusCode: res.statusCode });
    }
  });
  next();
});

app.use("/api/face-screen", faceScreenRouter(rootDir));

const dramaTrafficService = createDramaTrafficService({ dataDir });
dramaTrafficService.start();
app.use("/api/drama-traffic", dramaTrafficRouter(dramaTrafficService));

app.get("/api/diagnostics", (req, res) => {
  const sessionId = String(req.query.sessionId || "").trim();
  const adapter = String(req.query.adapter || "").trim();
  if (!sessionId || !adapter) return res.status(400).json({ message: "诊断日志筛选参数不完整" });
  const entries = filterDiagnosticEntries(diagnosticEntries(), { sessionId, adapter }).slice(-2000);
  return res.json({ entries });
});

app.post("/api/diagnostics/clear", (req, res) => {
  const sessionId = String(req.body?.sessionId || "").trim();
  const adapter = String(req.body?.adapter || "").trim();
  if (!sessionId || !adapter) return res.status(400).json({ message: "诊断日志筛选参数不完整" });
  const entries = diagnosticEntries();
  const removed = filterDiagnosticEntries(entries, { sessionId, adapter }).length;
  const retained = entries.filter((entry) => entry.sessionId !== sessionId || entry.adapter !== adapter);
  try {
    writeFileSync(diagnosticLogPath, retained.length ? `${retained.map((entry) => JSON.stringify(entry)).join("\n")}\n` : "");
  } catch (error) {
    return res.status(500).json({ message: error.message || "清空诊断日志失败" });
  }
  return res.json({ removed });
});

app.get("/api/storage/status", (_req, res) => {
  const storage = cosConfig();
  return res.json(storage
    ? {
        configured: true,
        provider: "Tencent COS",
        bucket: storage.bucket,
        region: storage.region,
        endpoint: `https://${storage.bucket}.cos.${storage.region}.myqcloud.com`,
      }
    : { configured: false });
});

app.get("/api/image-config/models", async (req, res, next) => {
  try {
    const config = providerConfig(req, false, "image");
    if (!["fmgo", "canseedream", "qiqi"].includes(config.adapter)) throw httpError(400, "请选择受支持的图片接口协议");
    // Read-only discovery. Never create a generation or probe by submitting a task.
    const response = await upstream(`${config.baseUrl}/v1/models`, { headers: authHeaders(config) }, 8000);
    if ([401, 403].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      throw httpError(response.status, "图片模型目录鉴权失败，请检查 Key 或分组权限");
    }
    if ([404, 405, 501].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      const models = config.adapter === "fmgo" ? FMGO_IMAGE_MODELS : config.adapter === "canseedream" ? CANSEEDREAM_IMAGE_MODELS : QIQI_IMAGE_MODELS;
      return res.json({ ...parseImageModelCatalog({ models, source: "fallback" }, config.adapter), source: "fallback" });
    }
    if (!response.ok) throw httpError(502, "中转模型目录暂不可用，请检查接口地址和中转状态");
    let catalog;
    try { catalog = parseImageModelCatalog(await readJson(response), config.adapter, config.apiKey); }
    catch { throw httpError(502, "模型目录格式无效，请保留原模型或手动填写已适配模型"); }
    return res.json(catalog);
  } catch (error) {
    // Do not return arbitrary upstream messages/bodies that might echo credentials.
    if (error?.status === 400) return next(httpError(400, "图片中转配置无效：请检查公网 HTTPS 地址、协议及 Key"));
    if ([401, 403].includes(error?.status)) return next(httpError(error.status, "图片模型目录鉴权失败，请检查 Key 或分组权限"));
    if (error?.status === 502) return next(httpError(502, "图片模型目录不可用或格式无效，请检查地址或手动填写已适配模型"));
    return next(httpError(502, "图片模型目录连接失败或超时，请检查 HTTPS 接口地址、网络及中转状态"));
  }
});

app.get("/api/config/models", async (req, res, next) => {
  try {
    const config = providerConfig(req, false);
    if (config.adapter === "baoju") {
      const result = baojuModels(await readJson(await upstream(`${config.baseUrl}/api/v1/models`, { headers: authHeaders(config) })));
      return res.json(result);
    }
    if (config.adapter === "huajing") {
      const body = await readJson(await upstream(`${config.baseUrl}/v1/models`, { headers: authHeaders(config) }));
      const capabilities = {};
      const labels = {};
      for (const row of body.data || []) {
        if (!row.id || row.enabled === false) continue;
        const cap = row.generation || await huajingLiveCapability(config, row.id);
        if (cap.enabled === false) continue;
        capabilities[row.id] = huajingCapability(cap);
        labels[row.id] = `${row.id}${row.creditCost != null || cap.creditCost != null ? ` · ${row.creditCost ?? cap.creditCost}积分` : ""}`;
      }
      return res.json({ models: Object.keys(capabilities), capabilities, labels });
    }
    if (config.adapter === "bailing") {
      const response = await upstream(`${BAILING_BASE_URL}/v1/models`, { headers: authHeaders(config) });
      const models = bailingModels(await readJson(response));
      return res.json({ models });
    }
    if (config.adapter === "canseedream") {
      const keyCheck = await upstream(
        `${config.baseUrl}/api/v3/contents/generations/tasks/cstask_connection_test`,
        { headers: authHeaders(config) },
      );
      if ([401, 403].includes(keyCheck.status)) await readJson(keyCheck);
      const healthResponse = await upstream(`${config.baseUrl}/health`);
      const health = await readJson(healthResponse);
      const providers = Array.isArray(health?.defaults?.videoProviders)
        ? health.defaults.videoProviders
        : [];
      const capabilities = {};
      const labels = {};
      for (const provider of providers) {
        const id = String(provider?.id || "").trim();
        if (!id) continue;
        const limits = provider?.limits || {};
        const durations = provider?.duration === "auto"
          ? ["auto"]
          : Array.isArray(provider?.allowedDurations) && provider.allowedDurations.length
            ? provider.allowedDurations
            : [Number(provider?.durationSeconds) || 15];
        capabilities[id] = {
          images: Number(limits.maxImages) || 0,
          videos: Number(limits.maxVideos) || 0,
          audios: Number(limits.maxAudio) || 0,
          durations,
          resolutions: [String(provider?.resolution || "720p")],
          ratios: Array.isArray(limits.allowedRatios) && limits.allowedRatios.length
            ? limits.allowedRatios
            : ["16:9", "9:16", "1:1"],
          seed: false,
          syncAudio: true,
        };
        const cost = Number(provider?.pointsCost);
        labels[id] = `${provider?.label || id} · ${provider?.resolution || "720p"} · ${provider?.durationLabel || "自动"}${Number.isFinite(cost) ? ` · ${cost}积分` : ""}`;
      }
      return res.json({ models: Object.keys(capabilities), capabilities, labels });
    }
    if (config.adapter === "ziyuai") {
      const response = await upstream(`${config.baseUrl}/api/v1/models`, { headers: authHeaders(config) });
      const body = await readJson(response);
      const catalog = ziyuModels(body);
      return res.json(catalog);
    }
    if (config.adapter === "clmm") {
      const response = await upstream(CLMM_PRICING_URL, { headers: authHeaders(config) });
      const models = clmmModels(await readJson(response));
      return res.json({ models });
    }
    if (config.adapter === "aiyrx") {
      const response = await upstream(`${config.baseUrl}/v1/models`, { headers: authHeaders(config) });
      const catalog = aiyrxModels(await readJson(response));
      return res.json(catalog);
    }
    if (config.adapter === "seedancevideo") {
      const response = await upstream(`${config.baseUrl}/v1/models`, { headers: authHeaders(config) });
      const catalog = seedanceVideoModels(await readJson(response));
      return res.json(catalog);
    }
    if (config.adapter === "unmau") {
      const [modelsResponse, pricingResponse] = await Promise.all([
        upstream(`${UNMAU_BASE_URL}/v1/models`, { headers: authHeaders(config) }),
        upstream(`${UNMAU_BASE_URL}/api/pricing`).catch(() => null),
      ]);
      const catalog = unmauCatalog(pricingResponse?.ok ? await readJson(pricingResponse) : {}, await readJson(modelsResponse));
      return res.json(catalog);
    }
    if (config.adapter === "suanliai") {
      const bodies = [];
      const errors = [];
      for (const pathName of ["/v1/models", "/api/v1/models"]) {
        try {
          const response = await upstream(`${SUANLIAI_BASE_URL}${pathName}`, { headers: authHeaders(config) });
          bodies.push(await readJson(response));
        } catch (error) {
          errors.push(error);
        }
      }
      const catalog = suanliaiCatalog(...bodies);
      if (bodies.length) return res.json(catalog);
      const authError = errors.find((error) => [401, 403].includes(error.status));
      if (authError) throw authError;
      if (errors.length === 2) {
        return res.json({
          models: SUANLIAI_VIDEO_MODELS,
          source: "fallback",
          warning: `实时模型列表暂时不可用，显示内置参考列表，未核实 Key 权限：${errors[0]?.message || "连接失败"}`,
        });
      }
      throw httpError(502, "算力AI 当前 KEY 没有返回可用视频模型");
    }
    const response = await upstream(`${config.baseUrl}/v1/models`, { headers: authHeaders(config) });
    if (!response.ok && [404, 405, 501].includes(response.status)) {
      const fallback = fallbackModels(config.adapter);
      if (fallback.length) return res.json({ models: fallback, source: "fallback", warning: "模型列表接口不可用，当前显示内置参考列表，尚未核实这把 Key 的模型权限" });
    }
    const body = await readJson(response);
    const list = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : null;
    if (!list) throw httpError(502, "中转返回的模型列表格式无法识别");
    let models = [...new Set(list.map((item) => typeof item === "string" ? item : item?.id || item?.name)
      .filter((model) => typeof model === "string" && model.trim()).map((model) => model.trim()))];
    if (config.adapter === "maxforai") {
      models = maxforaiModels(models);
    }
    res.json({
      models, source: "live",
    });
  } catch (error) {
    const adapter = (() => {
      try { return providerConfig(req, false).adapter; } catch { return ""; }
    })();
    const fallback = fallbackModels(adapter);
    if (fallback.length && error.status >= 500) return res.json({ models: fallback, source: "fallback", warning: `实时模型读取失败，显示内置参考列表，未核实 Key 权限：${error.message}` });
    next(error);
  }
});

app.post("/api/materials", upload.array("references", 50), async (req, res, next) => {
  const files = Array.isArray(req.files) ? req.files : [];
  try {
    for (const file of files) fileBytes(file);
    const config = providerConfig(req, false);
    writeDiagnostic(req, "materials_request_parsed", {
      fileCount: files.length,
      totalBytes: files.reduce((total, file) => total + Number(file.size || 0), 0),
    });
    let meta;
    try {
      meta = JSON.parse(req.body.referenceMeta || "[]");
    } catch {
      throw httpError(400, "预上传素材信息无效");
    }
    if (!Array.isArray(meta) || meta.length !== files.length || meta.length > 50)
      throw httpError(400, "预上传素材数量无效");
    const prepareStartedAt = Date.now();
    writeDiagnostic(req, "materials_prepare_started", { materialCount: meta.length });
    const materials = await prepareMaterials(config, files, meta, req);
    writeDiagnostic(req, "materials_prepare_completed", {
      durationMs: Date.now() - prepareStartedAt,
      materialCount: materials.length,
      kinds: materials.reduce((result, item) => ({ ...result, [item.kind]: (result[item.kind] || 0) + 1 }), {}),
    });
    res.json({
      materials: materials.map((item) => ({
        key: item.projectAssetKey || item.key || item.tag,
        kind: item.kind,
        name: item.name,
        url: item.url,
        assetId: item.assetId,
        bytes: item.bytes || item.sizeBytes || null,
        durationSeconds: item.durationSeconds || null,
        ...(item.uploadMode === "panda-audio-cos" ? { uploadMode: item.uploadMode, expiresAt: item.expiresAt } : {}),
      })),
      expiresAt: config.adapter === "huajing" ? Number.MAX_SAFE_INTEGER : materialCacheExpiresAt(materials),
    });
    writeDiagnostic(req, "materials_response_sent", { materialCount: materials.length });
  } catch (error) {
    writeDiagnostic(req, "materials_failed", { error: error?.message || "素材预上传失败", status: error?.status || 500 });
    next(error);
  } finally {
    cleanupFiles(files);
  }
});

app.get("/api/image-tasks/recent", (req, res, next) => {
  try {
    const config = providerConfig(req, true, "image");
    if (!["fmgo", "canseedream", "qiqi"].includes(config.adapter)) throw httpError(400, "图片生成目前仅支持 FMGO、CanSeeDream 和 QIQI");
    res.json({ tasks: recentImageTaskRecords(config) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/image-tasks", upload.array("references", 16), async (req, res, next) => {
  const files = Array.isArray(req.files) ? req.files : [];
  try {
    for (const file of files) {
      fileBytes(file);
      if (!String(file.mimetype || "").startsWith("image/")) throw httpError(400, "图片生成只支持上传图片参考素材");
    }
    const config = providerConfig(req, true, "image");
    if (!["fmgo", "canseedream", "qiqi"].includes(config.adapter)) throw httpError(400, "图片生成目前仅支持 FMGO、CanSeeDream 和 QIQI");
    const prompt = String(req.body.prompt || "").trim();
    if (!prompt) throw httpError(400, "提示词不能为空");
    const input = {
      prompt,
      aspectRatio: ["Default", "auto", "8:1", "4:1", "21:9", "16:9", "5:4", "4:3", "3:2", "1:1", "2:3", "3:4", "4:5", "9:16", "1:4", "1:8"].includes(req.body.aspectRatio)
        ? req.body.aspectRatio
        : "1:1",
      size: ["auto", "1024x1024", "1536x1024", "1024x1536", "2048x2048", "2048x1152", "1152x2048", "3840x2160", "2160x3840", "1K", "2K", "4K"].includes(req.body.size)
        ? req.body.size
        : "auto",
      quality: ["auto", "low", "medium", "high"].includes(req.body.quality) ? req.body.quality : "auto",
    };
    const job = await createImage(config, input, files);
    const id = encodeJob({ ...job, apiKeyFingerprint: apiKeyFingerprint(config.apiKey) });
    const completed = job.status === "completed";
    const createdAt = new Date().toLocaleString("zh-CN", { hour12: false });
    const task = {
      id,
      status: completed ? "completed" : "queued",
      progress: completed ? 100 : 0,
      imageUrl: completed ? `/api/image-tasks/${encodeURIComponent(id)}/content` : undefined,
      createdAt,
      completedAt: completed ? createdAt : undefined,
      title: String(req.body.title || "").trim().slice(0, 200) || files[0]?.originalname || prompt.slice(0, 24) || config.model,
      batchId: String(req.body.batchId || "").trim().slice(0, 100) || null,
      batchIndex: req.body.batchId ? safeNumber(req.body.batchIndex, 1, 1, 100_000) : null,
      sourceName: String(req.body.sourceName || "").trim().slice(0, 255) || null,
      sourcePromptId: String(req.body.sourcePromptId || "").trim().slice(0, 100) || null,
      sourceReferenceId: String(req.body.sourceReferenceId || "").trim().slice(0, 100) || null,
      prompt,
      model: config.model,
      providerId: config.adapter,
    };
    saveImageTaskRecord({
      ...task,
      adapter: job.adapter,
      baseUrl: job.baseUrl,
      apiKeyFingerprint: apiKeyFingerprint(config.apiKey),
    });
    res.status(202).json({
      tasks: [task],
    });
  } catch (error) {
    next(error);
  } finally {
    cleanupFiles(files);
  }
});

app.get("/api/image-tasks/:id", async (req, res, next) => {
  try {
    const config = providerConfig(req, true, "image");
    const job = decodeJob(req.params.id);
    verifyJobConfig(config, job);
    if (job.mediaType !== "image") throw httpError(400, "这不是图片生成任务");
    if (job.adapter === "qiqi") {
      const exists = existsSync(path.join(imageResultDir, `${job.taskId}.bin`));
      res.json({
        id: req.params.id,
        status: exists ? "completed" : "failed",
        progress: exists ? 100 : 0,
        imageUrl: exists ? `/api/image-tasks/${encodeURIComponent(req.params.id)}/content` : undefined,
        error: exists ? undefined : "本地图片结果文件已不存在",
      });
      return;
    }
    const response = await upstream(`${config.baseUrl}${job.statusPath}`, { headers: authHeaders(config) });
    const body = await readJson(response);
    const status = normalizeStatus(body?.status || body?.state || body?.task?.status || body?.data?.status);
    const failure = status === "failed" ? taskFailureDetails(body) : null;
    res.json({
      id: req.params.id,
      status,
      progress: normalizedTaskProgress(status, body?.progress ?? body?.task?.progress ?? body?.data?.progress ?? 0),
      imageUrl: status === "completed" ? `/api/image-tasks/${encodeURIComponent(req.params.id)}/content` : undefined,
      error: failure?.reason,
      cost: body?.cost ?? body?.usage?.cost ?? body?.metadata?.cost,
      completedAt: dateText(body?.completed_at || body?.completedAt),
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/image-tasks/:id/content", async (req, res, next) => {
  try {
    const config = providerConfig(req, true, "image");
    const job = decodeJob(req.params.id);
    verifyJobConfig(config, job);
    if (job.mediaType !== "image") throw httpError(400, "这不是图片生成任务");
    if (job.adapter === "qiqi") {
      const resultPath = path.join(imageResultDir, `${job.taskId}.bin`);
      if (!existsSync(resultPath)) throw httpError(404, "本地图片结果文件已不存在");
      res.type(job.resultMime || "image/png").send(readFileSync(resultPath));
      return;
    }
    const statusResponse = await upstream(`${config.baseUrl}${job.statusPath}`, { headers: authHeaders(config) });
    const body = await readJson(statusResponse);
    const status = normalizeStatus(body?.status || body?.state || body?.task?.status || body?.data?.status);
    if (status !== "completed") throw httpError(409, "图片尚未生成完成");
    const imageUrl = imageUrlsFrom(body, config.baseUrl)[0];
    if (!imageUrl) throw httpError(502, "任务已完成但没有返回图片地址");
    if (/^data:image\//i.test(imageUrl)) {
      const match = imageUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
      if (!match) throw httpError(502, "上游返回的图片 Base64 无效");
      res.type(match[1]).send(Buffer.from(match[2], "base64"));
      return;
    }
    const resultUrl = publicUrl(imageUrl, "图片地址");
    const providerUrl = new URL(config.baseUrl);
    const headers = {
      Accept: "image/*,*/*",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36",
      Referer: `${providerUrl.origin}/`,
    };
    let response = await upstream(resultUrl, { headers }, 360_000);
    if (!response.ok && (resultUrl.origin === providerUrl.origin || sameSiteHost(resultUrl, providerUrl))) {
      await response.body?.cancel().catch(() => {});
      response = await upstream(resultUrl, { headers: { ...headers, Authorization: `Bearer ${config.apiKey}` } }, 360_000);
    }
    if (!response.ok) {
      const statusCode = response.status;
      await response.body?.cancel().catch(() => {});
      throw httpError(statusCode, `读取生成图片失败（HTTP ${statusCode}）`);
    }
    streamResponse(response, res);
  } catch (error) {
    next(error);
  }
});

app.post("/api/tasks", upload.array("references", 50), async (req, res, next) => {
  const files = Array.isArray(req.files) ? req.files : [];
  try {
    // Multer 完成接收后立即把素材读入内存，避免系统清理临时目录或
    // 多素材逐个转链期间文件被移除，导致后续 readFile 出现 ENOENT。
    for (const file of files) fileBytes(file);
    const config = providerConfig(req);
    writeDiagnostic(req, "task_request_parsed", {
      fileCount: files.length,
      totalBytes: files.reduce((total, file) => total + Number(file.size || 0), 0),
    });
    const rawPrompt = String(req.body.prompt || "").trim();
    if (!rawPrompt) throw httpError(400, "提示词不能为空");
    let meta;
    try {
      meta = JSON.parse(req.body.referenceMeta || "[]");
    } catch {
      throw httpError(400, "参考素材信息无效");
    }
    if (!Array.isArray(meta) || meta.length > 50) throw httpError(400, "参考素材数量无效");
    const requestedDuration = safeNumber(req.body.duration, 5, 1, config.adapter === "baoju" ? 600 : 60);
    validateLwaigcLimits(config, meta, requestedDuration);
    // 已适配的多档模型在素材上传前校验清晰度，不自动换档。
    const lwaigcResolution = config.adapter === "lwaigc"
      ? lwaigcSelectedResolution(config.model, req.body.resolution)
      : null;
    validateMeaiccLimits(config, meta, requestedDuration);
    validateProviderLimits(config, meta, requestedDuration);
    if (config.adapter === "clmm") {
      const issue = clmmLimitIssue(config.model, meta, requestedDuration);
      if (issue) throw httpError(400, issue);
    }
    if (config.adapter === "pidoi") {
      const issue = pidoiLimitIssue(config.model, meta, requestedDuration);
      if (issue) throw httpError(400, issue);
    }
    const prepareStartedAt = Date.now();
    writeDiagnostic(req, "task_materials_prepare_started", { materialCount: meta.length });
    const materials = await prepareMaterials(config, files, meta, req);
    writeDiagnostic(req, "task_materials_prepare_completed", {
      durationMs: Date.now() - prepareStartedAt,
      materialCount: materials.length,
      cachedUrlCount: meta.filter((item) => item.url).length,
    });
    const autoReference = String(req.body.autoReference || "true") !== "false";
    const prompt = config.adapter === "maxforai" && autoReference
      ? maxforaiReferencePrompt(rawPrompt, materials)
      : config.adapter === "lwaigc" && autoReference
        ? lwaigcReferencePrompt(rawPrompt, materials)
        : config.adapter === "suanliai"
          ? suanliaiReferencePrompt(config.model, rawPrompt, materials, autoReference)
        : withReferenceMapping(rawPrompt, materials, autoReference);
    if (config.adapter === "seedancevideo" && prompt.length > 10000)
      throw httpError(400, `Seedance 视频提示词最多 10000 字，当前为 ${prompt.length} 字`);
    if (config.adapter === "pidoi" && config.model === "tejiasd" && prompt.length > 2500)
      throw httpError(400, `Pidoi tejiasd 提示词最多 2500 字，当前为 ${prompt.length} 字`);
    if (config.adapter === "lwaigc") {
      const promptIssue = lwaigcPromptIssue(config.model, prompt);
      if (promptIssue) throw httpError(400, promptIssue);
    }
    const input = {
      prompt,
      materials,
      duration: requestedDuration,
      resolution: lwaigcResolution ?? (["seedancevideo", "baoju"].includes(config.adapter)
        ? String(req.body.resolution || "").trim().slice(0, 64)
        : ["480p", "720p", "768p", "1080p", "2k", "2K", "4k", "4K"].includes(req.body.resolution)
          ? req.body.resolution
          : "720p"),
      aspectRatio: config.adapter === "baoju" ? String(req.body.aspectRatio || "").trim().slice(0, 32)
        : ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16", "auto", "adaptive"].includes(req.body.aspectRatio)
        ? req.body.aspectRatio
        : "16:9",
      seed: String(req.body.seed || "").trim()
        ? safeNumber(req.body.seed, 0, 0, 2147483647)
        : null,
      syncAudio: String(req.body.syncAudio || "false") === "true",
    };
    if (config.adapter === "lwaigc" && isLwaigcDqModel(config.model) && Number(input.seed) > 999999999)
      throw httpError(400, "DQ Seedance 2.0 的随机种子必须在 0–999999999 之间");
    const quantity = safeNumber(req.body.quantity, 1, 1, 4);
    if (["seedancevideo", "baoju"].includes(config.adapter) && quantity === 1) input.clientSubmissionKey = String(req.body.clientSubmissionKey || "");
    const providerStartedAt = Date.now();
    writeDiagnostic(req, "provider_submit_started", {
      quantity,
      duration: requestedDuration,
      materialCounts: materials.reduce((result, item) => ({ ...result, [item.kind]: (result[item.kind] || 0) + 1 }), {}),
    });
    if (config.adapter === "maxforai") {
      const payload = maxforaiVideoPayload(config.model, input);
      writeDiagnostic(req, "maxforai_payload_prepared", {
        payloadKeys: Object.keys(payload).sort(),
        referenceCounts: {
          images: Array.isArray(payload.images) ? payload.images.length : 0,
          videos: Array.isArray(payload.videos) ? payload.videos.length : 0,
          audios: Array.isArray(payload.audios) ? payload.audios.length : 0,
          imageUrls: Array.isArray(payload.image_urls) ? payload.image_urls.length : 0,
          videoUrls: Array.isArray(payload.video_urls) ? payload.video_urls.length : 0,
          audioUrls: Array.isArray(payload.audio_urls) ? payload.audio_urls.length : 0,
        },
        promptReferences: [...new Set(Array.from(prompt.matchAll(/@(image|video|audio)\d+/gi), (match) => match[0].toLowerCase()))],
        sameCredential: config.mediaUploadKey === config.apiKey,
      });
    }
    let jobs;
    if (config.adapter === "seedancevideo") {
      jobs = [];
      try {
        for (let index = 0; index < quantity; index += 1) jobs.push(await createVideo(config, input));
      } catch (error) {
        if (jobs.length) {
          error.submissionUnknown = true;
          error.message = `已有 ${jobs.length} 条任务受理（${jobs.map((job) => job.taskId).join("、")}）；后续提交异常：${error.message}。为避免重复扣费，不会自动整批重交，请先核对中转后台。`;
        }
        throw error;
      }
    } else if (config.adapter === "huajing" || (config.adapter === "fmgo" && /^ss-v2(?:-fast)?$/i.test(config.model))) {
      jobs = [];
      for (let index = 0; index < quantity; index += 1) {
        if (index && config.adapter !== "huajing") await new Promise((resolve) => setTimeout(resolve, 5000));
        jobs.push(await createVideo(config, input));
      }
    } else {
      jobs = await Promise.all(Array.from({ length: quantity }, () => createVideo(config, input)));
    }
    writeDiagnostic(req, "provider_task_ids_received", {
      durationMs: Date.now() - providerStartedAt,
      quantity: jobs.length,
      upstreamTaskIds: jobs.map((job) => job.taskId),
    });
    const createdAt = new Date().toLocaleString("zh-CN", { hour12: false });
    const tasks = jobs.map((job) => {
      const id = encodeJob({ ...job, apiKeyFingerprint: apiKeyFingerprint(config.apiKey) });
      return {
        id,
        submissionVerified: true,
        status: ["seedancevideo", "baoju"].includes(job.adapter) ? job.status : "queued",
        progress: ["seedancevideo", "baoju"].includes(job.adapter) ? job.progress : 0,
        ...(["seedancevideo", "baoju"].includes(job.adapter) && job.error ? { error: job.error } : {}),
        ...(["seedancevideo", "baoju"].includes(job.adapter) && job.status === "completed" ? { sourceVideoUrl: job.videoUrl, videoUrl: `/api/tasks/${encodeURIComponent(id)}/content` } : {}),
        ...(job.adapter === "baoju" ? { retryAfterMs: job.retryAfterMs, autoRetryBlocked: Boolean(job.autoRetryBlocked) } : {}),
        createdAt,
      };
    });
    const pandaAudioMaterials = materials
      .filter((item) => item.uploadMode === "panda-audio-cos" && item.projectAssetKey)
      .map(({ projectAssetKey: key, url, expiresAt, uploadMode }) => ({ key, url, expiresAt, uploadMode }));
    res.status(202).json({ tasks, ...(pandaAudioMaterials.length ? { pandaAudioMaterials } : {}) });
    writeDiagnostic(req, "task_response_sent", { quantity: tasks.length });
  } catch (error) {
    writeDiagnostic(req, "task_submission_failed", {
      error: error?.message || "任务提交失败",
      status: error?.status || (error?.name === "TimeoutError" ? 504 : 500),
      ambiguous: isAmbiguousMeaiccSubmission(error, req),
    });
    next(error);
  } finally {
    cleanupFiles(files);
  }
});

app.post("/api/tasks/recover", async (req, res, next) => {
  try {
    const config = providerConfig(req);
    if (config.adapter !== "meaicc") throw httpError(400, "当前仅支持找回 MEAICC 任务");
    const taskIds = Array.isArray(req.body?.taskIds)
      ? req.body.taskIds.map((value) => String(value || "").trim()).filter(Boolean)
      : [];
    if (!taskIds.length || taskIds.length > 50) throw httpError(400, "请输入 1—50 个 MEAICC 任务 ID");
    const validMeaiccTaskId = /^(?:wr_[0-9a-f-]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
    if (taskIds.some((taskId) => !validMeaiccTaskId.test(taskId)))
      throw httpError(400, "MEAICC 任务 ID 格式不正确");
    const createdAt = new Date().toLocaleString("zh-CN", { hour12: false });
    res.json({
      tasks: taskIds.map((taskId) => ({
        id: encodeJob({
          adapter: config.adapter,
          baseUrl: config.baseUrl,
          taskId,
          statusPath: `/v1/videos/${encodeURIComponent(taskId)}`,
          model: config.model,
          apiKeyFingerprint: apiKeyFingerprint(config.apiKey),
        }),
        upstreamTaskId: taskId,
        submissionVerified: false,
        status: "queued",
        progress: 0,
        createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/tasks/recover-submissions", async (req, res, next) => {
  try {
    const config = providerConfig(req);
    if (!["seedancevideo", "baoju"].includes(config.adapter)) throw httpError(400, "当前中转不支持按原始提交核对");
    const keys = [...new Set(Array.isArray(req.body?.idempotencyKeys) ? req.body.idempotencyKeys : [])];
    if (!keys.length || keys.length > 50 || keys.some((key) => typeof key !== "string" || !/^[0-9a-f-]{36}$/i.test(key)))
      throw httpError(400, "请选择 1—50 条保留了原始幂等编号的待确认任务");
    const results = config.adapter === "baoju" ? await recoverBaojuSubmissions(config, keys) : await recoverSeedanceSubmissions(config, keys);
    res.json({ results: results.map(({ job, ...result }) => {
      if (!job) return result;
      const id = encodeJob({ ...job, apiKeyFingerprint: apiKeyFingerprint(config.apiKey) });
      return { ...result, task: { id, upstreamTaskId: job.taskId, model: job.model,
        status: job.status, progress: job.progress, error: job.error,
        ...(job.adapter === "baoju" ? { autoRetryBlocked: Boolean(job.autoRetryBlocked) } : {}),
        ...(job.status === "completed" ? { sourceVideoUrl: job.videoUrl, videoUrl: `/api/tasks/${encodeURIComponent(id)}/content` } : {}) } };
    }) });
  } catch (error) {
    writeDiagnostic(req, "seedance_recovery_failed", { status: error.status, error: error.message, connectionError: error.name });
    next(error);
  }
});

app.get("/api/tasks/:id", async (req, res, next) => {
  try {
    const config = providerConfig(req);
    const job = decodeJob(req.params.id);
    verifyJobConfig(config, job);
    const pollStartedAt = Date.now();
    const result = await pollJob(config, job);
    const failure = result.status === "failed" ? taskFailureDetails(result.body) : null;
    writeDiagnostic(req, "task_status_received", {
      durationMs: Date.now() - pollStartedAt,
      upstreamTaskId: job.taskId,
      taskStatus: result.status,
      progress: result.progress,
      failureReason: failure?.reason,
      failureCode: failure?.code,
    });
    res.json({
      id: req.params.id,
      ...((String(result.body?.id || result.body?.task_id || result.body?.taskId || result.body?.data?.id || result.body?.data?.task_id || result.body?.data?.taskId || "") === String(job.taskId)
        || (result.status === "completed" && result.videoUrl)) ? { submissionVerified: true } : {}),
      status: result.status,
      progress: result.progress,
      videoUrl: result.status === "completed" ? `/api/tasks/${encodeURIComponent(req.params.id)}/content` : undefined,
      sourceVideoUrl: result.status === "completed" ? result.videoUrl : undefined,
      error: failure?.reason,
      cost: result.body?.cost ?? result.body?.amount ?? result.body?.usage?.cost ?? result.body?.metadata?.cost,
      completedAt: dateText(result.body?.completed_at || result.body?.completedAt),
      retryAfterMs: result.retryAfterMs,
      ...(job.adapter === "baoju" ? { autoRetryBlocked: Boolean(result.body?.autoRetryBlocked) } : {}),
    });
  } catch (error) {
    writeDiagnostic(req, "task_status_failed", { error: error?.message || "查询任务状态失败", status: error?.status || 500 });
    next(error);
  }
});

app.get("/api/tasks/:id/content", async (req, res, next) => {
  try {
    const job = decodeJob(req.params.id);
    const range = req.get("range");
    if (job.adapter === "seedancevideo" && seedanceVideoBaseUrl(job.baseUrl) === PANDA626_BASE_URL) {
      const response = await upstream(`${seedanceVideoBaseUrl(job.baseUrl)}/v1/videos/${encodeURIComponent(job.taskId)}/content`, {
        headers: range ? { Range: range } : {},
      }, 1_800_000);
      if (!response.ok) await readJson(response);
      if (/json/i.test(response.headers.get("content-type") || "")) {
        const body = await readJson(response);
        throw httpError(409, body?.error?.message || body?.message || "成片文件仍在准备，请稍后查询原任务再下载");
      }
      return streamResponse(response, res);
    }
    const recoveredVideoUrl = job.adapter === "fmgo" ? recoveredFmgoVideoUrl(job.taskId) : null;
    if (recoveredVideoUrl) {
      const recoveredResponse = await upstream(recoveredVideoUrl, {
        headers: {
          Accept: "video/*,*/*",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36",
          Referer: "https://www.fmgo.top/",
          ...(range ? { Range: range } : {}),
        },
      }, 1_800_000);
      if (recoveredResponse.ok) return streamResponse(recoveredResponse, res);
      await recoveredResponse.body?.cancel().catch(() => {});
    }

    const config = providerConfig(req);
    verifyJobConfig(config, job);
    if (job.adapter === "baoju") {
      let url = `${config.baseUrl}/api/v1/videos/${encodeURIComponent(job.taskId)}/content?index=0`;
      for (let hop = 0; hop < 4; hop += 1) {
        const response = await upstream(url, {
          redirect: "manual", headers: { ...(hop === 0 ? authHeaders(config) : {}), ...(range ? { Range: range } : {}) },
        }, 1800000);
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get("location");
          await response.body?.cancel().catch(() => {});
          if (!location || hop === 3) throw httpError(502, "Baoju 下载跳转异常，请重新查询原任务");
          url = publicUrl(new URL(location, url).toString(), "Baoju 下载地址").toString();
          continue;
        }
        if (!response.ok) await readJson(response);
        if (/json|text\/html/i.test(response.headers.get("content-type") || "")) {
          await response.body?.cancel().catch(() => {});
          throw httpError(409, "Baoju 成片尚未就绪，请继续查询原任务，不要重新生成");
        }
        return streamResponse(response, res);
      }
    }
    const suppliedSourceUrl = req.query.source
      ? publicUrl(String(req.query.source), "已保存的视频地址").toString()
      : null;
    const directContentPaths = job.contentPath
      ? [job.contentPath]
      : directTaskContentPaths(config.adapter, job.taskId);
    for (const contentPath of directContentPaths) {
      const fixedResponse = await upstream(
        `${config.baseUrl}${contentPath}`,
        { headers: config.adapter === "bailing" ? (range ? { Range: range } : {}) : authHeaders(config, range ? { Range: range } : {}) },
        1_800_000,
      );
      if (fixedResponse.ok) return streamResponse(fixedResponse, res);
      await fixedResponse.body?.cancel().catch(() => {});
    }

    const cachedVideoUrl = completedVideoUrls.get(`${config.baseUrl}\n${job.taskId}`);
    const result = cachedVideoUrl
      ? { status: "completed", videoUrl: cachedVideoUrl }
      : recoveredVideoUrl
        ? { status: "completed", videoUrl: recoveredVideoUrl }
      : await pollJob(config, job);
    if (shouldRejectUnfinishedVideo(result.status, suppliedSourceUrl)) throw httpError(409, "视频尚未生成完成");
    const candidateUrls = cachedVideoUrl
      ? [cachedVideoUrl]
      : recoveredVideoUrl
        ? [recoveredVideoUrl]
        : videoUrlsFrom(result.body, config.baseUrl);
    if (suppliedSourceUrl && !candidateUrls.includes(suppliedSourceUrl)) candidateUrls.unshift(suppliedSourceUrl);
    if (result.videoUrl && !candidateUrls.includes(result.videoUrl)) candidateUrls.unshift(result.videoUrl);
    // 部分 LWAIGC 通道会先把任务标成 completed，随后几秒才写入视频地址。
    // 下载时短暂复查，避免把尚未同步完成误报成永久地址不可用。
    if (!candidateUrls.length) {
      for (let attempt = 0; attempt < 4 && !candidateUrls.length; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const refreshed = await pollJob(config, job);
        if (refreshed.status !== "completed") continue;
        candidateUrls.push(...videoUrlsFrom(refreshed.body, config.baseUrl));
        if (refreshed.videoUrl && !candidateUrls.includes(refreshed.videoUrl)) candidateUrls.unshift(refreshed.videoUrl);
      }
    }
    if (!candidateUrls.length) throw httpError(502, "任务已完成，但中转站暂时还没有返回视频地址；工作台已自动复查4次，请稍后再下载");
    const providerUrl = new URL(config.baseUrl);
    let lastStatus = 502;
    let attemptedUrls = 0;
    const tryCandidateUrls = async (urls) => {
      for (const candidateUrl of urls) {
        attemptedUrls += 1;
        const resultUrl = publicUrl(candidateUrl, "视频地址");
        const sameProvider = resultUrl.origin === providerUrl.origin || sameSiteHost(resultUrl, providerUrl);
        const headers = {
          Accept: "video/*,*/*",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36",
          Referer: `${providerUrl.origin}/`,
          ...(range ? { Range: range } : {}),
        };
        let response = await upstream(resultUrl, { headers }, 1_800_000);
        if (!response.ok && sameProvider) {
          await response.body?.cancel().catch(() => {});
          response = await upstream(resultUrl, {
            headers: { ...headers, Authorization: `Bearer ${config.apiKey}` },
          }, 1_800_000);
        }
        if (response.ok) {
          streamResponse(response, res);
          return true;
        }
        lastStatus = response.status;
        await response.body?.cancel().catch(() => {});
      }
      return false;
    };
    if (await tryCandidateUrls(candidateUrls)) return;

    // 中转站返回的视频地址可能带有效期签名。缓存地址失效时，重新查询任务
    // 取得最新结果地址再试一次；这不仅适用于 MEAICC，LWAIGC、MaxForAI
    // 等中转也可能使用临时下载地址。
    if (cachedVideoUrl) {
      completedVideoUrls.delete(`${config.baseUrl}\n${job.taskId}`);
      const refreshed = await pollJob(config, job);
      if (refreshed.status === "completed") {
        const refreshedUrls = videoUrlsFrom(refreshed.body, config.baseUrl);
        if (refreshed.videoUrl && !refreshedUrls.includes(refreshed.videoUrl))
          refreshedUrls.unshift(refreshed.videoUrl);
        if (await tryCandidateUrls(refreshedUrls)) return;
      }
    }
    if (config.adapter === "viralee" && lastStatus === 404) {
      throw httpError(410, "ViralE 返回的视频结果地址已经失效（上游 HTTP 404），请让中转站刷新下载地址或到中转站任务记录中下载");
    }
    throw httpError(lastStatus, `读取生成视频失败：已尝试 ${attemptedUrls} 个结果地址（最后 HTTP ${lastStatus}）`);
  } catch (error) {
    next(error);
  }
});

if (!process.argv.includes("--api-only")) {
  app.use(express.static(path.join(rootDir, "dist")));
  app.get("*", (_req, res) => res.sendFile(path.join(rootDir, "dist", "index.html")));
}

function isAmbiguousMeaiccSubmission(error, req) {
  if (req.method !== "POST" || req.path !== "/api/tasks") return false;
  if (String(req.get("x-api-adapter") || "").toLowerCase() !== "meaicc") return false;
  const status = Number(error?.status || 0);
  const message = String(error?.message || "");
  return [408, 502, 504, 520, 522, 523, 524].includes(status)
    || /fetch failed|timeout|timed out|network|socket|ECONNRESET|UND_ERR/i.test(message);
}

app.use((error, req, res, _next) => {
  if (error.submissionUnknown) return res.status(502).json({
    code: "SUBMISSION_UNKNOWN", submissionUnknown: true, idempotencyKey: error.idempotencyKey, message: error.message,
  });
  if (isAmbiguousMeaiccSubmission(error, req)) {
    return res.status(502).json({
      code: "SUBMISSION_UNKNOWN",
      submissionUnknown: true,
      message: "MEAICC 可能已经收到任务，但连接超时，工作台没有拿到任务 ID。请先到中转后台核对；为避免重复扣费，本条不会自动重试。",
    });
  }
  const status = Number(
    error?.status ||
      (error instanceof multer.MulterError ? (error.code === "LIMIT_FILE_SIZE" ? 413 : 400) : 0) ||
      (error?.name === "TimeoutError" ? 504 : 500),
  );
  res.status(status >= 400 && status < 600 ? status : 500).json({
    message: error?.message || "服务器处理失败",
    retryAfterMs: error.retryAfterMs,
  });
});

app.listen(port, () => console.log(`AI Video Workbench server listening on ${port}`));
