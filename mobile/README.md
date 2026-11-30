# 手机端打包说明

这个目录提供一套手机端实现：

- `web-react/`：**当前使用的界面**。基于 Astryx 设计系统（`@astryxdesign/core` + React 19 + Vite）重写的手机端 UI，构建产物输出到 `android/app/src/main/assets/www/`。
- `web/`：旧的纯手写 HTML/CSS/JS 版本，保留作对照，已不被 Android 工程加载。
- `android/`：Android WebView 壳工程，内置构建后的 `assets/www` 页面，并用原生 Java 桥接网络请求，避免手机 WebView 直接请求 API 时遇到 CORS。

## 界面改造（Astryx）

旧界面是手写 CSS 拼出来的，视觉与可用性都较弱。新界面按 Astryx 规范重建：

| 旧实现 | 新实现 |
| --- | --- |
| 自定义卡片 + 阴影 | `Layout` / `Section` / `Card`，层级用分隔线而不是堆卡片 |
| 手写 segmented / ratio 按钮 | `SegmentedControl`、`Button` 组合（选中有明确主色状态） |
| 设置面板浮在列表顶部 | 右上角齿轮打开 `BottomSheet`（`purpose="form"`，误触遮罩不会丢配置） |
| 手写进度条 / 历史列表 | `ProgressBar`、`List` + `ListItem`、`EmptyState`、`Badge` |
| 手写图片预览层 | `Lightbox`（支持缩放手势与下滑关闭） |
| 自定义 toast | `useToast()` |
| 硬编码颜色/间距 | Astryx 语义 token（`--color-*`、`--spacing-*`），浅/深色自动适配 |

主题使用项目内派生的 `studio`（基于 `neutral` 中性极简）：`themes/studio/`，由 `astryx experimental theme editor` 管理。

界面预览截图见 `web-react/preview/`。

## 构建网页资源

```powershell
cd mobile\web-react
npm install
npm run build
```

构建会直接写入 `mobile\android\app\src\main\assets\www\`，包含：

- `index.html`（内联 CSS、引用带内容哈希的脚本）
- `assets/index-<hash>.js`（单个 IIFE 包，App 内逻辑全在里面）
- 本地 Figtree 字体文件

> 注意：WebView 用 `file:///android_asset/www/index.html` 加载，ES module 在 `file://` 下会被 CORS 拦截，所以构建被固定为「经典 IIFE 单包 + 内联 CSS」，并用 `?v=<hash>` 避免 WebView 缓存旧包。改动 `vite.config.js` 里的 `format: 'iife'` / `inlineDynamicImports` 前请先确认这一点。

本地预览（开发模式）：

```powershell
cd mobile\web-react
npm run dev
```

## Android 打包

先安装这些工具：

- JDK 17
- Android Studio 或 Android SDK
- Gradle 8.x，或在 Android Studio 中直接打开 `mobile/android`

命令行打包：

```powershell
.\mobile\build-android.ps1
```

输出文件（本目录已生成一份新界面的 debug 包）：

```text
mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

也可以用一条命令完成「构建网页资源 + 打 APK」：

```powershell
powershell -NoProfile -File .\mobile\build-android.ps1
```

`sync-android-assets.ps1` 会校验 WebView 资源是不是 Astryx 经典脚本构建；缺失时会自动重建，不再从旧版 `mobile/web/` 复制。

如果没有全局 `gradle`，可以用 Android Studio 打开 `mobile/android`，等待同步完成后点击 **Build > Build APK(s)**。

## 使用方式

1. 安装 APK 到 Android 手机。
2. 打开应用；首次进入会自动弹出「连接设置」，也可以点右上角齿轮随时打开。
3. 填写兼容 OpenAI Images API 的 `baseUrl` 和 API 密钥，点「检测模型」拉取可用模型，再「保存配置」。
4. 在「文生图 / 图生图」之间切换，填写提示词并生成。

系统栏颜色（`res/values/styles.xml`）与 Astryx `studio` 主题的 `--color-background-body` 保持一致（`#f1f1f1`），改主题底色时两处要一起改。

## 重要差异

- 手机端不会运行本项目的 `server.js`。
- API 密钥保存在手机 WebView 的本地存储中。
- 生成历史也保存在手机本地。
- 手机端不支持桌面版的代理地址；需要手机网络能直接访问你的 API 地址。
