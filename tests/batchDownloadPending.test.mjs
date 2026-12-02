import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { batchItemDownloadCandidates, preferredBatchDownloadTasks, downloadTaskBuckets } from "../src/taskDownload.js";
import { filterBatchItems } from "../src/batchPrompts.js";

const source = readFileSync(new URL("../src/BatchPanel.jsx", import.meta.url), "utf8");
function fixture(count = 83) {
  const items = Array.from({ length: count }, (_, index) => ({
    id: `row-${index}`, taskIds: [`task-${index}`], section: index + 1,
    sourceName: "第1集.txt", status: "generated", downloaded: index < 70,
    prompt: index < 70 ? `原稿${index}` : `修改后的草稿${index}`,
    references: [{ kind: "image", name: "新参考.png" }],
  }));
  const tasks = items.map((item, index) => ({
    id: item.taskIds[0], status: "completed", batchTitle: "第1集", batchSection: item.section,
    downloadedAtMs: index < 70 ? 100 : undefined,
    reuseSnapshot: { prompt: `原稿${index}`, references: item.references },
  }));
  return { items, tasks };
}
function flow(items, tasks) {
  const notices = [], calls = [];
  const ctx = vm.createContext({
    items, overnightItems: items, overnightPlan: { createdAt: 1 },
    overnightReport: { generated: items.length, itemCount: items.length },
    summary: { generated: items.length }, filterBatchItems, preferredBatchDownloadTasks,
    allTasks: async () => tasks, withDownloadedFlags: (values) => values,
    setFinalDownloading: () => {}, setItems: () => {}, onNotice: (value) => notices.push(value),
    onDownloadTasks: async (selected, _id, _label, options) => {
      calls.push({ selected, options });
      return { downloadedTaskIds: downloadTaskBuckets(selected, options).pending.map((task) => task.id) };
    },
  });
  for (const [start, end] of [["  async function downloadFinalCollection(", "  function checkOvernightReadiness("], ["  async function downloadOvernightCollection(", "  const validUploaded ="]]) {
    vm.runInContext(source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start))), ctx);
  }
  return { ctx, calls, notices };
}

test("83 generated sections download only the pending 13, even after draft changes", async () => {
  const { items, tasks } = fixture();
  assert.equal(batchItemDownloadCandidates(items[70], tasks).length, 0, "generation identity stays strict");
  const state = flow(items, tasks);
  await state.ctx.downloadFinalCollection();
  assert.equal(state.calls.length, 1);
  assert.deepEqual(state.calls[0].selected.map((task) => task.id), tasks.slice(70).map((task) => task.id));
  assert.equal(downloadTaskBuckets(state.calls[0].selected, state.calls[0].options).pending.length, 13);
  assert.equal(items[70].downloaded, false, "selecting a download does not mark success");
});

test("pending section selection is not silently skipped by a contradictory historical task receipt", async () => {
  const { items, tasks } = fixture();
  tasks.forEach((task) => { task.downloadedAtMs = 100; });
  const state = flow(items, tasks);
  await state.ctx.downloadFinalCollection();
  assert.equal(state.calls[0].selected.length, 13);
  assert.equal(downloadTaskBuckets(state.calls[0].selected, state.calls[0].options).pending.length, 13);
  assert.equal(tasks[0].downloadedAtMs, 100, "no receipt is erased");
});

test("missing pending task records are reported, not replaced by 70 downloaded successes", async () => {
  const { items, tasks } = fixture();
  const state = flow(items, tasks.slice(0, 70));
  await state.ctx.downloadFinalCollection();
  assert.equal(state.calls.length, 0);
  assert.match(state.notices[0], /13.*未找到/);
  assert.doesNotMatch(state.notices[0], /当前成功的视频都已下载/);
});

test("partial matches report the unresolved sections explicitly", async () => {
  const { items, tasks } = fixture();
  const state = flow(items, tasks.slice(0, 80));
  await state.ctx.downloadFinalCollection();
  assert.equal(state.calls[0].selected.length, 10);
  assert.match(state.notices.at(-1), /成功 10 节.*3 节.*仍未下载/);
});

test("exact-ID download recovery rejects wrong source, section, unusable, failed or absent tasks", () => {
  const { items, tasks } = fixture();
  const item = items[70], task = tasks[70];
  for (const change of [{ batchTitle: "第2集" }, { batchSection: 72 }, { status: "failed" }, { reviewStatus: "dissatisfied" }, { id: "other-id" }]) {
    assert.deepEqual(preferredBatchDownloadTasks([item], [{ ...task, ...change }]), []);
  }
});

test("manual downloaded and deferred sections stay outside new-download selection; full redownload stays explicit", async () => {
  const { items, tasks } = fixture();
  items[70].manuallyMarkedDownloaded = true;
  items[71].deferred = true;
  const state = flow(items, tasks);
  await state.ctx.downloadFinalCollection();
  assert.equal(state.calls[0].selected.length, 11);
  await state.ctx.downloadFinalCollection(true);
  assert.equal(state.calls[1].selected.length, 83);
});

test("overnight harvest uses the same pending section scope", async () => {
  const { items, tasks } = fixture();
  const state = flow(items, tasks);
  await state.ctx.downloadOvernightCollection();
  assert.equal(state.calls[0].selected.length, 13);
  assert.equal(downloadTaskBuckets(state.calls[0].selected, state.calls[0].options).pending.length, 13);
});

test("an exact current prompt match wins over a downloaded older cut of the same section", () => {
  const item = { status: "generated", sourceName: "第1集.txt", section: 1, prompt: "当前版本", taskIds: ["right", "old"] };
  const tasks = [
    { id: "right", status: "completed", batchTitle: "第1集", batchSection: 1, createdAtMs: 20, reuseSnapshot: { prompt: "当前版本" } },
    { id: "old", status: "completed", batchTitle: "第1集", batchSection: 1, createdAtMs: 10, downloadedAtMs: 100, reuseSnapshot: { prompt: "旧版本" } },
  ];
  assert.equal(preferredBatchDownloadTasks([item], tasks)[0].id, "right");
});

test("a strictly matched failed task is not replaced by a mismatched recovered success", () => {
  const item = { status: "generated", sourceName: "第1集.txt", section: 1, prompt: "当前版本", taskIds: ["recovered"] };
  const tasks = [
    { id: "failed", status: "failed", batchId: "formal", batchTitle: "第1集", batchSection: 1, reuseSnapshot: { prompt: "当前版本" } },
    { id: "recovered", status: "completed", batchId: "batch-recovered-old", batchTitle: "第1集", batchSection: 1, reuseSnapshot: { prompt: "旧版本" } },
  ];
  assert.deepEqual(preferredBatchDownloadTasks([item], tasks), []);
});
