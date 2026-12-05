//! Schema and parsing for `injector.toml`.
//!
//! The file-format rules live here so that the injector and `omkctl` cannot
//! disagree about what a given file means.

use std::collections::{BTreeMap, HashSet};

use log::LevelFilter;
use serde::Deserialize;

pub const CURRENT_CONFIG_VERSION: u32 = 1;

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct InjectorConfig {
    pub version: u32,
    pub scoop: Vec<String>,
    pub scoop_details: BTreeMap<String, toml::Table>,
    pub main: MainConfig,
    pub filter: FilterConfig,
    pub intercept: InterceptConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
#[serde(deny_unknown_fields)]
pub struct MainConfig {
    pub enabled: bool,
    pub log_level: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
#[serde(deny_unknown_fields)]
pub struct FilterConfig {
    pub enabled: bool,
    pub deny_packages: Vec<String>,
    pub block_android_package: bool,
    pub allow_unknown_package: bool,
    /// Shared-system-UID applications that may use OMK despite running as
    /// uid 1000. Keys are exact process names; values are the Binder SELinux
    /// SID the process must actually have. Both must match.
    pub system_app_contexts: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
#[serde(deny_unknown_fields)]
pub struct InterceptConfig {
    pub get_security_level: bool,
    pub get_key_entry: bool,
    pub update_subcomponent: bool,
    pub list_entries: bool,
    pub delete_key: bool,
    pub grant: bool,
    pub ungrant: bool,
    pub get_number_of_entries: bool,
    pub list_entries_batched: bool,
    pub get_supplementary_attestation_info: bool,
}

impl Default for InjectorConfig {
    fn default() -> Self {
        Self {
            version: CURRENT_CONFIG_VERSION,
            scoop: default_scoop(),
            scoop_details: BTreeMap::new(),
            main: MainConfig::default(),
            filter: FilterConfig::default(),
            intercept: InterceptConfig::default(),
        }
    }
}

fn default_scoop() -> Vec<String> {
    [
        "io.github.vvb2060.keyattestation",
        "com.google.android.gsf",
        "com.google.android.gms",
        "com.android.vending",
        "com.eltavine.duckdetector",
    ]
    .into_iter()
    .map(str::to_string)
    .collect()
}

impl Default for MainConfig {
    fn default() -> Self {
        Self { enabled: true, log_level: "debug".to_string() }
    }
}

impl Default for FilterConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            deny_packages: Vec::new(),
            block_android_package: true,
            allow_unknown_package: false,
            system_app_contexts: BTreeMap::from([(
                "com.oplus.engineermode".to_owned(),
                "u:r:engineermode_app:s0".to_owned(),
            )]),
        }
    }
}

impl Default for InterceptConfig {
    fn default() -> Self {
        Self {
            get_security_level: true,
            get_key_entry: true,
            update_subcomponent: true,
            list_entries: true,
            delete_key: true,
            grant: true,
            ungrant: true,
            get_number_of_entries: true,
            list_entries_batched: true,
            get_supplementary_attestation_info: true,
        }
    }
}

#[derive(Deserialize)]
struct ScoopHeaderValue {
    package: String,
}

#[derive(Deserialize)]
struct ConfigVersion {
    version: Option<toml::Spanned<i64>>,
}

pub fn parse_level_filter(value: &str) -> Option<LevelFilter> {
    match value.trim().to_ascii_lowercase().as_str() {
        "off" => Some(LevelFilter::Off),
        "error" => Some(LevelFilter::Error),
        "warn" | "warning" => Some(LevelFilter::Warn),
        "info" => Some(LevelFilter::Info),
        "debug" => Some(LevelFilter::Debug),
        "trace" => Some(LevelFilter::Trace),
        _ => None,
    }
}

impl MainConfig {
    pub fn log_level_filter(&self) -> LevelFilter {
        parse_level_filter(&self.log_level).unwrap_or(LevelFilter::Debug)
    }
}

impl InjectorConfig {
    /// Trims and de-duplicates the package lists the same way the injector does
    /// before any routing decision is made.
    pub fn normalized(mut self) -> Self {
        self.scoop = normalize_packages(self.scoop);
        self.scoop_details = normalize_scoop_details(self.scoop_details);
        self
    }
}

/// Parses a complete config file, applying the same version gate and legacy
/// `[scoop.<package>]` header rewrite as the injector.
///
/// Returns the parsed config plus the rewritten text when a migration happened,
/// so the caller can choose to persist it. This function does not touch the
/// filesystem.
pub fn parse_versioned_config(
    contents: &str,
    allow_migration: bool,
) -> Result<(InjectorConfig, Option<String>), String> {
    let without_bom = contents.strip_prefix('\u{feff}').unwrap_or(contents);
    let bom_len = contents.len() - without_bom.len();
    let preprocessed = preprocess_config(without_bom)?;
    let version: ConfigVersion =
        toml::from_str(&preprocessed).map_err(|error| error.to_string())?;
    if version.version.as_ref().is_none_or(|version| *version.get_ref() == 0) && !allow_migration {
        return Err("injector config version 0 requires an injector restart to migrate".into());
    }
    let migrated = match version.version {
        None => Some(insert_config_version(contents, bom_len)),
        Some(version) => match *version.get_ref() {
            0 => {
                let span = version.span();
                let mut migrated = contents.to_string();
                migrated.replace_range(span.start + bom_len..span.end + bom_len, "1");
                Some(migrated)
            }
            version if version == i64::from(CURRENT_CONFIG_VERSION) => None,
            version if version < 0 => {
                return Err(format!("config version must not be negative: {version}"))
            }
            version => {
                return Err(format!(
                "config version {version} is newer than supported version {CURRENT_CONFIG_VERSION}"
            ))
            }
        },
    };
    let candidate = migrated.as_deref().unwrap_or(contents);
    let candidate = candidate.strip_prefix('\u{feff}').unwrap_or(candidate);
    let preprocessed = preprocess_config(candidate)?;
    let parsed: InjectorConfig =
        toml::from_str(&preprocessed).map_err(|error| error.to_string())?;
    Ok((parsed.normalized(), migrated))
}

fn insert_config_version(contents: &str, bom_len: usize) -> String {
    let newline = if contents.contains("\r\n") { "\r\n" } else { "\n" };
    format!("{}version = 1{newline}{}", &contents[..bom_len], &contents[bom_len..])
}

fn preprocess_config(contents: &str) -> Result<String, String> {
    let mut rewritten = String::with_capacity(contents.len());
    for (line_no, line) in contents.split_inclusive('\n').enumerate() {
        rewritten.push_str(&rewrite_scoop_header(line, line_no + 1)?);
    }
    Ok(rewritten)
}

fn rewrite_scoop_header(line: &str, line_no: usize) -> Result<String, String> {
    let trimmed = line.trim_start();
    if trimmed.starts_with("[[") || !trimmed.starts_with("[scoop.") {
        return Ok(line.to_string());
    }

    let leading = &line[..line.len() - trimmed.len()];
    let Some(close_idx) = trimmed.find(']') else {
        return Err(format!("line {line_no}: unterminated [scoop.<package>] header"));
    };
    let header = &trimmed[..=close_idx];
    let trailer = &trimmed[close_idx + 1..];
    let header_body = &header[1..header.len() - 1];
    let package_fragment = header_body
        .strip_prefix("scoop.")
        .ok_or_else(|| format!("line {line_no}: invalid scoop header"))?;
    let package = decode_scoop_package_header(package_fragment.trim(), line_no)?;

    Ok(format!("{leading}[scoop_details.{package:?}]{trailer}"))
}

fn decode_scoop_package_header(fragment: &str, line_no: usize) -> Result<String, String> {
    if fragment.is_empty() {
        return Err(format!("line {line_no}: empty scoop package name"));
    }

    if (fragment.starts_with('"') && fragment.ends_with('"'))
        || (fragment.starts_with('\'') && fragment.ends_with('\''))
    {
        let wrapped = format!("package = {fragment}");
        let decoded: ScoopHeaderValue =
            toml::from_str(&wrapped).map_err(|error| format!("line {line_no}: {error}"))?;
        let package = decoded.package.trim();
        if package.is_empty() {
            return Err(format!("line {line_no}: empty scoop package name"));
        }
        return Ok(package.to_string());
    }

    Ok(fragment.to_string())
}

fn normalize_packages(packages: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();
    for package in packages {
        let package = package.trim();
        if !package.is_empty() && seen.insert(package.to_string()) {
            normalized.push(package.to_string());
        }
    }
    normalized
}

fn normalize_scoop_details(
    details: BTreeMap<String, toml::Table>,
) -> BTreeMap<String, toml::Table> {
    let mut normalized = BTreeMap::new();
    for (package, table) in details {
        let package = package.trim();
        if !package.is_empty() {
            normalized.insert(package.to_string(), table);
        }
    }
    normalized
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEMPLATE: &str = include_str!("../../template/injector.toml");

    #[test]
    fn bundled_template_parses_and_keeps_documented_defaults() {
        let (config, migrated) = parse_versioned_config(TEMPLATE, false).expect("template parses");
        assert!(migrated.is_none(), "template must already be at the current version");
        assert_eq!(config.version, CURRENT_CONFIG_VERSION);
        assert!(config.main.enabled);
        assert!(config.filter.enabled);
        assert!(config.filter.block_android_package);
        assert!(!config.filter.allow_unknown_package);
        assert!(config.intercept.get_key_entry);
        assert!(config.scoop.iter().any(|package| package == "com.google.android.gms"));
    }

    #[test]
    fn newer_version_is_rejected_rather_than_guessed() {
        let error = parse_versioned_config("version = 99\nscoop = []\n", false)
            .expect_err("future version must be rejected");
        assert!(error.contains("newer than supported version"), "{error}");
    }

    #[test]
    fn scoop_headers_are_rewritten_to_quoted_tables() {
        let source = "version = 1\n[scoop.com.example.app]\nmode = \"strict\"\n";
        let (config, migrated) = parse_versioned_config(source, false).expect("parses");
        assert!(migrated.is_none());
        assert!(config.scoop_details.contains_key("com.example.app"));
    }

    #[test]
    fn normalization_trims_and_deduplicates_packages() {
        let config = InjectorConfig {
            scoop: vec!["  com.example  ".into(), "com.example".into(), "".into()],
            ..Default::default()
        }
        .normalized();
        assert_eq!(config.scoop, vec!["com.example".to_string()]);
    }

    #[test]
    fn unknown_fields_are_rejected_because_the_injector_rejects_them() {
        let source = "version = 1\nscoop = []\n[filter]\nnot_a_field = true\n";
        assert!(parse_versioned_config(source, false).is_err());
    }

    #[test]
    fn log_level_filter_falls_back_to_debug() {
        assert_eq!(MainConfig::default().log_level_filter(), LevelFilter::Debug);
        let config = MainConfig { log_level: "off".into(), ..Default::default() };
        assert_eq!(config.log_level_filter(), LevelFilter::Off);
    }
}
