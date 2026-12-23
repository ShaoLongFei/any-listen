## Why

当前项目采用 `Web + Desktop`（Svelte 5 + Electron / Koa + Node.js 核心）与 `Android`（内嵌 `libnode.so` 本地起 `web-server` + WebView）的架构。桌面端与 Web 端体验成熟、复用率高，但移动端存在明显短板：WebView 界面交互与列表滚动不够跟手、`<audio>` 在后台保活与音频焦点/锁屏控制上脆弱、内嵌完整 Node.js 运行时带来较大的 APK 体积与冷启动开销，且受限于无 JIT 与系统约束无法扩展到 iOS。

现在决定保留成熟的 `Web + Desktop` 技术架构不变，将移动端独立为一条原生/类原生产品线：采用 **Flutter（纯 Dart）+ 轻量 QuickJS 沙盒**，在完全不依赖自托管服务器的前提下，实现 Android 与 iOS 双端独立单机运行，并通过新建 `packages/mobile` 与现有 `packages/android` 并行开发，待验证完备后再平滑替换。

## What Changes

- 在 monorepo 下新增 `packages/mobile`（Flutter 独立工程，同时支持 Android 与 iOS），与现有 `packages/android` 并行存在，不影响当前 `packages/desktop`、`packages/web-server` 与 `packages/android` 的构建与发布。
- 新增资产同步机制，将项目内已锁定的在线元数据提供器（`providerBundle.js`）、LX 音源预加载脚本（`isolate-preload.js`）、音源清单与脚本（`packages/shared/scripts/sourceCatalog/manifest.json` 及 `scripts/*.js`）打包同步到 Flutter 资产目录，确保移动端与桌面/Web 共享同一套音源生态。
- 在 Dart 层集成轻量无 JIT 的 QuickJS 沙盒运行时，完整实现现有元数据引擎与 LX 音源脚本所需的 5 类宿主能力（HTTP 请求、MD5/SHA/AES/RSA 加解密、zlib 压缩解压、iconv 编码转换、定时器与消息桥），彻底移除移动端对完整 Node.js 运行时（`libnode.so`）的依赖。
- 在 Dart 层实现移动端本地核心业务：SQLite 持久化（歌单、收藏、播放队列、播放历史、歌词缓存、音源评分）、有限并发多源竞速与音频流有效性校验、队列预取，以及本地 Range 音频缓存代理。
- 采用原生音频内核（`just_audio` + `audio_service`，底层对接 Android Media3/ExoPlayer 与 iOS AVPlayer）替代 WebView `<audio>`，提供可靠的后台保活、系统音频焦点管理、锁屏/通知栏控制、蓝牙/线控与无缝切歌。
- 基于 B1「唱片月刊」设计系统（`packages/shared/theme/journal-tokens.css`）在 Flutter 中构建移动端原生 UI（发现/榜单/歌单、搜索、曲库/歌单、迷你播放条、全屏播放与滚动歌词页、播放队列抽屉、设置与音源诊断）。
- 定义并行验证与切换验收门槛（Android 实机与 iOS 模拟器/真机验收通过后，再将根脚本 `build:android` / `build:mobile` 切换至 `packages/mobile` 并归档旧版 `packages/android`）。

## Capabilities

### New Capabilities

- `mobile-js-runtime`: 纯 Dart 驱动的轻量 QuickJS 沙盒与宿主桥接层，零 Node.js 依赖直接复用 `providerBundle.js` 与 LX 音源脚本，同时兼容 Android 与 iOS。
- `mobile-source-racing-and-cache`: 移动端离线 SQLite 存储、有限并发音源竞速与质量校验、动态音源评分、队列预取与本地流式音频缓存。
- `mobile-native-audio-playback`: 基于 Android Media3/ExoPlayer 与 iOS AVPlayer 的原生音频播放服务，覆盖后台保活、音频焦点、锁屏/通知栏与蓝牙线控。
- `mobile-journal-ui`: 严格遵循 B1「唱片月刊」视觉规范的 Flutter 移动端原生交互界面、手势体系与实时歌词播放体验。
- `mobile-parallel-rollout`: `packages/mobile` 并行工程集成、音源资产同步流水线、Android/iOS 构建与旧版 `packages/android` 渐进替换策略。

### Modified Capabilities

无。当前 `openspec/specs/` 尚无既有能力规范，且本次改造完全不改变现有 `packages/desktop`、`packages/web-server` 和 `packages/android` 的外部行为与接口契约。

## Impact

- **新增目录**：`packages/mobile/`（Flutter Android/iOS 工程、Dart 核心模块、测试与构建脚本）。
- **根目录与工具链**：新增资源同步脚本与可选的根级 `package.json` 移动端便捷命令（在验收替换前不改动现有 `build:android` 行为）；开发机需配置 Flutter/Dart SDK（及 iOS 构建所需的 CocoaPods/Xcode）。
- **复用资产（只读消费）**：`packages/shared/app/modules/catalog/providerBundle.js`、`packages/shared/scripts/sourceCatalog/manifest.json`、LX 音源 `isolate-preload.js` 与 `scripts/*.js`、`packages/shared/theme/journal-tokens.css`。
- **不受影响**：`packages/desktop`、`packages/web-server`、`packages/view-main`、`packages/view-lyric`、`packages/shared/app` 保持现有架构不变；`packages/android` 在替换前持续可用作为回退基线。
