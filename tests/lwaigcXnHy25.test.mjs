import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { isLwaigcDqModel, lwaigcLimitIssue, lwaigcPromptIssue, lwaigcReferencePrompt, lwaigcSelectedResolution, lwaigcVideoPayload } from "../src/lwaigcCatalog.js";
import { capabilityFor, FALLBACK_MODELS } from "../src/providerCatalog.js";

const models = ["xn-sd2.5-v1", "hy-sd2.5-v3"];
const source = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const materials = ["image", "audio"].map((kind) => ({
  kind, url: `https://assets.example/reference-${kind}`, noAutoMention: true,
}));

function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}

function mockTaskRoute(model) {
  const events = [];
  let handler;
  let response;
  const context = vm.createContext({
    app: { post: (path, _middleware, callback) => { assert.equal(path, "/api/tasks"); handler = callback; } },
    upload: { array: () => () => {} },
    providerConfig: () => ({ adapter: "lwaigc", model, baseUrl: "https://ai.lwaigc.cn", apiKey: "mock-only" }),
    lwaigcLimitIssue, lwaigcPromptIssue, lwaigcReferencePrompt, lwaigcSelectedResolution, lwaigcVideoPayload, isLwaigcDqModel,
    httpError: (status, message) => Object.assign(new Error(message), { status }),
    writeDiagnostic: () => {}, cleanupFiles: () => {}, isAmbiguousMeaiccSubmission: () => false,
    prepareMaterials: async (_config, _files, meta) => { events.push("prepare"); return meta; },
    createVideo: (config, input) => context.createLwaigc(config, input),
    crypto: { randomUUID: () => "mock-client-id" },
    authHeaders: (_config, headers) => headers,
    encodeJob: (job) => job.taskId, apiKeyFingerprint: () => "mock",
    upstream: async (url, options) => {
      events.push({ url, options });
      return new Response(JSON.stringify({ id: "mock-relay-id", status: "queued" }), { status: 202 });
    },
  });
  vm.runInContext(
    section("function safeNumber", "function cleanupFiles") +
    section("async function readJson", "function fallbackModels") +
    section("function taskIdFrom", "function normalizeStatus") +
    section("async function createLwaigc", "async function createBaojuVideo") +
    section('app.post("/api/tasks",', 'app.post("/api/tasks/recover"'),
    context,
  );
  return {
    events,
    async submit(resolution) {
      await handler({ files: [], body: {
        prompt: "保持主体一致", duration: "30", resolution, aspectRatio: "9:16", referenceMeta: JSON.stringify(materials),
      } }, { status: (status) => ({ json: (body) => { response = { status, body }; } }) }, (error) => { throw error; });
      return response;
    },
  };
}

test("XN and HY SD2.5 expose selectable 480p/720p and their documented duration/reference limits", () => {
  const references = (kind, count) => Array.from({ length: count }, () => ({ kind }));
  const maximum = [...references("image", 30), ...references("audio", 10)];
  for (const model of models) {
    assert.ok(FALLBACK_MODELS.lwaigc.includes(model), model);
    const cap = capabilityFor({ adapter: "lwaigc", model });
    assert.equal(cap._capabilityUnverified, undefined, model);
    assert.equal(cap._sdVersion, "sd25", model);
    assert.deepEqual(cap.resolutions, ["480p", "720p"], model);
    assert.deepEqual(cap.durations, Array.from({ length: 27 }, (_, index) => index + 4), model);
    assert.deepEqual([cap.images, cap.videos, cap.audios], [30, 0, 10], model);
    for (const duration of [4, 30]) assert.equal(lwaigcLimitIssue(model, maximum, duration), "", model);
    for (const [kind, limit] of [["image", 30], ["video", 0], ["audio", 10]]) {
      assert.match(lwaigcLimitIssue(model, [...maximum, { kind }], 30), new RegExp(`参考最多 ${limit} 个`), model);
    }
    for (const duration of [3, 4.5, 31]) assert.match(lwaigcLimitIssue(model, [], duration), /不支持/, model);
  }
});

test("HY enforces the documented 8000-character prompt limit without borrowing it for XN", () => {
  const atLimit = "镜".repeat(8000);
  assert.equal(lwaigcPromptIssue("hy-sd2.5-v3", atLimit), "");
  assert.match(lwaigcPromptIssue("hy-sd2.5-v3", atLimit + "头"), /8000.*8001/);
  assert.equal(lwaigcPromptIssue("xn-sd2.5-v1", atLimit + "头"), "");
});

test("the task route sends each chosen XN/HY resolution in the unified video request", async () => {
  for (const model of models) {
    const route = mockTaskRoute(model);
    for (const [input, resolution] of [[" 480P ", "480p"], ["720p", "720p"]]) {
      const result = await route.submit(input);
      assert.equal(result.status, 202);
      assert.equal(result.body.tasks[0].id, "mock-relay-id");
      assert.equal(route.events.shift(), "prepare");
      const { url, options } = route.events.shift();
      assert.equal(url, "https://ai.lwaigc.cn/v1/videos");
      assert.equal(options.method, "POST");
      assert.deepEqual(JSON.parse(options.body), {
        model, client_task_id: "workbench_mock-client-id", prompt: "保持主体一致",
        seconds: 30, aspect_ratio: "9:16", resolution,
        image_urls: [materials[0].url], audio_urls: [materials[1].url],
      });
      assert.equal(route.events.length, 0);
    }
  }
});

test("the task route rejects missing and unsupported XN/HY resolutions before material preparation", async () => {
  for (const model of models) {
    const route = mockTaskRoute(model);
    for (const resolution of [undefined, "", "auto", "1080p", "4K"]) {
      await assert.rejects(route.submit(resolution), (error) => error.status === 400 && /480p.*720p/.test(error.message));
      assert.deepEqual(route.events, [], model);
    }
  }
});

test("fixed-resolution and unverified LWAIGC models still omit resolution", async () => {
  for (const model of ["qi-sd2.5-v1", "future-sd2.5-model"]) {
    const route = mockTaskRoute(model);
    assert.equal((await route.submit("")).status, 202);
    assert.deepEqual(route.events.map((event) => typeof event), ["string", "object"]);
    assert.equal("resolution" in JSON.parse(route.events[1].options.body), false, model);
  }
});
