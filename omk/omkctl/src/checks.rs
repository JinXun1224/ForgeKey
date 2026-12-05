//! Builds the full status report and the checks the WebUI can display.

use std::fs;
use std::path::Path;

use omk_policy::config::{parse_level_filter, parse_versioned_config, CURRENT_CONFIG_VERSION};
use serde::Serialize;

use crate::keybox::{self, KeyboxInfo};
use crate::paths::{self, Layout};
use crate::probe::{self, DaemonInfo, LogInfo, ModuleInfo, SocketInfo};
use crate::report::{Check, Checks, Summary, SCHEMA_VERSION};

const EXPECTED_KEYMINT_CONFIG_VERSION: i64 = 3;

#[derive(Debug, Clone, Serialize)]
pub struct ConfigFileInfo {
    pub path: String,
    pub present: bool,
    pub parse_ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl ConfigFileInfo {
    fn missing(path: &Path) -> Self {
        Self {
            path: path.display().to_string(),
            present: false,
            parse_ok: false,
            version: None,
            error: Some("file is missing".into()),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Configs {
    pub keymint: ConfigFileInfo,
    pub injector: ConfigFileInfo,
}

#[derive(Debug, Clone, Serialize)]
pub struct StatusReport {
    pub schema: u32,
    pub tool: String,
    pub generated_at: i64,
    pub root: String,
    pub summary: Summary,
    pub checks: Vec<Check>,
    pub module: ModuleInfo,
    pub daemons: Vec<DaemonInfo>,
    pub rpc: SocketInfo,
    pub keybox: KeyboxInfo,
    pub strongbox_keybox: KeyboxInfo,
    pub configs: Configs,
    pub logs: Vec<LogInfo>,
    pub pending_restart: Vec<String>,
}

pub fn tool_version() -> String {
    format!("omkctl {}", env!("CARGO_PKG_VERSION"))
}

/// `deep` enables probes that can disturb the daemons (a socket connect makes
/// the server accept and drop a client), so it is opt-in.
pub fn build(layout: &Layout, deep: bool) -> StatusReport {
    let now = probe::now_unix();
    let mut checks = Checks::default();

    let module = probe::read_module_info(&layout.module_prop());
    if module.present {
        checks.pass(
            "module.present",
            format!(
                "{name} {version}",
                name = module.name.as_deref().unwrap_or("Oh My Keymint"),
                version = module.version.as_deref().unwrap_or("unknown version")
            ),
        );
        match module.version.as_deref() {
            Some("") => {
                checks.warn(
                    "module.version",
                    "module.prop has an empty version",
                    "Reinstall the module ZIP from an official release",
                );
            }
            Some(version) => {
                checks.pass("module.version", format!("module.prop reports {version}"))
            }
            None => checks.warn(
                "module.version",
                "module.prop has no version field",
                "Reinstall the module ZIP from an official release",
            ),
        }
    } else {
        checks.fail(
            "module.present",
            format!("no module.prop at {}", layout.module_prop().display()),
            "OhMyKeymint does not appear to be installed for this root manager",
        );
        checks.skip("module.version", "module.prop was not found");
    }

    let daemons = probe::find_daemons(&layout.proc_root);
    for daemon in &daemons {
        let id = if daemon.role == "keymint" { "daemon.keymint" } else { "daemon.injector" };
        if daemon.running {
            checks.pass(
                id,
                format!(
                    "{role} running as pid {pids}",
                    role = daemon.role,
                    pids = daemon.pids.iter().map(u32::to_string).collect::<Vec<_>>().join(", ")
                ),
            );
        } else {
            checks.fail(
                id,
                format!("{role} process not found", role = daemon.role),
                "Touch /data/adb/omk/restart.all and check the module logs",
            );
        }
    }

    let rpc = probe::inspect_socket(&layout.socket(), deep);
    if !rpc.exists {
        checks.fail(
            "rpc.socket",
            format!("{} is missing", layout.socket().display()),
            "The KeyMint backend creates it at startup; check keymint.log",
        );
    } else if !rpc.is_socket {
        checks.fail(
            "rpc.socket",
            format!("{} exists but is not a socket", layout.socket().display()),
            "Remove the stale file and restart the KeyMint daemon",
        );
    } else if rpc.accepts_connection == Some(false) {
        checks.fail(
            "rpc.socket",
            format!("{} exists but refuses connections", layout.socket().display()),
            "A stale socket from a previous boot can do this; restart the module",
        );
    } else if let Some(age) = rpc.age_seconds {
        checks.pass("rpc.socket", format!("rpc.socket is present (last changed {age}s ago)"));
    } else {
        checks.pass("rpc.socket", "rpc.socket is present");
    }

    let keymint_config = inspect_keymint_config(&layout.keymint_config(), &mut checks);
    let injector_config = inspect_injector_config(&layout.injector_config(), &mut checks);

    let keybox = keybox::inspect(&layout.keybox(), now, &mut checks);
    let strongbox_path = layout.strongbox_keybox();
    let strongbox_keybox = if strongbox_path.exists() {
        keybox::inspect(&strongbox_path, now, &mut checks)
    } else {
        checks.skip("keybox.strongbox", "no separate StrongBox keybox is installed");
        KeyboxInfo {
            path: strongbox_path.display().to_string(),
            present: false,
            error: None,
            keyboxes: Vec::new(),
            certificate_count: 0,
            chain_shape: keybox::ChainShape::Unknown,
        }
    };

    let logs = vec![
        probe::inspect_log("keymint", &layout.log("keymint")),
        probe::inspect_log("injector", &layout.log("injector")),
    ];
    for log in &logs {
        if !log.exists {
            checks.skip(
                if log.name == "keymint" { "log.keymint" } else { "log.injector" },
                format!("{} has not been written yet", log.path),
            );
            continue;
        }
        if log.error_lines > 0 {
            checks.warn(
                if log.name == "keymint" { "log.keymint" } else { "log.injector" },
                format!(
                    "{lines} error line(s), most recent: {last}",
                    lines = log.error_lines,
                    last = log.last_error.as_deref().unwrap_or("(unreadable)")
                ),
                "Read the log from the same boot before changing anything",
            );
        } else {
            checks.pass(
                if log.name == "keymint" { "log.keymint" } else { "log.injector" },
                format!("{} has no error lines", log.path),
            );
        }
    }

    let pending_restart = probe::pending_restart_flags(&layout.restart_flags());
    if pending_restart.is_empty() {
        checks.pass("restart.pending", "no restart request is queued");
    } else {
        checks.warn(
            "restart.pending",
            format!("queued restart flag(s): {}", pending_restart.join(", ")),
            "The daemon consumes these within a few seconds; a flag that persists means it is not running",
        );
    }

    if !layout.data_dir().exists() {
        checks.skip("data.dir", format!("{} does not exist yet", layout.data_dir().display()));
    } else {
        checks.pass("data.dir", format!("{} exists", layout.data_dir().display()));
    }

    let summary = checks.summary();
    let checks = checks.into_vec();
    StatusReport {
        schema: SCHEMA_VERSION,
        tool: tool_version(),
        generated_at: now,
        root: paths::display(&layout.omk_root),
        summary,
        checks,
        module,
        daemons,
        rpc,
        keybox,
        strongbox_keybox,
        configs: Configs { keymint: keymint_config, injector: injector_config },
        logs,
        pending_restart,
    }
}

fn inspect_injector_config(path: &Path, checks: &mut Checks) -> ConfigFileInfo {
    let Ok(contents) = fs::read_to_string(path) else {
        checks.fail(
            "config.injector",
            format!("{} is missing or unreadable", path.display()),
            "The injector seeds a default file on its next start; check that /data/misc/keystore/omk is writable",
        );
        return ConfigFileInfo::missing(path);
    };

    match parse_versioned_config(&contents, true) {
        Ok((config, migration)) => {
            if migration.is_some() {
                checks.warn(
                    "config.injector",
                    format!(
                        "{} is at an older format and will be migrated on the next injector start",
                        path.display()
                    ),
                    "Restart the injector with /data/adb/omk/restart.injector to finish the migration",
                );
            } else {
                checks.pass(
                    "config.injector",
                    format!(
                        "{}, version {}, {} package(s) in scoop",
                        path.display(),
                        config.version,
                        config.scoop.len()
                    ),
                );
            }
            if config.version != CURRENT_CONFIG_VERSION {
                checks.warn(
                    "config.injector.version",
                    format!("injector.toml reports version {}", config.version),
                    "Restart the injector so the file is migrated in place",
                );
            }
            if parse_level_filter(&config.main.log_level).is_none() {
                checks.warn(
                    "config.injector.log_level",
                    format!("unknown log_level '{}'", config.main.log_level),
                    "Use off, error, warn, info, debug or trace",
                );
            }
            if !config.scoop.is_empty()
                && config
                    .scoop
                    .iter()
                    .any(|package| package == "android" || package.starts_with("android."))
            {
                checks.warn(
                    "config.injector.scoop",
                    "scoop contains an android.* package, which the filter blocks anyway",
                    "Remove it: the filter rejects platform packages regardless of scoop",
                );
            }
            ConfigFileInfo {
                path: path.display().to_string(),
                present: true,
                parse_ok: true,
                version: Some(i64::from(config.version)),
                error: None,
            }
        }
        Err(error) => {
            checks.fail(
                "config.injector",
                format!("{} cannot be parsed: {error}", path.display()),
                "Fix the field named in the error; the injector keeps its previous configuration",
            );
            ConfigFileInfo {
                path: path.display().to_string(),
                present: true,
                parse_ok: false,
                version: None,
                error: Some(error),
            }
        }
    }
}

fn inspect_keymint_config(path: &Path, checks: &mut Checks) -> ConfigFileInfo {
    let Ok(contents) = fs::read_to_string(path) else {
        checks.fail(
            "config.keymint",
            format!("{} is missing or unreadable", path.display()),
            "The KeyMint backend seeds this file on first start; check that it can write to /data/misc/keystore/omk",
        );
        return ConfigFileInfo::missing(path);
    };
    let parsed: toml::Table = match toml::from_str(&contents) {
        Ok(parsed) => parsed,
        Err(error) => {
            checks.fail(
                "config.keymint",
                format!("{} cannot be parsed: {error}", path.display()),
                "Fix the TOML syntax; the backend refuses to run with an invalid file",
            );
            return ConfigFileInfo {
                path: path.display().to_string(),
                present: true,
                parse_ok: false,
                version: None,
                error: Some(error.to_string()),
            };
        }
    };

    let version = parsed.get("version").and_then(toml::Value::as_integer);
    if version != Some(EXPECTED_KEYMINT_CONFIG_VERSION) {
        checks.warn(
            "config.keymint.version",
            format!(
                "config.toml reports version {version:?}; this tool expects {EXPECTED_KEYMINT_CONFIG_VERSION}"
            ),
            "Update omkctl with the module, or let the backend migrate the file",
        );
    }

    // The seeds are generated once and must never change: rotating them makes
    // every existing OMK key unreadable.
    let crypto = parsed.get("crypto").and_then(toml::Value::as_table);
    match crypto {
        Some(crypto) => {
            let mut bad = Vec::new();
            for field in ["root_kek_seed", "kak_seed", "shared_secret_seed", "shared_secret_nonce"]
            {
                match crypto.get(field).and_then(toml::Value::as_str) {
                    Some(value) if is_hex32(value) => {}
                    Some(_) => bad.push(format!("{field} is not 64 hex characters")),
                    None => bad.push(format!("{field} is missing")),
                }
            }
            if bad.is_empty() {
                checks.pass(
                    "config.keymint.crypto",
                    "all four [crypto] seeds are present and well formed",
                );
            } else {
                checks.fail(
                    "config.keymint.crypto",
                    bad.join("; "),
                    "Restore the [crypto] seeds from your backup; regenerating them loses every stored key",
                );
            }
        }
        None => checks.fail(
            "config.keymint.crypto",
            "no [crypto] section",
            "Restore the file from backup instead of recreating it",
        ),
    }

    let delay_problems = delay_range_problems(&parsed);
    if delay_problems.is_empty() {
        checks.pass("config.keymint.delays", "timing delay ranges are within 0..=250 and ordered");
    } else {
        checks.warn(
            "config.keymint.delays",
            format!(
                "{}; the backend rejects the file and keeps its previous configuration",
                delay_problems.join("; ")
            ),
            "Use [minimum, maximum] with 0 <= minimum <= maximum <= 250, or [0, 0] to disable",
        );
    }

    let strongbox_masked = parsed
        .get("main")
        .and_then(toml::Value::as_table)
        .and_then(|main| main.get("mask_strongbox_feature"))
        .and_then(toml::Value::as_bool)
        .unwrap_or(false);
    if strongbox_masked {
        checks.warn(
            "config.keymint.strongbox_mask",
            "mask_strongbox_feature is enabled; OMK refuses the StrongBox level",
            "Scooped apps see HARDWARE_TYPE_UNAVAILABLE for StrongBox while unscooped apps keep the real one",
        );
    } else {
        checks.pass("config.keymint.strongbox_mask", "StrongBox level is served as usual");
    }

    let patch_problems = app_patch_level_problems(&parsed);
    if patch_problems.is_empty() {
        checks
            .pass("config.keymint.app_patch_levels", "app-specific patch level entries are valid");
    } else {
        checks.warn(
            "config.keymint.app_patch_levels",
            patch_problems.join("; "),
            "Use package or package@user_id keys and YYYY-MM-DD, auto, or a raw u32 for boot",
        );
    }

    if let Some(trust) = parsed.get("trust").and_then(toml::Value::as_table) {
        if let Some(patch) = trust.get("security_patch").and_then(toml::Value::as_str) {
            if patch != "auto" && patch != "latest" && !is_date(patch) {
                checks.warn(
                    "config.keymint.security_patch",
                    format!("security_patch = \"{patch}\" is not a YYYY-MM-DD date"),
                    "Use auto, latest, or a real date such as 2026-11-05",
                );
            }
        }
        if let Some(backend) = parsed
            .get("main")
            .and_then(toml::Value::as_table)
            .and_then(|main| main.get("backend"))
            .and_then(toml::Value::as_str)
        {
            if backend != "injector" {
                checks.warn(
                    "config.keymint.backend",
                    format!("main.backend = \"{backend}\""),
                    "injector is the only supported backend",
                );
            }
        }
    }

    checks.pass("config.keymint", format!("{} parses, version {version:?}", path.display()));
    ConfigFileInfo {
        path: path.display().to_string(),
        present: true,
        parse_ok: true,
        version,
        error: None,
    }
}

/// Validates `[app_patch_levels]` entries the same way the backend does.
fn app_patch_level_problems(parsed: &toml::Table) -> Vec<String> {
    let Some(profiles) = parsed.get("app_patch_levels").and_then(toml::Value::as_table) else {
        return Vec::new();
    };
    let mut problems = Vec::new();
    for (target, value) in profiles {
        if !is_patch_level_target(target) {
            problems.push(format!("{target}: expected package or package@user_id"));
            continue;
        }
        let Some(fields) = value.as_table() else {
            problems.push(format!("{target}: expected a table of patch levels"));
            continue;
        };
        for field in ["os_patchlevel", "vendor_patchlevel", "boot_patchlevel"] {
            let Some(value) = fields.get(field) else {
                continue;
            };
            if let Some(value) = value.as_str() {
                if value == "auto" || is_date(value) {
                    continue;
                }
                if field == "boot_patchlevel" && value.parse::<u32>().is_ok() {
                    continue;
                }
                problems.push(format!(
                    "{target}.{field}: {value:?} is not auto, a date, or a decimal u32"
                ));
            } else {
                problems.push(format!("{target}.{field}: expected a string"));
            }
        }
    }
    problems
}

fn is_patch_level_target(target: &str) -> bool {
    let (package, user) = match target.split_once('@') {
        Some((package, user)) if !user.is_empty() && user.bytes().all(|b| b.is_ascii_digit()) => {
            if user.parse::<u32>().is_err() {
                return false;
            }
            (package, true)
        }
        Some(_) => return false,
        None => (target, false),
    };
    let _ = user;
    package.contains('.')
        && package.split('.').all(|part| {
            !part.is_empty()
                && part.bytes().next().is_some_and(|b| b.is_ascii_alphabetic() || b == b'_')
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        })
}

/// Collects problems with the optional timing delay ranges declared in
/// `[main]`. Missing fields are fine: they keep the documented defaults.
fn delay_range_problems(parsed: &toml::Table) -> Vec<String> {
    let Some(main) = parsed.get("main").and_then(toml::Value::as_table) else {
        return Vec::new();
    };
    let mut problems = Vec::new();
    for field in ["ta_operation_delay_ms", "ta_generation_delay_ms", "ta_control_delay_ms"] {
        let Some(value) = main.get(field) else {
            continue;
        };
        let Some(array) = value.as_array() else {
            problems.push(format!("{field} is not an array of two integers"));
            continue;
        };
        let values: Option<Vec<i64>> = array.iter().map(toml::Value::as_integer).collect();
        match values.as_deref() {
            Some([minimum, maximum])
                if (0..=250).contains(minimum)
                    && (0..=250).contains(maximum)
                    && minimum <= maximum => {}
            Some([minimum, maximum]) => problems.push(format!(
                "{field} is [{minimum}, {maximum}]; expected 0 <= minimum <= maximum <= 250"
            )),
            _ => problems.push(format!("{field} must contain exactly two integers")),
        }
    }
    problems
}

fn is_hex32(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn is_date(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let mut numbers = [0u32; 3];
    for (slot, part) in numbers.iter_mut().zip([&bytes[0..4], &bytes[5..7], &bytes[8..10]]) {
        if !part.iter().all(u8::is_ascii_digit) {
            return false;
        }
        let Ok(parsed) = std::str::from_utf8(part).unwrap_or_default().parse::<u32>() else {
            return false;
        };
        *slot = parsed;
    }
    let [year, month, day] = numbers;
    (2000..=2100).contains(&year) && (1..=12).contains(&month) && (1..=31).contains(&day)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn date_and_seed_validators_are_strict() {
        assert!(is_date("2026-11-05"));
        assert!(!is_date("2026-1-5"));
        assert!(!is_date("not-a-date"));
        assert!(is_hex32(&"a".repeat(64)));
        assert!(!is_hex32(&"a".repeat(63)));
        assert!(!is_hex32(&"g".repeat(64)));
    }

    #[test]
    fn delay_ranges_accept_defaults_and_flag_invalid_values() {
        let absent: toml::Table =
            toml::from_str("version = 3\n[main]\nlog_level = \"info\"\n").expect("table");
        assert!(delay_range_problems(&absent).is_empty());

        let valid: toml::Table = toml::from_str(
            "version = 3\n[main]\nta_operation_delay_ms = [9, 21]\nta_generation_delay_ms = [0, 0]\n",
        )
        .expect("table");
        assert!(delay_range_problems(&valid).is_empty());

        for source in [
            "[main]\nta_operation_delay_ms = [21, 9]\n",
            "[main]\nta_operation_delay_ms = [0, 251]\n",
            "[main]\nta_control_delay_ms = [1]\n",
            "[main]\nta_control_delay_ms = \"fast\"\n",
        ] {
            let mut text = String::from("version = 3\n");
            text.push_str(source);
            let table: toml::Table = toml::from_str(&text).expect("table");
            assert!(!delay_range_problems(&table).is_empty(), "{source}");
        }
    }

    #[test]
    fn app_patch_levels_accept_documented_forms_and_reject_bad_keys() {
        let ok: toml::Table = toml::from_str(
            "[app_patch_levels.\"com.example.app@0\"]\nos_patchlevel = \"2026-11-05\"\n\
             [app_patch_levels.\"com.example.other\"]\nboot_patchlevel = \"20261105\"\n",
        )
        .expect("table");
        assert!(app_patch_level_problems(&ok).is_empty());

        for source in [
            "[app_patch_levels.\"nodots\"]\nos_patchlevel = \"2026-11-05\"\n",
            "[app_patch_levels.\"com.example.app@user\"]\nos_patchlevel = \"2026-11-05\"\n",
            "[app_patch_levels.\"com.example.app\"]\nos_patchlevel = \"2026-13-01\"\n",
            "[app_patch_levels.\"com.example.app\"]\nos_patchlevel = 5\n",
        ] {
            let table: toml::Table = toml::from_str(source).expect("table");
            assert!(!app_patch_level_problems(&table).is_empty(), "{source}");
        }
    }

    #[test]
    fn missing_layout_reports_failures_instead_of_panicking() {
        let dir = tempfile::tempdir().expect("tempdir");
        let layout = Layout {
            omk_root: dir.path().join("omk"),
            state_dir: dir.path().join("state"),
            module_dir: dir.path().join("module"),
            proc_root: dir.path().join("proc"),
        };
        let report = build(&layout, false);
        assert!(report.summary.fail >= 3, "{:?}", report.summary);
        for id in ["module.present", "daemon.keymint", "keybox.present", "config.injector"] {
            assert!(report.checks.iter().any(|check| check.id == id), "{id}");
        }
    }
}
