import React, { useEffect, useMemo, useState } from "react";
import ResolutionPriceFields from "./ResolutionPriceFields.jsx";
import { defaultBillingUnit, isResolutionPricedModel, modelPriceKey as priceKey, modelResolutionPrices, projectCostEntry, withCostBillingUnit, withCostUnitPrice } from "./costAnalytics.js";
import { allTasks, putTasks } from "./taskStore.js";
import {
  loadCostSettings,
  projectSuccessfulModels,
  saveCostSettings,
  taskEstimatedCost,
} from "./costAnalytics.js";
import { UNCLASSIFIED_PROJECT, taskProjectCreatedAt, taskProjectNamesByCreation, tasksOnOrAfter } from "./taskProjects.js";

function money(value) {
  return `¥${Number(value || 0).toFixed(2)}`;
}

function summarize(tasks, name, settings) {
  const matching = tasks.filter((task) => (task.projectName || UNCLASSIFIED_PROJECT) === name);
  return {
    total: matching.length,
    completed: matching.filter((task) => task.status === "completed").length,
    processing: matching.filter((task) => task.status === "queued" || task.status === "processing").length,
    failed: matching.filter((task) => task.status === "failed").length,
    cost: matching.reduce((total, task) => total + taskEstimatedCost(task, settings), 0),
  };
}

function formatCreatedAt(value, projectName) {
  if (projectName === UNCLASSIFIED_PROJECT) return "系统默认";
  const date = new Date(Number(value));
  if (!Number.isFinite(date.getTime())) return "历史时间未记录";
  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function TaskProjectManager({ activeProject, mutationBusy = false, onClose, onCreate, onDelete, onRename, onSelect, onTasksChanged, projectCreatedAtByName, projects }) {
  const [tasks, setTasks] = useState([]);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [historyDate, setHistoryDate] = useState("");
  const [historyProject, setHistoryProject] = useState(activeProject);
  const [movingHistory, setMovingHistory] = useState(false);
  const [deletingProject, setDeletingProject] = useState("");
  const [renamingProject, setRenamingProject] = useState("");
  const [settings, setSettings] = useState(loadCostSettings);
  const [expandedModels, setExpandedModels] = useState([]);

  useEffect(() => {
    let cancelled = false;
    allTasks()
      .then((values) => { if (!cancelled) setTasks(values); })
      .catch((loadError) => { if (!cancelled) setError(loadError.message || "读取任务记录失败"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const names = useMemo(() => {
    return taskProjectNamesByCreation(projects, tasks);
  }, [activeProject, projects, tasks]);
  const historyCutoff = historyDate
    ? (() => { const [year, month, day] = historyDate.split("-").map(Number); return new Date(year, month - 1, day).getTime(); })()
    : Number.NaN;
  const historyMatches = Number.isFinite(historyCutoff) ? tasksOnOrAfter(tasks, historyCutoff) : [];
  const historyChanges = historyMatches.filter((task) => (task.projectName || UNCLASSIFIED_PROJECT) !== historyProject);

  function createProject(event) {
    event.preventDefault();
    if (renamingProject) return;
    try {
      onCreate(name);
      setName("");
      setError("");
    } catch (createError) {
      setError(createError.message || "新建项目失败");
    }
  }

  async function moveHistory() {
    if (renamingProject) return;
    if (!historyDate) return setError("请选择开始日期");
    if (!historyProject) return setError("请选择目标项目");
    if (!historyChanges.length) return setError("这个日期范围内没有需要移动的任务");
    if (!window.confirm(`确定将 ${historyDate} 当天零点起的 ${historyMatches.length} 条任务全部归入“${historyProject}”吗？\n\n其中 ${historyChanges.length} 条会从原项目移出；任务不会复制，也不会重新提交。`)) return;
    setMovingHistory(true);
    setError("");
    try {
      const changedIds = new Set(historyChanges.map((task) => task.id));
      const changed = tasks.map((task) => changedIds.has(task.id) ? { ...task, projectName: historyProject } : task)
        .filter((task) => changedIds.has(task.id));
      await putTasks(changed);
      setTasks((current) => current.map((task) => changedIds.has(task.id) ? { ...task, projectName: historyProject } : task));
      onTasksChanged?.(changed.length, historyProject);
    } catch (moveError) {
      setError(moveError.message || "历史任务归类失败");
    } finally {
      setMovingHistory(false);
    }
  }

  async function deleteProject(projectName) {
    if (renamingProject) return;
    const count = tasks.filter((task) => (task.projectName || UNCLASSIFIED_PROJECT) === projectName).length;
    if (!window.confirm(`确定删除项目“${projectName}”吗？\n\n其中 ${count} 条任务会移到“未归类”；任务、视频记录和计费数据都会保留。`)) return;
    setDeletingProject(projectName);
    setError("");
    try {
      await onDelete(projectName);
      setTasks((current) => current.map((task) => (task.projectName || UNCLASSIFIED_PROJECT) === projectName
        ? { ...task, projectName: UNCLASSIFIED_PROJECT }
        : task));
    } catch (deleteError) {
      setError(deleteError.message || "删除项目失败");
    } finally {
      setDeletingProject("");
    }
  }

  async function renameProject(projectName) {
    if (renamingProject || movingHistory || deletingProject || mutationBusy || projectName === UNCLASSIFIED_PROJECT || !onRename) return;
    const enteredName = window.prompt("输入新的项目名称", projectName);
    if (enteredName === null) return;
    const nextName = enteredName.trim();
    if (nextName === projectName) return;
    if (!nextName) return setError("请输入项目名称");
    setRenamingProject(projectName);
    setError("");
    try {
      await onRename(projectName, nextName);
      setTasks((current) => current.map((task) => (task.projectName || UNCLASSIFIED_PROJECT) === projectName
        ? { ...task, projectName: nextName }
        : task));
      setHistoryProject((current) => current === projectName ? nextName : current);
      setExpandedModels((current) => current.map((item) => item === projectName ? nextName : item));
      setSettings(loadCostSettings());
    } catch (renameError) {
      setError(renameError.message || "重命名项目失败");
    } finally {
      setRenamingProject("");
    }
  }

  function toggleModels(projectName) {
    setExpandedModels((current) => current.includes(projectName)
      ? current.filter((item) => item !== projectName)
      : [...current, projectName]);
  }

  function updatePrice(projectName, profileId, model, value, resolution = "") {
    setSettings(() => {
      const next = withCostUnitPrice(loadCostSettings(), profileId, model, value, resolution, projectName);
      saveCostSettings(next);
      return next;
    });
  }

  function updateBillingUnit(projectName, profileId, model, value) {
    const entry = projectCostEntry(settings, projectName, profileId, model);
    if ([entry.unitPrice, ...Object.values(entry.resolutionPrices || {})].some((price) => price != null && price !== "")
      && !window.confirm("更改计费方式将清空这里的旧单价，请按新单位重新填写。已锁价任务不受影响。继续吗？")) return;
    setSettings(() => {
      const next = withCostBillingUnit(loadCostSettings(), profileId, model, value, projectName);
      saveCostSettings(next);
      return next;
    });
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section className="task-project-dialog" role="dialog" aria-label="任务项目管理" onMouseDown={(event) => event.stopPropagation()}>
        <div className="dialog-heading"><div><span>PROJECTS</span><h2>任务项目管理</h2></div><button onClick={onClose}>×</button></div>
        <p className="task-project-intro">切换项目会恢复对应的素材文件夹、比例和固定内容。重命名保留任务、下载标记和计费记录，不会修改本地文件夹名称。</p>
        <form className="task-project-create" onSubmit={createProject}>
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="输入新剧本或项目名称" disabled={!!renamingProject} autoFocus />
          <button className="primary-button" type="submit" disabled={!!renamingProject}>＋ 新建并使用</button>
        </form>
        {error && <p className="task-project-error">{error}</p>}
        <section className="task-project-history">
          <div><strong>按日期整理历史任务</strong><span>包含所选日期当天，从零点开始计算</span></div>
          <input aria-label="历史任务开始日期" type="date" value={historyDate} onChange={(event) => setHistoryDate(event.target.value)} disabled={!!renamingProject} />
          <select aria-label="历史任务目标项目" value={historyProject} onChange={(event) => setHistoryProject(event.target.value)} disabled={!!renamingProject}>{names.map((projectName) => <option key={projectName} value={projectName}>{projectName}</option>)}</select>
          <button className="secondary-button" disabled={!historyDate || !historyChanges.length || movingHistory || !!renamingProject} onClick={moveHistory}>{movingHistory ? "整理中…" : "归入目标项目"}</button>
          {historyDate && <p>日期范围内共 {historyMatches.length} 条，其中 {historyChanges.length} 条需要从原项目移动。</p>}
        </section>
        {loading ? <div className="cost-loading">正在读取项目任务…</div> : (
          <div className="task-project-list">
            {names.map((projectName) => {
              const summary = summarize(tasks, projectName, settings);
              const models = projectSuccessfulModels(tasks, settings, projectName);
              const active = projectName === activeProject;
              const expanded = expandedModels.includes(projectName);
              const createdAt = taskProjectCreatedAt(projectName, projectCreatedAtByName, tasks);
              return (
                <article className={`task-project-row${active ? " active" : ""}`} key={projectName}>
                  <div className="task-project-name"><time>{formatCreatedAt(createdAt, projectName)}</time><strong>{projectName}</strong>{active && <span>当前项目</span>}</div>
                  <p>共 {summary.total} 条 · 已生成 {summary.completed} · 生成中 {summary.processing} · 失败 {summary.failed}</p>
                  <b>预计成本 {money(summary.cost)}</b>
                  <div className="task-project-actions">
                    <button className="secondary-button" onClick={() => toggleModels(projectName)}>{expanded ? "收起模型明细" : `成功模型（${models.length}）`}</button>
                    <button className={active ? "secondary-button" : "primary-button"} disabled={active || !!renamingProject} onClick={() => onSelect(projectName)}>{active ? "正在使用" : "切换到此项目"}</button>
                    {projectName !== UNCLASSIFIED_PROJECT && <button className="secondary-button" disabled={!onRename || mutationBusy || movingHistory || !!deletingProject || !!renamingProject} title={mutationBusy ? "任务正在提交、下载或自动重试，请完成后再重命名" : undefined} onClick={() => renameProject(projectName)}>{renamingProject === projectName ? "重命名中…" : "重命名"}</button>}
                    {projectName !== UNCLASSIFIED_PROJECT && <button className="danger-button" disabled={!!deletingProject || !!renamingProject} onClick={() => deleteProject(projectName)}>{deletingProject === projectName ? "删除中…" : "删除项目"}</button>}
                  </div>
                  {expanded && <div className="task-project-models">
                    {models.length ? models.map((item) => {
                      const entry = projectCostEntry(settings, projectName, item.profileId, item.model);
                      const billingUnit = entry.billingUnit || defaultBillingUnit(item.model);
                      return (
                      <div className="task-project-model-row" key={item.key}>
                        <strong title={item.providerName}>{item.providerName}</strong>
                        <code title={item.model}>{item.model}{isResolutionPricedModel(item.model) && <small> · {item.resolution || "分辨率未记录"}</small>}</code>
                        <span>成功 {item.count} 条</span>
                        <label>
                          <select aria-label={`${projectName} ${item.model} 计费方式`} value={billingUnit} onChange={(event) => updateBillingUnit(projectName, item.profileId, item.model, event.target.value)}><option value="video">每条</option><option value="second">每秒</option></select>
                          <input aria-label={`${projectName} ${item.providerName} ${item.model} 单价`} type="number" min="0" step="0.0001" value={isResolutionPricedModel(item.model) && item.resolution ? modelResolutionPrices(item.model, entry)[item.resolution] ?? "" : entry.unitPrice ?? ""} onChange={(event) => updatePrice(projectName, item.profileId, item.model, event.target.value, item.resolution)} />
                          <b>元</b>
                        </label>
                        <b>小计 {money(item.subtotal)}{item.unverified > 0 && <small> · {item.unverified} 条价格待核实</small>}</b>
                      </div>
                    ); }) : <p>这个项目还没有生成成功的模型。</p>}
                    {[...new Map(models.filter((item) => isResolutionPricedModel(item.model)).map((item) => [priceKey(item.profileId, item.model), item])).values()].map((item) => <div className="project-resolution-prices" key={item.settingKey}>
                      <strong>{item.providerName} · {item.model} 分辨率价格</strong>
                      <ResolutionPriceFields model={item.model} entry={projectCostEntry(settings, projectName, item.profileId, item.model)} labelPrefix={`${projectName} ${item.providerName} ${item.model}`} onChange={(resolution, value) => updatePrice(projectName, item.profileId, item.model, value, resolution)} />
                    </div>)}
                  </div>}
                </article>
              );
            })}
          </div>
        )}
        <p className="cost-footnote">单价和计费方式仅属于本项目，不影响其他项目。已设置价格的新任务按提交时价格锁价；旧价请到「成本统计」按生效日期核对。按秒成本＝每秒单价×提交时长。失败和生成中的任务不计入估算，不代表中转已退款。</p>
      </section>
    </div>
  );
}
