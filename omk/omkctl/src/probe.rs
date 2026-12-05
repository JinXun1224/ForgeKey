//! Observing the installed module: processes, socket, logs, module.prop.
//!
//! Everything here is best-effort and read-only. A probe failing to read a path
//! is reported as "unknown", never as a module failure, because on a non-root
//! shell most of these paths are unreadable.

use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::os::unix::fs::FileTypeExt;
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

/// How much of a log file is scanned for errors. Enough to cover a boot.
const LOG_TAIL_BYTES: u64 = 128 * 1024;

pub fn now_unix() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn age_seconds(modified: Option<SystemTime>) -> Option<i64> {
    let modified = modified?;
    let modified = modified.duration_since(UNIX_EPOCH).ok()?.as_secs() as i64;
    Some((now_unix() - modified).max(0))
}

#[derive(Debug, Clone, Serialize)]
pub struct DaemonInfo {
    pub role: &'static str,
    pub running: bool,
    pub pids: Vec<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub executable: Option<String>,
}

/// Finds the KeyMint backend and the injector by their executable name.
///
/// The daemon scripts re-exec hot-updated binaries from `/data/adb/omk`, so the
/// match is on the final path component rather than a fixed path.
pub fn find_daemons(proc_root: &Path) -> Vec<DaemonInfo> {
    let mut found: BTreeMap<&'static str, (Vec<u32>, Option<String>)> = BTreeMap::new();
    found.insert("keymint", (Vec::new(), None));
    found.insert("injector", (Vec::new(), None));

    let Ok(entries) = fs::read_dir(proc_root) else {
        return render_daemons(found);
    };

    for entry in entries.flatten() {
        let Some(pid) = entry.file_name().to_str().and_then(|name| name.parse::<u32>().ok()) else {
            continue;
        };
        let Some(raw) = read_small(&entry.path().join("cmdline")) else {
            continue;
        };
        let argv0 = raw.split('\0').next().unwrap_or_default();
        let (role, argv_name) = match executable_role(argv0) {
            Some(found) => found,
            None => continue,
        };
        let slot = found.get_mut(role).expect("role is pre-seeded");
        slot.0.push(pid);
        slot.1.get_or_insert_with(|| argv_name.to_string());
    }

    render_daemons(found)
}

fn executable_role(path: &str) -> Option<(&'static str, &str)> {
    let name = Path::new(path).file_name()?.to_str()?;
    match name {
        "keymint" => Some(("keymint", path)),
        "inject" | "injector" => Some(("injector", path)),
        _ => None,
    }
}

fn render_daemons(found: BTreeMap<&'static str, (Vec<u32>, Option<String>)>) -> Vec<DaemonInfo> {
    found
        .into_iter()
        .map(|(role, (mut pids, executable))| {
            pids.sort_unstable();
            DaemonInfo { role, running: !pids.is_empty(), pids, executable }
        })
        .collect()
}

pub(crate) fn read_small(path: &Path) -> Option<String> {
    let mut buffer = Vec::new();
    fs::File::open(path).ok()?.take(4096).read_to_end(&mut buffer).ok()?;
    Some(String::from_utf8_lossy(&buffer).into_owned())
}

#[derive(Debug, Clone, Serialize)]
pub struct SocketInfo {
    pub path: String,
    pub exists: bool,
    pub is_socket: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub age_seconds: Option<i64>,
    /// Only probed when `deep` is requested: connecting makes the server accept
    /// and immediately drop a client, which shows up in its log.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accepts_connection: Option<bool>,
}

pub fn inspect_socket(path: &Path, deep: bool) -> SocketInfo {
    let metadata = fs::metadata(path).ok();
    let exists = metadata.is_some();
    let is_socket = metadata.as_ref().map(|m| m.file_type().is_socket()).unwrap_or(false);
    let age_seconds = age_seconds(metadata.and_then(|m| m.modified().ok()));
    let accepts_connection = (deep && is_socket).then(|| UnixStream::connect(path).is_ok());
    SocketInfo {
        path: path.display().to_string(),
        exists,
        is_socket,
        age_seconds,
        accepts_connection,
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct LogInfo {
    pub name: &'static str,
    pub path: String,
    pub exists: bool,
    pub size_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub age_seconds: Option<i64>,
    pub error_lines: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

pub fn inspect_log(name: &'static str, path: &Path) -> LogInfo {
    let metadata = fs::metadata(path).ok();
    let mut info = LogInfo {
        name,
        path: path.display().to_string(),
        exists: metadata.is_some(),
        size_bytes: metadata.as_ref().map(|m| m.len()).unwrap_or(0),
        age_seconds: age_seconds(metadata.as_ref().and_then(|m| m.modified().ok())),
        error_lines: 0,
        last_error: None,
    };

    if !info.exists {
        return info;
    }

    let Some(tail) = read_tail(path, LOG_TAIL_BYTES) else {
        return info;
    };

    for line in tail.lines() {
        // Format: "2026-12-04 21:30:00 UTC+08:00 [ERROR] module - message"
        if line.contains("[ERROR]") {
            info.error_lines += 1;
            // "timestamp [ERROR] module - message": keep the message only.
            let message = line.rsplit(" - ").next().unwrap_or(line).trim();
            info.last_error = Some(truncate(message, 300));
        }
    }
    info
}

fn read_tail(path: &Path, limit: u64) -> Option<String> {
    let mut file = fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    if len > limit {
        use std::io::Seek;
        file.seek(std::io::SeekFrom::Start(len - limit)).ok()?;
    }
    let mut buffer = Vec::new();
    file.take(limit).read_to_end(&mut buffer).ok()?;
    Some(String::from_utf8_lossy(&buffer).into_owned())
}

fn truncate(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    let mut truncated: String = text.chars().take(limit).collect();
    truncated.push('…');
    truncated
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct ModuleInfo {
    pub path: String,
    pub present: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
}

pub fn read_module_info(path: &Path) -> ModuleInfo {
    let mut info =
        ModuleInfo { path: path.display().to_string(), present: false, ..Default::default() };
    let Ok(contents) = fs::read_to_string(path) else {
        return info;
    };
    info.present = true;
    for line in contents.lines() {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim().to_string();
        match key.trim() {
            "id" => info.id = Some(value),
            "name" => info.name = Some(value),
            "version" => info.version = Some(value),
            "versionCode" => info.version_code = Some(value),
            "author" => info.author = Some(value),
            _ => {}
        }
    }
    info
}

/// Names of restart flags currently pending, so the report can tell the user a
/// reboot or restart has not taken effect yet.
pub fn pending_restart_flags(paths: &[std::path::PathBuf]) -> Vec<String> {
    paths
        .iter()
        .filter(|path| path.exists())
        .filter_map(|path| path.file_name().map(|name| name.to_string_lossy().into_owned()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn module_prop_is_parsed_into_fields() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("module.prop");
        fs::write(
            &path,
            "id=oh_my_keymint\nname=Oh My Keymint\nversion=1.3.0\nversionCode=10300\n",
        )
        .expect("write");
        let info = read_module_info(&path);
        assert!(info.present);
        assert_eq!(info.id.as_deref(), Some("oh_my_keymint"));
        assert_eq!(info.version.as_deref(), Some("1.3.0"));
        assert_eq!(info.version_code.as_deref(), Some("10300"));
    }

    #[test]
    fn missing_module_prop_is_not_present() {
        let info = read_module_info(Path::new("/nonexistent/module.prop"));
        assert!(!info.present);
        assert!(info.version.is_none());
    }

    #[test]
    fn log_scan_reports_error_lines_and_last_message() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("injector.log");
        fs::write(
            &path,
            "2026-12-04 21:00:00 UTC+08:00 [INFO] x - started\n\
             2026-12-04 21:00:01 UTC+08:00 [ERROR] x - keybox missing\n",
        )
        .expect("write");
        let info = inspect_log("injector", &path);
        assert!(info.exists);
        assert_eq!(info.error_lines, 1);
        assert_eq!(info.last_error.as_deref(), Some("keybox missing"));
    }

    #[test]
    fn daemons_are_discovered_from_argv0() {
        let dir = tempfile::tempdir().expect("tempdir");
        let proc_root = dir.path().join("proc");
        for (pid, argv0) in [(101u32, "/data/adb/omk/keymint"), (202, "/data/adb/omk/inject")] {
            let process = proc_root.join(pid.to_string());
            fs::create_dir_all(&process).expect("mkdir");
            fs::write(process.join("cmdline"), format!("{argv0}\0--flag\0")).expect("write");
        }
        let daemons = find_daemons(&proc_root);
        let keymint = daemons.iter().find(|d| d.role == "keymint").expect("keymint entry");
        let injector = daemons.iter().find(|d| d.role == "injector").expect("injector entry");
        assert!(keymint.running);
        assert_eq!(keymint.pids, vec![101]);
        assert!(injector.running);
        assert_eq!(injector.pids, vec![202]);
    }

    #[test]
    fn socket_probe_reports_a_live_unix_socket() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("rpc.sock");
        let _listener = std::os::unix::net::UnixListener::bind(&path).expect("bind");
        let info = inspect_socket(&path, true);
        assert!(info.exists && info.is_socket);
        assert_eq!(info.accepts_connection, Some(true));
    }
}
