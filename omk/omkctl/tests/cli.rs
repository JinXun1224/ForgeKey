//! End-to-end tests for the `omkctl` binary.
//!
//! These run the real executable against a fixture tree so that the CLI
//! contract (exit codes, JSON schema, routing verdicts) is locked down.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

struct Fixture {
    dir: tempfile::TempDir,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = dir.path();
        fs::create_dir_all(root.join("omk/logs")).expect("logs dir");
        fs::create_dir_all(root.join("state")).expect("state dir");
        fs::create_dir_all(root.join("module")).expect("module dir");
        fs::create_dir_all(root.join("proc/4321")).expect("proc dir");

        let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
        fs::copy(manifest.join("../template/keybox.xml"), root.join("omk/keybox.xml"))
            .expect("copy keybox");
        fs::copy(manifest.join("../template/injector.toml"), root.join("omk/injector.toml"))
            .expect("copy injector config");
        fs::write(
            root.join("module/module.prop"),
            "id=oh_my_keymint\nname=Oh My Keymint\nversion=1.3.0\nversionCode=10300\n",
        )
        .expect("module.prop");
        fs::write(
            root.join("omk/config.toml"),
            "version = 3\n[main]\nbackend = \"injector\"\n[crypto]\n\
             root_kek_seed = \"0000000000000000000000000000000000000000000000000000000000000000\"\n\
             kak_seed = \"0000000000000000000000000000000000000000000000000000000000000000\"\n\
             shared_secret_seed = \"0000000000000000000000000000000000000000000000000000000000000000\"\n\
             shared_secret_nonce = \"0000000000000000000000000000000000000000000000000000000000000000\"\n",
        )
        .expect("config.toml");
        // A live-ish keymint process entry so the daemon check can pass.
        fs::write(root.join("proc/4321/cmdline"), "/data/adb/omk/keymint\0").expect("cmdline");
        Self { dir }
    }

    fn path(&self, relative: &str) -> PathBuf {
        self.dir.path().join(relative)
    }

    fn run(&self, args: &[&str]) -> Output {
        Command::new(env!("CARGO_BIN_EXE_omkctl"))
            .arg("--root")
            .arg(self.path("omk"))
            .arg("--state-dir")
            .arg(self.path("state"))
            .arg("--module-dir")
            .arg(self.path("module"))
            .arg("--proc-root")
            .arg(self.path("proc"))
            .args(args)
            .output()
            .expect("run omkctl")
    }
}

fn stdout(output: &Output) -> String {
    String::from_utf8_lossy(&output.stdout).into_owned()
}

#[test]
fn scooped_package_is_reported_as_routed_to_omk() {
    let fixture = Fixture::new();
    let output = fixture.run(&["route", "com.google.android.gms"]);
    assert!(output.status.success(), "{}", stdout(&output));
    let text = stdout(&output);
    assert!(text.contains("=> OMK"), "{text}");
    assert!(text.contains("filter decision: allowed"), "{text}");
}

#[test]
fn platform_uid_route_explains_the_rejection() {
    let fixture = Fixture::new();
    let output = fixture.run(&["route", "com.google.android.gms", "--uid", "1000"]);
    let text = stdout(&output);
    assert!(text.contains("=> SYSTEM"), "{text}");
    assert!(text.contains("rejected_android_package"), "{text}");
}

#[test]
fn doctor_exits_non_zero_when_checks_fail() {
    let fixture = Fixture::new();
    // The bundled template keybox is expired and there is no RPC socket.
    let output = fixture.run(&["doctor"]);
    assert_eq!(output.status.code(), Some(2), "{}", stdout(&output));
}

#[test]
fn status_reports_instead_of_failing() {
    let fixture = Fixture::new();
    let output = fixture.run(&["status"]);
    assert!(output.status.success(), "status must be informational");
    assert!(stdout(&output).contains("Checks") || stdout(&output).contains("PASS"));
}

#[test]
fn json_output_keeps_a_stable_schema() {
    let fixture = Fixture::new();
    let output = fixture.run(&["doctor", "--json"]);
    let text = stdout(&output);
    let value: serde_json::Value = serde_json::from_str(&text).expect("valid json");
    assert_eq!(value["schema"], 1);
    assert!(value["checks"].is_array());
    assert!(value["daemons"].is_array());
    assert!(value["keybox"]["present"].as_bool().unwrap_or(false));

    let ids: Vec<&str> = value["checks"]
        .as_array()
        .expect("checks array")
        .iter()
        .map(|check| check["id"].as_str().expect("check id"))
        .collect();
    for expected in ["module.present", "daemon.keymint", "keybox.present", "config.injector"] {
        assert!(ids.contains(&expected), "missing check {expected}: {ids:?}");
    }
}

#[test]
fn route_json_names_the_backend_and_every_method() {
    let fixture = Fixture::new();
    let output = fixture.run(&["route", "com.external.app", "--json", "--uid", "10345"]);
    let value: serde_json::Value = serde_json::from_str(&stdout(&output)).expect("valid json");
    assert_eq!(value["backend"], "system");
    assert_eq!(value["filter_decision"], "rejected_not_in_scoop");
    assert_eq!(value["methods"]["get_key_entry"], "system");
}

#[test]
fn keybox_command_accepts_an_explicit_file() {
    let fixture = Fixture::new();
    let path = fixture.path("omk/keybox.xml");
    let output = fixture.run(&["keybox", "--file", path.to_str().expect("utf8 path")]);
    let text = stdout(&output);
    assert!(text.contains("keybox"), "{text}");
    assert!(text.contains("cert 0"), "{text}");
}

#[test]
fn surface_lists_module_files_and_processes() {
    let fixture = Fixture::new();
    let output = fixture.run(&["surface", "--json"]);
    assert!(output.status.success());
    let value: serde_json::Value = serde_json::from_str(&stdout(&output)).expect("valid json");
    assert_eq!(value["schema"], 1);
    assert!(value["module_files"]
        .as_array()
        .expect("files")
        .iter()
        .any(|file| { file["path"].as_str().is_some_and(|path| path.ends_with("module.prop")) }));
    let processes = value["processes"].as_array().expect("processes");
    assert!(processes.iter().any(|process| process["role"] == "keymint"));
}

#[test]
fn unknown_arguments_fail_loudly() {
    let fixture = Fixture::new();
    let output = fixture.run(&["nonsense"]);
    assert_eq!(output.status.code(), Some(2));
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(stderr.contains("unknown argument"), "{stderr}");
}
