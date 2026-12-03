import React from "react";
import { isResolutionPricedModel, LG_COST_RESOLUTIONS, modelResolutionPrices } from "./costAnalytics.js";

export default function ResolutionPriceFields({ model, entry = {}, onChange, labelPrefix = model, disabled = false, historical = false }) {
  if (!isResolutionPricedModel(model)) return null;
  const prices = historical ? entry.resolutionPrices || {} : modelResolutionPrices(model, entry);
  return <div className="resolution-prices">
    <div className="resolution-price-grid">{LG_COST_RESOLUTIONS.map((resolution) => <label key={resolution}>
      <span>{resolution} · {entry.billingUnit === "second" ? "每秒" : "每条"}</span><div><input disabled={disabled} aria-label={`${labelPrefix} ${resolution} 单价`} type="number" min="0" step="0.0001" value={prices[resolution] ?? ""} onChange={(event) => onChange(resolution, event.target.value)} placeholder="沿用通用价" /><b>元</b></div>
    </label>)}</div>
    <small>按提交分辨率取价，留空沿用通用价。{!historical && "480p／720p 的旧预设仅供参考，请按本项目实际价格填写。"}未记录分辨率的任务不推测为 720p。</small>
  </div>;
}
