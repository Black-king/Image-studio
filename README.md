# Image Studio

基于 **OpenAI Images API** 的本地生图工作台：一个可在电脑浏览器运行的桌面版，加上一个原生 Android 应用（WebView + Java 桥接，中文化界面）。

界面基于 [Astryx](https://github.com/meta/astryx) 设计系统（`@astryxdesign/core` + React 19 + Vite），中性极简主题，支持文生图 / 图生图、批量并行出图、模型探测与本地历史。

> 本项目只负责界面与请求转发，**不包含任何 API 密钥**。你需要在应用里填写自己的 API 地址与密钥。

---

## 功能

**桌面版（`server.js`）**

- 文生图 / 图生图切换，图生图支持单图与多图参考
- 可配置 API 地址、密钥、模型名
- 尺寸：`auto`、常用尺寸、2K、4K、自定义宽高（自动对齐到 16 的倍数）
- 单次出图数量、输出格式、输出质量
- 提示词模板分组 / 保存 / 套用 / 编辑 / 删除
- 生成历史长期保留，成功与失败都记录，失败带上游错误详情
- 结果图片保存到本地，支持大图预览与下载

**Android 版（`mobile/`）**

- 同一套 Astryx 界面，打包进 WebView，原生 Java 处理网络请求（绕开 CORS）
- 尺寸 1K / 2K / 4K，比例预设 7 种 + 自定义比例（支持 `2:3`、`16/9`、`2.35`）
- 数量 1–4，**本地并行 fan-out**：选 4 张就并发发 4 个单张请求，不依赖中转站是否支持 `n`
- 模型探测：点「检测模型」拉取模型列表，就地下拉选择（手机为底部面板）
- 图生图：拖放式上传区、缩略图网格、参考图压缩、单张删除 / 一键清空
- 历史记录、大图预览（可缩放）、保存到相册
- 自适应启动图标（含 Android 13+ 主题图标），应用名 `Image Studio`

---

## 目录结构

```text
.
├─ server.js                  # 桌面版本地服务（无第三方依赖）
├─ package.json
├─ public/                    # 桌面版前端（HTML/CSS/JS）
├─ data/
│  ├─ templates.json          # 默认提示词模板（随仓库发布）
│  ├─ config.json             # 本地 API 配置（已忽略，不提交）
│  └─ history.json            # 本地生成历史（已忽略，不提交）
├─ scripts/
│  └─ setup-android-toolchain.ps1
├─ mobile/
│  ├─ web-react/              # ★ Android 界面源码（React + Astryx）
│  │  ├─ src/                 # EditorPage.jsx / api.js / globals.css ...
│  │  ├─ themes/studio/       # 基于 neutral 派生的 studio 主题
│  │  ├─ preview/             # 界面截图
│  │  └─ vite.config.js       # 构建到 Android assets（IIFE + 内联 CSS）
│  ├─ android/                # Android 工程（WebView 壳 + Java 桥接）
│  ├─ build-android.ps1       # 构建 Web 资源 + 打 APK
│  └─ sync-android-assets.ps1 # 校验 / 重建 WebView 资源
├─ draw.py
└─ README.md
```

---

## 快速开始（桌面版）

环境：Node.js 18+（推荐 20+）。本项目没有 npm 依赖，无需 `npm install`。

```powershell
node server.js
# 或
npm start
```

打开 <http://127.0.0.1:8787>。端口被占用时可指定：

```powershell
$env:PORT=8790; node server.js
```

首次使用在页面顶部填写：

| 字段 | 示例 |
| --- | --- |
| API 地址 | `https://api.openai.com/v1`，或你的兼容接口 |
| API 密钥 | 你的密钥 |
| 模型 | `gpt-image-2.5-sunburst` |

保存后写入 `data/config.json`（**该文件不会提交到 Git**）。

---

## 构建 Android 应用

环境：JDK 17、Android SDK（compileSdk 35）、Gradle 8.x。

```powershell
# 一条命令：构建 Web 资源 + 打 APK
powershell -NoProfile -File .\mobile\build-android.ps1
```

输出：

```text
mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

只改界面时的开发流程：

```powershell
cd mobile\web-react
npm install
npm run dev      # 浏览器里调试界面
npm run build    # 写入 mobile/android/app/src/main/assets/www
```

### 为什么打包成 IIFE

WebView 通过 `file:///android_asset/www/index.html` 加载页面，**ES module 在 `file://` 下会被 CORS 拦截**（界面白屏）。因此 `vite.config.js` 固定为「单个 IIFE 包 + 内联 CSS + `?v=<内容哈希>`」，避免模块加载失败与 WebView 缓存旧包。

---

## API 约定

桌面版服务转发到：

```text
{baseUrl}/images/generations   # 文生图
{baseUrl}/images/edits         # 图生图
{baseUrl}/models               # 模型探测
```

请求示例：

```json
{
  "model": "gpt-image-2.5-sunburst",
  "prompt": "...",
  "size": "1024x1024",
  "n": 1,
  "quality": "high",
  "output_format": "png"
}
```

`size` 支持 `auto`、比例字符串（部分中转支持，如 `16:9`）与显式像素（16 的倍数）。

响应兼容两类结构：

- 同步：`data[].b64_json` / `data[].url`
- Responses 风格：`output[].type === "image_generation_call"` 且带 `result`

### 桌面版本地接口

`GET/POST /api/config`、`GET/POST /api/templates`、`PUT/DELETE /api/templates/:id`、
`GET /api/history`、`DELETE /api/history`、`DELETE /api/history/:id`、
`GET /api/search`、`POST /api/generate`。

---

## 安全与隐私

- **仓库内不含任何密钥**。密钥只保存在本地：桌面版在 `data/config.json`，Android 版在 WebView 的 localStorage。
- 以下内容已在 `.gitignore` 中排除，请勿提交：
  - `data/config.json`、`data/history.json`、`.env*`、`*.keystore`、`*.jks`、`*.pem`
  - `outputs/`、生成图片、`*.apk`、`*.aab`
  - 构建缓存与工具链：`.gradle-local/`、`android-build-temp/`、`.toolchain/`、`node_modules/`、`build/`
- 提交前建议自查：

```powershell
git status --porcelain -uall
git grep -nEi "sk-[A-Za-z0-9]{20,}|api[_-]?key" -- . ":(exclude)package-lock.json"
```

若你曾把密钥写进任何被跟踪的文件，**先在服务商后台吊销该密钥**，再做清理（git 历史同样需要重写）。

---

## 常见问题

**页面打不开**：确认 `node server.js` 在运行，端口与访问地址一致。

**`Upstream request failed`**：上游返回失败，常见于密钥无权限、账号池无可用账号、尺寸不被支持（2K/4K / 自定义）、参考图被拒。先把尺寸改成 `auto` 或 `1024x1024`、数量改 1 再试。

**选了多张却只出 1 张**：部分中转忽略 `n`。Android 版已改为本地并发单张请求，不受此限制。

**生成很慢**：图片生成本身上游排队，几十秒到几分钟都正常；2K/4K 与多参考图更慢。

**装了新 APK 界面没变**：确认安装包时间戳是目标版本；桌面图标有缓存，可重启桌面或重新添加快捷方式。若签名不一致需先卸载旧版。

**桌面下载没反应**：图片已保存在 `outputs/generated/`，可直接到该目录取用。

---

## 许可证

仅供学习与个人使用。使用前请确认你所使用的 API 服务方的条款。