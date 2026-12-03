import assert from "node:assert/strict";
import test from "node:test";
import { modelPriceKey, projectCostEntry, resolvedTaskPrice, taskEstimatedCost, withCostUnitPrice,
  withCostBillingUnit, withTaskCostSnapshot, loadCostSettings, saveCostSettings } from "../src/costAnalytics.js";
import { mergeSubmissionRecord, submissionRecord } from "../src/submissionRecords.js";
import { modelSubmissionStats } from "../src/submissionAnalytics.js";
import { projectFinanceSummary } from "../src/projectFinance.js";
import { persistTaskProjectRename } from "../src/taskProjectRename.js";
import { taskDatabase } from "./helpers/taskDatabase.mjs";

const profile = "lwaigc", model = "lg-sd2.5-v2";
const video = (projectName, changes = {}) => ({ id: projectName, profileId: profile, model, projectName,
  status: "completed", submittedResolution: "720p", reuseSnapshot: { duration: 30 }, createdAtMs: Date.now(), ...changes });

test("project rates isolate identical provider/model/resolution and survive reload", () => {
  let settings = withCostUnitPrice({}, profile, model, "4.5", "720p", "算盘");
  settings = withCostUnitPrice(settings, profile, model, "3.5", "720p", "恋综");
  assert.equal(taskEstimatedCost(video("算盘"), settings), 4.5);
  assert.equal(taskEstimatedCost(video("恋综"), settings), 3.5);
  const values = new Map();
  const storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) };
  saveCostSettings(settings, storage);
  assert.equal(taskEstimatedCost(video("算盘"), loadCostSettings(storage)), 4.5);
  assert.throws(() => withCostUnitPrice(settings, profile, model, "1", "720p", "all"), /项目/);
});

test("legacy current prices are estimates, never claimed as recovered historical prices", () => {
  const legacy = { [modelPriceKey(profile, model)]: { unitPrice: "3.5", resolutionPrices: { "720p": "3.5" }, favorite: true } };
  const next = withCostUnitPrice(legacy, profile, model, "4.5", "720p", "算盘");
  assert.equal(taskEstimatedCost(video("算盘"), next), 4.5);
  assert.equal(resolvedTaskPrice(video("恋综"), next).verified, false);
  assert.deepEqual(next[modelPriceKey(profile, model)], legacy[modelPriceKey(profile, model)]);
  assert.equal(projectCostEntry(next, "算盘", profile, model).unitPrice, "3.5");
  assert.equal(resolvedTaskPrice(video("算盘", { submittedResolution: "480p" }), next).verified, false);
});

test("per-second rates multiply submitted duration; missing/auto duration stays unpriced", () => {
  const secondModel = "xn-sd2.5-v1";
  let settings = withCostUnitPrice({}, profile, secondModel, "0.15", "", "恋综");
  settings = withCostBillingUnit(settings, profile, secondModel, "second", "恋综");
  const task = video("恋综", { model: secondModel, submittedSeconds: 10 });
  assert.equal(taskEstimatedCost(task, settings), 1.5);
  assert.equal(taskEstimatedCost({ ...task, submittedSeconds: 30 }, settings), 4.5);
  assert.equal(resolvedTaskPrice({ ...task, submittedSeconds: undefined, reuseSnapshot: {} }, settings).priced, false);
  assert.equal(resolvedTaskPrice({ ...task, submittedSeconds: "auto", reuseSnapshot: {} }, settings).priced, false);
  assert.equal(taskEstimatedCost({ ...task, status: "failed" }, settings), 0);
  const receipt = submissionRecord(withTaskCostSnapshot(task, settings));
  const records = modelSubmissionStats([receipt, { ...receipt, updatedAtMs: 999 }])[0].records;
  assert.equal(records.length, 1);
  assert.equal(taskEstimatedCost(records[0], settings), 1.5);
  assert.equal(projectFinanceSummary([receipt, { ...receipt, updatedAtMs: 999 }], settings, []).apiCostCents, 150);
});

test("legacy per-video prices are not multiplied and changing units requires a fresh rate", () => {
  const m = "xn-sd2.5-v1";
  const legacy = { [modelPriceKey(profile, m)]: { unitPrice: "3" } };
  const task = video("恋综", { model: m });
  assert.equal(taskEstimatedCost(task, legacy), 3);
  assert.equal(resolvedTaskPrice(task, legacy).verified, false);
  const changed = withCostBillingUnit(legacy, profile, m, "second", "恋综");
  assert.equal(resolvedTaskPrice(task, changed).priced, false);
  assert.equal(taskEstimatedCost({ ...task, projectName: "争霸" }, changed), 3);
  const configured = withCostUnitPrice(changed, profile, m, "0.12", "", "恋综");
  assert.ok(Math.abs(taskEstimatedCost(task, configured) - 3.6) < 1e-10);
});

test("effective-dated historical rates are scoped, do not alter live rates or replace snapshots", () => {
  let settings = withCostUnitPrice({}, profile, model, "3.5", "720p", "恋综");
  settings = withCostUnitPrice(settings, profile, model, "4.5", "720p", "恋综", "2026-11-01");
  settings = withCostUnitPrice(settings, profile, model, "4", "720p", "恋综", "2026-11-15");
  const before = video("恋综", { createdAtMs: new Date(2026, 9, 31, 12).getTime() });
  const first = video("恋综", { createdAtMs: new Date(2026, 10, 1, 12).getTime() });
  const second = video("恋综", { createdAtMs: new Date(2026, 10, 15, 12).getTime() });
  assert.equal(taskEstimatedCost(first, settings), 4.5);
  assert.equal(taskEstimatedCost(second, settings), 4);
  assert.equal(resolvedTaskPrice(first, settings).verified, true);
  assert.equal(resolvedTaskPrice(before, settings).verified, false);
  assert.equal(resolvedTaskPrice({ ...first, projectName: "争霸" }, settings).verified, false);
  assert.equal(taskEstimatedCost(withTaskCostSnapshot(second, settings), settings), 3.5);
});

test("K1 history changes at 15:00 Beijing time, not at midnight or at completion", () => {
  const m = "K1 Seedance2.5-720P", p = "seedancevideo", name = "恋综";
  let settings = withCostUnitPrice({}, p, m, "6", "", name, "2026-11-01");
  settings = withCostUnitPrice(settings, p, m, "3.5", "", name, "2026-12-02T15:00:00+08:00");
  const task = video(name, { profileId: p, model: m, completedAt: "2026-12-02T18:00:00+08:00" });
  assert.equal(taskEstimatedCost({ ...task, createdAtMs: Date.parse("2026-12-02T14:59:59+08:00") }, settings), 6);
  assert.equal(taskEstimatedCost({ ...task, createdAtMs: Date.parse("2026-12-02T15:00:00+08:00") }, settings), 3.5);
  assert.equal(taskEstimatedCost({ ...task, createdAtMs: Date.parse("2026-12-02T15:01:00+08:00") }, settings), 3.5);
  assert.equal(resolvedTaskPrice({ ...task, projectName: "其他项目" }, settings).verified, false);
});

test("a historical LG 720p correction does not reprice 480p or unrecorded resolutions", () => {
  const name = "争霸";
  let settings = withCostUnitPrice({}, profile, model, "3.5", "480p", name, "2026-11-01");
  settings = withCostUnitPrice(settings, profile, model, "4.5", "720p", name, "2026-11-02");
  const task = video(name, { createdAtMs: Date.parse("2026-12-01T15:00:00+08:00") });
  assert.equal(taskEstimatedCost(task, settings), 4.5);
  assert.equal(taskEstimatedCost({ ...task, submittedResolution: "480p" }, settings), 3.5);
  assert.equal(resolvedTaskPrice({ ...task, submittedResolution: "480p" }, settings).verified, true);
  assert.equal(resolvedTaskPrice({ ...task, submittedResolution: undefined }, settings).verified, false);
});

test("fractional seconds-based fees are rounded after summing costs", () => {
  const m = "xn-sd2.5-v1";
  const settings = withCostUnitPrice({}, profile, m, "0.001", "", "恋综");
  const task = video("恋综", { model: m, submittedSeconds: 4 });
  assert.equal(projectFinanceSummary([task, { ...task, id: "another" }], settings, []).apiCostCents, 1);
});

test("accepted tasks freeze verified rates through polling, repricing, project moves and receipts", () => {
  const original = withCostUnitPrice({}, profile, model, "4.5", "720p", "算盘");
  const saved = withTaskCostSnapshot(video("算盘"), original);
  const changed = withCostUnitPrice(original, profile, model, "3.5", "720p", "算盘");
  assert.equal(taskEstimatedCost(saved, changed), 4.5);
  assert.equal(taskEstimatedCost({ ...saved, projectName: "未归类" }, changed), 4.5);
  const polled = mergeSubmissionRecord(submissionRecord(saved), { ...saved, costUnitPrice: 99, submittedSeconds: 1 });
  assert.equal(taskEstimatedCost(polled, changed), 4.5);
  assert.equal(polled.submittedSeconds, 30);
  assert.equal(taskEstimatedCost(modelSubmissionStats([submissionRecord(saved), { ...polled, updatedAtMs: 999 }])[0].records[0], changed), 4.5);
  const zero = withTaskCostSnapshot(video("算盘"), withCostUnitPrice(original, profile, model, "0", "720p", "算盘"));
  assert.equal(resolvedTaskPrice(zero, changed).priced, true);
  assert.equal(taskEstimatedCost(zero, changed), 0);
});

test("v3 ledger recovery reads recorded seconds without inventing older rates or touching task history", async (t) => {
  const existing = video("恋综", { model: "xn-sd2.5-v1", submittedSeconds: 15 });
  const receipt = { ...submissionRecord(existing), updatedAtMs: 99 };
  delete receipt.submittedSeconds;
  const fixture = taskDatabase([existing], { version: 3, records: [receipt] });
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = fixture.indexedDB;
  t.after(() => { globalThis.indexedDB = previous; });
  const store = await import("../src/taskStore.js?seconds-upgrade");
  assert.deepEqual(await store.getSubmissionRecords(), [{ ...receipt, submittedSeconds: 15 }]);
  assert.deepEqual(await store.allTasks(), [existing]);
});

test("both live and historical project prices follow rename without affecting other projects", async () => {
  let settings = withCostUnitPrice({}, profile, model, "3.5", "720p", "恋综");
  settings = withCostUnitPrice(settings, profile, model, "4.5", "720p", "算盘", "2026-11-01");
  const values = new Map();
  const storage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  saveCostSettings(settings, storage);
  await persistTaskProjectRename({ from: "算盘", to: "算盘开口", projects: ["算盘开口", "恋综"],
    activeProject: "算盘开口", createdAtByName: {}, ratios: {}, fixedContent: {} }, async () => 0, storage);
  const renamed = loadCostSettings(storage);
  assert.equal(resolvedTaskPrice(video("算盘开口"), renamed).verified, true);
  assert.equal(resolvedTaskPrice(video("算盘"), renamed).verified, false);
  assert.equal(taskEstimatedCost(withTaskCostSnapshot(video("恋综"), renamed), renamed), 3.5);
});
