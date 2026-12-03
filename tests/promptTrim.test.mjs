import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { trimPromptStatistics } from "../src/promptTrim.js";
import { canBatchMatch } from "../src/batchPrompts.js";

test("keeps the full story and negative block, removes statistics heading and all subsequent text", () => {
  const kept = "剧情2：\n【出场人物】：\n@Image1 人物\n【镜头01】：\n对白保持原样😀。\n【负面避坑】：\n字幕、水印、背景音乐\n以及负面要求第二行";
  const original = kept + "\n\n【台词总字数】：\n102字\n【画面最终预估时长】：30秒";
  const result = trimPromptStatistics(original);
  assert.equal(result.prompt, kept);
  assert.equal(result.removed, Array.from(original).length - Array.from(kept).length);
  assert.deepEqual(trimPromptStatistics(result.prompt), { prompt: kept, removed: 0 });
});

test("handles CRLF, heading markdown and spacing without changing preceding text", () => {
  const kept = "【正文】\r\n原文\r\n### **【 负面避坑 】**：\r\n不出现水印";
  assert.equal(trimPromptStatistics(kept + "\r\n\r\n**【 台词总字数 】**：102字").prompt, kept);
});

test("leaves malformed boundaries, already trimmed prompts and inline quoted mentions unchanged", () => {
  for (const prompt of ["", "普通提示词", "【台词总字数】：102字", "【负面避坑】：\n水印",
    "【台词总字数】：\n102字\n【负面避坑】：\n水印",
    "旁白提到【负面避坑】但不是标题\n【台词总字数】：100",
    "【负面避坑】：\n不要生成写着【台词总字数】的牌子"]) {
    assert.deepEqual(trimPromptStatistics(prompt), { prompt, removed: 0 });
  }
});

test("actual batch action edits only eligible text and leaves tasks, references and receipts untouched", () => {
  const source = readFileSync(new URL("../src/BatchPanel.jsx", import.meta.url), "utf8");
  const body = source.slice(source.indexOf("  function trimPrompts("), source.indexOf("  function updateMention("));
  const prompt = "【负面避坑】：\n不要水印\n【台词总字数】：\n100字";
  const originals = ["matched", "generation_failed", "submitting", "submitted", "generating", "generated", "submission_unknown"]
    .map((status, i) => ({ id: String(i), status, prompt, references: [{ id: "image" }], taskIds: ["task-id"], downloaded: true }));
  originals.push({ id: "deferred", status: "matched", prompt, deferred: true });
  const context = vm.createContext({ busy: "", items: structuredClone(originals), Map, trimPromptStatistics, canBatchMatch,
    setItems: (update) => { context.items = update(context.items); }, setMention: () => {}, onNotice: () => {} });
  vm.runInContext(body, context);
  context.trimPrompts();
  const edited = structuredClone(context.items);
  for (let i = 0; i < originals.length; i++) assert.deepEqual(edited[i],
    i < 2 ? { ...originals[i], prompt: "【负面避坑】：\n不要水印" } : originals[i]);
  context.items = structuredClone(originals);
  context.trimPrompts("0");
  assert.deepEqual(structuredClone(context.items[1]), originals[1]);
  context.busy = "submitting";
  context.items = structuredClone(originals);
  context.trimPrompts();
  assert.deepEqual(structuredClone(context.items), originals);
});
