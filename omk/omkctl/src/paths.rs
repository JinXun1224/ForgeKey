//! Filesystem layout of an installed module.
//!
//! Every path is derived from a [`Layout`] so tests can point the tool at a
//! fixture tree instead of the real device.

use std::path::{Path, PathBuf};

pub const DEFAULT_OMK_ROOT: &str = "/data/misc/keystore/omk";
pub const DEFAULT_STATE_DIR: &str = "/data/adb/omk";
pub const DEFAULT_MODULE_DIR: &str = "/data/adb/modules/oh_my_keymint";
pub const DEFAULT_PROC_ROOT: &str = "/proc";

#[derive(Debug, Clone)]
pub struct Layout {
    pub omk_root: PathBuf,
    pub state_dir: PathBuf,
    pub module_dir: PathBuf,
    pub proc_root: PathBuf,
}

impl Default for Layout {
    fn default() -> Self {
        Self {
            omk_root: PathBuf::from(DEFAULT_OMK_ROOT),
            state_dir: PathBuf::from(DEFAULT_STATE_DIR),
            module_dir: PathBuf::from(DEFAULT_MODULE_DIR),
            proc_root: PathBuf::from(DEFAULT_PROC_ROOT),
        }
    }
}

impl Layout {
    pub fn keymint_config(&self) -> PathBuf {
        self.omk_root.join("config.toml")
    }

    pub fn injector_config(&self) -> PathBuf {
        self.omk_root.join("injector.toml")
    }

    pub fn keybox(&self) -> PathBuf {
        self.omk_root.join("keybox.xml")
    }

    pub fn strongbox_keybox(&self) -> PathBuf {
        self.omk_root.join("keybox_strongbox.xml")
    }

    pub fn socket(&self) -> PathBuf {
        self.omk_root.join("rpc.sock")
    }

    pub fn data_dir(&self) -> PathBuf {
        self.omk_root.join("data")
    }

    pub fn log(&self, name: &str) -> PathBuf {
        self.omk_root.join("logs").join(format!("{name}.log"))
    }

    pub fn module_prop(&self) -> PathBuf {
        self.module_dir.join("module.prop")
    }

    pub fn restart_flags(&self) -> [PathBuf; 3] {
        [
            self.state_dir.join("restart.keymint"),
            self.state_dir.join("restart.injector"),
            self.state_dir.join("restart.all"),
        ]
    }
}

/// Shortens a path for display without losing which directory it came from.
pub fn display(path: &Path) -> String {
    path.display().to_string()
}
