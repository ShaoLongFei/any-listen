## Context

Any Listen 当前是一个 pnpm monorepo，包含三条端形态：
- **Desktop**（`packages/desktop`）：Electron + Svelte 5（`packages/view-main` / `packages/view-lyric`）+ Node.js 核心（`packages/shared/app`）+ `better-sqlite3`。
- **Web**（`packages/web-server`）：Koa HTTP + 加密 WebSocket 服务端 + 同一套 Svelte 5 前端与 Node.js 核心。
- **Android（现版）**（`packages/android`）：通过 JNI 加载 ARM64 `libnode.so` 与 `libbetter_sqlite3.so`，在前台服务中拉起完整 `web-server`，再由常驻 `WebView` 加载 `http://127.0.0.1:<port>`。

现版 `Web + Desktop` 架构非常稳定且高度复用，无需改动；但现版移动端存在以下核心制约：
1. WebView 承载 UI 难以达到 60/120fps 原生交互与手势体验；
2. WebView `<audio>` 在移动端后台保活、系统音频焦点、锁屏/蓝牙控制与弱网缓冲上远不如原生播放器稳定；
3. 内嵌完整 `libnode.so` 带来显著的包体、内存与冷启动开销，且受 iOS 无 JIT 与审核政策制约无法扩展到 iOS；
4. 移动端的核心诉求是**完全独立运行、不依赖任何自托管服务器**，同时能继续复用项目内已固化的在线元数据提供器（`providerBundle.js`）和 LX 音源脚本生态（`packages/shared/scripts/sourceCatalog/manifest.json`）。

当前开发机已安装 `xcodebuild`，但尚未安装 Flutter/Dart SDK 与 CocoaPods，因此工程脚手架与工具链初始化需作为第一阶段显式任务。

## Goals / Non-Goals

**Goals:**
- 保留现有 `packages/desktop` 与 `packages/web-server` 架构不动，将移动端作为独立的 **Flutter（纯 Dart）+ 轻量 QuickJS 沙盒** 客户端工程建设于 `packages/mobile/`，同时支持 **Android 与 iOS**。
- 实现 100% 离线/单机独立运行，零外部服务器依赖。
- 直接复用现有 `providerBundle.js` 与 `pdone/lx-music-source` 锁版本脚本，避免维护第二套平台抓包解析逻辑。
- 使用原生音频播放引擎（Android Media3/ExoPlayer、iOS AVPlayer）替代 WebView `<audio>`，彻底解决后台保活、音频焦点、锁屏与蓝牙线控体验。
- 使用 Flutter 还原 B1「唱片月刊」视觉设计系统，提供原生手势与 60/120fps 列表体验。
- 与现有 `packages/android` 并行开发，经 Android/iOS 验收通过后再切换构建入口并归档旧版。

**Non-Goals:**
- 不改造或重构 `packages/desktop`、`packages/web-server`、`packages/view-main`、`packages/view-lyric` 或 `packages/shared/app`。
- 不在本次变更中引入 Rust 核心或 `flutter_rust_bridge`（纯 Dart 方案在用户体感上与 Rust 差距极小，但研发与双端构建成本显著更低）。
- 不实现“移动端连接远端自托管 `web-server`”的多端同步模式（移动端严格保持独立单机定位；如需多端同步可作为后续独立变更）。
- 不支持第三方任意未审计插件市场或桌面歌词悬浮窗；聚焦内置在线元数据引擎与内置/用户导入 LX 音源脚本。

## Decisions

### 1. 移动端框架：Flutter（纯 Dart）而非 React Native / KMP / Flutter+Rust
- **选择**：`packages/mobile` 采用纯 Dart 的 Flutter 工程（同时生成 `android/` 与 `ios/` 原生宿主）。
- **理由**：
  - Flutter 同时覆盖 Android 与 iOS，自绘引擎能高保真还原 B1「唱片月刊」纸感配色、衬线/无衬线混排与自定义播放抽屉动效；
  - Flutter 音频生态（`just_audio` + `audio_service` + `audio_session`）非常成熟，开箱对接 Android Media3/ExoPlayer 与 iOS AVPlayer；
  - 相比 **Flutter + Rust**，音乐播放器性能瓶颈在网络等待与原生音频解码（两者均一致），纯 Dart 把开发与双端交叉编译复杂度降低约一半；
  - 相比 **React Native**，无需处理 Hermes 下额外隔离 JS 沙盒与双端原生模块频繁断层问题；相比 **KMP**，iOS 音频与 UI 生态更省心。

### 2. JS 音源与元数据复用：轻量 QuickJS 沙盒替代完整 Node.js
- **选择**：在 Dart 后台 Isolate 中集成无 JIT 的 QuickJS 引擎（首选 `flutter_qjs` 或封装稳定的 QuickJS FFI 绑定，支持 Android ARM64/ARMv7 与 iOS 真机/模拟器），构建两类隔离上下文：
  1. **Catalog 上下文**：加载 `providerBundle.js`，注入与 `packages/shared/app/modules/catalog/index.ts` 一致的 `api` 宿主对象；
  2. **LX Source 沙盒池**：为每个启用音源创建独立 QuickJS 上下文，复用 `isolate-preload.js`、`LX_SAFETY_WRAPPER_CODE` 与 `scripts/*.js`，通过轻量 JSON-RPC（对齐 `message2call` 协议）完成 `setupEnv` / `inited` / `getMusicUrl`。
- **宿主桥接清单（经核对 `hostFuncs.ts` 与 `catalog/index.ts`）**：
  - `request`：基于 Dart `dio` / `HttpClient`，支持 `method`、`headers`、`query`、`json`、`form`、`formdata`、`binary`、`text`、`xml`、`needRaw`、`timeout`、`maxRedirect`，返回 `{ body, headers, raw, statusCode, history }`；
  - `crypto`：基于 `pointycastle` / `crypto`，精确覆盖 `md5`、`sha1`、`sha256`、`sha512`、`randomBytes`、`aesEncrypt`/`aesDecrypt`（`CBC_128_PKCS7Padding`、`ECB_128_NoPadding`）与 `rsaEncrypt`/`rsaDecrypt`（`RSA_PKCS1_OAEP_PADDING`、`RSA_NO_PADDING`）；
  - `zlib`：基于 `dart:io` 的 `ZLibCodec` / `GZipCodec`，提供 `deflate`/`inflate`/`gzip`/`gunzip`（兼容 `base64`/`utf-8`/`binary` 编码）；
  - `iconv`：基于 Dart `fast_gbk` / `charset`（覆盖 `gbk`/`gb18030`/`gb2312`/`utf-8`/`latin1` 等曲库常用编码）；
  - `timers`：宿主管理的 `Timer` 映射表，设置每沙盒最大定时器数量上限（如 `1000`）并在销毁时统一清理，同时限制单次 JS 执行超时。
- **替代方案与否决理由**：
  - *继续内嵌 `libnode.so`*：APK 膨胀、内存高、冷启动慢且 iOS 无法上线；
  - *用 Dart 重写 5 大平台元数据与 17 个音源解析*：维护成本极高，上游接口变动需同步改两遍。

### 3. 音源竞速、预取与本地缓存：Dart 调度器 + 本地回环 Range 代理
- **选择**：
  - 在 Dart 层复刻 `packages/shared/app/modules/resources/` 的核心策略：
    - **动态音源评分**：按 `(sourceId, platform, quality)` 记录成功率、首字节耗时、失败与断流，采用“高分优先 + 少量探索”选择策略；
    - **有限并发竞速**：每次切歌/预取最多同时竞速 3 个候选音源，支持对冲延迟（hedge delay），通过 HTTP 状态、MIME、最小预期字节数（45s 以上歌曲拒绝短于 `min(256KiB, seconds * 4000)` 的试听/错误片段）以及前 12 字节魔数（`fLaC` / `OggS` / `ftyp` / `RIFF+WAVE` / `ID3` / MP3 sync）校验音频流有效性，首个合法胜出后立即 `CancelToken` 取消其余候选；
    - **本地流式缓存与 Range 代理**：使用 `dart:io` 的 `HttpServer.bind(InternetAddress.loopbackIPv4, 0)` 启动仅本进程监听的轻量音频缓存代理（支持 HTTP `206 Partial Content` Range 请求、边播边下、共享下载任务去重、队列 `N+1/N+2` 低优先级预取、LRU 磁盘配额淘汰），供 `just_audio` 直接流式播放与拖拽进度。
- **理由**：`just_audio` 在 Android 和 iOS 上对 `http://127.0.0.1:<ephemeralPort>/track/<key>` 的 Range 播放兼容性极佳，既能完美支持边下边播、快进拖拽，又能复用与桌面/Web 一致的“胜者流直写共享缓存”模型，避免 Android/iOS 各自的自定义 `StreamAudioSource` 兼容性坑。
- **iOS 后台与 ATS 注意事项**：在 iOS `Info.plist` 中配置 `NSAllowsLocalNetworking = true`（允许访问 `127.0.0.1` 本地代理）及 `UIBackgroundModes = ["audio"]`。

### 4. 本地数据库与状态架构
- **选择**：
  - 使用 **SQLite（`drift` 或 `sqflite` + `sqlite3_flutter_libs`）**，表结构语义对齐 `packages/shared/app/modules/worker/dbService/tables.ts`（歌单 `my_list`、歌单歌曲 `my_list_music_info`、排序、播放队列 `play_list_music_info`、歌词 `lyric`、URL 缓存 `music_url`、下载/离线缓存索引、音源评分与播放统计），并开启 WAL 模式；
  - 应用状态管理采用 **Riverpod**（清晰分层：`core/js_runtime` → `core/engine` → `core/player` → `features/*`），路由采用 **GoRouter**。

### 5. B1「唱片月刊」视觉系统映射与工程结构
- **选择**：建立 `packages/mobile/lib/theme/journal_theme.dart`，严格映射 `packages/shared/theme/journal-tokens.css` 的色板与字阶：
  - 纸感基底：`#FAF6ED`（paper）、`#F1EADF`（side）、`#FFFBF4`（surface）、`#EADBD5`（wash）
  - 墨色与线框：`#322D29`（ink）、`#71645C`（muted）、`#D9CFC1`（line）
  - 主题酒红强调：`#883449`（accent）、状态色 `#52684D` / `#8F6224` / `#A43E36`
  - 字体排版：标题与品牌位使用衬线字体族（iOS `Songti SC` / Georgia、Android 系统衬线或内置轻量衬线回退），正文与列表使用系统无衬线字体，时间码与码率使用等宽数字（`tabularFigures`）。
- **工程目录规划**：
  ```text
  packages/mobile/
  ├── android/                  # Android 原生宿主（Media3 权限、前台服务声明）
  ├── ios/                      # iOS 原生宿主（UIBackgroundModes=audio、LocalNetworking）
  ├── assets/
  │   └── engine/               # 由同步脚本从 packages/shared 自动同步，不手工改写
  │       ├── providerBundle.js
  │       ├── isolate-preload.js
  │       ├── manifest.json
  │       └── scripts/*.js
  ├── lib/
  │   ├── app/                  # 应用入口、GoRouter、Riverpod 容器
  │   ├── theme/                # B1「唱片月刊」ThemeData 与设计 token
  │   ├── core/
  │   │   ├── js_runtime/       # QuickJS 封装、Host API（HTTP/Crypto/Zlib/Iconv/Timers）
  │   │   ├── catalog/          # Online Metadata 桥接与归一化
  │   │   ├── sources/          # LX 音源池、沙盒管理器、竞速与评分
  │   │   ├── cache/            # 共享下载任务、本地 127.0.0.1 Range 代理、LRU 配额
  │   │   ├── storage/          # SQLite schema、DAO 与设置存储
  │   │   └── player/           # just_audio + audio_service + audio_session 播放服务
  │   └── features/             # discover / search / library / player_sheet / settings
  ├── scripts/
  │   └── sync-engine-assets.mjs # 同步 shared 引擎脚本与清单到 assets/engine/
  └── test/                     # Dart 单元测试、JS 沙盒集成测试、Widget 测试
  ```

## Risks / Trade-offs

- **[Risk] QuickJS 插件在 iOS/Android 新版 Flutter（Impeller / 16KB page size Android 15+）上的编译或 FFI 兼容性问题**
  → Mitigation：在 Phase 1 尽早做最小验证原型（MVP Spike），在 Android 真机/模拟器与 iOS 模拟器上实测 `providerBundle.js` 与至少 3 个 LX 音源脚本的加载与 `getMusicUrl` 调用；若现成 `flutter_qjs` 维护滞后，改用社区活跃的 QuickJS-NG C 源码 + Dart `ffigen` / Native Assets 自封装，完全掌控双端构建。
- **[Risk] `providerBundle.js` 或部分 LX 脚本依赖 Node 特有细节（如 `Buffer` 隐式行为、特定 RSA 无填充字节对齐、`iconv` 罕见编码）**
  → Mitigation：为 `HostCrypto`、`HostZlib`、`HostIconv`、`HostHttp` 编写对照测试，直接拿 `packages/shared/app` 的真实输入输出作为黄金用例（Golden Test）做一致性校验。
- **[Risk] 移动端后台长时间挂起时，iOS 系统回收本地 `127.0.0.1` HTTP 代理 Socket**
  → Mitigation：播放服务维护代理服务器健康探针，切歌或后台唤醒时自动检测并在端口失效时无缝重建；对已完整缓存的本地文件直接走 `AudioSource.file()`，绕开本地 HTTP 代理。
- **[Risk] 本地开发机当前缺少 Flutter/Dart SDK 与 CocoaPods，影响立即运行验证**
  → Mitigation：在 `tasks.md` 首个阶段明确前置环境安装与 `flutter doctor` 校验步骤，并提供一键同步脚本与 CI 校验说明。
- **[Risk] 移动端与桌面/Web 音源资产发生版本漂移**
  → Mitigation：禁止手工修改 `packages/mobile/assets/engine/`，所有构建脚本前强制执行 `sync-engine-assets.mjs` 并校验 `manifest.json` 的 SHA-256 哈希。

## Migration Plan

1. **阶段 1（并行搭建与核心验证）**：在 `packages/mobile` 建立 Flutter 工程、资产同步脚本，完成 QuickJS 沙盒跑通 `providerBundle.js` 与 LX 音源脚本，验证 Android + iOS 双端可编译启动。
2. **阶段 2（内核与原生播放闭环）**：完成 SQLite、多源竞速评分、本地 Range 缓存代理、`just_audio` + `audio_service` 后台播放与锁屏/音频焦点控制。
3. **阶段 3（B1 完整 UI 与功能齐备）**：完成发现/榜单/歌单、搜索、曲库/收藏、迷你播控、全屏播放与滚动歌词、队列、设置与音源诊断。
4. **阶段 4（双端并行验收）**：在不影响旧版 `packages/android` 的情况下，发布并行预览包（不同 applicationId 后缀如 `.preview` 便于同机对比），完成 Android 实机与 iOS 真机/模拟器验收（冷启动、后台 30 分钟连续播歌、切歌首字节延迟、音频焦点与锁屏控制、离线缓存播放）。
5. **阶段 5（平滑切换与回滚保障）**：验收通过后，统一包名与签名，将根 `package.json` 的 `build:android` 指向 `packages/mobile`（并新增 `build:ios`），在至少一个稳定版本周期内保留 git 历史或归档分支中的旧版 `packages/android` 以便紧急回退，确认无回退需求后再清理 `packages/android`。

## Open Questions

- iOS 分发目标确认：当前阶段是否以侧载/TestFlight/自签为主，还是计划上架 App Store？（App Store 上架需注意音源脚本导入入口与默认文案合规性；无 JIT QuickJS 在技术审核层面已兼容。）
- 现有 Android 旧版用户本地 SQLite 数据迁移：旧版 `packages/android` 若已有自建歌单，是否需要提供一次性的“导出歌单 JSON / 从旧版导入”工具？（当前架构下表结构语义保持兼容，可在 Phase 4 按需补充导入入口。）
