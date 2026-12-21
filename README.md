<div align="center">

<p>
  <a href="https://github.com/ShaoLongFei/any-listen">
    <img height="96" src="./docs/images/header-logo.svg" alt="Any Listen Logo" />
  </a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/ShaoLongFei/any-listen">
    <img height="76" src="./docs/images/header-name.svg" alt="Any Listen" />
  </a>
</p>

<h3>唱片月刊定制版 · 跨平台私人音乐播放服务</h3>

<p>
  以纸本唱片刊物为灵感的私人音乐播放器与自托管 Web 服务，专注<strong>秒开播放、流畅无断流、沉浸乐评与零配置纯净听歌体验</strong>。
</p>

<p>
  <img src="https://img.shields.io/badge/Style-%E6%B8%A9%E7%BA%B8%E5%A2%A8%E8%89%B2%E5%94%B1%E7%89%87%E6%9C%88%E5%88%8A-883449?style=flat-square" alt="温纸墨色唱片月刊" />
  <img src="https://img.shields.io/badge/Targets-Desktop%20%C2%B7%20Web%20%C2%B7%20Android-322d29?style=flat-square" alt="Desktop · Web · Android" />
  <img src="https://img.shields.io/badge/Stack-Svelte%205%20%C2%B7%20Electron%20%C2%B7%20Node.js%20%C2%B7%20Android-71645c?style=flat-square" alt="Tech Stack" />
  <img src="https://img.shields.io/badge/License-AGPL%20v3.0%20(Non--Commercial)-52684d?style=flat-square" alt="License" />
</p>

<p>
  <a href="#界面预览">界面预览</a> ·
  <a href="#核心特性">核心特性</a> ·
  <a href="#系统架构">系统架构</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#服务端部署">服务端部署</a> ·
  <a href="./docs/ARCHITECTURE.md">架构文档</a> ·
  <a href="#致谢与开源协议">致谢与协议</a>
</p>

</div>

---

> **项目说明**：本仓库基于开源项目 [**any-listen/any-listen**](https://github.com/any-listen/any-listen) 深度重构与二次开发，在保留 Desktop + Web 双端架构的基础上，进一步扩展了**完全独立运行的 Android ARM64 客户端**，并围绕个人与家庭听歌场景进行了全面视觉重塑、底层缓存/预加载重构、多源竞速评分升级与原生音源融合。向原项目作者与开源社区致以诚挚敬意。

---

## 界面预览

### 歌单广场
> 温纸墨色杂志感排版、多平台歌单聚合、居中进度条与底部实时歌词提示。

<p align="center">
  <img src="./docs/images/screenshot-songlist.png" alt="Any Listen 歌单广场" width="100%" />
</p>

### 播放详情 · 逐字同步歌词 + 常驻多行乐评墙
> 唱片封面、封面下方「编辑精选 · 乐评」轮播卡、背景左下 → 右上慢速对角漂移多行乐评墙（支持 280 ms 悬停驻留停顿与聚焦阅读），与右侧逐字高亮同步歌词自然融合。

<p align="center">
  <img src="./docs/images/screenshot-play-detail.png" alt="Any Listen 播放详情页（歌词与乐评墙）" width="100%" />
</p>

---

## 核心特性

### 1. 温纸墨色杂志感界面
- **纸本刊物视觉美学**：采用温纸（`#faf6ed`）、温墨（`#322d29`）与酒红点缀（`#883449`）搭配衬线标题排版、统一线稿图标与细微棉纸纹理，首帧内联样式 Token，无换肤闪烁与视觉割裂。
- **黑胶唱盘与歌词诗笺**：播放详情页默认采用带唱臂的旋转黑胶唱盘视图（可在设置中切换回唱片封套样式），并内置「歌词诗笺」生成器，支持挑选歌词段落一键导出 2× 高清 PNG 卡片。
- **清爽无冗余**：Web 默认全屏布局，精简扩展管理、网络代理、自动更新、同步/备份、回收站与访客页等用户无感知入口，保留纯粹的听歌与歌单管理体验。
- **居中进度条**：底栏播放条采用「当前时间 — 居中进度条 — 总时长」布局，操作直观平衡。

### 2. 秒开播放、多源竞速与全链路预缓存
- **原生融合目录与音源引擎**：将原 `.alix` 压缩包扩展融合为进程内原生模块（`BuiltInCatalog` v0.4.13 与 `node:vm` 沙箱化的 `BuiltInSourceEngine` + SHA-256 校验），覆盖多平台搜索、榜单、歌单、封面、歌词与热评，零外置安装门槛。
- **系统级双时间尺度评分与紧急度感知对冲竞速**：采用 7 天慢记忆 + 30 分钟快健康窗口、连续失败指数退避（`30s → 2m → 10m → 30m → 2h`）与跨音质平台先验评分；前台切歌/临近尾声的紧急模式自动启用「3 路目标高音质 + 1.5s 延迟 2 路降质对冲」，后台预加载稳态取高音质，同一曲目高音质落盘自动去重淘汰低音质缓存。
- **4 级预加载 + 进度无缝续播**：支持播放队列下一曲、歌单/榜单首曲自动预热；点击进入正在预缓存的歌曲时直接承接已有下载流，避免从头重新拉取。
- **单曲统一资源包（Track Bundle）**：全局共享最高 **20 GiB** 音频 LRU 缓存，关联管理同一首歌的音频、播放链接、封面、歌词与热评第 1 页；支持 **30 天 TTL** 自动过期与单曲/全局原子清理，并可在「设置 → 资源缓存」中按完备度（`音频`/`封面`/`歌词`/`热评`）可视化检索与清理。

### 3. 沉浸式播放详情与听歌体验
- **常驻对角慢漂乐评墙**：播放详情页背景常驻多行衬线乐评卡片，沿左下 → 右上缓慢错列漂移；内置 **280 ms 悬停驻留缓冲**（快速划过不误停、停驻后平滑减速停顿并高亮聚焦，点击直达完整评论），且穿透歌词区透明留白而不影响歌词滚轮滚动与拖拽定位。
- **封面下方编辑精选乐评**：热门乐评随歌曲预加载一并缓存，打开详情页 0 ms 呈现精选轮播卡。
- **跨平台同步歌词兜底**：当主源缺少带逐行时间轴的同步歌词时，自动按歌名与歌手在其余平台兜底匹配。
- **双 `<audio>` 等功率交叉淡入淡出**：支持在设置中配置 `关闭 / 2s / 4s / 6s` 等功率正余弦曲线无缝切歌，消除切歌空档与中段音量凹陷。
- **月度听歌专栏**：发现页自动汇总本设备当月听歌时长、播放次数、最常听艺人及 Top 10 曲目，支持「一键播放整榜」。

### 4. 全平台独立运行（Desktop · Web · Android）
- **无账号、免密按设备隔离**：无需注册、无需密码，按设备自动生成隔离的本地 SQLite 数据库（歌单、播放历史与月度听歌统计互不干扰），同时全局共享音频与元数据缓存以最大化命中率。
- **独立运行 Android ARM64 客户端**：不依赖外部自建服务器，通过 JNI 内嵌 Node.js 运行时与交叉编译的原生 SQLite，在手机本地完整复用音源竞速、预加载与 20 GiB 缓存引擎；内置前台播放保活、通知栏/锁屏 `MediaSession` 联动、进程级 WebView 复用秒开与窄屏/音效弹窗适配。

---

## 系统架构

```mermaid
flowchart LR
  UI["view-main & view-lyric<br/>(Svelte 5 · 温纸墨色界面)"]
  Host["Desktop (Electron) / Web Server / Android (Embedded Node)"]
  Catalog["BuiltInCatalog<br/>(搜索 / 榜单 / 歌单 / 封面 / 歌词 / 热评)"]
  Sources["BuiltInSourceEngine<br/>(node:vm 沙箱 · 多源竞速与评分)"]
  Prefetch["TrackPrefetch + PrepareHost<br/>(4 级预热 · 跨平台歌词兜底)"]
  Cache["SharedDownloadCache (20 GiB LRU)<br/>+ UnifiedTrackCacheStore (30d TTL)"]
  DB["Per-Device SQLite<br/>(歌单 / 历史 / 月度听歌统计)"]

  UI <--> Host
  Host --> Catalog
  Host --> Sources
  Host --> Prefetch
  Prefetch --> Catalog
  Prefetch --> Sources
  Prefetch --> Cache
  Host --> Cache
  Host --> DB
```

### 目录结构

```text
.
├── packages/
│   ├── desktop/        # Electron 桌面端主进程、Preload 与窗口管理（macOS / Windows / Linux）
│   ├── web-server/     # Node.js 自托管 Web 服务端（HTTP / WebSocket / 免密设备配对）
│   ├── android/        # 独立离线 Android 客户端（JNI 内嵌 Node.js、前台保活、MediaSession 与复用 WebView）
│   ├── view-main/      # Svelte 5 主界面（温纸墨色排版、黑胶唱盘、乐评墙、歌词诗笺、双轨 Crossfade）
│   ├── view-lyric/     # 独立歌词视图
│   └── shared/
│       ├── app/        # 核心业务：catalog、sources、cache、proxyServer、resources、dbService
│       ├── common/     # 跨端共享常量、默认配置与工具函数
│       ├── theme/      # 主题 Design Tokens 与校验测试
│       ├── i18n/       # 多语言文案（zh-cn / zh-tw / en-us）
│       └── scripts/    # 双端构建、统一测试入口、Canary 验收与生产发布脚本
└── docs/
    ├── ARCHITECTURE.md # 架构与数据流详解
    └── DEPLOY.md       # 自托管部署与运维指南
```

更多架构细节请参阅 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

---

## 快速开始

### 环境要求
- **Node.js** `>= 22.12.0`（推荐 22 / 24 LTS）
- **pnpm** `10.x`（仓库已通过 `packageManager` 声明）

### 安装依赖

```bash
pnpm install
```

### 本地开发

```bash
# 启动 Electron 桌面端开发模式
pnpm dev:desktop

# 启动 Web 服务端 + 前端开发模式
pnpm dev:web
```

### 测试、类型检查与构建

```bash
# 运行全部单元测试与集成测试（tsx + node:test）
pnpm test

# 对 view-main 与 view-lyric 执行 Svelte/TypeScript 类型检查
pnpm check:types

# 同时构建 Desktop 与 Web Server 产物
pnpm build:all

# 打包 macOS Apple Silicon (arm64) DMG
pnpm -F @shared/scripts build:desktop:mac

# 打包 Windows x64 安装包
pnpm -F @shared/scripts build:desktop:win

# 打包独立运行 Android ARM64 APK（需配置 ANDROID_HOME 与 NDK 27+）
pnpm build:android

# 构建 Web 产物并执行隔离 Canary 端到端健康检查与主题 Token 审计
pnpm test:canary
```

也可直接前往 [**Releases**](https://github.com/ShaoLongFei/any-listen/releases) 下载已编译好的 macOS、Windows 与 Android 安装包。

---

## 服务端部署

仓库内置原子化生产发布脚本 [packages/shared/scripts/deploy-web-release.sh](./packages/shared/scripts/deploy-web-release.sh)，支持隔离目录构建、离线数据快照备份、持久化 pnpm 缓存加速、Canary 冒烟验证与失败自动回滚：

```bash
bash packages/shared/scripts/deploy-web-release.sh <40-char-commit-sha>
```

完整的 systemd 配置、目录布局、反向代理与回滚步骤请查阅 [docs/DEPLOY.md](./docs/DEPLOY.md)；如需容器化部署也可参考 [docs/docker-server_zh.md](./docs/docker-server_zh.md)。

---

## 致谢与开源协议

### 致谢（Acknowledgments）
- 本项目基于开源项目 [**any-listen/any-listen**](https://github.com/any-listen/any-listen) 进行深度改造，衷心感谢原作者及所有贡献者奠定的优秀跨平台基础与开源精神。

### 开源协议（License）
- 本项目继续遵循原项目的 **GNU Affero General Public License (AGPL) v3.0** 及其附加条款：
  - 未经原作者书面许可，严禁用于任何商业用途。
  - 完整条款请参阅 [LICENSE](./LICENSE)。
