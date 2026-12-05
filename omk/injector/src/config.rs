use kmr_common::consts::{KEYSTORE_GID, KEYSTORE_UID};
use kmr_common::runtime::{
    file_watch::{self, WatchTrigger},
    fs::atomic_replace_preserving_metadata,
    retry::{retry_read_race, ReadRaceErrorKind, RetryOutcome},
};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::Duration;

pub const DEFAULT_CONFIG_PATH: &str = "/data/misc/keystore/omk/injector.toml";

// Read-side race retry budget: the injector reloads its file while OMK may be
// rewriting it. Keep one retry every 100 ms, at most 10 times.
const REPLACE_SAVE_RETRY_INTERVAL: Duration = Duration::from_millis(100);
const REPLACE_SAVE_RETRY_LIMIT: usize = 10;

pub use omk_policy::config::{
    parse_level_filter, parse_versioned_config, FilterConfig, InjectorConfig, InterceptConfig,
    MainConfig, CURRENT_CONFIG_VERSION,
};

#[derive(Debug)]
enum LoadError {
    Missing(io::Error),
    Io(io::Error),
    Parse(String),
}

impl std::fmt::Display for LoadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Missing(error) | Self::Io(error) => write!(f, "{error}"),
            Self::Parse(error) => write!(f, "{error}"),
        }
    }
}

#[derive(Debug, Clone, Copy, Eq, PartialEq)]
enum LoadContext {
    Startup,
    Reload(WatchTrigger),
}

static CONFIG: OnceLock<RwLock<Arc<InjectorConfig>>> = OnceLock::new();
static WATCHER_STARTED: OnceLock<()> = OnceLock::new();
static CONFIG_FILE_WRITE_LOCK: Mutex<()> = Mutex::new(());

#[cfg(test)]
thread_local! {
    static TEST_CONFIG: std::cell::RefCell<Option<Arc<InjectorConfig>>> = std::cell::RefCell::default();
}

#[cfg(test)]
pub(crate) fn with_test_config<T>(config: InjectorConfig, run: impl FnOnce() -> T) -> T {
    struct Restore(Option<Arc<InjectorConfig>>);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_CONFIG.replace(self.0.take());
        }
    }
    let _restore = Restore(TEST_CONFIG.replace(Some(Arc::new(config))));
    run()
}

impl LoadContext {
    fn label(self) -> &'static str {
        match self {
            Self::Startup => "startup",
            Self::Reload(trigger) => trigger.label(),
        }
    }
}

pub fn get() -> Arc<InjectorConfig> {
    #[cfg(test)]
    if let Some(config) = TEST_CONFIG.with_borrow(Clone::clone) {
        return config;
    }
    if CONFIG.get().is_none() || WATCHER_STARTED.get().is_none() {
        ensure_initialized();
    }
    Arc::clone(
        &CONFIG
            .get()
            .expect("injector config should be initialized")
            .read()
            .expect("injector config lock poisoned"),
    )
}

fn ensure_initialized() {
    let path = config_path();
    CONFIG.get_or_init(|| {
        RwLock::new(Arc::new(
            load_or_seed(&path, LoadContext::Startup)
                .expect("startup config loading always returns a fallback"),
        ))
    });
    WATCHER_STARTED.get_or_init(|| start_watcher(path));
}

fn config_path() -> PathBuf {
    std::env::var_os("OMK_INJECTOR_CONFIG_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_CONFIG_PATH))
}

fn load_from_path(path: &Path, allow_migration: bool) -> Result<InjectorConfig, LoadError> {
    let _write_guard = CONFIG_FILE_WRITE_LOCK
        .lock()
        .map_err(|_| LoadError::Io(io::Error::other("config file write lock poisoned")))?;
    let contents = fs::read_to_string(path).map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            LoadError::Missing(error)
        } else {
            LoadError::Io(error)
        }
    })?;
    let (config, migrated_contents) =
        parse_versioned_config(&contents, allow_migration).map_err(LoadError::Parse)?;
    if let Some(migrated_contents) = migrated_contents {
        let (default_uid, default_gid) = default_owner(path);
        atomic_replace_preserving_metadata(
            path,
            migrated_contents.as_bytes(),
            0o600,
            default_uid,
            default_gid,
        )
        .map_err(LoadError::Io)?;
        log::info!("migrated injector.toml to version {CURRENT_CONFIG_VERSION}");
    }
    Ok(config)
}

fn load_with_context(
    path: &Path,
    context: LoadContext,
) -> Result<RetryOutcome<InjectorConfig>, LoadError> {
    match context {
        LoadContext::Reload(trigger) if trigger.should_retry_reads() => load_with_read_race_retry(
            path,
            context,
            |path| load_from_path(path, false),
            std::thread::sleep,
        ),
        LoadContext::Startup => {
            load_from_path(path, true).map(|value| RetryOutcome { value, retries: 0 })
        }
        LoadContext::Reload(_) => {
            load_from_path(path, false).map(|value| RetryOutcome { value, retries: 0 })
        }
    }
}

fn load_or_seed(path: &Path, context: LoadContext) -> Option<InjectorConfig> {
    match load_with_context(path, context) {
        Ok(loaded) => {
            if loaded.retries > 0 {
                log::info!(
                    "{} config load from {} succeeded after {} retr{}",
                    context.label(),
                    path.display(),
                    loaded.retries,
                    if loaded.retries == 1 { "y" } else { "ies" }
                );
            }
            if matches!(context, LoadContext::Startup) {
                log::info!("loaded config from {} via {}", path.display(), context.label());
            }
            Some(loaded.value)
        }
        Err(LoadError::Missing(error)) if matches!(context, LoadContext::Startup) => {
            log::warn!(
                "config missing at {} during startup: {}; seeding defaults",
                path.display(),
                error
            );
            let mut config = InjectorConfig::default();
            if let Err(write_error) = write_default_config(path) {
                log::error!(
                    "failed to seed config at {}: {}; disabling injector",
                    path.display(),
                    write_error
                );
                config.main.enabled = false;
            }
            Some(config)
        }
        Err(error) => {
            log::warn!(
                "load from {} via {} failed: {}; {}",
                path.display(),
                context.label(),
                error,
                if matches!(context, LoadContext::Startup) {
                    "using disabled defaults"
                } else {
                    "keeping current config"
                }
            );
            if matches!(context, LoadContext::Startup) {
                let mut config = InjectorConfig::default();
                config.main.enabled = false;
                Some(config)
            } else {
                None
            }
        }
    }
}

fn write_default_config(path: &Path) -> io::Result<()> {
    let _write_guard = CONFIG_FILE_WRITE_LOCK
        .lock()
        .map_err(|_| io::Error::other("config file write lock poisoned"))?;
    let contents = include_str!("../../template/injector.toml");
    let (default_uid, default_gid) = default_owner(path);
    atomic_replace_preserving_metadata(path, contents.as_bytes(), 0o600, default_uid, default_gid)?;
    log::info!("wrote config to {}", path.display());
    Ok(())
}

fn default_owner(path: &Path) -> (u32, u32) {
    if path == Path::new(DEFAULT_CONFIG_PATH) {
        (KEYSTORE_UID, KEYSTORE_GID)
    } else {
        (unsafe { libc::geteuid() }, unsafe { libc::getegid() })
    }
}

fn start_watcher(path: PathBuf) {
    let reload_path = path.clone();
    if let Err(error) =
        file_watch::spawn_path_watcher("injector-config-watch", path, false, move |trigger| {
            reload_runtime_config(&reload_path, trigger);
        })
    {
        log::error!("failed to start config watcher thread: {}", error);
    }
}

fn reload_runtime_config(path: &Path, trigger: WatchTrigger) {
    let Some(config) = load_or_seed(path, LoadContext::Reload(trigger)) else {
        return;
    };
    if let Some(lock) = CONFIG.get() {
        let level = config.main.log_level_filter();
        let next = Arc::new(config);
        match lock.write() {
            Ok(mut guard) => {
                let previous = std::mem::replace(&mut *guard, next);
                log::set_max_level(level);
                drop(guard);
                drop(previous);
                log::info!("reloaded config from {} via {}", path.display(), trigger.label());
            }
            Err(error) => {
                log::error!("failed to apply config reload from {}: {}", path.display(), error);
            }
        }
    }
}

fn load_with_read_race_retry<F, S>(
    path: &Path,
    context: LoadContext,
    mut loader: F,
    sleeper: S,
) -> Result<RetryOutcome<InjectorConfig>, LoadError>
where
    F: FnMut(&Path) -> Result<InjectorConfig, LoadError>,
    S: FnMut(Duration),
{
    retry_read_race(
        || loader(path),
        |error| match error {
            LoadError::Missing(_) | LoadError::Io(_) => ReadRaceErrorKind::Retryable,
            LoadError::Parse(_) => ReadRaceErrorKind::Fatal,
        },
        REPLACE_SAVE_RETRY_LIMIT,
        REPLACE_SAVE_RETRY_INTERVAL,
        sleeper,
        |retries, error, interval| {
            log::warn!(
                "{} config load from {} hit read-side race on retry {}/{}: {}; waiting {} ms",
                context.label(),
                path.display(),
                retries,
                REPLACE_SAVE_RETRY_LIMIT,
                error,
                interval.as_millis()
            );
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ops::Deref;
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempConfigPath(PathBuf);

    impl Deref for TempConfigPath {
        type Target = Path;

        fn deref(&self) -> &Self::Target {
            &self.0
        }
    }

    impl Drop for TempConfigPath {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
            if let (Some(parent), Some(file_name)) = (self.0.parent(), self.0.file_name()) {
                let temp = parent.join(format!(
                    ".{}.tmp-{}",
                    file_name.to_string_lossy(),
                    std::process::id()
                ));
                let _ = fs::remove_file(temp);
            }
        }
    }

    fn temp_config_path(name: &str) -> TempConfigPath {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time should move forward")
            .as_nanos();
        TempConfigPath(std::env::temp_dir().join(format!("omk-injector-{name}-{unique}.toml")))
    }

    #[test]
    fn missing_config_is_seeded_but_invalid_startup_config_is_untouched() {
        let path = temp_config_path("missing");

        let loaded = load_or_seed(&path, LoadContext::Startup).unwrap();
        assert!(path.exists(), "missing config should be written to disk");
        assert_eq!(loaded.version, CURRENT_CONFIG_VERSION);

        let on_disk = fs::read_to_string(&*path).expect("written config should be readable");
        assert_eq!(on_disk, include_str!("../../template/injector.toml"));
        let reparsed = parse_config(&on_disk).expect("written config should parse");
        assert_eq!(reparsed.scoop, loaded.scoop);

        let path = temp_config_path("invalid");
        let invalid = "[main\nbroken";
        fs::write(&*path, invalid).expect("invalid config should be written");

        let loaded = load_or_seed(&path, LoadContext::Startup).unwrap();
        assert!(!loaded.main.enabled, "invalid startup config must disable injection");
        assert_eq!(fs::read_to_string(&*path).unwrap(), invalid);
        assert!(!PathBuf::from(format!("{}.bak", path.display())).exists());
    }

    #[test]
    fn v0_config_migrates_through_public_scoop_syntax_and_preserves_mode() {
        let path = temp_config_path("v0-migration");
        let v0 = "\u{feff}scoop = [\"com.example.app\"]\r\n\r\n\
                  [scoop.com.example.app]\r\nmode = \"strict\"\r\n";
        fs::write(&*path, v0).unwrap();
        fs::set_permissions(&*path, fs::Permissions::from_mode(0o640)).unwrap();

        let loaded = load_from_path(&path, true).expect("v0 config should migrate");
        assert_eq!(loaded.version, CURRENT_CONFIG_VERSION);
        assert_eq!(
            loaded
                .scoop_details
                .get("com.example.app")
                .and_then(|table| table.get("mode"))
                .and_then(toml::Value::as_str),
            Some("strict")
        );

        let migrated = fs::read_to_string(&*path).unwrap();
        assert!(parse_versioned_config(&migrated, false).is_ok());
        assert_eq!(fs::metadata(&*path).unwrap().mode() & 0o777, 0o640);
    }

    #[test]
    fn reload_rejects_v0_without_rewriting() {
        let path = temp_config_path("reload-v0");
        for v0 in
            ["scoop = [\"com.example.app\"]\n", "version = 0\nscoop = [\"com.example.app\"]\n"]
        {
            fs::write(&*path, v0).unwrap();
            assert!(load_or_seed(&path, LoadContext::Reload(WatchTrigger::CloseWrite)).is_none());
            assert_eq!(fs::read_to_string(&*path).unwrap(), v0);
        }
    }

    #[test]
    fn unsupported_versions_are_rejected_without_rewriting() {
        let path = temp_config_path("future-version");
        let future = "version = 2\n";
        fs::write(&*path, future).unwrap();
        let loaded = load_or_seed(&path, LoadContext::Startup).unwrap();
        assert!(!loaded.main.enabled);
        assert_eq!(fs::read_to_string(&*path).unwrap(), future);
    }

    fn parse_config(contents: &str) -> Result<InjectorConfig, String> {
        parse_versioned_config(contents, true).map(|(config, _)| config)
    }
}
