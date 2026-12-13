<h1 align="center">
  <img src="./src-tauri/icons/icon.png" alt="Clash" width="128" />
  <br>
  Clash Verge Rev + ProxyBridge
  <br>
</h1>

<h3 align="center">
基于 <a href="https://github.com/clash-verge-rev/clash-verge-rev">Clash Verge Rev</a> 集成 <a href="https://github.com/InterceptSuite/ProxyBridge">ProxyBridge</a> 的 Windows 应用级分流代理客户端。
</h3>

## ✨ 本分支新增特性（App Proxy / 应用代理）

本仓库基于 **Clash Verge Rev v2.6.0**，原生集成 **ProxyBridge + WinDivert** 驱动级透明代理能力，无需开启全局 TUN 即可按进程精细化控制代理：

- **按应用分流代理**：支持为指定进程/可执行文件配置 `代理 (Proxy)`、`直连 (Direct)` 或 `拦截 (Block)` 规则，支持 TCP / UDP / TCP+UDP 协议控制。
- **自动对接 Clash 内核**：自动读取并接入当前 Clash Verge Rev 混合代理端口（SOCKS5），开箱即用。
- **运行中进程一键选取**：支持扫描当前正在运行的 Windows 进程列表，或手动浏览选择 `.exe` 程序添加规则。
- **实时流量与连接监控**：按规则和全局维度实时展示上传/下载速率、累计流量与活跃连接数，支持 OSD 悬浮显示开关。

> **注意**：Windows 下启用应用代理（WinDivert 驱动拦截）需要**管理员权限**运行。

## 📦 下载与安装

请前往本仓库 [Releases 页面](https://github.com/Lxs248731733/clash-verge-proxybridge/releases) 下载最新的 Windows x64 NSIS 安装包（`Clash.Verge_2.6.0_x64-setup.exe`）。

## 📖 快速上手 / 操作文档

### 前置准备

1. 前往 [Releases 页面](https://github.com/Lxs248731733/clash-verge-proxybridge/releases) 下载并安装 `Clash.Verge_2.6.0_x64-setup.exe`。
2. 右键以 **管理员权限** 运行 Clash Verge（应用代理依赖 WinDivert 驱动进行底层流量拦截，必须具备管理员权限）。
3. 先导入您的订阅配置，并选择可用的代理节点。

### 第一步：首页网络设置与代理模式配置

![首页网络与代理模式设置](docs/images/home-settings.png)

1. 在左侧导航栏进入 **「首页」**，确认顶部的订阅信息与 **「当前节点」** 已正常选中且连通。
2. 在 **「网络设置」** 卡片中选中 **「系统代理」**，并打开下方开关（**无需开启「虚拟网卡模式 / TUN」**，避免与 WinDivert 底层拦截发生冲突）。
3. 在 **「代理模式」** 卡片中按需选择 **「全局」** 或 **「规则」**（上图演示为 **「全局」** 模式，适用于所有命中流量统一走代理节点的场景）。

### 第二步：开启「应用代理」并添加目标软件进程

![应用代理配置界面](docs/images/app-proxy.png)

1. 在左侧导航栏点击 **「应用代理」** 进入配置界面。
2. 打开顶部左侧卡片的 **「应用代理」总开关**，启用成功后右上角会显示绿色 **「运行中」** 徽标；上方统计卡片将同步显示上游 Clash 混合端口（如 `:7897`）、实时上下行速率、累计流量与活跃连接数。
3. 右侧 **「OSD 设置」** 卡片可按需开启 **「全局流量 OSD」** 或 **「应用窗口 OSD」**，点击 **「编辑」** 可调整悬浮显示配置。
4. 在下方应用代理规则区域，可通过三种方式添加需要强制走代理的程序：
   - **「运行中的进程」**：扫描当前 Windows 正在运行的进程列表，支持关键词搜索后一键加入；
   - **「选择 EXE」**：通过文件选择框直接定位并选取目标软件的 `.exe` 可执行文件；
   - **「+ 手动添加」**：手动输入进程名（例如 `Antigravity.exe`、`language_server.exe`、`agy.exe` 等），选择匹配动作（`PROXY` 走代理 / `DIRECT` 直连 / `BLOCK` 拦截）以及协议范围（`TCP + UDP` / `TCP` / `UDP`）。
5. 每条规则均会实时展示上下行速率、累计流量与活跃连接数，并可通过规则右侧操作按钮进行优先级 **上移 / 下移**、**编辑**、**删除**，或通过独立开关单独启停某条规则。

### 使用提示

- **内置防回环保护**：应用代理引擎已自动内置防回环放行规则，默认放行 `verge-mihomo.exe`、`verge-mihomo-alpha.exe`、`clash-verge.exe` 与 `clash-verge-service.exe`，防止代理死循环。
- **流量统计归属说明**：若目标软件本身已遵循系统代理并直接连接到 `127.0.0.1:7897`，其连接流量会直接进入 Clash 的 **「连接」** 页面统计；而忽略系统代理、直接发起公网连接的流量，则会被 ProxyBridge 驱动拦截并转发至 `:7897`，同时在 **「应用代理」** 页面实时统计显示。

## 🛠️ 从源码构建（Windows）

```powershell
# 1. 拉取仓库及 ProxyBridge 子模块
git clone --recursive https://github.com/Lxs248731733/clash-verge-proxybridge.git
cd clash-verge-proxybridge

# 2. 下载 WinDivert 2.2.2-A 并解压到 third_party/WinDivert-2.2.2-A，编译 ProxyBridgeCore.dll
.\scripts\build-proxybridge-win.ps1 -WinDivertDir .\third_party\WinDivert-2.2.2-A

# 3. 安装依赖、准备内核资源并打包
pnpm i
pnpm run prebuild
pnpm run build:fast
```

---

<p align="center">
  Upstream Languages:
  <a href="./docs/README_en.md">English</a> ·
  <a href="./docs/README_es.md">Español</a> ·
  <a href="./docs/README_fa.md">فارسی</a> ·
  <a href="./docs/README_ja.md">日本語</a> ·
  <a href="./docs/README_ko.md">한국어</a> ·
  <a href="./docs/README_pt.md">Português</a> ·
  <a href="./docs/README_ru.md">Русский</a> ·
  <a href="./README.md">简体中文</a>
</p>

## Preview

| Dark                             | Light                             |
| -------------------------------- | --------------------------------- |
| ![预览](./docs/preview_dark.png) | ![预览](./docs/preview_light.png) |

## Install

请到发布页面下载对应的安装包：[Release page](https://github.com/clash-verge-rev/clash-verge-rev/releases)<br>
Go to the [Release page](https://github.com/clash-verge-rev/clash-verge-rev/releases) to download the corresponding installation package<br>
Supports Windows (x64/x86), Linux (x64/arm64) and macOS 11+ (intel/apple).
支持 Windows (x64/x86)、Linux (x64/arm64) 和 macOS 11+ (intel/apple)。

#### 我应当怎样选择发行版

| 版本        | 特征                                     | 链接                                                                                   |
| :---------- | :--------------------------------------- | :------------------------------------------------------------------------------------- |
| Stable      | 正式版，高可靠性，适合日常使用。         | [Release](https://github.com/clash-verge-rev/clash-verge-rev/releases)                 |
| Alpha(废弃) | 测试发布流程。                           | [Alpha](https://github.com/clash-verge-rev/clash-verge-rev/releases/tag/alpha)         |
| AutoBuild   | 滚动更新版，适合测试反馈，可能存在缺陷。 | [AutoBuild](https://github.com/clash-verge-rev/clash-verge-rev/releases/tag/autobuild) |

#### 安装说明和常见问题，请到 [文档页](https://clash-verge-rev.github.io/) 查看

### TG 频道: [@clash_verge_rev](https://t.me/clash_verge_re)

---

## Promotion

### ✈️ [AI云边 -- 全新架构机场 ClaudeBorder](https://cruise.54678999.xyz/#/register?code=58q5UJZc)

🔥热销中使用本链接注册即送 **3 天免费试用**，每日 **1GB 流量**：👉 [点此注册](https://cruise.54678999.xyz/#/register?code=58q5UJZc)

#### AI云边 -- 全新架构机场。

- 💻 多次**技术迭代后**全新亮相。
- 🗺 全**高速稳定**正价节点。
- 🌏 **海外团队**，不跑路
- 🚀 线路**冗余**设计，**自动化运维**对抗各类封锁
- 👨‍🦲 团队架构师为**大厂**网络架构师
- 💰 极致**稳定**，亲民价**价格**
- 🌐 全面支持**流媒体及各AI访问**
- 🙋 7*12小时真人客服。解决您的各类问题。

🌐 官网：👉 [https://www.claudeborder.com](https://cruise.54678999.xyz/#/register?code=58q5UJZc)

### 🤖 [GPTKefu —— 与 Crisp 深度整合的 AI 智能客服平台](https://gptkefu.com)

- 🧠 深度理解完整对话上下文 + 图片识别，自动给出专业、精准的回复，告别机械式客服。
- ♾️ **不限回答数量**，无额度焦虑，区别于其他按条计费的 AI 客服产品。
- 💬 售前咨询、售后服务、复杂问题解答，全场景轻松覆盖，真实用户案例已验证效果。
- ⚡ 3 分钟极速接入，零门槛上手，即刻提升客服效率与客户满意度。
- 🎁 高级套餐免费试用 14 天，先体验后付费：👉 [立即试用](https://gptkefu.com)
- 📢 智能客服TG 频道：[@crisp_ai](https://t.me/crisp_ai)

---

## Features

- 基于性能强劲的 Rust 和 Tauri 2 框架
- 内置[Clash.Meta(mihomo)](https://github.com/MetaCubeX/mihomo)内核，并支持切换 `Alpha` 版本内核。
- 简洁美观的用户界面，支持自定义主题颜色、代理组/托盘图标以及 `CSS Injection`。
- 配置文件管理和增强（Merge 和 Script），配置文件语法提示。
- 系统代理和守卫、`TUN(虚拟网卡)` 模式。
- 可视化节点和规则编辑
- WebDav 配置备份和同步

### FAQ

Refer to [Doc FAQ Page](https://clash-verge-rev.github.io/faq/windows.html)

### Donation

[捐助Clash Verge Rev的开发](https://github.com/sponsors/clash-verge-rev)

## Development

See [CONTRIBUTING.md](./CONTRIBUTING.md) for more details.

To run the development server, execute the following commands after all prerequisites for **Tauri** are installed:

```shell
pnpm i
pnpm run prebuild
pnpm dev
```

`pnpm dev` runs the desktop app in debug mode against the single Service
channel: an installed service is reused, and an uninstalled one keeps the app
in Sidecar mode. Debug sessions keep their profiles and settings in the
isolated `.dev` application data directory.

## Contributions

Issue and PR welcome!

## Acknowledgement

Clash Verge rev was based on or inspired by these projects and so on:

- [clash-verge-rev/clash-verge-rev](https://github.com/clash-verge-rev/clash-verge-rev): Upstream Clash Verge Rev client.
- [InterceptSuite/ProxyBridge](https://github.com/InterceptSuite/ProxyBridge): Transparent per-application proxy engine for Windows.
- [basil00/WinDivert](https://github.com/basil00/WinDivert): Windows Packet Divert driver.
- [zzzgydi/clash-verge](https://github.com/zzzgydi/clash-verge): A Clash GUI based on tauri. Supports Windows, macOS and Linux.
- [tauri-apps/tauri](https://github.com/tauri-apps/tauri): Build smaller, faster, and more secure desktop applications with a web frontend.
- [Dreamacro/clash](https://github.com/Dreamacro/clash): A rule-based tunnel in Go.
- [MetaCubeX/mihomo](https://github.com/MetaCubeX/mihomo): A rule-based tunnel in Go.
- [Fndroid/clash_for_windows_pkg](https://github.com/Fndroid/clash_for_windows_pkg): A Windows/macOS GUI based on Clash.
- [vitejs/vite](https://github.com/vitejs/vite): Next generation frontend tooling. It's fast!

## Privacy

Clash Verge Rev 不收集任何用户数据，配置与日志仅保存在本地。详见[隐私政策](./PRIVACY.md)。

Clash Verge Rev does not collect any user data; configuration and logs stay on
your own device. See the [Privacy Policy](./PRIVACY.md) for details.

## License

GPL-3.0 License. See [License here](./LICENSE) for details.
