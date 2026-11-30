// Port of mobile/web/mobile.js — config, bridge, generation and image helpers.
// Kept framework-free so the Android WebView bridge contract stays unchanged.

export const STORAGE_KEYS = {
  config: "gpt-image2-mobile-config",
  history: "gpt-image2-mobile-history",
};

export const DEFAULT_CONFIG = {
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "gpt-image-2.5-sunburst",
};

export function uid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `id_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function loadConfig() {
  const config = readJson(STORAGE_KEYS.config, DEFAULT_CONFIG);
  return {
    baseUrl: config.baseUrl || DEFAULT_CONFIG.baseUrl,
    apiKey: config.apiKey || "",
    model: config.model || DEFAULT_CONFIG.model,
  };
}

export function persistConfig(config) {
  localStorage.setItem(STORAGE_KEYS.config, JSON.stringify(config));
}

export function cleanBaseUrl(value) {
  return String(value || DEFAULT_CONFIG.baseUrl).trim().replace(/\/+$/, "");
}

export function normalizeConfig(config) {
  return {
    baseUrl: cleanBaseUrl(config.baseUrl),
    apiKey: String(config.apiKey || "").trim(),
    model: String(config.model || DEFAULT_CONFIG.model),
  };
}

export function loadHistory() {
  return readJson(STORAGE_KEYS.history, []);
}

export function saveHistory(history) {
  const persisted = history.slice(0, 80).map((entry) => ({
    ...entry,
    images: (entry.images || []).filter((image) => image.url && !image.url.startsWith("data:")),
  }));
  try {
    localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(persisted));
  } catch {
    // Quota exceeded: keep the in-memory history usable.
  }
}

// ---------- Android bridge ----------

function callBridge(method, payload) {
  return new Promise((resolve, reject) => {
    const callbackId = `${method}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    window.__imageBridgeCallbacks ??= {};
    window.__imageBridgeCallbacks[callbackId] = (raw) => {
      delete window.__imageBridgeCallbacks[callbackId];
      try {
        const result = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!result.ok) {
          reject(new Error(result.message || "生成失败"));
          return;
        }
        resolve(result);
      } catch (error) {
        reject(error);
      }
    };
    try {
      window.AndroidImageBridge[method](callbackId, JSON.stringify(payload));
    } catch (error) {
      delete window.__imageBridgeCallbacks[callbackId];
      reject(error);
    }
  });
}

// ---------- Models ----------

export async function detectModels(config) {
  if (window.AndroidImageBridge?.listModels) {
    const result = await callBridge("listModels", config);
    return result.models || [];
  }
  const response = await fetch(`${config.baseUrl}/models`, {
    headers: { Authorization: `Bearer ${config.apiKey}` },
  });
  const payload = await parseResponse(response);
  const entries = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
  return [...new Set(entries.map((entry) => (typeof entry === "string" ? entry : entry?.id)).filter(Boolean))].sort();
}

// ---------- Generation ----------

// Many relays ignore `n` on gpt-image models and return a single image, so the
// requested count is fanned out locally: one single-image request per slot, run
// concurrently. onProgress reports settled slots so the UI can count down.
export async function runGeneration(request, references, onProgress) {
  const count = Math.max(1, Math.min(4, Number(request.n) || 1));
  const single = { ...request, n: 1 };

  // The Android bridge re-encodes reference images once; reuse that payload.
  let bridgePayload = null;
  if (window.AndroidImageBridge?.generate) {
    const images = [];
    for (const reference of references) {
      images.push({
        name: reference.file.name || "reference.jpg",
        type: reference.file.type || "application/octet-stream",
        data: await fileToBase64(reference.file),
      });
    }
    bridgePayload = { ...single, images };
  }

  const images = [];
  const errors = [];
  let settled = 0;
  const report = () => {
    settled += 1;
    onProgress?.({ settled, total: count, images: images.length });
  };

  const one = async () => {
    try {
      const result = bridgePayload
        ? await callBridge("generate", bridgePayload).then((r) => ({ images: r.images || [] }))
        : single.mode === "text"
          ? await generateTextToImage(single)
          : await generateImageToImage(single, references);
      const produced = normalizeGeneratedImages(result.images || [], single.outputFormat);
      if (produced.length) images.push(...produced);
      else errors.push(new Error("接口响应中没有图片数据"));
      return produced;
    } catch (error) {
      errors.push(error);
      return [];
    } finally {
      report();
    }
  };

  await Promise.all(Array.from({ length: count }, one));

  if (!images.length) {
    throw errors[0] || new Error("接口响应中没有图片数据");
  }
  return { images, failed: errors.length, requested: count };
}

async function generateTextToImage(request) {
  const response = await fetch(`${request.baseUrl}/images/generations`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${request.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: request.model,
      prompt: request.prompt,
      size: request.size,
      n: 1,
      quality: request.quality,
      output_format: request.outputFormat,
    }),
  });
  const payload = await parseResponse(response);
  return { images: extractImages(payload, request.outputFormat) };
}

async function generateImageToImage(request, references) {
  const form = new FormData();
  form.set("model", request.model);
  form.set("prompt", imageEditPrompt(request.prompt, request.size));
  form.set("size", isLargeEditSize(request.size) ? "auto" : request.size);
  form.set("n", "1");
  for (const reference of references) {
    form.append("image", reference.file, reference.file.name || "reference.jpg");
  }
  const response = await fetch(`${request.baseUrl}/images/edits`, {
    method: "POST",
    headers: { Authorization: `Bearer ${request.apiKey}` },
    body: form,
  });
  const payload = await parseResponse(response);
  return { images: extractImages(payload, request.outputFormat) };
}

async function parseResponse(response) {
  const text = await response.text();
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text.slice(0, 900) };
  }
  if (!response.ok) {
    throw new Error(extractUpstreamMessage(payload) || `HTTP ${response.status}`);
  }
  return payload;
}

function extractImages(payload, preferredFormat) {
  const images = [];
  if (Array.isArray(payload?.data)) {
    for (const item of payload.data) {
      if (item?.b64_json) images.push(fromBase64Image(item.b64_json, preferredFormat));
      if (item?.url) images.push({ url: item.url, filename: filename(preferredFormat), sizeBytes: 0 });
    }
  }
  if (Array.isArray(payload?.output)) {
    for (const item of payload.output) {
      if (item?.type === "image_generation_call" && item?.result) {
        images.push(fromBase64Image(item.result, preferredFormat));
      }
    }
  }
  return images;
}

function fromBase64Image(value, preferredFormat) {
  const raw = String(value || "");
  const match = raw.match(/^data:image\/([a-z0-9.+-]+);base64,(.+)$/i);
  const format = match?.[1] === "jpeg" ? "jpg" : match?.[1] || preferredFormat || "png";
  const data = match ? match[2] : raw;
  return {
    url: `data:image/${format === "jpg" ? "jpeg" : format};base64,${data}`,
    filename: filename(format),
    sizeBytes: Math.round((data.length * 3) / 4),
  };
}

export function normalizeGeneratedImages(images, preferredFormat) {
  return images
    .map((image) => {
      if (image.url) {
        return {
          url: image.url,
          filename: image.filename || filename(preferredFormat),
          sizeBytes: image.sizeBytes || 0,
        };
      }
      if (image.data) return fromBase64Image(image.data, preferredFormat);
      return null;
    })
    .filter(Boolean);
}

export function filename(format) {
  const ext = format === "jpeg" ? "jpg" : format || "png";
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
  return `gpt-image2-${stamp}.${ext}`;
}

function imageEditPrompt(prompt, size) {
  if (!isLargeEditSize(size)) return prompt;
  return `${prompt}\n\n请保持参考图主体与构图，按目标比例生成；当前图生图接口不稳定支持 2K/4K，已使用 auto 尺寸兼容请求。`;
}

function isLargeEditSize(size) {
  const match = String(size || "").match(/^(\d+)x(\d+)$/);
  if (!match) return false;
  return Number(match[1]) > 1536 || Number(match[2]) > 1536;
}

function extractUpstreamMessage(payload) {
  if (!payload) return "";
  if (typeof payload.error === "string") return payload.error;
  if (typeof payload.message === "string") return payload.message;
  if (typeof payload.detail === "string") return payload.detail;
  if (typeof payload.raw === "string") return payload.raw;
  if (typeof payload.error?.message === "string") return payload.error.message;
  if (typeof payload.error?.code === "string") return payload.error.code;
  try {
    return JSON.stringify(payload).slice(0, 700);
  } catch {
    return "";
  }
}

export function friendlyError(error) {
  const raw = String(error?.message || "生成失败");
  if (/api key|unauthorized|invalid.*key|401/i.test(raw)) return "API 密钥无效或没有权限";
  if (/Failed to fetch|NetworkError|timeout|ENOTFOUND|ECONN|TLS|CERT/i.test(raw)) {
    return "网络请求失败，请检查 API 地址、手机网络或接口是否允许访问";
  }
  if (/No available compatible accounts|permission|403/i.test(raw)) {
    return `上游账号或权限不支持当前参数：${raw}`;
  }
  if (/size|dimension|width|height/i.test(raw)) {
    return `当前接口可能不支持这个尺寸，请尝试 auto 或 1024x1024：${raw}`;
  }
  return raw;
}

// ---------- Reference images ----------

export async function compressImage(file) {
  if (!window.createImageBitmap) return file;
  if (!file.type.startsWith("image/") || file.type === "image/gif" || file.size < 1800 * 1024) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
  if (!blob || blob.size >= file.size) return file;
  return new File([blob], replaceExtension(file.name || "reference.jpg", "jpg"), { type: "image/jpeg" });
}

function replaceExtension(name, ext) {
  return String(name).replace(/\.[^.]+$/, "") + `.${ext}`;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
    reader.onerror = () => reject(reader.error || new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

export function saveImage(image) {
  if (!image?.url) return false;
  if (window.AndroidImageBridge?.saveImage) {
    window.AndroidImageBridge.saveImage(image.filename || filename("png"), image.url);
    return true;
  }
  const link = document.createElement("a");
  link.href = image.url;
  link.download = image.filename || filename("png");
  document.body.appendChild(link);
  link.click();
  link.remove();
  return true;
}

// ---------- Formatting ----------

export function formatBytes(bytes) {
  if (!bytes) return "图片";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function clampCount(value) {
  const count = Number.parseInt(value, 10);
  if (!Number.isFinite(count)) return 1;
  return Math.min(8, Math.max(1, count));
}