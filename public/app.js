const state = {
  mode: "text",
  config: {},
  templates: { groups: [], templates: [] },
  history: [],
  references: [],
  pendingTemplateMode: "text",
  editingGroupName: "",
  viewerImage: null,
  viewerTransform: { scale: 1, x: 0, y: 0 },
  viewerDrag: null,
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const els = {
  baseUrl: $("#baseUrl"),
  apiKey: $("#apiKey"),
  proxyUrl: $("#proxyUrl"),
  model: $("#model"),
  detectModels: $("#detectModels"),
  modelStatus: $("#modelStatus"),
  configForm: $("#configForm"),
  toggleSecret: $("#toggleSecret"),
  modeButtons: $$(".mode-toggle button"),
  sizePresetButtons: $$(".size-presets button"),
  ratioButtons: $$(".ratio-grid button"),
  customSizeFields: $(".custom-size-fields"),
  qualityPresetButtons: $$(".quality-presets button"),
  textPrompt: $("#textPrompt"),
  imagePrompt: $("#imagePrompt"),
  textPromptCard: $(".text-prompt"),
  imagePromptCard: $(".image-prompt"),
  saveTemplateButtons: $$("[data-template-source]"),
  uploadZone: $("#uploadZone"),
  imageInput: $("#imageInput"),
  referenceList: $("#referenceList"),
  sizeMode: $("#sizeMode"),
  customWidth: $("#customWidth"),
  customHeight: $("#customHeight"),
  count: $("#count"),
  quality: $("#quality"),
  outputFormat: $("#outputFormat"),
  optimizeReferences: $("#optimizeReferences"),
  modelHint: $("#modelHint"),
  generateButton: $("#generateButton"),
  openOutputButton: $("#openOutputButton"),
  statusText: $("#statusText"),
  progressPanel: $("#progressPanel"),
  progressLabel: $("#progressLabel"),
  progressPercent: $("#progressPercent"),
  progressTrack: $(".progress-track"),
  progressBar: $("#progressBar"),
  progressDetail: $("#progressDetail"),
  resultGrid: $("#resultGrid"),
  groupSelect: $("#groupSelect"),
  newGroupButton: $("#newGroupButton"),
  renameGroupButton: $("#renameGroupButton"),
  deleteGroupButton: $("#deleteGroupButton"),
  templateName: $("#templateName"),
  templateGroup: $("#templateGroup"),
  templateContent: $("#templateContent"),
  addTemplateButton: $("#addTemplateButton"),
  templateList: $("#templateList"),
  historyList: $("#historyList"),
  clearHistoryButton: $("#clearHistoryButton"),
  templateDialog: $("#templateDialog"),
  templateDialogName: $("#templateDialogName"),
  templateDialogGroup: $("#templateDialogGroup"),
  templateDialogMode: $("#templateDialogMode"),
  templateDialogContent: $("#templateDialogContent"),
  templateDialogClose: $("#templateDialogClose"),
  templateDialogCancel: $("#templateDialogCancel"),
  templateDialogSave: $("#templateDialogSave"),
  groupDialog: $("#groupDialog"),
  groupDialogTitle: $("#groupDialog .template-dialog-head strong"),
  groupDialogHint: $("#groupDialog .template-dialog-head span"),
  groupDialogName: $("#groupDialogName"),
  groupDialogClose: $("#groupDialogClose"),
  groupDialogCancel: $("#groupDialogCancel"),
  groupDialogSave: $("#groupDialogSave"),
  imageViewer: $("#imageViewer"),
  viewerImage: $("#viewerImage"),
  viewerTitle: $("#viewerTitle"),
  viewerMeta: $("#viewerMeta"),
  viewerDownload: $("#viewerDownload"),
  viewerClose: $("#viewerClose"),
  toast: $("#toast"),
};

init().catch((error) => {
  console.error(error);
  toast(error.message || "初始化失败");
});

window.openTemplateDialogFromButton = (mode) => openTemplateDialog(mode);

async function init() {
  bindEvents();
  await Promise.all([loadConfig(), loadTemplates(), loadHistory()]);
  renderAll();
}

function bindEvents() {
  els.configForm.addEventListener("submit", saveConfig);
  els.toggleSecret.addEventListener("click", toggleSecret);
  els.detectModels.addEventListener("click", detectModels);
  els.modeButtons.forEach((button) => {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  });
  els.sizePresetButtons.forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.size === "custom") {
        els.sizeMode.value = "custom";
        updateSizeInputs();
        return;
      }
      applyRatioSelection(selectedRatio(), button.dataset.tier);
    });
  });
  els.ratioButtons.forEach((button) => {
    button.addEventListener("click", () => applyRatioSelection(button.dataset.ratio));
  });
  els.qualityPresetButtons.forEach((button) => {
    button.addEventListener("click", () => {
      els.quality.value = button.dataset.quality;
      syncSegmentedButtons(els.qualityPresetButtons, "quality", els.quality.value);
    });
  });
  els.saveTemplateButtons.forEach((button) => {
    button.addEventListener("click", handleSaveTemplateClick);
  });
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-template-source]");
    if (button) handleSaveTemplateClick(event);
  });
  els.imageInput.addEventListener("change", (event) => addReferenceFiles(event.target.files));
  els.uploadZone.addEventListener("dragover", (event) => {
    event.preventDefault();
    els.uploadZone.classList.add("dragging");
  });
  els.uploadZone.addEventListener("dragleave", () => els.uploadZone.classList.remove("dragging"));
  els.uploadZone.addEventListener("drop", (event) => {
    event.preventDefault();
    els.uploadZone.classList.remove("dragging");
    addReferenceFiles(event.dataTransfer.files);
  });
  els.sizeMode.addEventListener("change", updateSizeInputs);
  els.customWidth.addEventListener("input", markCustomSize);
  els.customHeight.addEventListener("input", markCustomSize);
  els.generateButton.addEventListener("click", generateImage);
  els.openOutputButton.addEventListener("click", openOutputDir);
  els.newGroupButton.addEventListener("click", () => openGroupDialog("create"));
  els.renameGroupButton.addEventListener("click", () => openGroupDialog("rename"));
  els.deleteGroupButton.addEventListener("click", deleteGroup);
  els.addTemplateButton.addEventListener("click", addTemplateFromEditor);
  els.clearHistoryButton.addEventListener("click", clearHistory);
  els.templateDialogClose.addEventListener("click", closeTemplateDialog);
  els.templateDialogCancel.addEventListener("click", closeTemplateDialog);
  els.templateDialogSave.addEventListener("click", saveTemplateFromDialog);
  els.templateDialog.addEventListener("click", (event) => {
    if (event.target.dataset.templateDialogClose !== undefined) closeTemplateDialog();
  });
  els.groupDialogClose.addEventListener("click", closeGroupDialog);
  els.groupDialogCancel.addEventListener("click", closeGroupDialog);
  els.groupDialogSave.addEventListener("click", createGroupFromDialog);
  els.groupDialog.addEventListener("click", (event) => {
    if (event.target.dataset.groupDialogClose !== undefined) closeGroupDialog();
  });
  els.viewerClose.addEventListener("click", closeImageViewer);
  els.viewerDownload.addEventListener("click", () => downloadImage(state.viewerImage));
  els.viewerImage.addEventListener("wheel", handleViewerWheel, { passive: false });
  els.viewerImage.addEventListener("pointerdown", startViewerDrag);
  els.viewerImage.addEventListener("pointermove", dragViewerImage);
  els.viewerImage.addEventListener("pointerup", endViewerDrag);
  els.viewerImage.addEventListener("pointercancel", endViewerDrag);
  els.viewerImage.addEventListener("dblclick", resetViewerTransform);
  els.imageViewer.addEventListener("click", (event) => {
    if (event.target.dataset.viewerClose !== undefined) closeImageViewer();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !els.imageViewer.classList.contains("hidden")) closeImageViewer();
    if (event.key === "Escape" && !els.templateDialog.classList.contains("hidden")) closeTemplateDialog();
    if (event.key === "Escape" && !els.groupDialog.classList.contains("hidden")) closeGroupDialog();
  });
}

function handleSaveTemplateClick(event) {
  event.preventDefault();
  event.stopPropagation();
  const button = event.currentTarget?.dataset?.templateSource
    ? event.currentTarget
    : event.target.closest("[data-template-source]");
  openTemplateDialog(button?.dataset?.templateSource || state.mode);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: options.body instanceof FormData ? {} : { "Content-Type": "application/json" },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.message || `HTTP ${response.status}`);
  }
  return payload;
}

async function loadConfig() {
  state.config = await api("/api/config");
  els.baseUrl.value = state.config.baseUrl || "";
  els.apiKey.value = state.config.apiKey || "";
  els.proxyUrl.value = state.config.proxyUrl || "";
  els.apiKey.placeholder = state.config.hasApiKey ? "已保存，点显示可取回" : "请输入 API 密钥";
  setModelValue(state.config.model || "gpt-image-2.5-sunburst");
  updateModelHint();
}

async function saveConfig(event) {
  event.preventDefault();
  const config = {
    baseUrl: els.baseUrl.value.trim(),
    apiKey: els.apiKey.value.trim(),
    proxyUrl: els.proxyUrl.value.trim(),
    model: els.model.value.trim(),
  };
  state.config = await api("/api/config", {
    method: "POST",
    body: JSON.stringify(config),
  });
  toast("配置已保存");
}

async function toggleSecret() {
  if (els.apiKey.type === "password" && !els.apiKey.value && state.config?.hasApiKey) {
    try {
      const secret = await api("/api/config/secret");
      els.apiKey.value = secret.apiKey || "";
    } catch (error) {
      toast(error.message || "读取已保存密钥失败");
      return;
    }
  }
  const show = els.apiKey.type === "password";
  els.apiKey.type = show ? "text" : "password";
  els.toggleSecret.textContent = show ? "隐藏" : "显示";
}

async function detectModels() {
  const baseUrl = els.baseUrl.value.trim();
  let apiKey = els.apiKey.value.trim();
  if (!apiKey && state.config?.hasApiKey) {
    try {
      const secret = await api("/api/config/secret");
      apiKey = secret.apiKey || "";
    } catch (error) {
      toast(error.message || "读取已保存密钥失败");
      return;
    }
  }
  if (!apiKey) {
    toast("请先填写 API 密钥");
    return;
  }
  els.detectModels.disabled = true;
  els.modelStatus.textContent = "正在检测模型...";
  try {
    const result = await api("/api/models", {
      method: "POST",
      body: JSON.stringify({ baseUrl, apiKey, proxyUrl: els.proxyUrl.value.trim() }),
    });
    if (!result.models?.length) {
      els.modelStatus.textContent = "接口未返回可选模型，保留当前模型";
      toast("未检测到模型");
      return;
    }
    const current = els.model.value;
    els.model.innerHTML = "";
    result.models.forEach((model) => els.model.add(new Option(model, model)));
    if (current && !result.models.includes(current)) els.model.add(new Option(current, current));
    els.model.value = result.models.includes(current) ? current : result.models[0];
    els.modelStatus.textContent = `已检测到 ${result.models.length} 个模型`;
    updateModelHint();
    toast("模型列表已更新");
  } catch (error) {
    els.modelStatus.textContent = error.message || "模型检测失败";
    toast(error.message || "模型检测失败");
  } finally {
    els.detectModels.disabled = false;
  }
}

async function loadTemplates() {
  state.templates = await api("/api/templates");
}

async function loadHistory() {
  state.history = await api("/api/history");
}

function renderAll() {
  renderMode();
  renderReferences();
  renderGroups();
  renderTemplates();
  renderHistory();
  updateSizeInputs();
  updateModelHint();
}

function setMode(mode) {
  state.mode = mode === "image" ? "image" : "text";
  renderMode();
  updateModelHint();
}

function renderMode() {
  els.modeButtons.forEach((button) => button.classList.toggle("active", button.dataset.mode === state.mode));
  els.textPromptCard.classList.toggle("hidden", state.mode !== "text");
  els.imagePromptCard.classList.toggle("hidden", state.mode !== "image");
}

async function addReferenceFiles(fileList) {
  const files = [...fileList].filter((file) => file.type.startsWith("image/"));
  for (const file of files) {
    const url = URL.createObjectURL(file);
    state.references.push({ id: crypto.randomUUID(), file, url });
  }
  els.imageInput.value = "";
  renderReferences();
}

function renderReferences() {
  els.referenceList.innerHTML = "";
  for (const reference of state.references) {
    const item = document.createElement("div");
    item.className = "reference-item";
    item.innerHTML = `
      <img src="${reference.url}" alt="参考图" />
      <span>${formatBytes(reference.file.size || 0)}</span>
      <button type="button" title="删除参考图">×</button>
    `;
    item.querySelector("img").addEventListener("click", () => openReferenceViewer(reference));
    item.querySelector("button").addEventListener("click", () => {
      URL.revokeObjectURL(reference.url);
      state.references = state.references.filter((item) => item.id !== reference.id);
      renderReferences();
    });
    els.referenceList.appendChild(item);
  }
}

function updateSizeInputs() {
  const presetMatch = els.sizeMode.value.match(/^(\d+)x(\d+)$/);
  if (presetMatch) {
    els.customWidth.value = presetMatch[1];
    els.customHeight.value = presetMatch[2];
  }
  els.customSizeFields.classList.toggle("hidden", els.sizeMode.value !== "custom");
  syncSizePreset();
  syncRatioButtons();
}

function syncSegmentedButtons(buttons, dataKey, value) {
  buttons.forEach((button) => button.classList.toggle("active", button.dataset[dataKey] === value));
}

function clampDimension(value) {
  return Math.min(3840, Math.max(256, roundToMultiple(value, 16)));
}

const RATIO_PRESETS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9", "9:21", "2:1", "1:2"];

function selectedRatio() {
  return els.ratioButtons.find((button) => button.classList.contains("active"))?.dataset.ratio || "16:9";
}

function currentSizeTier() {
  const width = Number(els.customWidth.value || 0);
  const height = Number(els.customHeight.value || 0);
  const longest = Math.max(width, height);
  return longest >= 3000 ? "4k" : longest >= 1700 ? "2k" : "1k";
}

function ratioDimensions(ratio, tier) {
  const [ratioWidth, ratioHeight] = ratio.split(":").map(Number);
  const base = { "1k": 1024, "2k": 2048, "4k": 3840 }[tier] || 3840;
  const width = ratioWidth >= ratioHeight ? base : Math.round(base * ratioWidth / ratioHeight);
  const height = ratioWidth >= ratioHeight ? Math.round(base * ratioHeight / ratioWidth) : base;
  return { width: clampDimension(width), height: clampDimension(height) };
}

function applyRatioSelection(ratio, tier = currentSizeTier()) {
  if (ratio === "custom") {
    els.sizeMode.value = "custom";
    els.customSizeFields.classList.remove("hidden");
    syncRatioButtons();
    syncSizePreset();
    return;
  }
  const dimensions = ratioDimensions(ratio, tier);
  els.customWidth.value = dimensions.width;
  els.customHeight.value = dimensions.height;
  els.sizeMode.value = `${dimensions.width}x${dimensions.height}`;
  syncRatioButtons(ratio);
  syncSizePreset(tier);
  els.customSizeFields.classList.add("hidden");
}

function syncSizePreset(tier = currentSizeTier()) {
  els.sizePresetButtons.forEach((button) => {
    button.classList.toggle("active", button.dataset.tier === tier || (tier === "custom" && button.dataset.size === "custom"));
  });
}

function syncRatioButtons(ratio) {
  const width = Number(els.customWidth.value || 0);
  const height = Number(els.customHeight.value || 0);
  const current = ratio || (els.sizeMode.value === "custom" ? "custom" : closestRatio(width / Math.max(height, 1)));
  els.ratioButtons.forEach((button) => button.classList.toggle("active", button.dataset.ratio === current));
}

function closestRatio(value) {
  return RATIO_PRESETS.reduce((closest, ratio) => {
    const [width, height] = ratio.split(":").map(Number);
    return Math.abs(width / height - value) < Math.abs(closest[0] / closest[1] - value) ? [width, height, ratio] : closest;
  }, [1, 1, "1:1"])[2];
}

function roundToMultiple(value, multiple) {
  return Math.round(Number(value || 0) / multiple) * multiple;
}

function markCustomSize() {
  if (els.sizeMode.value !== "custom") {
    els.sizeMode.value = "custom";
    updateSizeInputs();
  }
  els.customSizeFields.classList.remove("hidden");
  syncSizePreset("custom");
  syncRatioButtons("custom");
}

function currentSize() {
  const mode = els.sizeMode.value;
  if (mode === "custom") {
    return `${clampDimension(els.customWidth.value)}x${clampDimension(els.customHeight.value)}`;
  }
  return mode;
}

function setModelValue(model) {
  const value = String(model || "gpt-image-2.5-sunburst");
  if (![...els.model.options].some((option) => option.value === value)) {
    els.model.add(new Option(value, value));
  }
  els.model.value = value;
}

function updateModelHint() {
  if (!els.modelHint) return;
  els.modelHint.textContent =
    `当前模型：${els.model.value || "未选择"}；会直接传 size、quality、output_format 等参数，具体能力取决于你的上游接口。`;
}

async function generateImage() {
  const prompt = state.mode === "text" ? els.textPrompt.value.trim() : els.imagePrompt.value.trim();
  if (!prompt) {
    toast(state.mode === "text" ? "请填写文生图提示词" : "请填写图生图提示词");
    return;
  }
  if (state.mode === "image" && state.references.length === 0) {
    toast("图生图需要至少上传一张参考图");
    return;
  }

  const form = new FormData();
  form.set("mode", state.mode);
  form.set("prompt", prompt);
  form.set("baseUrl", els.baseUrl.value.trim());
  form.set("apiKey", els.apiKey.value.trim());
  form.set("proxyUrl", els.proxyUrl.value.trim());
  form.set("model", els.model.value.trim());
  form.set("size", currentSize());
  form.set("n", els.count.value);
  form.set("quality", els.quality.value);
  form.set("outputFormat", els.outputFormat.value);
  form.set("optimizeReferences", els.optimizeReferences.checked ? "true" : "false");
  for (const reference of state.references) {
    form.append("image", reference.file, reference.file.name);
  }

  setGenerating(true, "生成中，接口可能需要一两分钟...");
  startProgress({ mode: state.mode, count: Number.parseInt(els.count.value, 10) || 1 });
  const started = performance.now();
  try {
    const result = await api("/api/generate", { method: "POST", body: form });
    updateProgress(94, "保存结果", "正在保存生成图片到本地输出目录。");
    renderResults(result.images || []);
    await loadHistory();
    renderHistory();
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    updateProgress(100, "生成完成", `完成，共用时 ${seconds}s。`);
    setStatus(`生成完成，用时 ${seconds}s`);
    toast(result.message || "生成完成");
  } catch (error) {
    await loadHistory().catch(() => {});
    renderHistory();
    const latest = state.history?.[0];
    const message =
      error.message === "Failed to fetch" && latest?.status === "failed"
        ? `本地连接中断，已读取历史失败原因：${latest.error || error.message}`
        : error.message;
    updateProgress(100, "生成失败", message, "failed");
    setStatus(message);
    toast(message);
  } finally {
    setGenerating(false);
  }
}

async function openOutputDir() {
  els.openOutputButton.disabled = true;
  try {
    window.open("/outputs", "_blank", "noopener");
    setStatus("已打开网页图片目录");
    toast("已打开网页图片目录");
  } catch (error) {
    setStatus(error.message || "打开网页图片目录失败");
    toast(error.message || "打开网页图片目录失败");
  } finally {
    els.openOutputButton.disabled = false;
  }
}

function setGenerating(isGenerating, text) {
  els.generateButton.disabled = isGenerating;
  els.generateButton.textContent = isGenerating ? "生成中..." : "开始生成";
  if (text) setStatus(text);
  if (!isGenerating) stopProgressTimer();
}

function setStatus(text) {
  els.statusText.textContent = text;
}

function startProgress({ mode, count }) {
  stopProgressTimer();
  state.progress = {
    startedAt: performance.now(),
    value: 4,
    timer: null,
  };
  const modeText = mode === "image" ? "图生图" : "文生图";
  const countText = count > 1 ? `，目标 ${count} 张` : "";
  els.progressPanel.classList.remove("hidden", "progress-failed", "progress-done");
  updateProgress(4, "准备请求", `正在提交${modeText}任务${countText}。`);
  state.progress.timer = window.setInterval(tickProgress, 1000);
}

function tickProgress() {
  if (!state.progress) return;
  const elapsedSeconds = (performance.now() - state.progress.startedAt) / 1000;
  const target = estimatedProgress(elapsedSeconds);
  const next = Math.max(state.progress.value, Math.min(92, target));
  const label = elapsedSeconds < 8 ? "上传与排队" : "等待上游生成";
  const detail =
    elapsedSeconds < 8
      ? "正在上传参考图和参数。"
      : `上游正在处理，已等待 ${Math.floor(elapsedSeconds)}s。`;
  updateProgress(next, label, detail);
}

function estimatedProgress(elapsedSeconds) {
  if (elapsedSeconds < 6) return 8 + elapsedSeconds * 3;
  if (elapsedSeconds < 30) return 26 + (elapsedSeconds - 6) * 1.35;
  if (elapsedSeconds < 90) return 58 + (elapsedSeconds - 30) * 0.45;
  return 85 + Math.min(7, (elapsedSeconds - 90) * 0.06);
}

function updateProgress(value, label, detail, stateName = "") {
  const percent = Math.round(Math.max(0, Math.min(100, value)));
  if (state.progress) state.progress.value = percent;
  els.progressLabel.textContent = label;
  els.progressPercent.textContent = `${percent}%`;
  els.progressBar.style.width = `${percent}%`;
  els.progressTrack.setAttribute("aria-valuenow", String(percent));
  els.progressDetail.textContent = detail;
  els.progressPanel.classList.toggle("progress-done", percent === 100 && stateName !== "failed");
  els.progressPanel.classList.toggle("progress-failed", stateName === "failed");
}

function stopProgressTimer() {
  if (!state.progress?.timer) return;
  window.clearInterval(state.progress.timer);
  state.progress.timer = null;
}

function renderResults(images) {
  els.resultGrid.innerHTML = "";
  for (const image of images) {
    const card = document.createElement("article");
    card.className = "result-card";
    const previewButton = document.createElement("button");
    previewButton.className = "image-preview-button";
    previewButton.type = "button";
    previewButton.title = "预览大图";
    previewButton.innerHTML = `<img src="${escapeHtml(image.url)}" alt="生成图片" />`;
    previewButton.addEventListener("click", () => openImageViewer(image));

    const body = document.createElement("div");
    body.className = "card-body";
    const meta = document.createElement("span");
    meta.textContent = formatBytes(image.sizeBytes || 0);
    const downloadButton = document.createElement("button");
    downloadButton.className = "text-button";
    downloadButton.type = "button";
    downloadButton.textContent = "下载";
    downloadButton.addEventListener("click", () => downloadImage(image));
    body.append(meta, downloadButton);
    card.append(previewButton, body);
    els.resultGrid.appendChild(card);
  }
}

function openImageViewer(image) {
  if (!image?.url) return;
  state.viewerImage = image;
  resetViewerTransform();
  els.viewerImage.src = image.url;
  els.viewerTitle.textContent = image.filename || "生成图片";
  els.viewerMeta.textContent = [formatBytes(image.sizeBytes || 0), image.path ? "已保存到本地输出目录" : ""]
    .filter(Boolean)
    .join(" · ");
  els.imageViewer.classList.remove("hidden");
  els.imageViewer.setAttribute("aria-hidden", "false");
  document.body.classList.add("viewer-open");
}

function openReferenceViewer(reference) {
  openImageViewer({
    url: reference.url,
    filename: reference.file?.name || "参考图",
    sizeBytes: reference.file?.size || 0,
    path: "",
  });
}

function closeImageViewer() {
  els.imageViewer.classList.add("hidden");
  els.imageViewer.setAttribute("aria-hidden", "true");
  els.viewerImage.removeAttribute("src");
  state.viewerImage = null;
  state.viewerDrag = null;
  document.body.classList.remove("viewer-open");
}

function handleViewerWheel(event) {
  if (els.imageViewer.classList.contains("hidden")) return;
  event.preventDefault();
  const factor = event.deltaY > 0 ? 0.89 : 1.12;
  state.viewerTransform.scale = clamp(state.viewerTransform.scale * factor, 0.25, 8);
  applyViewerTransform();
}

function startViewerDrag(event) {
  if (event.button !== 0) return;
  event.preventDefault();
  state.viewerDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    originX: state.viewerTransform.x,
    originY: state.viewerTransform.y,
  };
  els.viewerImage.setPointerCapture(event.pointerId);
  els.viewerImage.classList.add("dragging");
}

function dragViewerImage(event) {
  const drag = state.viewerDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  state.viewerTransform.x = drag.originX + event.clientX - drag.startX;
  state.viewerTransform.y = drag.originY + event.clientY - drag.startY;
  applyViewerTransform();
}

function endViewerDrag(event) {
  const drag = state.viewerDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  state.viewerDrag = null;
  els.viewerImage.classList.remove("dragging");
  if (els.viewerImage.hasPointerCapture(event.pointerId)) {
    els.viewerImage.releasePointerCapture(event.pointerId);
  }
}

function resetViewerTransform() {
  state.viewerTransform = { scale: 1, x: 0, y: 0 };
  applyViewerTransform();
}

function applyViewerTransform() {
  const { scale, x, y } = state.viewerTransform;
  els.viewerImage.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  els.viewerMeta.dataset.zoom = `${Math.round(scale * 100)}%`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

async function downloadImage(image) {
  if (!image?.url) {
    toast("没有可下载的图片");
    return;
  }
  const filename = image.filename || image.url.split("/").pop() || "generated-image.png";
  toast("正在准备下载...");
  try {
    const response = await fetch(image.url, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
    toast(`已触发下载：${filename}`);
  } catch (error) {
    const localHint = image.path || `outputs/generated/${filename}`;
    toast(`下载被浏览器拦截时，可在本地查看：${localHint}`);
  }
}

function renderGroups(preferredGroup = els.groupSelect.value || state.templates.groups[0] || "通用") {
  renderGroupSelect(els.groupSelect, preferredGroup);
  syncTemplateGroupSelects(els.groupSelect.value || preferredGroup);
}

function renderGroupSelect(select, selectedGroup) {
  if (!select) return;
  const groups = state.templates.groups.length ? state.templates.groups : ["通用"];
  select.innerHTML = "";
  for (const group of groups) {
    const option = document.createElement("option");
    option.value = group;
    option.textContent = group;
    select.appendChild(option);
  }
  select.value = groups.includes(selectedGroup) ? selectedGroup : groups[0];
}

function syncTemplateGroupSelects(selectedGroup) {
  const current = selectedGroup || els.groupSelect.value || state.templates.groups[0] || "通用";
  renderGroupSelect(els.templateGroup, current);
  renderGroupSelect(els.templateDialogGroup, current);
}

function renderTemplates() {
  els.templateList.innerHTML = "";
  const groups = state.templates.groups;
  const selected = els.groupSelect.value || groups[0] || "通用";
  const templates = state.templates.templates.filter((template) => template.group === selected);

  if (!templates.length) {
    els.templateList.innerHTML = `<div class="item"><p>当前分组还没有模板。</p></div>`;
    return;
  }

  for (const template of templates) {
    const item = document.createElement("article");
    item.className = "item";
    item.innerHTML = `
      <div class="item-head">
        <div>
          <div class="item-title">${escapeHtml(template.name)}</div>
          <span class="pill">${modeLabel(template.mode)}</span>
        </div>
      </div>
      <p>${escapeHtml(template.content)}</p>
      <div class="item-actions">
        <button type="button" data-action="apply">套用</button>
        <button type="button" data-action="edit">编辑</button>
        <button type="button" data-action="delete">删除</button>
      </div>
    `;
    item.querySelector('[data-action="apply"]').addEventListener("click", () => applyTemplate(template));
    item.querySelector('[data-action="edit"]').addEventListener("click", () => fillTemplateEditor(template));
    item.querySelector('[data-action="delete"]').addEventListener("click", () => deleteTemplate(template.id));
    els.templateList.appendChild(item);
  }
}

els.groupSelect.addEventListener("change", renderTemplates);

function applyTemplate(template) {
  const targetMode = template.mode === "both" ? state.mode : template.mode;
  setMode(targetMode);
  if (targetMode === "text") els.textPrompt.value = template.content;
  else els.imagePrompt.value = template.content;
  toast("模板已套用");
}

function fillTemplateEditor(template) {
  els.templateName.value = template.name;
  els.templateGroup.value = template.group || els.groupSelect.value || "通用";
  els.templateContent.value = template.content;
  els.templateName.dataset.editingId = template.id;
  els.templateName.dataset.editingMode = template.mode || "both";
  toast("已载入模板，可修改后保存");
}

function openTemplateDialog(mode) {
  const content = mode === "text" ? els.textPrompt.value.trim() : els.imagePrompt.value.trim();
  state.pendingTemplateMode = mode;
  syncTemplateGroupSelects(els.groupSelect.value || "通用");
  els.templateDialogName.value = mode === "text" ? "文生图模板" : "图生图模板";
  els.templateDialogGroup.value = els.groupSelect.value || state.templates.groups[0] || "通用";
  els.templateDialogMode.value = mode;
  els.templateDialogContent.value = content;
  els.templateDialog.classList.remove("hidden");
  els.templateDialog.setAttribute("aria-hidden", "false");
  document.body.classList.add("dialog-open");
  setTimeout(() => (content ? els.templateDialogName : els.templateDialogContent).focus(), 0);
}

function closeTemplateDialog() {
  els.templateDialog.classList.add("hidden");
  els.templateDialog.setAttribute("aria-hidden", "true");
  document.body.classList.remove("dialog-open");
}

async function saveTemplateFromDialog() {
  const template = {
    name: els.templateDialogName.value.trim(),
    group: els.templateDialogGroup.value || els.groupSelect.value || "通用",
    mode: els.templateDialogMode.value || state.pendingTemplateMode,
    content: els.templateDialogContent.value.trim(),
  };
  await saveTemplate(template);
  closeTemplateDialog();
}

async function addTemplateFromEditor() {
  const template = {
    name: els.templateName.value.trim(),
    group: els.templateGroup.value || els.groupSelect.value || "通用",
    mode: els.templateName.dataset.editingMode || "both",
    content: els.templateContent.value.trim(),
  };
  await saveTemplate(template, els.templateName.dataset.editingId);
  delete els.templateName.dataset.editingId;
  delete els.templateName.dataset.editingMode;
  els.templateName.value = "";
  els.templateContent.value = "";
}

async function saveTemplate(template, editingId) {
  if (!template.name || !template.content) {
    toast("模板名称和内容都要填写");
    return;
  }
  state.templates = await api(editingId ? `/api/templates/${editingId}` : "/api/templates", {
    method: editingId ? "PUT" : "POST",
    body: JSON.stringify(template),
  });
  renderGroups(template.group || els.groupSelect.value);
  renderTemplates();
  toast(editingId ? "模板已更新" : "模板已添加");
}

async function deleteTemplate(templateId) {
  if (!confirm("删除这个模板？")) return;
  state.templates = await api(`/api/templates/${templateId}`, { method: "DELETE" });
  renderGroups();
  renderTemplates();
  toast("模板已删除");
}

function openGroupDialog(mode = "create") {
  const currentGroup = els.groupSelect.value || state.templates.groups[0] || "通用";
  const renaming = mode === "rename";
  state.editingGroupName = renaming ? currentGroup : "";
  els.groupDialogTitle.textContent = renaming ? "重命名分组" : "新增分组";
  els.groupDialogHint.textContent = renaming
    ? "修改后会同步更新模板和所有分组下拉。"
    : "创建后会自动同步到所有模板分组下拉。";
  els.groupDialogSave.textContent = renaming ? "保存名称" : "新增分组";
  els.groupDialogName.value = renaming ? currentGroup : "";
  els.groupDialog.classList.remove("hidden");
  els.groupDialog.setAttribute("aria-hidden", "false");
  document.body.classList.add("dialog-open");
  setTimeout(() => {
    els.groupDialogName.focus();
    els.groupDialogName.select();
  }, 0);
}

function closeGroupDialog() {
  els.groupDialog.classList.add("hidden");
  els.groupDialog.setAttribute("aria-hidden", "true");
  state.editingGroupName = "";
  document.body.classList.remove("dialog-open");
}

async function createGroupFromDialog() {
  const group = els.groupDialogName.value.trim();
  if (!group) {
    toast("请填写分组名称");
    return;
  }
  if (state.editingGroupName) {
    await renameGroupTo(state.editingGroupName, group);
    closeGroupDialog();
    return;
  }
  state.templates = await api("/api/templates/group", {
    method: "POST",
    body: JSON.stringify({ group }),
  });
  renderGroups(group);
  syncTemplateGroupSelects(group);
  renderTemplates();
  closeGroupDialog();
  toast("分组已创建");
}

async function renameGroup() {
  openGroupDialog("rename");
}

async function renameGroupTo(oldName, newName) {
  if (!oldName || !newName || newName === oldName) return;
  state.templates = await api("/api/templates/group", {
    method: "PUT",
    body: JSON.stringify({ oldName, newName }),
  });
  renderGroups(newName);
  syncTemplateGroupSelects(newName);
  renderTemplates();
  toast("分组已重命名");
}

async function deleteGroup() {
  const group = els.groupSelect.value;
  if (!group) return;
  const templatesInGroup = state.templates.templates.filter((template) => template.group === group);
  const message = templatesInGroup.length
    ? `分组“${group}”里有 ${templatesInGroup.length} 个模板。确定要删除分组并一并删除这些模板吗？`
    : `删除分组“${group}”？`;
  if (!confirm(message)) return;
  try {
    state.templates = await api("/api/templates/group", {
      method: "DELETE",
      body: JSON.stringify({ group, force: templatesInGroup.length > 0 }),
    });
    renderGroups();
    renderTemplates();
    toast(templatesInGroup.length ? "分组和组内模板已删除" : "分组已删除");
  } catch (error) {
    toast(error.message || "删除分组失败");
  }
}

function renderHistory() {
  els.historyList.innerHTML = "";
  if (!state.history.length) {
    els.historyList.innerHTML = `<div class="item"><p>还没有生成历史。</p></div>`;
    return;
  }
  for (const entry of state.history) {
    const item = document.createElement("article");
    item.className = `item history-${entry.status === "success" ? "success" : "failed"}`;
    const imageThumbs = (entry.images || [])
      .slice(0, 4)
      .map(
        (image, index) => `
          <button class="thumb-button" type="button" data-image-index="${index}" title="预览大图">
            <img src="${escapeHtml(image.url)}" alt="历史图片" />
          </button>
        `,
      )
      .join("");
    item.innerHTML = `
      <div class="item-head">
        <div>
          <div class="item-title">${modeLabel(entry.mode)} · ${escapeHtml(entry.size)}</div>
          <span class="pill">${entry.status === "success" ? "成功" : "失败"}</span>
        </div>
        <span class="pill">${formatDuration(entry.durationMs)}</span>
      </div>
      <p>${escapeHtml(entry.prompt || "")}</p>
      ${entry.modelNote ? `<p class="model-note">${escapeHtml(entry.modelNote)}</p>` : ""}
      ${entry.error ? `<p class="error-text">${escapeHtml(entry.error)}</p>` : ""}
      ${
        entry.errorDetails
          ? `<details class="error-details"><summary>错误详情</summary><pre>${escapeHtml(entry.errorDetails)}</pre></details>`
          : ""
      }
      ${imageThumbs ? `<div class="thumb-row">${imageThumbs}</div>` : ""}
      <div class="item-actions">
        <button type="button" data-action="reuse">复用</button>
        <button type="button" data-action="delete">删除</button>
      </div>
    `;
    item.querySelector('[data-action="reuse"]').addEventListener("click", () => reuseHistory(entry));
    item.querySelector('[data-action="delete"]').addEventListener("click", () => deleteHistory(entry.id));
    item.querySelectorAll(".thumb-button").forEach((button) => {
      button.addEventListener("click", () => openImageViewer((entry.images || [])[Number(button.dataset.imageIndex)]));
    });
    els.historyList.appendChild(item);
  }
}

function reuseHistory(entry) {
  setMode(entry.mode);
  if (entry.mode === "text") els.textPrompt.value = entry.prompt || "";
  else els.imagePrompt.value = entry.prompt || "";
  setModelValue(entry.model || els.model.value);
  els.count.value = entry.n || 1;
  els.quality.value = entry.quality || els.quality.value || "high";
  syncSegmentedButtons(els.qualityPresetButtons, "quality", els.quality.value);
  els.outputFormat.value = "png";
  applySize(entry.size || "1024x1024");
  updateModelHint();
  toast("历史参数已复用");
}

function applySize(size) {
  const presetValues = [...els.sizeMode.options].map((option) => option.value);
  if (presetValues.includes(size)) {
    els.sizeMode.value = size;
  } else {
    const match = String(size).match(/^(\d+)x(\d+)$/);
    if (match) {
      els.sizeMode.value = "custom";
      els.customWidth.value = match[1];
      els.customHeight.value = match[2];
    }
  }
  updateSizeInputs();
}

async function deleteHistory(historyId) {
  if (!confirm("删除这条历史？")) return;
  state.history = await api(`/api/history/${historyId}`, { method: "DELETE" });
  renderHistory();
  toast("历史已删除");
}

async function clearHistory() {
  if (!confirm("清空全部历史记录？")) return;
  state.history = await api("/api/history", { method: "DELETE" });
  renderHistory();
  toast("历史已清空");
}

function modeLabel(mode) {
  if (mode === "text") return "文生图";
  if (mode === "image") return "图生图";
  return "通用";
}

function formatBytes(bytes) {
  if (!bytes) return "图片";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDuration(ms) {
  if (!ms) return "0s";
  return `${(ms / 1000).toFixed(1)}s`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => els.toast.classList.add("hidden"), 3200);
}
