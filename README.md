# ForgeKey

[English](#english) · [简体中文](#简体中文)

> **非官方分支声明**  
> ForgeKey 是 [Oh My Keymint](https://github.com/qwq233/OhMyKeymint) 的非官方衍生版本，
> 与原作者无隶属、赞助或背书关系。项目名称、模块展示名和面板品牌均为 ForgeKey；
> 模块 id 仍保留 `oh_my_keymint`，仅用于兼容旧安装路径和已有数据。

---

## 简体中文

### 这是什么

ForgeKey 是一个面向 Android 13+ 的 KeyMint / Keystore 注入模块，基于
Oh My Keymint 1.3.0 与 Keymint Panel 1.0.4。Rust 核心沿用上游实现，
主要改动集中在 WebUI、keybox 运维、诊断和 TEE 行为画像配置。

本项目是**源码公开（source-available）**项目，不是 OSI 认可的开源项目。
使用前请阅读[许可证](#许可证)。

### 功能

- **Keybox 健康检查**：解析证书链、检查过期时间、attestation 扩展和链形态。
- **安全轮换**：替换前归档旧 keybox，记录轮换历史，可回滚到 AOSP 模板。
- **链形态策略**：识别 TEE / StrongBox / RKP / software 链，并按期望值告警。
- **在线获取 keybox**：支持 Yurikey 与 Integrity-Box 两个第三方来源。
- **定时自动刷新**：可开关，支持 12 / 24 / 48 小时与 3 / 5 / 7 天。
- **重写 WebUI**：Material 3 布局 + Apple 风格排版与克制动效。
- **参数子页**：参数入口与专属页面分离，进入后直接展开。
- **诊断修复**：诊断页命令、路由说明与输出区正常显示。
- **TEE 行为画像**：可配置硬件名称、作者、时间戳要求和不支持的算法。

### 环境要求

- Android 13 及以上
- arm64-v8a
- KernelSU 或 Magisk（不支持双 root）
- 不支持 recovery 刷入

### 安装

1. 从 [Releases](https://github.com/JinXun1224/ForgeKey/releases) 下载
   `ForgeKey-KSU-arm64-1.0.2.zip`。
2. 在 KernelSU / Magisk 中安装。
3. 重启设备，让 KeyMint 与 injector 生效。
4. 从模块的 WebUI / Action 按钮打开面板。

首次从旧版升级到 1.0.2 时，需要**手动刷入一次**；旧版本的 `module.prop`
还没有 `updateJson`，不会自动发现新版本。从 1.0.2 开始，后续版本可通过
模块管理器检测更新。

### 更新机制

仓库根目录的 `update.json` 指向 GitHub Release 附件。发版流程：

1. 修改 `module/module.prop` 中的 `version` 与 `versionCode`。
2. 更新 `update.json` 的版本、`versionCode`、`zipUrl` 和 `changelog`。
3. 创建对应 tag 的 GitHub Release，上传模块 zip。
4. 发布 Release（不能是 Draft）。

### 密钥箱与网络

- 在线来源是第三方项目，可能失效、变更或停止维护。
- keybox 包含私钥，**不要公开分享、不要提交到仓库、不要上传到聊天工具**。
- 在线获取只在你主动点击或开启定时任务时发起网络请求。
- 本项目不保证 keybox 能通过任何完整性检测，也不对第三方 keybox 的合法性负责。
- 当前在线来源：
  - [Yurii0307/yurikey](https://github.com/Yurii0307/yurikey)
  - [MeowDump/Integrity-Box](https://github.com/MeowDump/Integrity-Box)

### 构建

Rust 部分位于 `omk/`，模块与面板位于 `module/`。构建需要：

- Rust nightly 与 aarch64-linux-android 目标
- Android NDK
- 与上游一致的 BoringSSL 依赖

本仓库当前未在标准 Android 工具链环境中完成全量编译验证；发布二进制前请自行
执行 Android 目标构建与真机测试。

### 目录

```text
module/    模块脚本、面板 WebUI、keybox 模板
omk/       Rust KeyMint / injector 工作区
update.json 模块更新元数据
CHANGELOG.md 版本记录
```

### 许可证

本项目沿用上游许可证，**禁止商业使用**：

- [GLA v4](LICENSE)
- [Oh My Keymint License](LICENSE-OHMYKEYMINT)
- [Keymint Panel MIT](LICENSE-PANEL)
- [AOSP Apache-2.0](LICENSE-AOSP)

分发修改版时必须保留版权声明、许可证文本和 [NOTICE](NOTICE)，并显著标注修改。
完整源码随仓库提供。

### 致谢

- [Oh My Keymint](https://github.com/qwq233/OhMyKeymint) — James Clef
- Keymint Panel contributors
- AOSP KeyMint / Keystore 实现

---

## English

### What is this

ForgeKey is an unofficial, source-available fork of Oh My Keymint for Android 13+.
The Rust KeyMint core follows upstream; this fork focuses on the WebUI, keybox
operations, diagnostics, and TEE profile configuration.

It is **not** an OSI-approved open-source project. Commercial use is prohibited.

### Features

- Keybox health check, chain shape detection, expiry and attestation checks
- Archived rotation, history and AOSP template restore
- Online keybox sources: Yurikey and Integrity-Box
- Optional scheduled refresh: 12/24/48 hours or 3/5/7 days
- Rewritten Material 3 + Apple-inspired WebUI
- Config subpages and fixed diagnostics rendering
- TEE hardware profile overrides and unsupported-algorithm filtering

### Install

1. Download the latest `ForgeKey-KSU-arm64-*.zip` from Releases.
2. Install it in KernelSU or Magisk.
3. Reboot.
4. Open the panel from the module's WebUI / Action button.

The first 1.0.2 install must be manual because older builds do not contain
`updateJson`. Later releases can be detected by the module manager.

### License

GLA v4 + Oh My Keymint License; non-commercial use only. The panel is MIT and
AOSP-derived parts are Apache-2.0. See [LICENSE](LICENSE),
[LICENSE-OHMYKEYMINT](LICENSE-OHMYKEYMINT), [LICENSE-PANEL](LICENSE-PANEL),
[LICENSE-AOSP](LICENSE-AOSP) and [NOTICE](NOTICE).

### Disclaimer

This project is not affiliated with or endorsed by the Oh My Keymint authors or
Google. It does not guarantee passing any integrity check. Use at your own risk.
