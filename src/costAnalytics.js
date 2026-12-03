import { normalizeTaskResolution, recordedTaskResolution } from "./taskResolution.js";

export const COST_SETTINGS_KEY = "video-workbench-cost-settings-v1";
export const COST_RATE_PATCH_TYPE = "workbench-project-cost-rates-v1";

export function modelPriceKey(profileId, model) {
  return `${String(profileId || "").trim()}::${String(model || "").trim()}`;
}

export function projectPriceKey(projectName, profileId, model) {
  return JSON.stringify([String(projectName || "未归类"), String(profileId || ""), String(model || "")]);
}

export function defaultBillingUnit(model) {
  return model === "xn-sd2.5-v1" ? "second" : "video";
}

export function projectCostEntry(settings, projectName, profileId, model, effectiveDate = "") {
  const scoped = settings?.projectPrices?.[projectPriceKey(projectName, profileId, model)] || {};
  if (effectiveDate) return scoped.history?.[effectiveDate] || { billingUnit: defaultBillingUnit(model) };
  const { history, ...current } = scoped;
  if (Object.keys(current).length) return current;
  const legacy = settings?.[modelPriceKey(profileId, model)];
  // A value entered in the old 元/条 UI must never be reinterpreted as 元/秒.
  return legacy && priceNumber(legacy.unitPrice) !== null ? { ...legacy, billingUnit: legacy.billingUnit || "video" } : legacy || {};
}

export function recordedTaskSeconds(task) {
  const value = task?.submittedSeconds ?? task?.reuseSnapshot?.duration ?? task?.seconds ?? task?.duration;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

export function loadCostSettings(storage = localStorage) {
  try {
    const parsed = JSON.parse(storage.getItem(COST_SETTINGS_KEY) || "{}");
    return migrateCostSettings(parsed);
  } catch {
    return {};
  }
}

export function saveCostSettings(settings, storage = localStorage) {
  storage.setItem(COST_SETTINGS_KEY, JSON.stringify(migrateCostSettings(settings)));
}

export function isResolutionPricedModel(model) {
  return model === "lg-sd2.5-v2";
}

const LG_RESOLUTION_DEFAULTS = { "480p": "3.5", "720p": "4.5" };
export const LG_COST_RESOLUTIONS = ["480p", "720p", "1080p", "4k"];

function resolutionPrices(entry) {
  const result = {};
  if (entry?.resolutionPrices && typeof entry.resolutionPrices === "object") {
    // Canonical keys win over old upper-case/numeric aliases.
    const pairs = Object.entries(entry.resolutionPrices);
    for (const [key, value] of [...pairs.filter(([key]) => key !== normalizeTaskResolution(key)), ...pairs.filter(([key]) => key === normalizeTaskResolution(key))]) {
      const resolution = normalizeTaskResolution(key);
      if (resolution) result[resolution] = value;
    }
  }
  return result;
}

export function modelResolutionPrices(model, entry = {}) {
  return { ...(isResolutionPricedModel(model) ? LG_RESOLUTION_DEFAULTS : {}), ...resolutionPrices(entry) };
}

// Additive, idempotent migration in the existing storage key. Keep old generic price/favorites.
// An explicitly blank override means "use generic price", not "restore the default".
export function migrateCostSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [key, entry];
    const model = key.slice(key.indexOf("::") + 2);
    return [key, isResolutionPricedModel(model) || entry.resolutionPrices
      ? { ...entry, resolutionPrices: modelResolutionPrices(model, entry) } : entry];
  }));
}

function priceNumber(value) {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function historicalCostEntry(history, resolution, submittedAt) {
  let match;
  let latest = -Infinity;
  for (const [key, entry] of Object.entries(history || {})) {
    const start = Date.parse(key.includes("T") ? key : `${key}T00:00:00`);
    if (!(start <= submittedAt && start >= latest)) continue;
    // A change to one resolution must leave rates for other resolutions alone.
    if (!(resolution && priceNumber(resolutionPrices(entry)[resolution]) !== null)
      && priceNumber(entry?.unitPrice) === null) continue;
    match = entry;
    latest = start;
  }
  return match;
}

export function resolvedTaskPrice(task, settings = {}, forSubmission = false) {
  const snapshotPrice = priceNumber(task?.costUnitPrice);
  const snapshot = snapshotPrice !== null && ["video", "second"].includes(task?.costBillingUnit);
  const scoped = settings?.projectPrices?.[projectPriceKey(task?.projectName, task?.profileId, task?.model)];
  const submittedAt = Number(task?.createdAtMs) || Date.parse(task?.createdAt || "");
  const resolution = recordedTaskResolution(task);
  const historical = !snapshot && !forSubmission && submittedAt > 0
    ? historicalCostEntry(scoped?.history, resolution, submittedAt) : undefined;
  const entry = historical || projectCostEntry(settings, task?.projectName, task?.profileId, task?.model);
  const prices = historical ? resolutionPrices(entry) : modelResolutionPrices(task?.model, entry);
  const specific = resolution ? priceNumber(prices[resolution]) : null;
  const generic = priceNumber(entry.unitPrice);
  const unitPrice = snapshot ? snapshotPrice : specific ?? generic ?? 0;
  const billingUnit = snapshot ? task.costBillingUnit : entry.billingUnit || defaultBillingUnit(task?.model);
  const seconds = recordedTaskSeconds(task);
  const priced = (snapshot || specific !== null || generic !== null) && (billingUnit !== "second" || seconds !== null);
  const verified = priced && (snapshot || Boolean(entry.verifiedPrices?.[specific !== null ? resolution : "default"])
    && (forSubmission || !!historical));
  return { resolution, unitPrice, billingUnit, seconds, priced, verified,
    amount: priced ? unitPrice * (billingUnit === "second" ? seconds : 1) : 0,
    source: snapshot ? "snapshot" : specific !== null ? "resolution" : generic !== null ? "model" : "unpriced" };
}

function withProjectCostEntry(settings, projectName, profileId, model, entry, effectiveDate) {
  if (!projectName || projectName === "all") throw new Error("请先选择具体项目再设置价格");
  const key = projectPriceKey(projectName, profileId, model);
  const history = settings?.projectPrices?.[key]?.history;
  const updated = effectiveDate
    ? { ...settings?.projectPrices?.[key], history: { ...history, [effectiveDate]: entry } }
    : { ...entry, ...(history ? { history } : {}) };
  return { ...settings, projectPrices: { ...settings?.projectPrices, [key]: updated } };
}

export function withCostUnitPrice(settings, profileId, model, value, resolution = "", projectName, effectiveDate) {
  const key = modelPriceKey(profileId, model);
  const entry = projectName === undefined ? settings?.[key] || {} : projectCostEntry(settings, projectName, profileId, model, effectiveDate);
  const normalized = normalizeTaskResolution(resolution);
  const updated = normalized
    ? { ...entry, resolutionPrices: { ...resolutionPrices(entry), [normalized]: value } }
    : { ...entry, unitPrice: value };
  if (projectName === undefined) return { ...settings, [key]: updated };
  return withProjectCostEntry(settings, projectName, profileId, model, { ...updated,
    billingUnit: entry.billingUnit || defaultBillingUnit(model),
    verifiedPrices: { ...entry.verifiedPrices, [normalized || "default"]: priceNumber(value) !== null },
  }, effectiveDate);
}

export function withCostBillingUnit(settings, profileId, model, billingUnit, projectName, effectiveDate) {
  if (!["video", "second"].includes(billingUnit)) throw new Error("计费方式只能为按条或按秒");
  const entry = projectCostEntry(settings, projectName, profileId, model, effectiveDate);
  if ((entry.billingUnit || defaultBillingUnit(model)) === billingUnit) return settings;
  return withProjectCostEntry(settings, projectName, profileId, model, { billingUnit, unitPrice: "",
    resolutionPrices: Object.fromEntries(LG_COST_RESOLUTIONS.map((resolution) => [resolution, ""])),
  }, effectiveDate);
}

export function applyCostRatePatch(settings, patch) {
  if (patch?.type !== COST_RATE_PATCH_TYPE || !Array.isArray(patch.rates) || !patch.rates.length)
    throw new Error("项目价格校准文件格式无效");
  let next = settings;
  for (const rate of patch.rates) {
    const { projectName, profileId, model, resolution = "", effectiveAt = "", billingUnit, unitPrice } = rate || {};
    if ([projectName, profileId, model].some((value) => typeof value !== "string" || !value.trim() || value !== value.trim())
      || projectName === "all" || !["second", "video"].includes(billingUnit)
      || (resolution && !normalizeTaskResolution(resolution))
      || (effectiveAt && (typeof effectiveAt !== "string" || !Number.isFinite(Date.parse(effectiveAt))))
      || typeof unitPrice !== "number" || priceNumber(unitPrice) === null)
      throw new Error("项目价格校准包含无效的项目、模型、时间或单价");
    const entry = projectCostEntry(next, projectName, profileId, model, effectiveAt);
    if ((entry.billingUnit || defaultBillingUnit(model)) !== billingUnit) {
      if ([entry.unitPrice, ...Object.values(entry.resolutionPrices || {})].some((value) => priceNumber(value) !== null))
        throw new Error(`「${projectName}」的 ${model} 计费单位不同，未修改现有价格`);
      next = withCostBillingUnit(next, profileId, model, billingUnit, projectName, effectiveAt);
    }
    next = withCostUnitPrice(next, profileId, model, String(unitPrice), resolution, projectName, effectiveAt);
  }
  return next;
}

export function withTaskCostSnapshot(task, settings = loadCostSettings()) {
  const price = resolvedTaskPrice(task, settings, true);
  return { ...task, ...(price.seconds !== null ? { submittedSeconds: price.seconds } : {}),
    ...(price.priced && price.verified ? { costUnitPrice: price.unitPrice, costBillingUnit: price.billingUnit,
      costPriceRecordedAtMs: Date.now() } : {}) };
}

export function mergeTaskPricing(stored, update) {
  if (!stored || stored.id !== update.id) return update;
  const result = { ...update };
  for (const key of ["submittedSeconds", "costUnitPrice", "costBillingUnit", "costPriceRecordedAtMs"]) {
    if (stored[key] != null) result[key] = stored[key];
  }
  return result;
}

export function projectPricingAudit(tasks, settings) {
  const rows = new Map();
  for (const task of tasks || []) {
    if (task.status !== "completed") continue;
    const projectName = task.projectName || "未归类";
    const price = resolvedTaskPrice(task, settings);
    const key = JSON.stringify([projectName, task.profileId, task.model, price.resolution]);
    if (!rows.has(key)) rows.set(key, { projectName, providerName: task.providerName || "历史中转站",
      model: task.model, resolution: price.resolution, count: 0, unverified: 0, missingSeconds: 0,
      firstSubmittedAtMs: 0, lastSubmittedAtMs: 0 });
    const row = rows.get(key);
    row.count += 1;
    if (!price.verified) row.unverified += 1;
    if (price.billingUnit === "second" && price.seconds === null) row.missingSeconds += 1;
    const time = Number(task.createdAtMs) || Date.parse(task.createdAt || "");
    if (Number.isFinite(time) && time > 0) {
      row.firstSubmittedAtMs = row.firstSubmittedAtMs ? Math.min(time, row.firstSubmittedAtMs) : time;
      row.lastSubmittedAtMs = Math.max(time, row.lastSubmittedAtMs);
    }
  }
  return [...rows.values()].sort((a, b) => a.projectName.localeCompare(b.projectName, "zh-CN") || String(a.model).localeCompare(String(b.model)));
}

function taskTimestamp(task) {
  const completed = Date.parse(String(task?.completedAt || ""));
  if (Number.isFinite(completed)) return completed;
  const created = Number(task?.createdAtMs);
  return Number.isFinite(created) ? created : Date.parse(String(task?.createdAt || ""));
}

function dayStart(value) {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function weekStart(value) {
  const date = dayStart(value);
  const weekday = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - weekday);
  return date;
}

function monthStart(value) {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addPeriod(date, period, amount) {
  const next = new Date(date);
  if (period === "day") next.setDate(next.getDate() + amount);
  else if (period === "week") next.setDate(next.getDate() + amount * 7);
  else next.setMonth(next.getMonth() + amount);
  return next;
}

function periodStart(value, period) {
  if (period === "week") return weekStart(value);
  if (period === "month") return monthStart(value);
  return dayStart(value);
}

function periodLabel(date, period) {
  if (period === "month") return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  if (period === "week") return `${date.getMonth() + 1}/${date.getDate()}周`;
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function taskEstimatedCost(task, settings) {
  if (task?.status !== "completed") return 0;
  return resolvedTaskPrice(task, settings).amount;
}

export function costSeries(tasks, settings, period = "day", count = 14, now = Date.now()) {
  const safeCount = Math.max(1, Number(count) || 1);
  const current = periodStart(now, period);
  const buckets = Array.from({ length: safeCount }, (_value, index) => {
    const start = addPeriod(current, period, index - safeCount + 1);
    return {
      key: start.getTime(),
      start: start.getTime(),
      end: addPeriod(start, period, 1).getTime(),
      label: periodLabel(start, period),
      submitted: 0,
      generated: 0,
      failed: 0,
      cost: 0,
    };
  });
  for (const task of tasks || []) {
    const timestamp = taskTimestamp(task);
    if (!Number.isFinite(timestamp)) continue;
    const bucket = buckets.find((item) => timestamp >= item.start && timestamp < item.end);
    if (!bucket) continue;
    bucket.submitted += 1;
    if (task.status === "completed") {
      bucket.generated += 1;
      bucket.cost += taskEstimatedCost(task, settings);
    } else if (task.status === "failed") {
      bucket.failed += 1;
    }
  }
  return buckets.map((bucket) => ({ ...bucket, cost: Number(bucket.cost.toFixed(4)) }));
}

export function currentCostSummary(tasks, settings, period, now = Date.now()) {
  return costSeries(tasks, settings, period, 1, now)[0];
}

export function knownProviderModels(profiles, modelOptions, tasks) {
  const values = new Map();
  for (const profile of profiles || []) {
    const models = new Set([profile.model, ...(modelOptions?.[profile.id] || [])].filter(Boolean));
    for (const model of models) values.set(modelPriceKey(profile.id, model), {
      profileId: profile.id,
      providerName: profile.name,
      model,
      available: true,
    });
  }
  for (const task of tasks || []) {
    if (!task?.profileId || !task?.model) continue;
    const key = modelPriceKey(task.profileId, task.model);
    if (!values.has(key)) values.set(key, {
      profileId: task.profileId,
      providerName: task.providerName || "历史中转站",
      model: task.model,
      available: false,
    });
  }
  return [...values.values()].sort((left, right) => (
    left.providerName.localeCompare(right.providerName, "zh-CN")
    || left.model.localeCompare(right.model, "zh-CN", { numeric: true })
  ));
}

export function projectSuccessfulModels(tasks, settings, projectName) {
  const values = new Map();
  for (const task of tasks || []) {
    if (task?.status !== "completed" || (task.projectName || "未归类") !== projectName) continue;
    const settingKey = modelPriceKey(task.profileId, task.model);
    const price = resolvedTaskPrice(task, settings);
    const resolution = isResolutionPricedModel(task.model) ? price.resolution : "";
    const key = isResolutionPricedModel(task.model) ? `${settingKey}::${resolution || "unknown"}` : settingKey;
    if (!values.has(key)) values.set(key, {
      key, settingKey, resolution,
      profileId: task.profileId || "",
      providerName: task.providerName || "历史中转站",
      model: task.model || "未知模型",
      count: 0,
      unitPrice: 0,
      subtotal: 0,
      unverified: 0,
      billingUnit: price.billingUnit,
    });
    const item = values.get(key);
    item.count += 1;
    item.unitPrice = price.unitPrice;
    item.subtotal += price.amount;
    if (!price.verified) item.unverified += 1;
  }
  return [...values.values()].map((item) => ({ ...item, subtotal: Number(item.subtotal.toFixed(4)) })).sort((left, right) => (
    left.providerName.localeCompare(right.providerName, "zh-CN")
    || left.model.localeCompare(right.model, "zh-CN", { numeric: true })
  ));
}
