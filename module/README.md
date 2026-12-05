# ForgeKey 模块

ForgeKey 是 Oh My Keymint 的非官方分支，模块 id 保留 `oh_my_keymint` 以兼容旧安装路径。

## 安装

Android 13+、arm64-v8a、KernelSU 或 Magisk。刷入后重启，再从模块的 WebUI / Action 按钮打开面板。

## 面板

- 概览：运行状态、作用域统计、快速重启
- 参数：信任参数、设备标识、拦截操作、密钥与安全、日志与延迟、应用补丁级别
- 诊断：只读调用模块自带 `omkctl`
- 密钥箱：健康检查、链形态、轮换历史、在线获取、定时刷新
- 工具：配置、备份、日志、权限修复

## 更新

从 1.0.2 起支持 `update.json` 检测更新。首次从旧版升级需要手动刷入一次。

## 许可证

GLA v4 + Oh My Keymint License，禁止商业使用。面板部分为 MIT，AOSP 部分为 Apache-2.0。
完整说明见仓库根目录 README、LICENSE 与 NOTICE。
