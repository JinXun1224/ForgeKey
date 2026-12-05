# 合并说明（OhMyKeymint + 本次改动）

这个包是**完整源码树**：原始 OhMyKeymint 仓库（含 `.git`，浅克隆）加上本次所有改动。不是补丁包，解压即可用。

- 打包时间：2026-12-05
- 基线：`qwq233/OhMyKeymint` master（v1.3.0 线）
- 改动：32 项（23 个文件修改 + 9 项新增），**未提交**
- 内容：525 个文件，已剔除 `target/`、`Cargo.lock`、`__pycache__/`

## 先看什么

```sh
git status          # 32 项改动，全部未提交
git diff            # 已有文件的改动
ls policy omkctl    # 两个新增 crate
```

`git diff` 之外的新文件：`policy/`、`omkctl/`、`src/keymaster/delays.rs`、`docs/OMKCTL.md`、`docs/DETECTION.md`、`docs/SOTER.md`、`boringssl.pin`、`template/omkctl`、`.github/workflows/host-tests.yml`。

## 本次改动做了什么

1. **诊断工具 omkctl**（新 crate，含 35 个测试）：`status / doctor / route / keybox / surface`，支持 `--json`（schema 1），路由解释与注入器共用 `omk-policy` 同一份代码。
2. **CI 验证闭环**：`boringssl.pin` 钉死 BoringSSL、lint 作业加 `cargo test --no-run`、新增 `host-tests.yml`（只跑实测能在宿主跑的 `kmr-wire / kmr-derive / watchdog_rs`）。
3. **厂商诊断进程例外**：`[filter].system_app_contexts`，UID 1000 进程按精确进程名 + SELinux SID 放行。
4. **三档时序延迟**：`ta_operation_delay_ms / ta_generation_delay_ms / ta_control_delay_ms`，默认 `[9,21] / [6,16] / [1,4]`，`[0,0]` 关闭。
5. **StrongBox 掩蔽**：`[main].mask_strongbox_feature`，OMK 拒绝提供 StrongBox 级别（系统 feature 列表那一半未做，需要 Zygisk 组件）。
6. **每应用补丁级别**：`[app_patch_levels."pkg@user"]`，仅作用于带 `ATTESTATION_CHALLENGE` 的生成，通过 TA 的线程内覆盖实现，不改方法签名。
7. **#98 复核**：1.3.0 已实现孤立进程宿主归属，未改路由不变量；补了回归测试、`omkctl --uid` 解释与文档。
8. **检测面测绘**：`docs/DETECTION.md` + `omkctl surface`，可 diff 指纹变化。
9. **SOTER**：评估为不可直接移植（依赖已删除的 parcel 层、AGPL-3.0、独立子系统），理由写在 `docs/SOTER.md`。

## 已验证（本机）

- `cargo test -p omk-policy -p omkctl`：57 个测试全过
- `cargo test -p kmr-wire -p kmr-derive -p watchdog_rs`：10 个全过
- `cargo clippy -p omk-policy -p omkctl --all-targets -- -D warnings`：0
- `cargo fmt --check`、`cargo check --target aarch64-linux-android`：通过
- `sh -n template/customize.sh`、`python3 -m py_compile build.py`：通过
- `template/omkctl` 在 arm64 / x86_64 / 缺二进制三种布局下实测正确

## 未验证（交付前必须你来做）

1. **Android 编译**：`src/`、`ta/`、`injector/` 没编译过（本机无 arm64 宿主 NDK）。
2. **真机行为**：延迟、掩蔽、每应用补丁级别、厂商诊断例外均未上机。
3. **`boringssl.pin` 的提交**来自 GitHub 镜像，本机连不上 googlesource，未确认可拉取；CI 若卡在 fetch，换一个可达提交。

验收命令与真机检查项见仓库根部的交付说明（如果你同时收到了 `DELIVERY.md`），或直接按：

```sh
cargo fmt --all -- --check
cargo clippy --target aarch64-linux-android --workspace --all-targets -- -D warnings
cargo test  --target aarch64-linux-android --workspace --all-targets --no-run
cargo deny  --workspace check
```

## 关于提交

仓库 `AGENTS.md` 规定 AI 执行 `git commit` 必须附带内容为“此 PR 应被忽略”的 `NOTICE.txt`。我没有提交，也没有绕过该规则。改动都在工作树里，由你决定如何提交。