ForgeKey 1.0.1 源码包
（基于 Oh My Keymint 1.3.0 + Keymint Panel 1.0.4）

目录
----
omk/      上游 Rust 工作区（src/ injector/ policy/ common/ derive/ wire/ hal/ ta/
          omkctl/ template/ docs/ module.yaml build.py boringssl.pin 等），
          去掉了 .git、target/、boringssl/build/。
module/   模块源码与安装脚本（不含二进制）：module.prop、customize.sh、
          verify.sh、post-fs-data.sh、service.sh、uninstall.sh、action.sh、
          sepolicy.rule、injector.toml、keybox.xml、strongbox-mask.xml、
          omkctl 包装脚本、common/omkctl、webroot/、README.md、LICENSE。

成品 zip 另有 daemon、daemon-injector 与 libs/arm64-v8a/{keymint,inject,omkctl}，
以及所有文件的 .sha256。

说明
----
- service.sh 未合并 SOTER 自愈，就是上游原版（只拉起 keymint / injector 守护）。
- module.prop 删除了悬空的 updateJson= 行，其余保持你上传的值：
  name=ForgeKey、version=1.0.1、versionCode=1、author=James Clef, JinXun。
- Rust 源码未改；二进制沿用同一份源码的 aarch64 编译产物。

对上游 Rust 源码的唯一补丁
--------------------------
injector/src/config.rs：DEFAULT_CONFIG_PATH 后补
  const REPLACE_SAVE_RETRY_INTERVAL: Duration = Duration::from_millis(100);
  const REPLACE_SAVE_RETRY_LIMIT: usize = 10;
合并快照迁到 policy crate 时漏带，原样编译报 E0425。

重新编译
--------
rustup + nightly、NDK r27c、CMake ≥ 3.24、ninja、bindgen-cli 0.73.2、
protoc 29.x、build-tools 的 aidl。BoringSSL 按 boringssl.pin
= 1008a51a02ec2201d94231580b76781de5dd4eed：

  cmake -S boringssl -B boringssl/build \
    -DRUST_BINDINGS=aarch64-linux-android \
    -DCMAKE_SYSROOT=<ndk>/toolchains/llvm/prebuilt/linux-x86_64/sysroot \
    -DCMAKE_TOOLCHAIN_FILE=<ndk>/build/cmake/android.toolchain.cmake \
    -DCMAKE_C_FLAGS=-mno-outline-atomics \
    -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-33

环境 LIBCLANG_PATH=<ndk>/.../musl/lib、AIDL=<build-tools>/aidl；
python3 build.py --target aarch64-linux-android --release（fat LTO 小内存机改
thin + codegen-units=4）。产物依赖 liblog/libbinder_ndk/libdl/libm/libc。

打包：module/ + 产物，脚本/二进制 0755、其余 0644，逐文件 .sha256
（纯摘要，verify.sh 用 sha256sum -c），保留 META-INF/，再 zip。

边界
----
- StrongBox feature 掩蔽是开机 bind mount，需重启，只覆盖那一份 XML，未真机验证。
- 面板不编辑 [crypto] 种子与 keybox 私钥。
