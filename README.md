# Image Studio

基于 **OpenAI Images API** 的本地生图工作台：一个可在电脑浏览器运行的桌面版，加上一个原生 Android 应用（WebView + Java 桥接，中文化界面）。

界面基于 [Astryx](https://github.com/meta/astryx) 设计系统（`@astryxdesign/core` + React 19 + Vite），中性极简主题，支持文生图 / 图生图、批量并行出图、模型探测与本地历史。

> 本项目只负责界面与请求转发，**不包含任何 API 密钥**。你需要在应用里填写自己的 API 地址与密钥。

---

## 界面预览

桌面版与 Android 版共用同一套 Astryx 界面，只在断点上不同：桌面为主区 + 右侧「连接设置 / 历史」双栏，窄屏收成单列，设置从底部弹出。

<table>
  <tr>
    <td width="50%" align="center"><img src="mobile/web-react/preview/01-web-desktop.png" width="460" alt="桌面双栏"><br><br><sub>桌面：生成主区 + 设置/历史侧栏</sub></td>
    <td width="50%" align="center"><img src="mobile/web-react/preview/04-web-desktop-img2img.png" width="460" alt="桌面图生图"><br><br><sub>桌面：图生图上传区与参考图压缩</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="mobile/web-react/preview/02-phone.png" width="230" alt="手机单列"><br><br><sub>手机：单列，历史在底部</sub></td>
    <td width="50%" align="center"><img src="mobile/web-react/preview/03-phone-settings.png" width="230" alt="手机设置面板"><br><br><sub>手机：设置从底部弹出</sub></td>
  </tr>
</table>

---

## 功能

**桌面版（`server.js` + `mobile/web-react` 构建出的 Astryx 界面）**

- 与 Android 版**同一套 Astryx 界面与主题**，桌面为「生成 + 连接设置/历史」双栏，窄屏自动收成单列
- 文生图 / 图生图切换，图生图支持多图参考、拖放上传与上传前压缩
- 可配置 API 地址、密钥、模型名（浏览器直连上游，密钥只存在浏览器 localStorage）
- 尺寸：1K / 2K / 4K，比例预设 7 种 + 自定义比例，数量 1–4 本地并行 fan-out，质量 5 档
- 历史记录保存在浏览器本地，成功与失败都保留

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
├─ public/                    # 旧版手写前端（仅在新构建产物不存在时兜底）
├─ data/
│  ├─ templates.json          # 旧版提示词模板数据（新界面已不再使用）
│  ├─ config.json             # 本地 API 配置（已忽略，不提交）
│  └─ history.json            # 本地生成历史（已忽略，不提交）
├─ scripts/
│  └─ setup-android-toolchain.ps1
├─ mobile/
│  ├─ web-react/              # ★ 唯一的界面源码（React + Astryx），桌面与 Android 共用
│  │  ├─ src/                 # EditorPage.jsx / api.js / globals.css ...
│  │  ├─ themes/studio/       # 基于 neutral 派生的 studio 主题
│  │  ├─ dist/                # Web 构建产物，server.js 直接服务（已忽略，不提交）
│  │  ├─ preview/             # 界面截图
│  │  ├─ scripts/             # preview.mjs 截图、measure.mjs 布局溢出检查
│  │  └─ vite.config.js       # 默认构建到 Android assets；--mode web 构建到 dist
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
cd mobile\web-react
npm install
npm run build:web    # 构建到 mobile/web-react/dist，server.js 直接服务
cd ..\..
node server.js
```

打开 <http://127.0.0.1:8787>。端口被占用时可指定：

```powershell
$env:PORT=8790; node server.js
```

`server.js` 优先服务 `mobile/web-react/dist`；只有该目录不存在时才回退到旧的 `public/` 页面。想换回旧界面，删掉 `dist` 目录即可。

首次使用在页面右上角「连接设置」（窄屏点齿轮按钮，从底部弹出）填写：

| 字段 | 示例 |
| --- | --- |
| API 地址 | `https://api.openai.com/v1`，或你的兼容接口 |
| API 密钥 | 你的密钥（只保存在浏览器 localStorage，不会写到服务端文件） |
| 模型 | `gpt-image-2.5-sunburst` |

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
npm run dev          # 浏览器里调试界面（手机尺寸与桌面尺寸都能直接看）
npm run build        # 写入 mobile/android/app/src/main/assets/www
npm run build:web    # 写入 mobile/web-react/dist，供 server.js 使用
npm run build:all    # 两个目标一起构建
```

## API 约定

桌面版与 Android 版都从浏览器 / WebView 直连上游：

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

### 桌面版本地接口（旧版遗留，新界面不再调用）

新界面直连上游，不使用这些接口；它们只服务旧的 `public/` 页面：
`GET/POST /api/config`、`GET/POST /api/templates`、`PUT/DELETE /api/templates/:id`、
`GET /api/history`、`DELETE /api/history`、`DELETE /api/history/:id`、
`GET /api/search`、`POST /api/generate`。

---

## 安全与隐私

- **仓库内不含任何密钥**。桌面版与 Android 版的密钥与历史都只保存在浏览器 / WebView 的 localStorage，不会写入磁盘文件，也不会发给本项目的服务端。

## 常见问题

**页面打不开**：确认 `node server.js` 在运行，端口与访问地址一致。

**生成很慢**：图片生成本身上游排队，几十秒到几分钟都正常；2K/4K 与多参考图更慢。

**装了新 APK 界面没变**：确认安装包时间戳是目标版本；桌面图标有缓存，可重启桌面或重新添加快捷方式。若签名不一致需先卸载旧版。

**桌面下载没反应**：浏览器下载可能被拦截，可到下载设置里放行本机地址；Android 版直接保存到相册。

**改了界面但刷新没变**：`server.js` 服务的是 `mobile/web-react/dist`，改完源码要跑 `npm run build:web`。想回到旧界面就删掉这个目录。

---

## 许可证

仅供学习与个人使用。使用前请确认你所使用的 API 服务方的条款。