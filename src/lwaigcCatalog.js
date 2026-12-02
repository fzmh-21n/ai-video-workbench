const SD25_IMAGE_AUDIO_MODELS = ["xn-sd2.5-v1", "hy-sd2.5-v3"];

export const LWAIGC_VIDEO_MODELS = [
  "dq-sd933-pro",
  "dq-sd933-pro-face",
  "wf-sd2.0-fast-cf",
  "wf-sd2.0-pro-cf",
  "wf-sd2.0-v1",
  "wf-sd2.0-v2",
  "ft-sd2.0-v1",
  "ft-sd2.0-v2",
  "firefly-seedance2-1080p",
  "firefly-seedance2-720p",
  "firefly-seedance2-480p",
  "firefly-seedance2-fast-720p",
  "firefly-seedance2-fast-480p",
  "ft-seedance2.0-pro",
  "sd2-431-720p-fast",
  "sd2-431-720p-pro",
  "mg-sd431-mini",
  "mg-sd431-fast",
  "mg-sd431-Pro",
  "dbb-Q933-pro",
  "dbb-H933-pro",
  "dbb-Q933-pro-face",
  "dbb-sd2.0-v2",
  "fs-sd2.0-v1",
  "dbb-sd431-720p-fast",
  "hn-sd官渠903-pro",
  "hn-sd903-pro",
  "hn-sd431-pro",
  "hn-sd431-fast",
  "wf-sd2.5-720p",
  "wf-sd2.5-3030-720p",
  "wf-sd2.5-v2",
  "hn-sd2.5-v1",
  "hn-sd2.5-v2",
  "wf-sd2.5-v4",
  "gt-sd2.5-480p",
  "gt-sd2.5-720p",
  "gt-sd2.5-1000",
  "gt-sd2.5-301010",
  "dbb-sd2.5-v1",
  ...SD25_IMAGE_AUDIO_MODELS,
  "qi-sd2.5-v1",
  "mf-sd2.5-v2",
  "dbb-sd2.5-v2",
  "ld-sd2.5-v1",
  "ld-sd2.5-v2",
  "ld-sd2.5-v3",
  "lg-sd2.5-v1",
  "lg-sd2.5-v2",
  "wf-sd2.5-v5",
  "wf-sd2.5-v5-face",
  "fs-sd2.5-v1",
  "MiniMax-H3",
  "grok-imagine-video-1.5-preview",
];

const range = (start, end) => Array.from({ length: end - start + 1 }, (_, index) => start + index);

function escapedReference(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function lwaigcReferencePrompt(prompt, materials = []) {
  const counts = { image: 0, video: 0, audio: 0 };
  let normalized = String(prompt || "");
  const declarations = [];
  for (const item of materials) {
    if (!(item.kind in counts)) continue;
    counts[item.kind] += 1;
    const index = counts[item.kind];
    const reference = `@${{ image: "图", video: "视频", audio: "音频" }[item.kind]}${index}`;
    const name = String(item.name || `${item.kind}${counts[item.kind]}`).replace(/\.[^.]+$/, "");
    const aliases = [item.tag, `@${item.kind}${index}`, reference]
      .map((value) => String(value || "").trim())
      .filter(Boolean)
      .sort((left, right) => right.length - left.length);
    for (const alias of aliases) {
      const assignment = new RegExp(`${escapedReference(alias)}\\s*=\\s*${escapedReference(name)}`, "gi");
      normalized = normalized.replace(assignment, reference);
      normalized = normalized.replace(new RegExp(escapedReference(alias), "gi"), reference);
    }
    if (item.noAutoMention !== true) declarations.push(`${reference}是${name}`);
  }
  return declarations.length ? `${declarations.join("，")}。\n\n${normalized}` : normalized;
}

export function isLwaigcDqModel(model) {
  return ["dq-sd933-pro", "dq-sd933-pro-face"].includes(String(model || "").trim().toLowerCase());
}

export function lwaigcCapability(modelName) {
  const model = String(modelName || "");
  const fixedResolution = model.match(/-(480p|720p|1080p)(?:-|$)/i)?.[1]?.toLowerCase() || "720p";
  const common = {
    images: 9,
    videos: 3,
    audios: 3,
    durations: range(4, 15),
    resolutions: [fixedResolution],
    ratios: ["16:9", "9:16", "1:1"],
    seed: false,
    syncAudio: false,
    syncAudioFixed: false,
  };

  if (isLwaigcDqModel(model)) {
    return {
      ...common,
      durations: range(4, 15),
      resolutions: ["720p"],
      ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
      seed: true,
      syncAudio: true,
    };
  }

  if (["wf-sd2.0-fast-cf", "wf-sd2.0-pro-cf", "wf-sd2.0-v2", "ft-sd2.0-v1", "ft-sd2.0-v2"].includes(model)) {
    return { ...common, durations: range(4, 15), resolutions: ["720p"], _sdVersion: "sd20" };
  }
  if (model === "wf-sd2.0-v1") {
    return { ...common, durations: range(5, 15), resolutions: ["720p"], _sdVersion: "sd20" };
  }

  if (model === "ft-seedance2.0-pro") {
    return { ...common, videos: 0, resolutions: ["720p"], ratios: ["9:16", "16:9", "1:1", "4:3", "3:4"] };
  }
  if (["sd2-431-720p-fast", "sd2-431-720p-pro"].includes(model)) {
    return { ...common, images: 4, audios: 1, resolutions: ["720p"] };
  }
  if (["mg-sd431-mini", "mg-sd431-fast", "mg-sd431-Pro"].includes(model)) {
    return { ...common, images: 4, audios: 1, resolutions: ["480p", "720p"] };
  }
  if (["dbb-Q933-pro-face", "dbb-sd2.0-v2", "fs-sd2.0-v1"].includes(model)) {
    return { ...common, durations: range(4, 15), resolutions: ["720p"], _sdVersion: "sd20" };
  }
  if (["dbb-Q933-pro", "dbb-H933-pro"].includes(model)) {
    return { ...common, durations: [10, 15], resolutions: ["720p"] };
  }
  if (model === "dbb-sd431-720p-fast") {
    return { ...common, images: 4, audios: 1, durations: [5, 10, 15], resolutions: ["720p"] };
  }
  if (["hn-sd官渠903-pro", "hn-sd903-pro"].includes(model)) {
    return { ...common, videos: 0, durations: [15], resolutions: ["720p"] };
  }
  if (["hn-sd431-pro", "hn-sd431-fast"].includes(model)) {
    return { ...common, images: 4, audios: 1, durations: [10, 15], resolutions: ["720p"] };
  }
  if (model === "wf-sd2.5-720p") {
    return { ...common, images: 30, videos: 10, audios: 10, durations: range(4, 30), resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (model === "wf-sd2.5-3030-720p") {
    return { ...common, images: 30, videos: 3, audios: 0, durations: [30], resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (model === "wf-sd2.5-v2") {
    return { ...common, images: 30, videos: 3, audios: 0, durations: [30], resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (model === "hn-sd2.5-v1") {
    return { ...common, images: 30, videos: 10, audios: 10, durations: range(4, 30), resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (model === "hn-sd2.5-v2") {
    return { ...common, images: 30, videos: 0, audios: 0, durations: [30], resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (model === "wf-sd2.5-v4") {
    return { ...common, images: 30, videos: 10, audios: 10, durations: range(4, 30), resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (model === "gt-sd2.5-480p") {
    return { ...common, images: 30, videos: 10, audios: 10, durations: range(4, 30), resolutions: ["480p"], _sdVersion: "sd25" };
  }
  if (model === "gt-sd2.5-720p") {
    return { ...common, images: 30, videos: 10, audios: 10, durations: range(4, 30), resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (model === "gt-sd2.5-1000") {
    return { ...common, images: 10, videos: 0, audios: 0, durations: range(4, 30), resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (model === "gt-sd2.5-301010") {
    return { ...common, images: 30, videos: 10, audios: 10, durations: [30], resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (["dbb-sd2.5-v1", "mf-sd2.5-v2", "qi-sd2.5-v1"].includes(model)) {
    return { ...common, images: 30, videos: 10, audios: 10, durations: range(4, 30), resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (model === "dbb-sd2.5-v2") {
    return { ...common, images: 30, videos: 10, audios: 10, durations: range(4, 30), resolutions: ["480p", "720p"], _sdVersion: "sd25" };
  }
  if (SD25_IMAGE_AUDIO_MODELS.includes(model)) {
    return { ...common, images: 30, videos: 0, audios: 10, durations: range(4, 30), resolutions: ["480p", "720p"], _sdVersion: "sd25" };
  }
  if (["ld-sd2.5-v1", "lg-sd2.5-v1"].includes(model)) {
    return { ...common, images: 30, videos: 10, audios: 10, durations: range(4, 30), resolutions: ["480p", "720p", "1080p"], _sdVersion: "sd25" };
  }
  // LWAIGC 2026-11-19 统一接口文档，第 2、5 页：V2 由用户选择分辨率并显式发送。
  // 不沿用旧 lg-sd2.5-v1 的规则，也不退回未知模型的固定 720p。
  if (model === "lg-sd2.5-v2") {
    return { ...common, images: 30, videos: 10, audios: 10, durations: range(4, 30), resolutions: ["480p", "720p", "1080p", "4k"], _sdVersion: "sd25" };
  }
  if (model === "ld-sd2.5-v2") {
    return { ...common, images: 9, videos: 0, audios: 0, durations: [30], resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (model === "ld-sd2.5-v3") {
    return { ...common, images: 30, videos: 10, audios: 10, durations: range(4, 30), resolutions: ["480p", "720p"], _sdVersion: "sd25" };
  }
  if (["wf-sd2.5-v5", "wf-sd2.5-v5-face"].includes(model)) {
    return { ...common, images: 30, videos: 0, audios: 10, durations: [30], resolutions: ["720p"], _sdVersion: "sd25" };
  }
  if (model === "fs-sd2.5-v1") {
    return { ...common, images: 30, videos: 10, audios: 0, durations: range(4, 30), resolutions: ["1080p"], _sdVersion: "sd25" };
  }
  if (model === "MiniMax-H3") {
    return { ...common, videos: 0, durations: range(5, 15), resolutions: ["2K"] };
  }
  if (model === "grok-imagine-video-1.5-preview") {
    return { ...common, images: 1, videos: 0, audios: 0, durations: [6, 10, 15], resolutions: ["720p"] };
  }
  if (LWAIGC_VIDEO_MODELS.includes(model)) return common;
  return {
    ...common,
    images: 50,
    videos: 50,
    audios: 50,
    durations: range(1, 30),
    resolutions: ["720p"],
    syncAudioFixed: true,
    _sdVersion: /(?:seedance|sd)[-. ]?2[.-]?5|sd25/i.test(model) ? "sd25" : "sd20",
    _preserveLimits: true,
    _capabilityUnverified: true,
  };
}

/** 只校验已接入显式清晰度校验的通道，其他模型保留原行为。 */
export function lwaigcSelectedResolution(model, value) {
  if (model !== "lg-sd2.5-v2" && !SD25_IMAGE_AUDIO_MODELS.includes(model)) return null;
  const allowed = lwaigcCapability(model).resolutions;
  const resolution = String(value || "").trim().toLowerCase();
  if (!allowed.includes(resolution)) {
    throw Object.assign(new Error(`${model} 需要选择分辨率：${allowed.slice(0, -1).join("、")} 或 ${allowed.at(-1)}`), { status: 400 });
  }
  return resolution;
}

export function lwaigcVideoPayload(model, input, clientTaskId) {
  const images = input.materials.filter((item) => item.kind === "image").map((item) => item.url);
  const videos = input.materials.filter((item) => item.kind === "video").map((item) => item.url);
  const audios = input.materials.filter((item) => item.kind === "audio").map((item) => item.url);
  const payload = {
    model,
    client_task_id: clientTaskId,
    prompt: input.prompt,
    seconds: input.duration,
  };

  if (model === "grok-imagine-video-1.5-preview") {
    payload.images = images.slice(0, 1);
    payload.size = {
      "9:16": "720x1280",
      "1:1": "1024x1024",
    }[input.aspectRatio] || "1280x720";
    return payload;
  }

  if (isLwaigcDqModel(model)) {
    payload.size = input.aspectRatio === "9:16"
      ? "720x1280"
      : input.aspectRatio === "16:9"
        ? "1280x720"
        : "720p";
    if (input.seed !== null && input.seed !== undefined) payload.seed = Number(input.seed);
  }

  payload.aspect_ratio = input.aspectRatio;
  const selectedResolution = lwaigcSelectedResolution(model, input.resolution);
  if (selectedResolution !== null) payload.resolution = selectedResolution;
  if (["mg-sd431-mini", "mg-sd431-fast", "mg-sd431-Pro", "dbb-sd2.5-v2", "ld-sd2.5-v1", "ld-sd2.5-v3", "lg-sd2.5-v1"].includes(model)) {
    payload.resolution = input.resolution;
  }
  if (images.length) payload.image_urls = images;
  if (videos.length) payload.video_urls = videos;
  if (audios.length) payload.audio_urls = audios;
  return payload;
}

export function lwaigcLimitIssue(model, materials, duration) {
  if (!String(model || "").trim()) return "请选择 LWAIGC 视频模型";
  const detected = lwaigcCapability(model);
  if (detected._capabilityUnverified && (materials || []).length > 50) return "工作台单次参考素材最多 50 个";
  const capability = detected._preserveLimits || detected._sdVersion === "sd25" || /(?:seedance|sd)[-.]?2[.-]?5|sd25/i.test(model)
    ? detected
    : { ...detected, images: 9, audios: 3, videos: 3 };
  const counts = (materials || []).reduce(
    (result, item) => {
      const kind = ["image", "audio", "video"].includes(item?.kind) ? item.kind : "image";
      result[kind] += 1;
      return result;
    },
    { image: 0, audio: 0, video: 0 },
  );
  for (const kind of ["image", "audio", "video"]) {
    const limit = capability[`${kind}s`] ?? 0;
    if (counts[kind] > limit) {
      const label = kind === "image" ? "图片" : kind === "audio" ? "音频" : "视频";
      return `${model} 的${label}参考最多 ${limit} 个，当前提交了 ${counts[kind]} 个`;
    }
  }
  if (!capability.durations.includes(duration)) {
    return `${model} 不支持 ${duration} 秒，请选择模型允许的时长`;
  }
  return "";
}

export function lwaigcPromptIssue(model, prompt) {
  const length = String(prompt || "").length;
  if (model === "wf-sd2.0-v2" && length > 2500) {
    return `${model} 提示词最多 2500 字，当前为 ${length} 字`;
  }
  if (model === "hy-sd2.5-v3" && length > 8000) {
    return `${model} 提示词最多 8000 字，当前为 ${length} 字`;
  }
  return "";
}
