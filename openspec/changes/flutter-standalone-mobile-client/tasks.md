## 1. 环境准备与并行工程搭建（Android + iOS）

- [x] 1.1 在开发机确认并配置 Flutter/Dart SDK、Android SDK（API 34+）与 iOS 工具链（Xcode + CocoaPods），通过 `flutter doctor` 检查 Android 与 iOS 构建环境就绪
- [x] 1.2 在 `packages/mobile/` 初始化独立 Flutter 工程（`--platforms=android,ios`），配置并行预览包名（Android `com.anylisten.mobile.preview`、iOS `com.anylisten.mobile.preview`），确保与现有 `packages/android` 互不冲突
- [x] 1.3 配置 `packages/mobile/pubspec.yaml` 核心依赖（Riverpod、GoRouter、dio、drift/sqlite3、just_audio、audio_service、audio_session、pointycastle、crypto、charset/fast_gbk 与 QuickJS 运行时依赖）
- [x] 1.4 配置 Android 与 iOS 原生宿主权限：`AndroidManifest.xml`（网络、前台媒体播放服务、通知、WakeLock）与 `ios/Runner/Info.plist`（`UIBackgroundModes=audio`、`NSAllowsLocalNetworking=true`）
- [x] 1.5 编写共享资产同步脚本 `packages/mobile/scripts/sync-engine-assets.mjs`，同步 `providerBundle.js`、`isolate-preload.js`、`manifest.json` 及 `scripts/*.js` 到 `packages/mobile/assets/engine/` 并校验 SHA-256，并在根 `package.json` 新增 `mobile:sync` 脚本（不改动现有 `build:android`）

## 2. 纯 Dart QuickJS 沙盒与宿主桥接层

- [x] 2.1 在 `packages/mobile/lib/core/js_runtime/` 实现无 JIT 的 QuickJS 引擎封装（运行于后台 Isolate），验证 Android 实机/模拟器与 iOS 模拟器双端均可正常初始化与执行 JS
- [x] 2.2 实现 `HostHttp` 桥接：对齐 `packages/shared/app` 的 `request` 参数（`method`、`headers`、`query`、`json`、`form`、`formdata`、`binary`、`text`、`xml`、`needRaw`、`timeout`、`maxRedirect`）与返回结构
- [x] 2.3 实现 `HostCrypto`、`HostZlib`、`HostIconv` 与 `dataConverter` 桥接：完整覆盖 `md5`/`sha1`/`sha256`/`sha512`/`randomBytes`、AES（`CBC_128_PKCS7Padding`/`ECB_128_NoPadding`）、RSA（`RSA_PKCS1_OAEP_PADDING`/`RSA_NO_PADDING`）、`deflate`/`inflate`/`gzip`/`gunzip` 及 `gbk`/`gb18030`/`utf-8` 转码
- [x] 2.4 编写宿主加密/压缩/转码黄金一致性测试（对照 `packages/shared/app/modules/worker/extensionService/vm/hostContext/hostFuncs.ts` 的输入输出）
- [x] 2.5 实现 `CatalogEngine`（加载 `providerBundle.js` 并注册 `musicSearch`/`musicPic`/`musicLyric`/`songlist`/`songlistSearch`/`topSongs`/`tipSearch`/`hotSearch`/`musicComment` 与结果归一化）
- [x] 2.6 实现 `LxSourceSandbox` 与沙盒池管理器：按 `manifest.json` 校验 SHA-256、加载 `isolate-preload.js` + 安全包装器 + 音源脚本、实现托管定时器配额（上限 1000）与超时隔离，完成 `setupEnv`/`inited`/`getMusicUrl` 联调测试

## 3. 本地 SQLite、多源竞速与流式缓存代理

- [x] 3.1 在 `packages/mobile/lib/core/storage/` 建立本地 SQLite 数据库（WAL 模式），对齐核心数据模型（默认/收藏/历史/自建歌单、歌单歌曲与排序、播放队列、歌词缓存、URL 缓存、音源评分与偏好设置）并编写读写单元测试
- [x] 3.2 在 `packages/mobile/lib/core/sources/` 实现动态音源评分存储（按 `sourceId + platform + quality` 记录成功率、首字节耗时与失败）及高分优先+探索候选排序算法
- [x] 3.3 实现有限并发（最多 3 路）音源竞速器：支持对冲延迟、HTTP 状态/MIME 检查、45s+ 最小字节下限校验与前 12 字节音频魔数验证（`fLaC`/`OggS`/`ftyp`/`RIFF+WAVE`/`ID3`/MP3），胜出后立即取消其余候选并编写单元测试
- [x] 3.4 在 `packages/mobile/lib/core/cache/` 实现共享下载任务去重、本地回环 `127.0.0.1` Range（`206 Partial Content`）缓存代理、队列 `N+1`/`N+2` 低优先级预取、已缓存完整文件直连播放与 LRU 磁盘配额淘汰，并在代理 socket 失效时支持自动重建

## 4. 原生音频播放服务（Android Media3 / iOS AVPlayer）

- [x] 4.1 在 `packages/mobile/lib/core/player/` 基于 `just_audio`、`audio_service` 与 `audio_session` 实现统一 `AnyListenAudioHandler` 与播放控制器（支持播放、暂停、切歌、拖拽进度、循环/随机/单曲模式与播放进度持久化）
- [x] 4.2 实现与系统媒体会话的双向联动：更新通知栏/锁屏/控制中心封面、歌名、歌手与进度条，并响应锁屏、蓝牙耳机与线控按键指令
- [x] 4.3 实现原生音频焦点与中断处理：来电或高优先级媒体占用焦点时自动暂停/压低音量并在结束后恢复，拔出耳机或蓝牙断开时立即暂停
- [x] 4.4 打通播放服务与第 3 节的竞速/缓存调度器：播放失败自动降级下一候选，切歌时自动触发队列预取并上报可观测状态（解析中/缓冲中/缓存命中/来源名）

## 5. B1「唱片月刊」Flutter 移动端界面

- [x] 5.1 在 `packages/mobile/lib/theme/` 落地 B1「唱片月刊」`ThemeData` 与设计 token（严格映射 `packages/shared/theme/journal-tokens.css` 的纸感色板、墨色层级、酒红强调色、衬线/无衬线字阶与等宽时间码）
- [x] 5.2 搭建主框架导航（GoRouter + 底部标签栏 + 持久迷你播控条 + Android/iOS 安全区与返回手势栈管理）
- [x] 5.3 实现「发现 / 榜单 / 歌单」页与歌单详情页（支持平台切换、封面头图、流畅长列表与一键整单播放）
- [x] 5.4 实现「搜索」页（多平台切换、热搜与搜索建议、历史记录、单曲点击即播与加入歌单/队列）
- [x] 5.5 实现「曲库 / 歌单」页（默认列表、我的收藏、最近播放、自建歌单增删改与歌曲排序/移出）
- [x] 5.6 实现「全屏播放页」与「播放队列抽屉」（上滑/点击从迷你条展开、唱片封面、音质/来源标签、可拖拽进度条、LRC 实时同步滚动歌词与点击歌词跳转进度、队列重排与清空）
- [x] 5.7 实现「设置与诊断」页（默认音质选择、缓存上限与一键清理、音源启用开关与各音源评分/成功率诊断视图、运行日志查看与导出）

## 6. 测试、双端真机验收与并行对比

- [x] 6.1 补齐核心单元测试与 Widget 测试（`flutter test` 覆盖宿主桥接、竞速校验、LRU 缓存、SQLite DAO 与核心 UI 交互）
- [ ] 6.2 验证现有 monorepo 零回归：`pnpm test`、`pnpm check:types`、`pnpm build:web`、`pnpm build:desktop` 与旧版 `pnpm build:android` 全部通过
- [ ] 6.3 打包 Android 并行预览 APK（`com.anylisten.mobile.preview`），与旧版 `packages/android` 同机对比验证：冷启动耗时、包体与内存、后台锁屏连续播歌 ≥30 分钟、音频焦点与蓝牙切歌、离线缓存播放
- [ ] 6.4 构建并验收 iOS 版本（iOS 模拟器及真机）：验证无 JIT QuickJS 执行、后台音频保活、锁屏与控制中心控制、本地 Range 代理在后台恢复后的稳定性

## 7. 验收达标后的平滑替换与收尾

- [ ] 7.1 切换 `packages/mobile` 为正式包名与发布签名，编写 `packages/mobile/scripts/build-android.sh` 与 `build-ios.sh`（自动前置执行资产同步与校验）
- [ ] 7.2 更新根 `package.json` 的 `build:android` 指向 `packages/mobile` 并新增 `build:ios` / `build:mobile` 命令，更新 `docs/ARCHITECTURE.md` 反映三端架构（Electron 桌面 + Koa Web + Flutter 独立移动）
- [ ] 7.3 在确认新版本稳定发布且无需回退后，将旧版 `packages/android` 归档移除并清理残留脚本引用
