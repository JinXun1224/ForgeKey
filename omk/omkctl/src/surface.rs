//! Inventory of what an on-device inspector can see.
//!
//! OMK changes behaviour that is only visible through the KeyStore interface,
//! but the module also has a filesystem and process footprint. This module
//! enumerates that footprint so a change in it is visible in review instead of
//! being discovered by a detector first.
//!
//! It deliberately reports facts and does not judge them: whether a given entry
//! matters depends on who is looking (an app cannot read another process's
//! maps; root can).

use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::Path;

use serde::Serialize;

use crate::paths::Layout;
use crate::probe::{now_unix, read_small};
use crate::report::SCHEMA_VERSION;

/// Roles worth profiling. `keystore2` is the process OMK injects into.
const ROLES: [&str; 3] = ["keymint", "inject", "keystore2"];

#[derive(Debug, Clone, Serialize)]
pub struct FileEntry {
    pub path: String,
    pub mode: u32,
    pub uid: u32,
    pub gid: u32,
    pub size: u64,
    pub executable: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProcessSurface {
    pub role: String,
    pub pid: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uid: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selinux: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub threads: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fd_count: Option<usize>,
    /// Mapped files that live under the module directory (the injected payload).
    pub mapped_module_paths: Vec<String>,
    /// Mapped files that live under the OMK data root.
    pub mapped_omk_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SurfaceReport {
    pub schema: u32,
    pub generated_at: i64,
    pub module_dir: String,
    pub omk_root: String,
    pub module_files: Vec<FileEntry>,
    pub omk_entries: Vec<FileEntry>,
    pub processes: Vec<ProcessSurface>,
}

pub fn collect(layout: &Layout) -> SurfaceReport {
    SurfaceReport {
        schema: SCHEMA_VERSION,
        generated_at: now_unix(),
        module_dir: layout.module_dir.display().to_string(),
        omk_root: layout.omk_root.display().to_string(),
        module_files: list_files(&layout.module_dir, 2),
        omk_entries: list_files(&layout.omk_root, 1),
        processes: profile_processes(layout),
    }
}

fn list_files(root: &Path, max_depth: usize) -> Vec<FileEntry> {
    let mut entries = Vec::new();
    collect_files(root, 0, max_depth, &mut entries);
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    entries
}

fn collect_files(directory: &Path, depth: usize, max_depth: usize, out: &mut Vec<FileEntry>) {
    let Ok(read_dir) = fs::read_dir(directory) else {
        return;
    };
    for entry in read_dir.flatten() {
        let path = entry.path();
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        out.push(FileEntry {
            path: path.display().to_string(),
            mode: metadata.mode(),
            uid: metadata.uid(),
            gid: metadata.gid(),
            size: metadata.size(),
            executable: metadata.mode() & 0o111 != 0,
        });
        if metadata.is_dir() && depth < max_depth {
            collect_files(&path, depth + 1, max_depth, out);
        }
    }
}

fn profile_processes(layout: &Layout) -> Vec<ProcessSurface> {
    let mut profiles = Vec::new();
    for role in ROLES {
        for pid in find_pids(&layout.proc_root, role) {
            profiles.push(profile_one(layout, role, pid));
        }
    }
    profiles
}

fn find_pids(proc_root: &Path, name: &str) -> Vec<u32> {
    let Ok(entries) = fs::read_dir(proc_root) else {
        return Vec::new();
    };
    let mut pids: Vec<u32> = entries
        .flatten()
        .filter_map(|entry| entry.file_name().to_str()?.parse::<u32>().ok())
        .filter(|pid| {
            read_small(&proc_root.join(pid.to_string()).join("cmdline"))
                .and_then(|raw| {
                    let argv0 = raw.split('\0').next().unwrap_or_default().to_string();
                    Path::new(&argv0).file_name().map(|file| file == name)
                })
                .unwrap_or(false)
        })
        .collect();
    pids.sort_unstable();
    pids
}

fn profile_one(layout: &Layout, role: &str, pid: u32) -> ProcessSurface {
    let dir = layout.proc_root.join(pid.to_string());
    let status = read_small(&dir.join("status"));
    let uid = status
        .as_deref()
        .and_then(|text| text.lines().find_map(|line| line.strip_prefix("Uid:")))
        .and_then(|value| value.split_whitespace().next()?.parse().ok());
    let threads = status
        .as_deref()
        .and_then(|text| text.lines().find_map(|line| line.strip_prefix("Threads:")))
        .and_then(|value| value.trim().parse().ok());
    let selinux = read_small(&dir.join("attr/current"))
        .map(|label| label.trim_end_matches('\0').trim().to_string())
        .filter(|label| !label.is_empty());
    let fd_count = fs::read_dir(dir.join("fd")).ok().map(|entries| entries.count());

    let (mapped_module_paths, mapped_omk_paths) = mapped_paths(&dir.join("maps"), layout);
    ProcessSurface {
        role: role.to_string(),
        pid,
        uid,
        selinux,
        threads,
        fd_count,
        mapped_module_paths,
        mapped_omk_paths,
    }
}

fn mapped_paths(maps: &Path, layout: &Layout) -> (Vec<String>, Vec<String>) {
    let Some(contents) = read_small(maps) else {
        return (Vec::new(), Vec::new());
    };
    // `read_small` caps at 4 KiB, which is too small for maps; read the file
    // directly with a higher bound used only for this probe.
    let contents = fs::read_to_string(maps).unwrap_or(contents);
    let module_prefix = layout.module_dir.display().to_string();
    let omk_prefix = layout.omk_root.display().to_string();
    let mut module_hits = Vec::new();
    let mut omk_hits = Vec::new();
    for line in contents.lines() {
        // Format: "start-end perms offset dev inode path", with the path optional.
        let Some(path) = line.split_whitespace().nth(5) else {
            continue;
        };
        let path = path.trim_end_matches(" (deleted)");
        if path.starts_with(&module_prefix) {
            push_unique(&mut module_hits, path);
        } else if path.starts_with(&omk_prefix) {
            push_unique(&mut omk_hits, path);
        }
    }
    (module_hits, omk_hits)
}

fn push_unique(list: &mut Vec<String>, value: &str) {
    if !list.iter().any(|existing| existing == value) {
        list.push(value.to_string());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, Layout) {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = dir.path();
        fs::create_dir_all(root.join("module/libs/arm64-v8a")).expect("module dirs");
        fs::write(root.join("module/module.prop"), "id=oh_my_keymint\n").expect("module.prop");
        fs::write(root.join("module/libs/arm64-v8a/keymint"), "binary").expect("binary");
        fs::create_dir_all(root.join("omk/logs")).expect("omk dirs");
        fs::create_dir_all(root.join("omk/data")).expect("data dir");
        fs::write(root.join("omk/keybox.xml"), "<AndroidAttestation/>").expect("keybox");

        let proc = root.join("proc/5000");
        fs::create_dir_all(proc.join("fd")).expect("fd dir");
        fs::create_dir_all(proc.join("attr")).expect("attr dir");
        fs::write(proc.join("cmdline"), "/system/bin/keystore2\0").expect("cmdline");
        fs::write(
            proc.join("status"),
            "Name:\tkeystore2\nUid:\t1000\t1000\t1000\t1000\nThreads:\t42\n",
        )
        .expect("status");
        fs::write(proc.join("attr/current"), "u:r:keystore2:s0\0").expect("label");
        let module_so = root.join("module/libs/arm64-v8a/libomk_payload.so");
        fs::write(
            proc.join("maps"),
            format!(
                "7f00-7f01 r-xp 00000000 fd:00 123 /system/lib64/libc.so\n\
                 7f02-7f03 r-xp 00000000 fd:00 456 {payload}\n",
                payload = module_so.display()
            ),
        )
        .expect("maps");

        let layout = Layout {
            omk_root: root.join("omk"),
            state_dir: root.join("state"),
            module_dir: root.join("module"),
            proc_root: root.join("proc"),
        };
        (dir, layout)
    }

    #[test]
    fn module_files_and_omk_entries_are_listed_with_modes() {
        let (_dir, layout) = fixture();
        let report = collect(&layout);
        assert!(report.module_files.iter().any(|file| file.path.ends_with("module.prop")));
        assert!(report
            .module_files
            .iter()
            .any(|file| file.path.ends_with("libs/arm64-v8a/keymint") && !file.executable));
        assert!(report.omk_entries.iter().any(|file| file.path.ends_with("keybox.xml")));
    }

    #[test]
    fn injected_payload_shows_up_in_the_keystore2_process() {
        let (_dir, layout) = fixture();
        let report = collect(&layout);
        let keystore2 = report
            .processes
            .iter()
            .find(|process| process.role == "keystore2")
            .expect("keystore2 profile");
        assert_eq!(keystore2.pid, 5000);
        assert_eq!(keystore2.uid, Some(1000));
        assert_eq!(keystore2.selinux.as_deref(), Some("u:r:keystore2:s0"));
        assert_eq!(keystore2.threads, Some(42));
        assert!(keystore2
            .mapped_module_paths
            .iter()
            .any(|path| path.ends_with("libomk_payload.so")));
        // System libraries must not be reported as part of the footprint.
        assert!(!keystore2.mapped_module_paths.iter().any(|path| path.contains("libc.so")));
    }
}
