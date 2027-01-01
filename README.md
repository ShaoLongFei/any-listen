<div align="center">

<p>
  <a href="https://github.com/ShaoLongFei/koda">
    <img height="92" src="./docs/images/header-logo.svg" alt="Koda Logo" />
  </a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/ShaoLongFei/koda">
    <img height="72" src="./docs/images/header-name.svg" alt="Koda" />
  </a>
</p>

<h3>让每一刻，恰逢其声 · Every moment, in tune.</h3>

<p>
  <strong>Koda（声章）</strong>是一款跨端私人音乐空间与自托管 Web 服务，<br/>
  将<strong>五大平台聚合、秒开无断流播放、专业音效调校、全端离线下载、16 套多材质与 IP 皮肤</strong>及<strong>沉浸黑胶乐评墙</strong>融为一体。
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
  <img src="https://img.shields.io/badge/Platforms-Desktop%20%C2%B7%20Web%20%C2%B7%20Android-5B34E8?style=flat-square" alt="Desktop · Web · Android" />
  <img src="https://img.shields.io/badge/Skins-6%20%E8%B4%A8%E6%84%9F%20%2B%2010%20IP%20%E8%81%94%E5%90%8D-E13279?style=flat-square" alt="16 套风格与 IP 皮肤" />
  <img src="https://img.shields.io/badge/Stack-Svelte%205%20%C2%B7%20Electron%20%C2%B7%20Node.js%20%C2%B7%20Flutter-2B253A?style=flat-square" alt="Tech Stack" />
  <img src="https://img.shields.io/badge/License-AGPL%20v3.0%20(Non--Commercial)-52684d?style=flat-square" alt="License" />
</p>

<p>
  <a href="#产品一览">产品一览</a> ·
  <a href="#功能体验">功能体验</a> ·
  <a href="#三端能力矩阵">三端能力</a> ·
  <a href="#系统架构">系统架构</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#服务端部署">服务端部署</a> ·
  <a href="https://github.com/ShaoLongFei/koda/releases">下载安装包</a> ·
  <a href="#致谢与开源协议">致谢与协议</a>
</p>

<br/>

<img src="./docs/images/showcase-hero.webp" alt="Koda 极光暗夜旗舰跨端全景：Desktop 发现音乐与 Android 私人漫游" width="100%" />

</div>

---

> **项目渊源**：**Koda** 取自乐理术语 *Coda*（乐章尾声中独立绽放的一段华彩）。项目最初基于开源项目 [**any-listen/any-listen**](https://github.com/any-listen/any-listen) 深度重构与二次开发，现已解除 Fork 独立演进：在保留 Desktop + Web 双端架构的基础上，打造了**零服务器依赖的独立 Android ARM64 客户端**，并完成了品牌重塑、多材质/IP 换肤体系、底层预缓存与离线下载引擎、多源竞速评分及全平台乐评墙的全面升级。向原项目作者及开源社区致以诚挚敬意。

---

## 产品一览

<table>
  <tr>
    <td width="33%" valign="top">
      <strong>🖥️ 全端独立 · 零配置直达</strong><br/>
      覆盖 macOS / Windows / Linux 桌面端、自托管免密 Web 服务与零依赖独立 Android 客户端；按设备隔离歌单与听歌统计，全局共享缓存。
    </td>
    <td width="33%" valign="top">
      <strong>🌐 五大平台 · 多源竞速秒开</strong><br/>
      原生融合酷狗、酷我、网易云、企鹅、咪咕全曲库目录；双时间尺度音源评分 + 跨平台并行竞速 + VIP 试听片段自动拦截，告别卡顿断流。
    </td>
    <td width="33%" valign="top">
      <strong>🎨 16 套风格 &amp; 10 大 IP 联名</strong><br/>
      6 套多材质设计主题（玻璃 / 暖纸 / 黑胶 / 磁带）+ 10 套 IP 联名插画与专属 Q 版导航角色，全端通过 WCAG AA 对比度校验。
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <strong>🎛️ 专业音效 · 听感无缝均衡</strong><br/>
      内置全端统一的 <strong>JamesDSP</strong> 音效与 EQ 调校、<code>-14 LUFS</code> 响度归一化及 <code>2s / 4s / 6s</code> 等功率交叉淡入淡出，切歌顺滑无音量落差。
    </td>
    <td width="33%" valign="top">
      <strong>⬇️ 离线下载 · 10 GiB 智能缓存</strong><br/>
      全端支持单曲与歌单离线下载、全局去重与断点恢复；配合 4 级预测性预加载与 10 GiB LRU 缓存池，已缓存曲目 0 ms 即点即响。
    </td>
    <td width="33%" valign="top">
      <strong>💿 沉浸黑胶 · 全平台乐评共振</strong><br/>
      带唱臂旋转黑胶、逐字高亮同步歌词（支持跨平台歌词兜底）、常驻慢漂乐评墙、全平台热评 Top 50 聚合，以及一键导出 2× 歌词诗笺。
    </td>
  </tr>
</table>

---

## 功能体验

### 01 · 沉浸黑胶声场与全平台乐评墙
> **听见旋律，也读见每一首歌背后的故事。**

- **旋转黑胶与逐字歌词**：默认采用带唱臂的旋转黑胶唱盘视图（可在设置中切换经典唱片封套），配合居中平衡进度条与跨平台同步歌词自动兜底，随时进入沉浸听歌状态。
- **常驻对角慢漂乐评墙 + 全平台热评 Top 50**：桌面端背景常驻多行衬线乐评卡片缓慢错列漂移，内置 **280 ms 悬停驻留停顿**（快划不误触、停驻即聚焦阅读）与封面下方「编辑精选 · 乐评」轮播卡；移动端一键聚合多平台热评 Top 50，随歌曲预加载 0 ms 呈现。
- **音效、倍速、下载与歌词诗笺触手可及**：底栏直达 JamesDSP 音效调校、倍速播放、离线下载与全量评论抽屉，并内置「歌词诗笺」生成器，挑选动人词句一键导出 2× 高清 PNG 卡片。

<p align="center">
  <img src="./docs/images/showcase-vinyl-comments.webp" alt="Koda 沉浸黑胶播放详情页：旋转黑胶、逐字歌词、常驻多行乐评墙与移动端全平台热评 Top 50" width="100%" />
</p>

---

### 02 · 五大平台一站聚合 · 榜单与歌单全景
> **一个入口，打通全网曲库、热榜与精选歌单。**

- **原生融合目录与音源引擎**：内置 `BuiltInCatalog` 与沙箱化 `BuiltInSourceEngine`（SHA-256 校验），零外置插件安装门槛，覆盖酷狗、酷我、网易云、企鹅、咪咕五大平台的搜索、榜单、分类歌单、封面、歌词与热评。
- **系统级多源竞速与防试听拦截**：结合 7 天慢记忆 + 30 分钟快健康窗口、指数退避与跨平台先验评分；主源超时或命中试听片段时自动并行发起跨平台替代竞速，配合 M4A 尾置 `moov` 并行 Range 预读与上游 `Content-Length` 透传，实现真正的边下边播。
- **全局命令面板与月度听歌专栏**：桌面/Web 端支持跨平台聚合去重搜索与 `Cmd / Ctrl + K` 快捷命令面板；发现页自动汇总本设备月度听歌时长、最常听艺人及 Top 10 曲目，一键播放整榜。

<p align="center">
  <img src="./docs/images/showcase-multiplatform.webp" alt="Koda 五大平台聚合：桌面端排行榜、桌面端歌单广场与移动端歌单广场" width="100%" />
</p>

---

### 03 · 独立运行 Android 客户端 · 私人漫游与随身乐库
> **无需自建服务器，装上即用的原生级移动听歌伴侣。**

- **纯本地引擎零依赖运行**：基于 Flutter + 无 JIT QuickJS + 本地 SQLite WAL + 原生 `just_audio` / Media3 ExoPlayer 引擎，脱离服务端即可完整运行搜索、榜单、歌单、全平台热评与离线下载。
- **私人漫游无限电台**：根据你的收藏、完播与红心偏好实时共现选歌，提供 **默认 / 熟悉 / 探索** 三种口味模式，后台自动预热下一首，切歌零等待。
- **离线下载与零延迟缓存策略**：统一管理单曲与歌单离线下载及本地缓存占用；已缓存曲目优先 0 ms 直出播放，高音质在后台静默拉取升级，彻底消除地铁/弱网环境下的起播卡顿，并集成全端统一的 JamesDSP 音效与多厂商后台保活引导。

<p align="center">
  <img src="./docs/images/showcase-mobile-trio.webp" alt="Koda 独立运行 Android 客户端：收藏与我的下载、私人漫游电台、全平台热评 Top 50" width="100%" />
</p>

---

### 04 · 16 套多材质换肤 & 10 大 IP 联名视觉
> **从暗夜极光到二次元世界，每一次切换都是焕然一新的听歌空间。**

- **6 套无重叠质感风格**：**声章极光 · 夜**（默认暗色丝绸玻璃）、**声章极光 · 昼**（晨曦柔雾玻璃）、**唱片月刊**（棉质暖纸衬线）、**深夜黑胶**（暗房香槟金）、**松雾琉璃**（清透植物玻璃）、**工业磁带**（哑光炭黑等宽），支持原子级无闪烁瞬切。
- **10 套 IP 联名主题**：内置**海绵宝宝、哆啦A梦、王者荣耀、凡人修仙传、宫崎骏、皮卡丘、星穹铁道、海贼王、原神、炉石传说**，不仅重塑全套主题色板与专属插画背景，更配备全套 **Q 版角色导航图标**（含发现、榜单、歌单、喜欢、历史与「我的下载」专属图标）。
- **严谨的可读性工程**：全部 16 套皮肤由 `@koda/theme` 单一真源生成，自动化单测校验每一套皮肤在深浅模式下的 **WCAG AA（≥ 4.5:1）** 文本对比度。

<p align="center">
  <img src="./docs/images/showcase-skins.webp" alt="Koda 16 套多材质与 10 大 IP 联名皮肤：哆啦A梦晴空蓝、海贼王暖纸红金与外观与皮肤选择器" width="100%" />
</p>

---

## 三端能力矩阵

| 能力维度 | Desktop（Electron） | Web（自托管服务） | Android（独立 Flutter） |
| :--- | :---: | :---: | :---: |
| 五大平台曲库（搜索 / 榜单 / 歌单 / 热评） | ✓ | ✓ | ✓ |
| 多源竞速评分 / VIP 试听自动拦截 / 预测预加载 | ✓ | ✓ | ✓ |
| 私人漫游无限电台（默认 / 熟悉 / 探索） | ✓ | ✓ | ✓ |
| 16 套多材质 & 10 大 IP 联名皮肤（含 Q 版图标） | ✓ | ✓ | ✓ |
| 专业音效调校（JamesDSP / EQ / `-14 LUFS` 响度均衡） | ✓ | ✓ | ✓ |
| 单曲与歌单离线下载 / 本地缓存管理 | ✓ | ✓ | ✓ |
| 黑胶唱盘 / 逐字歌词 / 跨平台歌词兜底 | ✓ | ✓ | ✓ |
| 常驻对角乐评墙 / 全平台热评 Top 50 | ✓ | ✓ | ✓（Top 50 聚合） |
| 零账号免密 · 按设备数据隔离 | ✓ | ✓ | ✓（纯本地独立） |

---

## 系统架构

```mermaid
flowchart LR
  UI["view-main & view-lyric<br/>(Svelte 5 · 16 套多皮肤界面)"]
  Host["Desktop (Electron) / Web Server"]
  Mobile["Mobile (Flutter + QuickJS)<br/>(零服务器独立引擎 / Media3 / JamesDSP)"]
  Catalog["BuiltInCatalog<br/>(搜索 / 榜单 / 歌单 / 封面 / 歌词 / 热评)"]
  Sources["BuiltInSourceEngine<br/>(node:vm 沙箱 · 多源竞速与评分)"]
  Prefetch["TrackPrefetch + PrepareHost<br/>(4 级预热 · 跨平台歌词兜底)"]
  Cache["SharedDownloadCache (10 GiB LRU)<br/>+ UnifiedTrackCacheStore (30d TTL)"]
  DB["Per-Device SQLite<br/>(歌单 / 历史 / 下载 / 月度统计)"]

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

<details>
<summary><strong>展开查看仓库目录结构与核心工程文档</strong></summary>

```text
.
├── packages/
│   ├── desktop/        # Electron 桌面端主进程、Preload 与窗口管理（macOS / Windows / Linux）
│   ├── web-server/     # Node.js 自托管 Web 服务端（HTTP / WebSocket / 免密设备隔离）
│   ├── mobile/         # 独立运行 Flutter Android 客户端（QuickJS、Material 3 换肤、JamesDSP、后台保活）
│   ├── view-main/      # Svelte 5 主界面（16 套皮肤、黑胶唱盘、乐评墙、歌词诗笺、JamesDSP / Crossfade）
│   ├── view-lyric/     # 独立歌词视图
│   └── shared/
│       ├── app/        # 核心业务：catalog、sources、cache、proxyServer、resources、dbService、download
│       ├── host-core/  # Desktop 与 Web Server 统一的 Preload、IPC、扩展编排与业务 Host 共享层
│       ├── common/     # 跨端共享常量、默认配置与工具函数
│       ├── contracts/  # 跨端常量与接口契约校验
│       ├── theme/      # 16 套皮肤 Design Tokens 单一真源、自动生成脚本与 WCAG AA 对比度校验测试
│       ├── i18n/       # 多语言文案（zh-cn / zh-tw / en-us）
│       └── scripts/    # 多端构建、统一测试与覆盖率、Canary E2E 验收与原子化发布脚本
└── docs/
    ├── ARCHITECTURE.md # 系统架构与数据流详解
    ├── DEPLOY.md       # 自托管部署、systemd 与自动回滚运维指南
    └── images/         # 品牌标识与 README 宣发视觉资产
```

更多架构设计细节请参阅 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

</details>

---

## 快速开始

### 直接下载安装包
可前往 [**GitHub Releases**](https://github.com/ShaoLongFei/koda/releases) 获取预编译好的 **macOS（Apple Silicon DMG）**、**Windows（x64）** 与 **Android（ARM64 APK）** 安装包。

### 本地源码开发
- **环境要求**：`Node.js >= 22.12.0`（推荐 22 / 24 LTS）· `pnpm 10.x`

```bash
# 1. 安装依赖
pnpm install

# 2. 启动 Electron 桌面端开发模式
pnpm dev:desktop

# 3. 启动自托管 Web 服务端 + 前端开发模式
pnpm dev:web
```

<details>
<summary><strong>展开查看测试、覆盖率、类型检查与多端打包命令</strong></summary>

```bash
# 运行全部 Node / TypeScript 单元测试与集成测试（tsx + node:test）
pnpm test

# 运行 Node / TypeScript 测试并生成 LCOV 覆盖率报告与徽章 JSON
pnpm test:coverage

# 运行全端（Node/TS + Flutter Mobile）单元测试并生成合并覆盖率报告
pnpm test:coverage:all

# 对全仓库工作区包执行 TypeScript / Svelte 类型检查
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

> **自动化质量与覆盖率门禁**：每次推送至 `main` 分支时，GitHub Actions（[ci.yml](./.github/workflows/ci.yml)）会自动运行 Node/TS（V8 原生 LCOV）与 Flutter（`flutter test --coverage`）双端测试，在 Job Summary 输出分包覆盖率明细，并自动刷新 `badges` 分支上的 Shields.io 动态覆盖率徽章。

</details>

---

## 服务端部署

仓库内置原子化生产发布脚本 [packages/shared/scripts/deploy-web-release.sh](./packages/shared/scripts/deploy-web-release.sh)，支持隔离目录构建、离线数据快照备份、持久化 pnpm 缓存加速、Canary 冒烟验收与失败自动回滚：

```bash
bash packages/shared/scripts/deploy-web-release.sh <40-char-commit-sha>
```

完整的 systemd 配置、目录布局、反向代理与回滚手册请参阅 [docs/DEPLOY.md](./docs/DEPLOY.md)；如需容器化部署可参考 [docs/docker-server_zh.md](./docs/docker-server_zh.md)。

---

## 致谢与开源协议

### 致谢（Acknowledgments）
- 本项目基于开源项目 [**any-listen/any-listen**](https://github.com/any-listen/any-listen) 进行深度改造与独立演进，衷心感谢原作者及所有贡献者奠定的优秀跨平台基础与开源精神。

### 开源协议（License）
- 本项目继续遵循原项目的 **GNU Affero General Public License (AGPL) v3.0** 及其附加条款：
  - 未经原作者书面许可，严禁用于任何商业用途。
  - 完整条款请参阅 [LICENSE](./LICENSE)。
