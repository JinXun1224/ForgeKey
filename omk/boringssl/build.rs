use std::env;

fn main() {
    // Let the NDK linker locate libc++abi instead of bundling it into the Rust archive.
    // Host builds (used by the upstream test suite) link against the system C++ runtime
    // instead, so this directive must not be emitted for them.
    println!("cargo:rerun-if-env-changed=CARGO_CFG_TARGET_OS");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-lib=static:-bundle=c++abi");
    }
}
