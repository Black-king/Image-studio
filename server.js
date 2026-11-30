import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { deflateSync, inflateSync } from "node:zlib";
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import {
  access,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
// The Astryx UI (mobile/web-react, built with `npm run build:web`) is the real
// front end. `public/` is the legacy hand-written page and only answers when no
// Astryx build exists.
const WEB_APP_DIR = path.join(__dirname, "mobile", "web-react", "dist");
const DATA_DIR = path.join(__dirname, "data");
const OUTPUT_DIR = path.join(__dirname, "outputs", "generated");
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
const TEMPLATES_FILE = path.join(DATA_DIR, "templates.json");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");

const DEFAULT_CONFIG = {
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "gpt-image-2.5-sunburst",
  proxyUrl: "",
};

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

async function ensureStorage() {
  await mkdir(DATA_DIR, { recursive: true });
  await mkdir(OUTPUT_DIR, { recursive: true });
  await ensureJson(CONFIG_FILE, DEFAULT_CONFIG);
  await ensureJson(TEMPLATES_FILE, {
    groups: ["通用", "人物", "产品", "图生图"],
    templates: [
      {
        id: id(),
        name: "电影感写实",
        group: "通用",
        mode: "both",
        content:
          "高质量写实摄影，电影感光影，主体清晰，细节丰富，自然色彩，无文字，无水印",
        createdAt: now(),
        updatedAt: now(),
      },
      {
        id: id(),
        name: "参考图风格保持",
        group: "图生图",
        mode: "image",
        content:
          "保持参考图主体特征和整体构图，优化光影、材质和细节，使画面更精致自然",
        createdAt: now(),
        updatedAt: now(),
      },
    ],
  });
  await ensureJson(HISTORY_FILE, []);
}

async function ensureJson(file, fallback) {
  try {
    await access(file);
  } catch {
    await writeJson(file, fallback);
  }
}

async function readJson(file, fallback) {
  try {
    const content = await readFile(file, "utf8");
    if (!content.trim()) return fallback;
    return JSON.parse(content);
  } catch {
    return fallback;
  }
}

async function writeJson(file, payload) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function id() {
  return crypto.randomUUID();
}

function now() {
  return new Date().toISOString();
}

function cleanBaseUrl(raw) {
  return String(raw || DEFAULT_CONFIG.baseUrl).replace(/\/+$/, "");
}

function normalizeProxyUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function sanitizeConfig(config) {
  return {
    baseUrl: cleanBaseUrl(config.baseUrl),
    apiKey: String(config.apiKey || ""),
    model: normalizeModel(config.model),
    proxyUrl: normalizeProxyUrl(config.proxyUrl ?? DEFAULT_CONFIG.proxyUrl),
  };
}

function normalizeModel(raw) {
  const value = String(raw || "").trim();
  return value ? value.slice(0, 200) : DEFAULT_CONFIG.model;
}

function publicConfig(config) {
  return {
    baseUrl: config.baseUrl,
    apiKey: "",
    model: config.model,
    proxyUrl: config.proxyUrl,
    hasApiKey: Boolean(config.apiKey),
  };
}

function jsonResponse(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function textResponse(res, status, message) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(message);
}

async function readRequestBody(req, limitBytes = 50 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limitBytes) {
      throw httpError(413, "请求体过大，请减少参考图数量或压缩图片。");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const buffer = await readRequestBody(req, 8 * 1024 * 1024);
  if (!buffer.length) return {};
  try {
    return JSON.parse(buffer.toString("utf8"));
  } catch {
    throw httpError(400, "JSON 格式不正确。");
  }
}

function httpError(status, message, details) {
  const error = new Error(message);
  error.status = status;
  error.details = details;
  return error;
}

async function hasWebApp() {
  return isFile(path.join(WEB_APP_DIR, "index.html"));
}

async function isFile(target) {
  try {
    return (await stat(target)).isFile();
  } catch {
    return false;
  }
}

async function serveStatic(req, res, pathname) {
  let relativePath = decodeURIComponent(pathname);
  if (relativePath === "/") relativePath = "/index.html";

  // Assets are hashed by Vite, so a rebuild never reuses a URL; still ship
  // no-store to keep `npm start` predictable after a rebuild.
  const roots = [PUBLIC_DIR];
  if (await hasWebApp()) roots.unshift(WEB_APP_DIR);

  let filePath;
  if (relativePath.startsWith("/outputs/generated/")) {
    filePath = path.join(__dirname, relativePath.slice(1));
  } else {
    for (const root of roots) {
      const candidate = path.join(root, relativePath);
      if (await isFile(candidate)) {
        filePath = candidate;
        break;
      }
    }
    // Unknown paths fall through to the Astryx app so client routes still load.
    if (!filePath) filePath = path.join(roots[0], "/index.html");
  }

  const resolved = path.resolve(filePath);
  const allowedRoot = (dir) => resolved.startsWith(path.resolve(dir) + path.sep);
  const allowedOutput = allowedRoot(OUTPUT_DIR);
  if (!allowedOutput && !roots.some((dir) => allowedRoot(dir))) {
    textResponse(res, 403, "Forbidden");
    return;
  }

  try {
    const fileStat = await stat(resolved);
    if (!fileStat.isFile()) {
      textResponse(res, 404, "Not found");
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Content-Length": fileStat.size,
      "Cache-Control": relativePath.startsWith("/outputs/")
        ? "no-cache"
        : "no-store",
    });
    createReadStream(resolved).pipe(res);
  } catch {
    textResponse(res, 404, "Not found");
  }
}

async function handleConfig(req, res) {
  if (req.method === "GET") {
    const config = sanitizeConfig(await readJson(CONFIG_FILE, DEFAULT_CONFIG));
    jsonResponse(res, 200, publicConfig(config));
    return;
  }

  if (req.method === "POST") {
    const body = await readJsonBody(req);
    const previous = sanitizeConfig(await readJson(CONFIG_FILE, DEFAULT_CONFIG));
    const config = sanitizeConfig({
      ...previous,
      ...body,
      apiKey: String(body.apiKey || "").trim() ? body.apiKey : previous.apiKey,
    });
    await writeJson(CONFIG_FILE, config);
    jsonResponse(res, 200, publicConfig(config));
    return;
  }

  textResponse(res, 405, "Method not allowed");
}

async function handleConfigSecret(req, res) {
  if (req.method !== "GET") {
    textResponse(res, 405, "Method not allowed");
    return;
  }

  const config = sanitizeConfig(await readJson(CONFIG_FILE, DEFAULT_CONFIG));
  jsonResponse(res, 200, {
    apiKey: config.apiKey,
    hasApiKey: Boolean(config.apiKey),
  });
}

async function handleTemplates(req, res, pathname) {
  const store = normalizeTemplates(await readJson(TEMPLATES_FILE, { groups: [], templates: [] }));

  if (req.method === "GET" && pathname === "/api/templates") {
    jsonResponse(res, 200, store);
    return;
  }

  if (req.method === "POST" && pathname === "/api/templates/group") {
    const body = await readJsonBody(req);
    const group = String(body.group || "").trim();
    if (!group) throw httpError(400, "分组名称不能为空。");
    if (!store.groups.includes(group)) store.groups.push(group);
    await writeJson(TEMPLATES_FILE, store);
    jsonResponse(res, 200, store);
    return;
  }

  if (req.method === "PUT" && pathname === "/api/templates/group") {
    const body = await readJsonBody(req);
    const oldName = String(body.oldName || "").trim();
    const newName = String(body.newName || "").trim();
    if (!oldName || !newName) throw httpError(400, "分组名称不能为空。");
    if (!store.groups.includes(oldName)) throw httpError(404, "要重命名的分组不存在。");
    if (store.groups.includes(newName) && oldName !== newName) {
      throw httpError(409, "新的分组名称已经存在。");
    }
    store.groups = store.groups.map((item) => (item === oldName ? newName : item));
    store.templates = store.templates.map((template) => ({
      ...template,
      group: template.group === oldName ? newName : template.group,
      updatedAt: template.group === oldName ? now() : template.updatedAt,
    }));
    await writeJson(TEMPLATES_FILE, store);
    jsonResponse(res, 200, store);
    return;
  }

  if (req.method === "DELETE" && pathname === "/api/templates/group") {
    const body = await readJsonBody(req);
    const group = String(body.group || "").trim();
    const force = body.force === true;
    if (!group) throw httpError(400, "分组名称不能为空。");
    const templatesInGroup = store.templates.filter((template) => template.group === group);
    if (templatesInGroup.length && !force) {
      throw httpError(409, "该分组下还有模板。", {
        code: "GROUP_HAS_TEMPLATES",
        group,
        count: templatesInGroup.length,
      });
    }
    store.groups = store.groups.filter((item) => item !== group);
    if (force) {
      store.templates = store.templates.filter((template) => template.group !== group);
    }
    await writeJson(TEMPLATES_FILE, store);
    jsonResponse(res, 200, store);
    return;
  }

  if (req.method === "POST" && pathname === "/api/templates") {
    const body = await readJsonBody(req);
    const template = validateTemplate(body);
    if (!store.groups.includes(template.group)) store.groups.push(template.group);
    store.templates.unshift({
      id: id(),
      ...template,
      createdAt: now(),
      updatedAt: now(),
    });
    await writeJson(TEMPLATES_FILE, store);
    jsonResponse(res, 200, store);
    return;
  }

  const match = pathname.match(/^\/api\/templates\/([^/]+)$/);
  if (match && req.method === "PUT") {
    const body = await readJsonBody(req);
    const template = validateTemplate(body);
    const templateId = decodeURIComponent(match[1]);
    const index = store.templates.findIndex((item) => item.id === templateId);
    if (index === -1) throw httpError(404, "模板不存在。");
    if (!store.groups.includes(template.group)) store.groups.push(template.group);
    store.templates[index] = {
      ...store.templates[index],
      ...template,
      updatedAt: now(),
    };
    await writeJson(TEMPLATES_FILE, store);
    jsonResponse(res, 200, store);
    return;
  }

  if (match && req.method === "DELETE") {
    const templateId = decodeURIComponent(match[1]);
    store.templates = store.templates.filter((item) => item.id !== templateId);
    await writeJson(TEMPLATES_FILE, store);
    jsonResponse(res, 200, store);
    return;
  }

  textResponse(res, 405, "Method not allowed");
}

function normalizeTemplates(store) {
  const groups = Array.isArray(store.groups) ? store.groups.filter(Boolean) : [];
  const templates = Array.isArray(store.templates) ? store.templates : [];
  const allGroups = Array.from(
    new Set(["通用", ...groups, ...templates.map((template) => template.group).filter(Boolean)]),
  );
  return { groups: allGroups, templates };
}

function validateTemplate(body) {
  const name = String(body.name || "").trim();
  const group = String(body.group || "通用").trim();
  const mode = String(body.mode || "both");
  const content = String(body.content || "").trim();
  if (!name) throw httpError(400, "模板名称不能为空。");
  if (!content) throw httpError(400, "模板内容不能为空。");
  if (!["text", "image", "both"].includes(mode)) {
    throw httpError(400, "模板适用模式不正确。");
  }
  return { name, group: group || "通用", mode, content };
}

async function handleHistory(req, res, pathname) {
  let history = await readJson(HISTORY_FILE, []);
  if (!Array.isArray(history)) history = [];

  if (req.method === "GET" && pathname === "/api/history") {
    jsonResponse(res, 200, history);
    return;
  }

  if (req.method === "DELETE" && pathname === "/api/history") {
    history = [];
    await writeJson(HISTORY_FILE, history);
    jsonResponse(res, 200, history);
    return;
  }

  const match = pathname.match(/^\/api\/history\/([^/]+)$/);
  if (match && req.method === "DELETE") {
    const historyId = decodeURIComponent(match[1]);
    history = history.filter((item) => item.id !== historyId);
    await writeJson(HISTORY_FILE, history);
    jsonResponse(res, 200, history);
    return;
  }

  textResponse(res, 405, "Method not allowed");
}

async function handleSearch(req, res, searchParams) {
  const query = String(searchParams.get("q") || "").trim().toLowerCase();
  const type = String(searchParams.get("type") || "all");
  const mode = String(searchParams.get("mode") || "all");
  const templates = normalizeTemplates(await readJson(TEMPLATES_FILE, { groups: [], templates: [] }));
  const history = await readJson(HISTORY_FILE, []);

  const results = [];
  if (type === "all" || type === "templates") {
    for (const template of templates.templates) {
      if (mode !== "all" && template.mode !== mode && template.mode !== "both") continue;
      const haystack = [
        template.name,
        template.group,
        template.mode,
        template.content,
        template.createdAt,
        template.updatedAt,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!query || haystack.includes(query)) {
        results.push({ type: "template", item: template });
      }
    }
  }

  if (type === "all" || type === "history") {
    for (const entry of Array.isArray(history) ? history : []) {
      if (mode !== "all" && entry.mode !== mode) continue;
      const haystack = [
        entry.prompt,
        entry.mode,
        entry.size,
        entry.model,
        entry.createdAt,
        entry.status,
        entry.error,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!query || haystack.includes(query)) {
        results.push({ type: "history", item: entry });
      }
    }
  }

  jsonResponse(res, 200, results.slice(0, 100));
}

async function handleGenerate(req, res) {
  if (req.method !== "POST") {
    textResponse(res, 405, "Method not allowed");
    return;
  }

  const startedAt = Date.now();
  const contentType = req.headers["content-type"] || "";
  if (!contentType.includes("multipart/form-data")) {
    throw httpError(400, "生成请求必须使用 multipart/form-data。");
  }

  const bodyBuffer = await readRequestBody(req, 80 * 1024 * 1024);
  const form = parseMultipart(bodyBuffer, contentType);
  const config = sanitizeConfig(await readJson(CONFIG_FILE, DEFAULT_CONFIG));

  const mode = normalizeMode(getField(form, "mode") || "text");
  const prompt = String(getField(form, "prompt") || "").trim();
  const model = normalizeModel(getField(form, "model") || config.model);
  const size = normalizeSize(getField(form, "size") || "1024x1024");
  const n = normalizeCount(getField(form, "n") || "1");
  const quality = normalizeQuality(getField(form, "quality") || "high");
  const outputFormat = normalizeOutputFormat(getField(form, "outputFormat") || "png");
  const optimizeReferences = normalizeBoolean(getField(form, "optimizeReferences"), true);
  const apiKey = String(getField(form, "apiKey") || config.apiKey || "").trim();
  const baseUrl = cleanBaseUrl(getField(form, "baseUrl") || config.baseUrl);
  const proxyUrl = normalizeProxyUrl(getField(form, "proxyUrl") ?? config.proxyUrl);
  let referenceImages = form.files.filter((file) => file.name === "image");
  let referenceMeta = imageMeta(referenceImages);

  let historyEntry;
  try {
    if (!apiKey) throw httpError(400, "请先填写并保存 API 密钥。");
    if (!prompt) throw httpError(400, mode === "text" ? "请填写文生图提示词。" : "请填写图生图提示词。");
    if (mode === "image" && referenceImages.length === 0) {
      throw httpError(400, "图生图需要至少上传一张参考图。");
    }

    if (mode === "image" && optimizeReferences) {
      referenceImages = optimizeReferenceImages(referenceImages);
      referenceMeta = imageMeta(referenceImages);
    }

    const apiResults = await callGenerationRequests({
      mode,
      baseUrl,
      proxyUrl,
      apiKey,
      model,
      prompt,
      size,
      n,
      quality,
      outputFormat,
      images: referenceImages,
    });

    const generationNotes = collectLocalNotes(apiResults).filter(Boolean).join(" ");
    const images = await saveApiImages(mergeImagePayloads(apiResults), outputFormat);
    const durationMs = Date.now() - startedAt;
    historyEntry = await appendHistory({
      id: id(),
      createdAt: now(),
      mode,
      prompt,
      size,
      n,
      model,
      modelNote: generationNotes,
      baseUrl,
      endpoint: mode === "image" ? `${baseUrl}/images/edits` : `${baseUrl}/images/generations`,
      referenceMeta,
      quality,
      outputFormat,
      status: "success",
      durationMs,
      images,
      error: "",
    });
    jsonResponse(res, 200, {
      ok: true,
      durationMs,
      images,
      history: historyEntry,
      message: `生成完成，共 ${images.length} 张。${generationNotes ? ` ${generationNotes}` : ""}`,
    });
  } catch (error) {
    const friendly = friendlyError(error);
    const durationMs = Date.now() - startedAt;
    historyEntry = await appendHistory({
      id: id(),
      createdAt: now(),
      mode,
      prompt,
      size,
      n,
      model,
      modelNote: "",
      baseUrl,
      endpoint: mode === "image" ? `${baseUrl}/images/edits` : `${baseUrl}/images/generations`,
      referenceMeta,
      quality,
      outputFormat,
      status: "failed",
      durationMs,
      images: [],
      error: friendly.message,
      errorDetails: friendly.details,
    });
    jsonResponse(res, error.status || 502, {
      ok: false,
      message: friendly.message,
      details: friendly.details,
      durationMs,
      history: historyEntry,
    });
  }
}

async function handlePingUpstream(req, res) {
  if (req.method !== "GET") {
    textResponse(res, 405, "Method not allowed");
    return;
  }
  const config = sanitizeConfig(await readJson(CONFIG_FILE, DEFAULT_CONFIG));
  const startedAt = Date.now();
  try {
    const response = await upstreamFetch(`${config.baseUrl}/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${config.apiKey}` },
      proxyUrl: config.proxyUrl,
    });
    const text = await response.text();
    jsonResponse(res, 200, {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      durationMs: Date.now() - startedAt,
      proxyUrl: config.proxyUrl,
      bodyPreview: text.slice(0, 800),
    });
  } catch (error) {
    const friendly = friendlyError(error);
    jsonResponse(res, error.status || 502, {
      ok: false,
      message: friendly.message,
      details: friendly.details,
      durationMs: Date.now() - startedAt,
      proxyUrl: config.proxyUrl,
    });
  }
}

async function handleModels(req, res) {
  if (req.method !== "POST") {
    textResponse(res, 405, "Method not allowed");
    return;
  }
  const body = await readJsonBody(req);
  const baseUrl = cleanBaseUrl(body.baseUrl);
  const apiKey = String(body.apiKey || "").trim();
  const proxyUrl = normalizeProxyUrl(body.proxyUrl);
  if (!apiKey) throw httpError(400, "请先填写 API 密钥。");

  const startedAt = Date.now();
  try {
    const response = await upstreamFetch(`${baseUrl}/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
      proxyUrl,
    });
    const text = await response.text();
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const message = payload?.error?.message || payload?.message || `模型检测失败（HTTP ${response.status}）`;
      throw httpError(response.status || 502, message, text.slice(0, 1200));
    }
    const entries = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
    const models = [...new Set(entries.map((entry) => (typeof entry === "string" ? entry : entry?.id)).filter(Boolean))].sort();
    jsonResponse(res, 200, {
      ok: true,
      models,
      status: response.status,
      durationMs: Date.now() - startedAt,
    });
  } catch (error) {
    const friendly = friendlyError(error);
    jsonResponse(res, error.status || 502, {
      ok: false,
      message: friendly.message,
      details: friendly.details,
      durationMs: Date.now() - startedAt,
    });
  }
}

async function handleOpenOutputDir(req, res) {
  if (req.method !== "POST") {
    textResponse(res, 405, "Method not allowed");
    return;
  }

  await mkdir(OUTPUT_DIR, { recursive: true });
  const markerPath = path.join(OUTPUT_DIR, ".open-folder");
  await writeFile(markerPath, "This file helps Windows Explorer open the generated image folder.\n", "utf8");
  const openResult = await openDirectory(OUTPUT_DIR, markerPath);
  jsonResponse(res, 200, {
    ok: true,
    path: OUTPUT_DIR,
    strategy: openResult.strategy,
    message: "已打开生成图片目录。",
  });
}

async function handleOutputBrowser(req, res) {
  const entries = await listGeneratedImages();
  const cards = entries.length
    ? entries
        .map(
          (entry) => `
            <article>
              <a href="${entry.url}" target="_blank" rel="noopener">
                <img src="${entry.url}" alt="${escapeHtml(entry.name)}" />
              </a>
              <div>
                <strong>${escapeHtml(entry.name)}</strong>
                <span>${formatBytes(entry.size)} · ${escapeHtml(entry.modifiedAt)}</span>
              </div>
            </article>
          `,
        )
        .join("")
    : `<p class="empty">还没有生成图片。</p>`;

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>生成图片目录</title>
  <style>
    body { margin: 0; font-family: "Microsoft YaHei", Arial, sans-serif; color: #20242a; background: #f4f1ea; }
    main { max-width: 1180px; margin: 0 auto; padding: 28px; }
    header { display: flex; align-items: end; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
    h1 { margin: 0; font-size: clamp(28px, 5vw, 52px); letter-spacing: 0; }
    p { color: #667085; margin: 6px 0 0; }
    a.button { color: #0b6f71; border: 1px solid #b9dddd; background: #e8f7f5; padding: 10px 14px; border-radius: 7px; text-decoration: none; font-weight: 800; }
    section { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; }
    article { background: #fff; border: 1px solid #e1dbcf; border-radius: 8px; overflow: hidden; }
    img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; background: #ede8df; }
    article div { padding: 10px 12px 12px; display: grid; gap: 5px; }
    strong { font-size: 13px; overflow-wrap: anywhere; }
    span { color: #667085; font-size: 12px; }
    .empty { background: #fff; border: 1px solid #e1dbcf; border-radius: 8px; padding: 18px; }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <h1>生成图片目录</h1>
        <p>${escapeHtml(OUTPUT_DIR)}</p>
      </div>
      <a class="button" href="/">返回工作台</a>
    </header>
    <section>${cards}</section>
  </main>
</body>
</html>`;

  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(html),
    "Cache-Control": "no-store",
  });
  res.end(html);
}

async function listGeneratedImages() {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const entries = await readdir(OUTPUT_DIR, { withFileTypes: true });
  const images = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)) continue;
    const filePath = path.join(OUTPUT_DIR, entry.name);
    const fileStat = await stat(filePath);
    images.push({
      name: entry.name,
      url: `/outputs/generated/${encodeURIComponent(entry.name)}`,
      size: fileStat.size,
      modifiedMs: fileStat.mtimeMs,
      modifiedAt: fileStat.mtime.toLocaleString("zh-CN", { hour12: false }),
    });
  }
  return images.sort((a, b) => b.modifiedMs - a.modifiedMs);
}

function openDirectory(directory, markerPath = "") {
  if (process.platform === "win32") {
    return openDirectoryOnWindows(directory, markerPath);
  }

  const command = process.platform === "darwin" ? "open" : "xdg-open";
  return spawnDetached(command, [directory], "system-open");
}

async function openDirectoryOnWindows(directory, markerPath = "") {
  const normalized = path.resolve(directory);
  const selectedPath = markerPath ? path.resolve(markerPath) : normalized;
  const attempts = [
    ["explorer.exe", [`/select,${selectedPath}`], "explorer-select"],
    ["cmd.exe", ["/d", "/s", "/c", "start", "", normalized], "cmd-start-folder"],
    [
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", `Start-Process -FilePath explorer.exe -ArgumentList '${escapePowerShellArgument(normalized)}'`],
      "powershell-startprocess",
    ],
  ];

  const errors = [];
  for (const [command, args, strategy] of attempts) {
    try {
      return await spawnDetached(command, args, strategy);
    } catch (error) {
      errors.push(`${strategy}: ${error.message}`);
    }
  }
  throw httpError(500, `无法拉起系统文件夹：${errors.join("；")}`);
}

function spawnDetached(command, args, strategy) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });

    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve({ strategy });
    };

    child.once("error", finish);
    child.once("spawn", () => {
      child.unref();
      setTimeout(() => finish(), 300);
    });
  });
}

function escapePowerShellArgument(value) {
  return String(value).replaceAll("'", "''");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function normalizeMode(mode) {
  return mode === "image" ? "image" : "text";
}

function normalizeSize(size) {
  const value = String(size || "1024x1024").trim();
  if (value === "auto") return "auto";
  if (/^\d{2,5}x\d{2,5}$/.test(value)) return value;
  throw httpError(400, "尺寸格式不正确，请使用 auto 或 WIDTHxHEIGHT。");
}

function normalizeCount(value) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < 1 || n > 8) {
    throw httpError(400, "单次出图数量需要在 1 到 8 之间。");
  }
  return n;
}

function normalizeQuality(value) {
  const quality = String(value || "auto").toLowerCase();
  if (["auto", "low", "medium", "high", "ultra"].includes(quality)) return quality;
  return "auto";
}

function normalizeOutputFormat(value) {
  const format = String(value || "png").toLowerCase();
  if (!["png", "jpeg", "webp"].includes(format)) return "png";
  return format;
}

function normalizeBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function collectLocalNotes(apiResults) {
  const notes = [];
  for (const result of apiResults) {
    if (Array.isArray(result?._localNotes)) notes.push(...result._localNotes);
  }
  return Array.from(new Set(notes));
}

function imagePayloadCount(payload) {
  let count = 0;
  if (Array.isArray(payload?.data)) {
    count += payload.data.filter((item) => item?.b64_json || item?.url).length;
  }
  if (Array.isArray(payload?.output)) {
    count += payload.output.filter((item) => item?.type === "image_generation_call" && item?.result).length;
  }
  return count;
}

async function callGenerationRequests({
  mode,
  baseUrl,
  proxyUrl,
  apiKey,
  model,
  prompt,
  size,
  n,
  quality,
  outputFormat,
  images,
}) {
  if (mode === "text") {
    return await callUntilImageCount({
      targetCount: n,
      requestImageCount: ({ count }) =>
        callTextToImage({ baseUrl, proxyUrl, apiKey, model, prompt, size, n: count, quality, outputFormat }),
    });
  }
  return await callUntilImageCount({
    targetCount: n,
    requestImageCount: ({ count }) =>
      callImageToImage({ baseUrl, proxyUrl, apiKey, model, prompt, size, n: count, images }),
  });
}

async function callUntilImageCount({ targetCount, requestImageCount }) {
  const payloads = [];
  let remaining = targetCount;
  while (remaining > 0) {
    const payload = await requestImageCount({ count: remaining });
    payloads.push(payload);
    const received = imagePayloadCount(payload);
    if (received <= 0) break;
    remaining -= received;
  }
  if (payloads.length > 1) {
    payloads[payloads.length - 1]._localNotes = [
      ...(payloads[payloads.length - 1]._localNotes || []),
      `上游未一次返回全部图片，已自动补发请求补足 ${targetCount} 张。`,
    ];
  }
  return payloads;
}

async function callTextToImage({ baseUrl, proxyUrl, apiKey, model, prompt, size, n, quality, outputFormat }) {
  const request = buildImageRequest({ mode: "text", model, prompt, size, n, quality, outputFormat });
  return callJsonApi(`${baseUrl}/images/generations`, apiKey, request, proxyUrl);
}

async function callImageToImage({ baseUrl, proxyUrl, apiKey, model, prompt, size, n, images }) {
  const attempts = buildImageEditAttempts({ model, prompt, size, n });
  const errors = [];
  for (const attempt of attempts) {
    try {
      const response = await postImageEdit({
        baseUrl,
        proxyUrl,
        apiKey,
        request: attempt.request,
        images,
      });
      const payload = await parseApiResponse(response);
      if (attempt.note) {
        payload._localNotes = [...(payload._localNotes || []), attempt.note];
      }
      return payload;
    } catch (error) {
      errors.push({
        label: attempt.label,
        endpoint: `${baseUrl}/images/edits`,
        request: redactRequest(attempt.request),
        referenceMeta: imageMeta(images),
        message: error.message,
        details: error.details,
      });
      if (!shouldRetryImageRequest(error)) throw error;
    }
  }

  const last = errors.at(-1);
  throw httpError(502, last?.message || "图生图请求失败。", { attempts: errors });
}

function buildImageRequest({ mode, model, prompt, size, n, quality, outputFormat }) {
  const request = {
    model,
    prompt,
    size,
    n,
    quality,
    output_format: outputFormat,
  };

  if (mode === "image" && isLargeEditSize(size)) {
    request.size = "auto";
    request.prompt = `${prompt}\n\n请保持参考图主体与构图，按目标比例生成；当前图生图接口不稳定支持 2K/4K，已使用 auto 尺寸兼容请求。`;
  }

  return request;
}

function buildImageEditAttempts({ model, prompt, size, n }) {
  const primary = buildImageEditRequest({ model, prompt, size, n });
  const attempts = [
    {
      label: "edits-compatible",
      request: primary,
      note: "",
    },
  ];

  return uniqueAttempts(attempts);
}

function buildImageEditRequest({ model, prompt, size, n }) {
  const request = {
    model,
    prompt,
    size,
    n,
  };

  if (isLargeEditSize(size)) {
    request.size = "auto";
    request.prompt = `${prompt}\n\n请保持参考图主体与构图，按目标比例生成；当前图生图接口不稳定支持 2K/4K，已使用 auto 尺寸兼容请求。`;
  }

  return request;
}

async function postImageEdit({ baseUrl, proxyUrl, apiKey, request, images }) {
  const form = new FormData();
  for (const [key, value] of Object.entries(request)) {
    form.set(key, String(value));
  }
  for (const image of images) {
    const blob = new Blob([image.data], { type: image.contentType || "application/octet-stream" });
    form.append("image", blob, image.filename || "reference.png");
  }

  return upstreamFetch(`${baseUrl}/images/edits`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    proxyUrl,
  });
}

function uniqueAttempts(attempts) {
  const unique = [];
  const seen = new Set();
  for (const attempt of attempts) {
    const key = JSON.stringify(attempt.request);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(attempt);
  }
  return unique;
}

function redactRequest(request) {
  const cloned = { ...request };
  if (typeof cloned.prompt === "string" && cloned.prompt.length > 420) {
    cloned.prompt = `${cloned.prompt.slice(0, 420)}...`;
  }
  return cloned;
}

function imageMeta(images) {
  return images.map((image) => ({
    filename: image.filename || "reference.png",
    contentType: image.contentType || "application/octet-stream",
    sizeBytes: image.data?.length || 0,
    originalSizeBytes: image.originalSizeBytes || image.data?.length || 0,
    optimized: Boolean(image.optimized),
    optimization: image.optimization || "",
  }));
}

function optimizeReferenceImages(images) {
  return images.map((image) => optimizeReferenceImage(image));
}

function optimizeReferenceImage(image) {
  const data = Buffer.from(image.data || []);
  const png = optimizePng(data);
  if (!png || png.length >= data.length) return image;

  return {
    ...image,
    data: png,
    filename: withExtension(image.filename || "reference.png", "png"),
    contentType: "image/png",
    originalSizeBytes: data.length,
    optimized: true,
    optimization: `PNG 无损优化：${formatBytes(data.length)} -> ${formatBytes(png.length)}`,
  };
}

function optimizePng(buffer) {
  try {
    const png = parsePng(buffer);
    if (!png) return null;
    const idat = Buffer.concat(png.chunks.filter((chunk) => chunk.type === "IDAT").map((chunk) => chunk.data));
    if (!idat.length) return null;
    const inflated = inflateSync(idat);
    const compressed = deflateSync(inflated, { level: 9 });
    const chunks = [];
    for (const chunk of png.chunks) {
      if (chunk.type === "IDAT") {
        if (!chunks.some((item) => item.type === "IDAT")) {
          chunks.push({ type: "IDAT", data: compressed });
        }
      } else {
        chunks.push(chunk);
      }
    }
    return buildPng(chunks);
  } catch {
    return null;
  }
}

function parsePng(buffer) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!buffer.subarray(0, 8).equals(signature)) return null;
  const chunks = [];
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) return null;
    chunks.push({ type, data: buffer.subarray(dataStart, dataEnd) });
    offset = dataEnd + 4;
    if (type === "IEND") break;
  }
  return { chunks };
}

function buildPng(chunks) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [signature];
  for (const chunk of chunks) {
    const type = Buffer.from(chunk.type, "ascii");
    const length = Buffer.alloc(4);
    length.writeUInt32BE(chunk.data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([type, chunk.data])), 0);
    parts.push(length, type, chunk.data, crc);
  }
  return Buffer.concat(parts);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let index = 0; index < 8; index += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function withExtension(filename, extension) {
  const base = String(filename || "reference").replace(/\.[^.\\/]+$/, "");
  return `${base}.${extension}`;
}

function shouldRetryImageRequest(error) {
  const raw = `${error?.message || ""} ${summarizeDetails(error?.details || "")}`;
  if (/401|unauthorized|api key|invalid.*key/i.test(raw)) return false;
  if (/403|permission|not enabled|No available compatible accounts/i.test(raw)) return false;
  return /400|409|422|429|500|502|503|504|ECONNRESET|fetch failed|TLS|bad record mac|SSL alert|Upstream request failed|Upstream authentication failed|parse request body|multipart|size|dimension/i.test(raw);
}

function mergeImagePayloads(payloads) {
  const merged = { data: [], output: [] };
  for (const payload of payloads) {
    if (Array.isArray(payload?.data)) merged.data.push(...payload.data);
    if (Array.isArray(payload?.output)) merged.output.push(...payload.output);
  }
  return merged;
}

function isLargeEditSize(size) {
  const match = String(size || "").match(/^(\d+)x(\d+)$/);
  if (!match) return false;
  return Math.max(Number(match[1]), Number(match[2])) > 1536;
}

async function callJsonApi(url, apiKey, body, proxyUrl) {
  const response = await upstreamFetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    proxyUrl,
  });
  return parseApiResponse(response);
}

async function upstreamFetch(url, options = {}) {
  if (!options.proxyUrl) {
    return fetch(url, options);
  }

  const headers = { ...(options.headers || {}) };
  const preparedBody = await prepareRequestBody(options.body);
  const body = preparedBody.body;
  if (preparedBody.contentType && !hasHeader(headers, "content-type")) {
    headers["Content-Type"] = preparedBody.contentType;
  }
  if (body && !Object.keys(headers).some((key) => key.toLowerCase() === "content-length")) {
    headers["Content-Length"] = String(body.length);
  }

  const request = await requestThroughHttpProxy({
    url,
    proxyUrl: options.proxyUrl,
    method: options.method || "GET",
    headers,
    body,
  });
  return responseLike(request);
}

async function prepareRequestBody(body) {
  if (body === undefined || body === null) return { body: null, contentType: "" };
  if (Buffer.isBuffer(body)) return { body, contentType: "" };
  if (typeof body === "string") return { body: Buffer.from(body), contentType: "" };
  if (body instanceof FormData) {
    const response = new Response(body);
    return {
      body: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get("content-type") || "",
    };
  }
  if (body instanceof Blob) {
    return { body: Buffer.from(await body.arrayBuffer()), contentType: body.type || "" };
  }
  if (body instanceof ArrayBuffer) {
    return { body: Buffer.from(body), contentType: "" };
  }
  throw httpError(500, "暂不支持该请求体类型。");
}

function hasHeader(headers, name) {
  return Object.keys(headers).some((key) => key.toLowerCase() === name.toLowerCase());
}

function responseLike({ status, statusText, headers, body }) {
  const headerMap = new Map(headers.map(([key, value]) => [key.toLowerCase(), value]));
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    headers: {
      get(name) {
        return headerMap.get(String(name).toLowerCase()) || null;
      },
    },
    async text() {
      return body.toString("utf8");
    },
    async arrayBuffer() {
      return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
    },
  };
}

function requestThroughHttpProxy({ url, proxyUrl, method, headers, body }) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const proxy = new URL(proxyUrl);
    if (target.protocol !== "https:") {
      reject(httpError(500, "代理模式目前只支持 HTTPS 上游地址。"));
      return;
    }
    const proxyTransport = proxy.protocol === "https:" ? https : http;

    const settle = onceSettled(resolve, reject);
    const proxyRequest = proxyTransport.request({
      host: proxy.hostname,
      port: Number(proxy.port || (proxy.protocol === "https:" ? 443 : 80)),
      method: "CONNECT",
      path: `${target.hostname}:${target.port || 443}`,
      headers: {
        Host: `${target.hostname}:${target.port || 443}`,
        ...(proxy.username || proxy.password
          ? { "Proxy-Authorization": `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64")}` }
          : {}),
      },
    });

    proxyRequest.once("connect", (res, socket, head) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        settle.reject(httpError(res.statusCode || 502, `代理连接失败：HTTP ${res.statusCode}`));
        return;
      }
      if (head?.length) socket.unshift(head);

      const secureSocket = tls.connect({ socket, servername: target.hostname });
      const chunks = [];
      let responseHeader = null;
      let responseBodyLength = 0;

      const settleBufferedResponse = () => {
        try {
          settle.resolve(parseBufferedHttpResponse(Buffer.concat(chunks)));
        } catch (error) {
          settle.reject(error);
        }
      };

      const finishIfComplete = () => {
        if (!responseHeader) return;
        const contentLength = headerValue(responseHeader.headers, "content-length");
        if (contentLength === "") return;
        const expected = Number.parseInt(contentLength, 10);
        if (!Number.isFinite(expected) || responseBodyLength < expected) return;
        settleBufferedResponse();
        secureSocket.end();
      };

      secureSocket.once("secureConnect", () => {
        const requestHeaders = {
          Host: target.host,
          Connection: "close",
          ...headers,
        };
        const rawRequest = [
          `${method} ${target.pathname || "/"}${target.search || ""} HTTP/1.1`,
          ...Object.entries(requestHeaders).map(([key, value]) => `${key}: ${value}`),
          "",
          "",
        ].join("\r\n");
        secureSocket.write(rawRequest);
        if (body) secureSocket.write(body);
      });

      secureSocket.on("data", (chunk) => {
        chunks.push(chunk);
        const buffer = Buffer.concat(chunks);
        if (!responseHeader) responseHeader = parseHttpHeader(buffer);
        if (responseHeader) {
          responseBodyLength = Math.max(0, buffer.length - responseHeader.bodyOffset);
          finishIfComplete();
        }
      });
      secureSocket.once("error", settle.reject);
      secureSocket.once("end", settleBufferedResponse);
      secureSocket.once("close", () => {
        if (chunks.length) settleBufferedResponse();
      });
      secureSocket.setTimeout(10 * 60 * 1000, () => {
        secureSocket.destroy(httpError(504, "代理请求超时，图生图可能在上游排队过久。"));
      });
    });

    proxyRequest.once("error", settle.reject);
    proxyRequest.setTimeout(30 * 1000, () => {
      proxyRequest.destroy(httpError(504, "连接本地代理超时，请检查代理/TUN 是否正常。"));
    });
    proxyRequest.end();
  });
}

function parseHttpHeader(buffer) {
  const headerEnd = buffer.indexOf("\r\n\r\n");
  if (headerEnd === -1) return null;
  const headerText = buffer.subarray(0, headerEnd).toString("latin1");
  const [statusLine, ...headerLines] = headerText.split("\r\n");
  const match = statusLine.match(/^HTTP\/\d(?:\.\d)?\s+(\d+)\s*(.*)$/i);
  if (!match) throw httpError(502, "代理响应状态行不正确。");
  const headers = [];
  for (const line of headerLines) {
    const index = line.indexOf(":");
    if (index === -1) continue;
    headers.push([line.slice(0, index).trim(), line.slice(index + 1).trim()]);
  }
  return {
    status: Number(match[1]),
    statusText: match[2] || "",
    headers,
    bodyOffset: headerEnd + 4,
  };
}

function parseBufferedHttpResponse(buffer) {
  const parsed = parseHttpHeader(buffer);
  if (!parsed) throw httpError(502, "代理响应格式不完整。");
  const body = buffer.subarray(parsed.bodyOffset);
  return {
    status: parsed.status,
    statusText: parsed.statusText,
    headers: parsed.headers,
    body: decodeChunkedBody(body, parsed.headers),
  };
}

function headerValue(headers, name) {
  return headers.find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1] || "";
}

function decodeChunkedBody(body, headers) {
  const transferEncoding = headerValue(headers, "transfer-encoding").toLowerCase();
  if (!transferEncoding.includes("chunked")) return body;
  const chunks = [];
  let offset = 0;
  while (offset < body.length) {
    const lineEnd = body.indexOf("\r\n", offset);
    if (lineEnd === -1) break;
    const sizeText = body.subarray(offset, lineEnd).toString("ascii").split(";")[0].trim();
    const size = Number.parseInt(sizeText, 16);
    if (!Number.isFinite(size) || size < 0) break;
    offset = lineEnd + 2;
    if (size === 0) break;
    chunks.push(body.subarray(offset, offset + size));
    offset += size + 2;
  }
  return Buffer.concat(chunks);
}

function onceSettled(resolve, reject) {
  let settled = false;
  return {
    resolve(value) {
      if (settled) return;
      settled = true;
      resolve(value);
    },
    reject(error) {
      if (settled) return;
      settled = true;
      reject(error);
    },
  };
}

async function parseApiResponse(response) {
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text.slice(0, 2000) };
  }

  if (!response.ok) {
    const upstreamMessage = extractUpstreamMessage(payload) || response.statusText || "接口请求失败。";
    const message = `HTTP ${response.status}: ${upstreamMessage}`;
    const error = httpError(response.status, message, {
      status: response.status,
      statusText: response.statusText,
      payload,
      raw: text.slice(0, 2000),
    });
    throw error;
  }
  return payload;
}

function extractUpstreamMessage(payload) {
  if (!payload) return "";
  if (typeof payload === "string") return payload;
  if (typeof payload.error === "string") return payload.error;
  if (typeof payload.message === "string") return payload.message;
  if (typeof payload.detail === "string") return payload.detail;
  if (typeof payload.raw === "string") return payload.raw;
  if (typeof payload.error?.message === "string") return payload.error.message;
  if (typeof payload.error?.error === "string") return payload.error.error;
  if (typeof payload.error?.code === "string") return payload.error.code;
  if (Array.isArray(payload.errors) && payload.errors.length) {
    return payload.errors
      .map((item) => (typeof item === "string" ? item : item?.message || item?.detail || JSON.stringify(item)))
      .join("; ");
  }
  try {
    return JSON.stringify(payload).slice(0, 800);
  } catch {
    return "";
  }
}

async function saveApiImages(payload, preferredFormat) {
  const sources = [];
  if (Array.isArray(payload?.data)) {
    for (const item of payload.data) {
      if (item?.b64_json) sources.push({ type: "base64", value: item.b64_json });
      if (item?.url) sources.push({ type: "url", value: item.url });
    }
  }

  if (Array.isArray(payload?.output)) {
    for (const item of payload.output) {
      if (item?.type === "image_generation_call" && item?.result) {
        sources.push({ type: "base64", value: item.result });
      }
    }
  }

  if (!sources.length) {
    throw httpError(502, "接口响应中没有找到图片数据。", payload);
  }

  const images = [];
  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index];
    let buffer;
    let format = preferredFormat;
    if (source.type === "base64") {
      const normalized = normalizeBase64Image(source.value);
      buffer = Buffer.from(normalized.base64, "base64");
      format = normalized.format || format;
      format = detectImageFormat(buffer) || preferredFormat;
    } else {
      const response = await fetch(source.value);
      if (!response.ok) {
        throw httpError(response.status, `下载图片 URL 失败：HTTP ${response.status}`);
      }
      buffer = Buffer.from(await response.arrayBuffer());
      format =
        detectImageFormat(buffer) ||
        extensionFromContentType(response.headers.get("content-type")) ||
        preferredFormat;
    }
    const filename = `${compactTimestamp()}-${index + 1}.${format}`;
    const filePath = path.join(OUTPUT_DIR, filename);
    await writeFile(filePath, buffer);
    images.push({
      filename,
      url: `/outputs/generated/${filename}`,
      path: filePath,
      sizeBytes: buffer.length,
    });
  }
  return images;
}

function normalizeBase64Image(value) {
  const raw = String(value || "");
  const dataUrlMatch = raw.match(/^data:image\/([a-z0-9.+-]+);base64,(.+)$/i);
  if (!dataUrlMatch) return { base64: raw, format: "" };
  return {
    base64: dataUrlMatch[2],
    format: dataUrlMatch[1] === "jpeg" ? "jpg" : dataUrlMatch[1],
  };
}

function detectImageFormat(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "png";
  }
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "jpg";
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return "webp";
  }
  return null;
}

function extensionFromContentType(contentType) {
  if (!contentType) return null;
  if (contentType.includes("png")) return "png";
  if (contentType.includes("jpeg") || contentType.includes("jpg")) return "jpg";
  if (contentType.includes("webp")) return "webp";
  return null;
}

function compactTimestamp() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
}

async function appendHistory(entry) {
  const history = await readJson(HISTORY_FILE, []);
  const next = [entry, ...(Array.isArray(history) ? history : [])].slice(0, 500);
  await writeJson(HISTORY_FILE, next);
  return entry;
}

function friendlyError(error) {
  const raw = String(error?.message || "生成失败。");
  const details = summarizeDetails(error?.details || networkFailureDetails(error) || raw);
  let message = raw;
  if (/api key|unauthorized|invalid.*key|401/i.test(raw)) {
    message = "API 密钥无效或没有权限，请检查密钥。";
  } else if (/Upstream authentication failed/i.test(raw)) {
    message =
      `中转站返回认证失败，但这次请求已经到达上游；如果同样参数小图可用，通常是参考图体积、格式或中转站账号池限制导致。` +
      `已支持 PNG 参考图无损优化；请保持“参考图无损优化”开启，或换成体积更小的 PNG/JPEG 后重试。原始错误：${raw}`;
  } else if (/ECONNREFUSED.*127\.0\.0\.1:7890|127\.0\.0\.1:7890.*ECONNREFUSED/i.test(raw)) {
    message = "本地代理 127.0.0.1:7890 没有响应。请先确认代理/TUN 已启动，或清空代理地址后再试。";
  } else if (/bad record mac|SSL alert number 20/i.test(raw)) {
    message =
      "代理 TLS 隧道在上传时断开或损坏。请重试，或把尺寸改小；如果反复出现，建议重启代理/TUN 或清空代理地址走直连。";
  } else if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|CERT|TLS/i.test(raw)) {
    message =
      "本地服务连接不上 API 地址。请检查中转站域名、代理/TUN、DNS 或 HTTPS 连接；这类错误发生在请求到达生图接口之前。";
  } else if (/No available compatible accounts|compatible accounts|not enabled|permission|403/i.test(raw)) {
    message =
      `中转站当前没有可用账号支持 gpt-image-2.5-sunburst 的这个接口/尺寸/参数组合。` +
      `请稍后重试，或把尺寸改成 1024x1024、质量改成 high 后再试。原始错误：${raw}`;
  } else if (/upstream request failed/i.test(raw)) {
    message = `上游接口返回失败，但没有给出具体原因。建议先尝试 auto 或 1024x1024，并确认参考图格式/大小可被接口接受。原始错误：${raw}`;
  } else if (/parse request body|multipart|boundary/i.test(raw)) {
    message = `上游无法解析请求体，通常是图生图上传表单格式问题。请刷新页面后重试；如果仍失败，请减少参考图数量或换 PNG/JPEG。原始错误：${raw}`;
  } else if (/size|dimension|width|height/i.test(raw)) {
    message = `当前接口可能不支持这个尺寸。请尝试 auto、1024x1024、1536x1024 或 1024x1536。原始错误：${raw}`;
  } else if (/model|not found|404/i.test(raw)) {
    message = "模型不存在或当前接口不支持该模型，请检查模型名。";
  } else if (/timeout|aborted|ETIMEDOUT/i.test(raw)) {
    message = "接口响应超时，图片生成可能排队较久，请稍后重试。";
  }
  return { message, details };
}

function networkFailureDetails(error) {
  const cause = error?.cause;
  if (!cause) return "";
  try {
    return JSON.stringify(
      {
        message: error.message,
        causeMessage: cause.message,
        code: cause.code,
        errno: cause.errno,
        syscall: cause.syscall,
        hostname: cause.hostname,
        address: cause.address,
        port: cause.port,
      },
      null,
      2,
    );
  } catch {
    return String(cause);
  }
}

function summarizeDetails(details) {
  if (!details) return "";
  if (typeof details === "string") return details;
  try {
    return JSON.stringify(details, null, 2).slice(0, 900);
  } catch {
    return String(details);
  }
}

function parseMultipart(buffer, contentType) {
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!boundaryMatch) throw httpError(400, "缺少 multipart boundary。");
  const boundary = `--${boundaryMatch[1] || boundaryMatch[2]}`;
  const body = buffer.toString("latin1");
  const segments = body.split(boundary).slice(1, -1);
  const fields = new Map();
  const files = [];

  for (const segment of segments) {
    let part = segment;
    if (part.startsWith("\r\n")) part = part.slice(2);
    if (part.endsWith("\r\n")) part = part.slice(0, -2);
    const headerEnd = part.indexOf("\r\n\r\n");
    if (headerEnd === -1) continue;
    const rawHeaders = part.slice(0, headerEnd);
    const contentStartBytes = Buffer.byteLength(body.slice(0, body.indexOf(part) + headerEnd + 4), "latin1");
    const partContentLatin = part.slice(headerEnd + 4);
    const contentBuffer = Buffer.from(partContentLatin, "latin1");
    const headers = parsePartHeaders(rawHeaders);
    const disposition = headers["content-disposition"] || "";
    const nameMatch = disposition.match(/name="([^"]+)"/);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    const filenameMatch = disposition.match(/filename="([^"]*)"/);
    if (filenameMatch) {
      files.push({
        name,
        filename: path.basename(filenameMatch[1]) || "upload",
        contentType: headers["content-type"] || "application/octet-stream",
        data: contentBuffer,
        size: contentBuffer.length,
        offset: contentStartBytes,
      });
    } else {
      fields.set(name, contentBuffer.toString("utf8"));
    }
  }

  return { fields, files };
}

function parsePartHeaders(rawHeaders) {
  const headers = {};
  for (const line of rawHeaders.split("\r\n")) {
    const index = line.indexOf(":");
    if (index === -1) continue;
    headers[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim();
  }
  return headers;
}

function getField(form, name) {
  return form.fields.get(name);
}

async function route(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  const pathname = url.pathname;

  try {
    if (pathname === "/api/config") return await handleConfig(req, res);
    if (pathname === "/api/config/secret") return await handleConfigSecret(req, res);
    if (pathname.startsWith("/api/templates")) return await handleTemplates(req, res, pathname);
    if (pathname.startsWith("/api/history")) return await handleHistory(req, res, pathname);
    if (pathname === "/api/search") return await handleSearch(req, res, url.searchParams);
    if (pathname === "/api/models") return await handleModels(req, res);
    if (pathname === "/api/ping-upstream") return await handlePingUpstream(req, res);
    if (pathname === "/api/open-output-dir") return await handleOpenOutputDir(req, res);
    if (pathname === "/outputs") return await handleOutputBrowser(req, res);
    if (pathname === "/api/generate") return await handleGenerate(req, res);
    return await serveStatic(req, res, pathname);
  } catch (error) {
    jsonResponse(res, error.status || 500, {
      ok: false,
      message: error.message || "服务器错误。",
      details: error.details,
    });
  }
}

await ensureStorage();

const port = Number.parseInt(process.env.PORT || "8787", 10);
const server = http.createServer(route);

server.listen(port, "127.0.0.1", () => {
  console.log(`GPT-Image2 local studio is running at http://127.0.0.1:${port}`);
});

// A missing Astryx build silently falls back to the old public/ page, which
// looks like "my change did nothing"; say so at startup instead.
if (!(await hasWebApp())) {
  console.log(
    "No Astryx build at mobile/web-react/dist - serving the legacy public/ page. " +
      "Run `npm run build:web` in mobile/web-react to use the new UI.",
  );
}
