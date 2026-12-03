import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { applyCostRatePatch, COST_RATE_PATCH_TYPE, resolvedTaskPrice } from "../src/costAnalytics.js";

const source = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const handlers = source.slice(source.indexOf("  async function exportTaskBackup()"),
  source.indexOf("  return (\n    <main", source.indexOf("  async function exportTaskBackup()")));

function contextFor(overrides = {}) {
  const result = { writes: [], priceWrites: [] };
  const context = vm.createContext({
    Blob, Date, JSON, Array,
    allTasks: async () => [{ id: "visible" }],
    getSubmissionRecords: async () => [{ id: "visible" }, { id: "deleted-ledger-only" }],
    putTaskBackup: async (...values) => result.writes.push(JSON.parse(JSON.stringify(values))),
    COST_RATE_PATCH_TYPE, applyCostRatePatch,
    loadCostSettings: () => ({}),
    saveCostSettings: (value) => result.priceWrites.push(value),
    setTaskRefreshVersion: () => {},
    setNotice: (value) => { result.notice = value; },
    URL: { createObjectURL: (blob) => { result.blob = blob; return "blob:test"; }, revokeObjectURL: () => {} },
    document: { createElement: () => ({ click() {} }) },
    window: { setTimeout: (callback) => callback(), confirm: () => true },
    ...overrides,
  });
  vm.runInContext(handlers, context);
  return { context, result };
}

test("the actual backup export includes lightweight receipts for deleted tasks", async () => {
  const { context, result } = contextFor();
  await context.exportTaskBackup();
  const backup = JSON.parse(await result.blob.text());
  assert.equal(backup.version, 2);
  assert.deepEqual(backup.tasks, [{ id: "visible" }]);
  assert.deepEqual(backup.submissionRecords, [{ id: "visible" }, { id: "deleted-ledger-only" }]);
  assert.match(result.notice, /2 条轻量提交台账/);
});

test("the actual import keeps ledger-only records separate and accepts old task-only backups", async () => {
  for (const backup of [
    { version: 2, tasks: [{ id: "visible" }], submissionRecords: [{ id: "deleted-ledger-only" }] },
    { version: 1, tasks: [{ id: "visible" }] },
    [{ id: "visible" }],
  ]) {
    const { context, result } = contextFor();
    await context.importTaskBackup({ text: async () => JSON.stringify(backup) });
    assert.deepEqual(result.writes, [[[{ id: "visible" }], backup.submissionRecords || []]]);
    assert.match(result.notice, /已导入/);
  }
});

test("invalid receipt backups are rejected before either task or ledger writes", async () => {
  for (const submissionRecords of [{ id: "not-an-array" }, [{}]]) {
    const { context, result } = contextFor();
    await context.importTaskBackup({ text: async () => JSON.stringify({ tasks: [], submissionRecords }) });
    assert.equal(result.writes.length, 0);
    assert.match(result.notice, /提交台账备份格式无效/);
  }
});

test("the backup entry point applies confirmed prices without writing any task or receipt", async () => {
  const { context, result } = contextFor();
  const rate = { projectName: "恋综", profileId: "panda626", model: "K1 Seedance2.5-720P", billingUnit: "video", unitPrice: 6,
    effectiveAt: "2026-12-01T00:00:00+08:00" };
  const backup = { type: COST_RATE_PATCH_TYPE, rates: [rate, { ...rate, unitPrice: 3.5, effectiveAt: "2026-12-02T15:00:00+08:00" }] };
  await context.importTaskBackup({ text: async () => JSON.stringify(backup) });
  assert.equal(result.writes.length, 0);
  assert.equal(result.priceWrites.length, 1);
  const settings = result.priceWrites[0];
  assert.equal(resolvedTaskPrice({ ...rate, createdAtMs: Date.parse("2026-12-02T14:59:00+08:00") }, settings).amount, 6);
  assert.equal(resolvedTaskPrice({ ...rate, createdAtMs: Date.parse("2026-12-02T15:00:00+08:00") }, settings).amount, 3.5);
  assert.equal(resolvedTaskPrice({ ...rate, projectName: "别的项目", createdAtMs: Date.parse("2026-12-02T15:00:00+08:00") }, settings).priced, false);
  assert.match(result.notice, /只更新成本设置/);
});

test("cancelling or invalidating a price patch leaves all stores untouched", async () => {
  const { context, result } = contextFor({ window: { confirm: () => false } });
  const rate = { projectName: "恋综", profileId: "panda626", model: "K1 Seedance2.5-720P", billingUnit: "video", unitPrice: 6 };
  for (const rates of [[rate], [rate, { ...rate, unitPrice: -1 }], [rate, { ...rate, projectName: "all" }]]) {
    await context.importTaskBackup({ text: async () => JSON.stringify({ type: COST_RATE_PATCH_TYPE, rates }) });
  }
  assert.equal(result.writes.length, 0);
  assert.equal(result.priceWrites.length, 0);
});
