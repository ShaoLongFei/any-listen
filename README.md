<div align="center">

<p>
  <a href="https://github.com/ShaoLongFei/koda">
    <img height="96" src="./docs/images/header-logo.svg" alt="Koda Logo" />
  </a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/ShaoLongFei/koda">
    <img height="76" src="./docs/images/header-name.svg" alt="Koda" />
  </a>
</p>

<h3>让每一刻，恰逢其声 · Every moment, in tune.</h3>

<p>
  <strong>Koda</strong>（声章）是一款跨平台私人音乐空间与自托管 Web 服务，专注<strong>秒开播放、流畅无断流、沉浸乐评与零配置纯净听歌体验</strong>。
</p>

<p>
  <a href="https://github.com/ShaoLongFei/koda/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/ShaoLongFei/koda/ci.yml?branch=main&style=flat-square&label=CI" alt="CI Status" />
  </a>
  <a href="https://github.com/ShaoLongFei/koda/actions/workflows/ci.yml">
    <img src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/ShaoLongFei/koda/badges/coverage-total.json&style=flat-square" alt="Unit Test Coverage" />
  </a>
  <a href="https://github.com/ShaoLongFei/koda/actions/workflows/ci.yml">
    <img src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/ShaoLongFei/koda/badges/coverage-node.json&style=flat-square" alt="Node/TS Test Coverage" />
  </a>
  <a href="https://github.com/ShaoLongFei/koda/actions/workflows/ci.yml">
    <img src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/ShaoLongFei/koda/badges/coverage-mobile.json&style=flat-square" alt="Flutter Test Coverage" />
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/Skins-16%20%E5%A5%97%E9%A3%8E%E6%A0%BC%E4%B8%8E%20IP%20%E7%9A%AE%E8%82%A4-E13279?style=flat-square" alt="16 套风格与 IP 皮肤" />
  <img src="https://img.shields.io/badge/Targets-Desktop%20%C2%B7%20Web%20%C2%B7%20Android-5B34E8?style=flat-square" alt="Desktop · Web · Android" />
  <img src="https://img.shields.io/badge/Stack-Svelte%205%20%C2%B7%20Electron%20%C2%B7%20Node.js%20%C2%B7%20Flutter-2B253A?style=flat-square" alt="Tech Stack" />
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

> **项目说明**：**Koda** 源自乐理术语 *Coda*（乐章尾声中独立绽放的一段华彩），最初基于开源项目 [**any-listen/any-listen**](https://github.com/any-listen/any-listen) 深度重构与二次开发，现已解除 Fork 独立演进。在保留 Desktop + Web 双端架构的基础上，扩展了**完全独立运行的 Android ARM64 客户端**，并围绕个人与家庭听歌场景进行了全面视觉重塑、底层缓存/预加载重构、多源竞速评分升级与原生音源融合。向原项目作者与开源社区致以诚挚敬意。

---

## 界面预览

### 歌单广场
> 温纸墨色杂志感排版、多平台歌单聚合、居中进度条与底部实时歌词提示。

<p align="center">
  <img src="./docs/images/screenshot-songlist.png" alt="Koda 歌单广场" width="100%" />
</p>

### 播放详情 · 逐字同步歌词 + 常驻多行乐评墙
> 唱片封面、封面下方「编辑精选 · 乐评」轮播卡、背景左下 → 右上慢速对角漂移多行乐评墙（支持 280 ms 悬停驻留停顿与聚焦阅读），与右侧逐字高亮同步歌词自然融合。

<p align="center">
  <img src="./docs/images/screenshot-play-detail.png" alt="Koda 播放详情页（歌词与乐评墙）" width="100%" />
</p>

---

## 核心特性

### 1. 多材质换肤与 IP 联名视觉系统
- **16 套精选皮肤（全端 WCAG AA 对比度校验）**：内置 **6 套无重叠风格主题**（声章极光 · 夜〔默认暗色玻璃〕、声章极光 · 昼〔浅色极光玻璃〕、唱片月刊〔暖纸衬线〕、深夜黑胶〔暖暗黑胶香槟金〕、松雾琉璃〔清透植物玻璃〕、工业磁带〔哑光炭黑等宽〕）与 **10 套 IP 联名皮肤**（海绵宝宝、哆啦A梦、王者荣耀、凡人修仙传、宫崎骏、皮卡丘、星穹铁道、海贼王、原神、炉石传说），配备专属背景与导航 Q 版角色贴纸图标（含「我的下载」专属图标），支持玻璃/纸张/模拟多材质体系与原子级无闪烁切换。
- **黑胶唱盘与歌词诗笺**：播放详情页默认采用带唱臂的旋转黑胶唱盘视图（可在设置中切换回唱片封套样式），并内置「歌词诗笺」生成器，支持挑选歌词段落一键导出 2× 高清 PNG 卡片。
- **专注在线音源与本地缓存**：Web 默认全屏免密直达，全面移除本地音乐扫描、WebDAV 与远程列表等冗余入口，只保留纯粹的在线音源聚合与本地缓存听歌体验。
- **居中进度条**：底栏播放条采用「当前时间 — 居中进度条 — 总时长」布局，操作直观平衡。

### 2. 秒开播放、多源竞速与全链路预缓存
- **原生融合目录与音源引擎**：将原 `.alix` 压缩包扩展融合为进程内原生模块（`BuiltInCatalog` v0.4.13 与 `node:vm` 沙箱化的 `BuiltInSourceEngine` + SHA-256 校验），覆盖多平台搜索、榜单、歌单、封面、歌词与热评，零外置安装门槛。
- **系统级双时间尺度评分与并行跨平台竞速**：采用 7 天慢记忆 + 30 分钟快健康窗口、连续失败指数退避（`30s → 2m → 10m → 30m → 2h`）与跨音质平台先验评分；5 秒主平台竞速超时或被试听/异常拦截时自动并行启动跨平台替代搜索（总超时 10 秒后平滑切下一首），支持 M4A 尾置 `moov` 并行 Range 预读、上游 `Content-Length` 透传边下边播，并结合平台级时长/体积门槛与二进制音频头时长探测彻底拦截 VIP 试听片段。
- **预测性无缝预加载 + 全端离线下载**：支持播放队列 0 ms 预测性无缝衔接与 4 级预热；全端（Desktop · Web · Android）内置全局去重、引用计数 GC、断点恢复与歌单自动同步的离线下载系统，离线音频/封面/歌词播放最高优先级直出。
- **单曲统一资源包与可视化缓存管理**：全局共享最高 **10 GiB** 音频 LRU 缓存，关联管理同一首歌的音频、播放链接、封面、歌词与热评第 1 页；支持 **30 天 TTL** 自动过期、SWR 扇形图秒开展示与单曲/全局原子清理。

### 3. 沉浸式播放详情与听歌体验
- **常驻对角慢漂乐评墙**：播放详情页背景常驻多行衬线乐评卡片，沿左下 → 右上缓慢错列漂移；内置 **280 ms 悬停驻留缓冲**（快速划过不误停、停驻后平滑减速停顿并高亮聚焦，点击直达完整评论），且穿透歌词区透明留白而不影响歌词滚轮滚动与拖拽定位。
- **封面下方编辑精选乐评**：热门乐评随歌曲预加载一并缓存，打开详情页 0 ms 呈现精选轮播卡。
- **跨平台同步歌词兜底**：当主源缺少带逐行时间轴的同步歌词时，自动按歌名与歌手在其余平台兜底匹配。
- **双 `<audio>` 等功率交叉淡入淡出与 `-14 LUFS` 响度均衡**：支持在设置中配置 `关闭 / 2s / 4s / 6s` 等功率正余弦曲线无缝切歌与全端统一的 `-14 LUFS` 响度归一化，消除切歌空档与不同曲目音量落差。
- **跨平台聚合搜索与全局命令面板**：支持跨平台聚合去重搜索及桌面/Web 端 `Cmd / Ctrl + K` 全局快捷命令面板；设置中心采用分组导航、卡片化分区与音源健康/SLO 诊断视图。
- **月度听歌专栏**：发现页自动汇总本设备当月听歌时长、播放次数、最常听艺人及 Top 10 曲目，支持「一键播放整榜」。

### 4. 全平台独立运行（Desktop · Web · Android）
- **无账号、免密按设备隔离**：无需注册、无需密码，按设备自动生成隔离的本地 SQLite 数据库（歌单、播放历史与月度听歌统计互不干扰），同时全局共享音频与元数据缓存以最大化命中率。
- **独立运行 Android ARM64 客户端（Flutter + QuickJS）**：零服务器依赖，采用纯 Dart + 无 JIT QuickJS + 本地 SQLite WAL + 原生 `just_audio` / Media3 ExoPlayer 引擎，内置全端统一的 JamesDSP 音效引擎、私人漫游电台、多厂商后台保活引导与本地崩溃/ANR 诊断。

---

## 系统架构

```mermaid
flowchart LR
  UI["view-main & view-lyric<br/>(Svelte 5 · 多皮肤界面)"]
  Host["Desktop (Electron) / Web Server"]
  Mobile["Mobile (Flutter + QuickJS)<br/>(独立本地引擎 / Media3 / JamesDSP)"]
  Catalog["BuiltInCatalog<br/>(搜索 / 榜单 / 歌单 / 封面 / 歌词 / 热评)"]
  Sources["BuiltInSourceEngine<br/>(node:vm 沙箱 · 多源竞速与评分)"]
  Prefetch["TrackPrefetch + PrepareHost<br/>(4 级预热 · 跨平台歌词兜底)"]
  Cache["SharedDownloadCache (10 GiB LRU)<br/>+ UnifiedTrackCacheStore (30d TTL)"]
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
  Mobile -. 同步内置目录与音源脚本 .-> Catalog
```

### 目录结构

```text
.
├── packages/
│   ├── desktop/        # Electron 桌面端主进程、Preload 与窗口管理（macOS / Windows / Linux）
│   ├── web-server/     # Node.js 自托管 Web 服务端（HTTP / WebSocket / 免密设备配对）
│   ├── mobile/         # 独立离线 Flutter 客户端（QuickJS、Material 3 皮肤系统、JamesDSP、后台保活）
│   ├── view-main/      # Svelte 5 主界面（多皮肤系统、黑胶唱盘、乐评墙、歌词诗笺、JamesDSP / Crossfade）
│   ├── view-lyric/     # 独立歌词视图
│   └── shared/
│       ├── app/        # 核心业务：catalog、sources、cache、proxyServer、resources、dbService、download
│       ├── host-core/  # Desktop 与 Web Server 统一的 Preload、IPC、扩展编排与业务 Host 共享层
│       ├── common/     # 跨端共享常量、默认配置与工具函数
│       ├── contracts/  # 跨端常量与接口契约校验
│       ├── theme/      # 主题与 16 套皮肤 Design Tokens 单一真源、自动生成脚本与对比度校验测试
│       ├── i18n/       # 多语言文案（zh-cn / zh-tw / en-us）
│       └── scripts/    # 双端构建、统一测试入口、Canary/E2E 验收与自动回滚发布脚本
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

### 测试、覆盖率、类型检查与构建

```bash
# 运行全部 Node / TypeScript 单元测试与集成测试（tsx + node:test）
pnpm test

# 运行 Node / TypeScript 测试并生成 LCOV 覆盖率报告与徽章 JSON
pnpm test:coverage

# 运行全端（Node/TS + Flutter Mobile）单元测试并生成合并覆盖率报告
pnpm test:coverage:all

# 对全仓库 7 个工作区包执行 TypeScript / Svelte 类型检查
pnpm check:types

# 同时构建 Desktop 与 Web Server 产物
pnpm build:all

# 打包 macOS Apple Silicon (arm64) DMG
pnpm -F @shared/scripts build:desktop:mac

# 打包 Windows x64 安装包
pnpm -F @shared/scripts build:desktop:win

# 打包独立运行 Android ARM64 APK（Flutter + QuickJS）
pnpm build:android

# 构建 Web 产物并执行隔离 Canary 端到端健康检查与主题 Token 审计
pnpm test:canary
```

> **自动化覆盖率说明**：每次推送到 `main` 分支时，GitHub Actions（[ci.yml](./.github/workflows/ci.yml)）会自动运行 Node/TS（V8 原生 LCOV）与 Flutter（`flutter test --coverage`）双端测试套件，在 Job Summary 中输出分包覆盖率明细，并自动更新 `badges` 分支上的 Shields.io 动态徽章数据（当前基线：Node/TS **74.8%** · Flutter **71.9%** · 合并总计 **73.7%**）。

也可直接前往 [**Releases**](https://github.com/ShaoLongFei/koda/releases) 下载已编译好的 macOS、Windows 与 Android 安装包。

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
