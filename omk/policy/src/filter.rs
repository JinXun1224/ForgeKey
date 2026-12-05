//! The routing decision itself.
//!
//! `evaluate` is the single implementation of "may this caller use OMK?". The
//! injector calls it for live requests and `omkctl` calls it to explain why a
//! given package would or would not be routed to OMK.

use crate::config::InterceptConfig;

// Unix AID layout constants. These are part of the Android platform ABI and do
// not change between releases. The injector asserts at build time that they
// still match `kmr_common::consts`, so the values cannot drift silently.
pub const AID_APP_START: u32 = 10_000;
pub const AID_USER_OFFSET: u32 = 100_000;
pub const AID_SYSTEM: u32 = 1_000;

#[derive(Debug, Clone)]
pub enum PackageResolution {
    Known(Vec<String>),
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FilterDecision {
    Disabled,
    Allowed,
    RejectedAndroidPackage,
    RejectedByDenylist,
    RejectedNotInScope,
    RejectedUnknownPackage,
}

impl FilterDecision {
    pub fn allowed(self) -> bool {
        matches!(self, Self::Allowed | Self::Disabled)
    }

    /// Stable identifier for machine-readable output. Do not rename casually:
    /// tooling and the WebUI consume these strings.
    pub fn code(self) -> &'static str {
        match self {
            Self::Disabled => "filter_disabled",
            Self::Allowed => "allowed",
            Self::RejectedAndroidPackage => "rejected_android_package",
            Self::RejectedByDenylist => "rejected_denylist",
            Self::RejectedNotInScope => "rejected_not_in_scoop",
            Self::RejectedUnknownPackage => "rejected_unknown_package",
        }
    }
}

pub fn evaluate(
    scoop: &[String],
    config: &crate::config::FilterConfig,
    uid: u32,
    resolution: &PackageResolution,
) -> FilterDecision {
    if !config.enabled {
        return FilterDecision::Disabled;
    }

    if config.block_android_package && uid % AID_USER_OFFSET < AID_APP_START {
        return FilterDecision::RejectedAndroidPackage;
    }

    let packages = match resolution {
        PackageResolution::Known(packages) => packages,
        PackageResolution::Unknown => {
            return if config.allow_unknown_package {
                FilterDecision::Allowed
            } else {
                FilterDecision::RejectedUnknownPackage
            };
        }
    };

    if config.block_android_package
        && packages.iter().any(|pkg| pkg == "android" || pkg.starts_with("android."))
    {
        FilterDecision::RejectedAndroidPackage
    } else if packages.iter().any(|pkg| config.deny_packages.contains(pkg)) {
        FilterDecision::RejectedByDenylist
    } else if !packages.iter().any(|pkg| scoop.contains(pkg)) {
        FilterDecision::RejectedNotInScope
    } else {
        FilterDecision::Allowed
    }
}

/// Allows one explicitly configured shared-system-UID application without
/// allowing every uid-1000 process.
///
/// All of these must hold, otherwise `None` means "no exception applies" and
/// the caller keeps the normal rejection:
/// - the UID is AID_SYSTEM in the current user;
/// - the SELinux domain is an `*_app` domain, so `system_server` and platform
///   daemons never qualify;
/// - the process name is a plausible package name and is listed in
///   `system_app_contexts` with exactly the SID the caller actually has.
///
/// The scoop and deny lists are still authoritative: the exception only lifts
/// `block_android_package`.
pub fn evaluate_system_app(
    scoop: &[String],
    config: &crate::config::FilterConfig,
    uid: u32,
    sid: &str,
    process: &str,
) -> Option<FilterDecision> {
    if uid % AID_USER_OFFSET != AID_SYSTEM {
        return None;
    }
    let domain = sid.strip_prefix("u:r:")?.split_once(':')?.0;
    if !domain.ends_with("_app")
        || !valid_package_process(process)
        || config.system_app_contexts.get(process).map(String::as_str) != Some(sid)
    {
        return None;
    }
    let mut app_filter = config.clone();
    app_filter.block_android_package = false;
    Some(evaluate(scoop, &app_filter, uid, &PackageResolution::Known(vec![process.to_owned()])))
}

pub fn valid_package_process(process: &str) -> bool {
    process.contains('.')
        && process.split('.').all(|part| {
            !part.is_empty()
                && part.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
        })
}

/// The KeyStore operations the injector can route individually.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    GetSecurityLevel,
    GetKeyEntry,
    UpdateSubcomponent,
    ListEntries,
    DeleteKey,
    Grant,
    Ungrant,
    GetNumberOfEntries,
    ListEntriesBatched,
    GetSupplementaryAttestationInfo,
}

impl Method {
    pub const ALL: [Method; 10] = [
        Method::GetSecurityLevel,
        Method::GetKeyEntry,
        Method::UpdateSubcomponent,
        Method::ListEntries,
        Method::DeleteKey,
        Method::Grant,
        Method::Ungrant,
        Method::GetNumberOfEntries,
        Method::ListEntriesBatched,
        Method::GetSupplementaryAttestationInfo,
    ];

    /// Name as written in `injector.toml` under `[intercept]`.
    pub fn config_key(self) -> &'static str {
        match self {
            Self::GetSecurityLevel => "get_security_level",
            Self::GetKeyEntry => "get_key_entry",
            Self::UpdateSubcomponent => "update_subcomponent",
            Self::ListEntries => "list_entries",
            Self::DeleteKey => "delete_key",
            Self::Grant => "grant",
            Self::Ungrant => "ungrant",
            Self::GetNumberOfEntries => "get_number_of_entries",
            Self::ListEntriesBatched => "list_entries_batched",
            Self::GetSupplementaryAttestationInfo => "get_supplementary_attestation_info",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|method| method.config_key() == value)
    }
}

impl InterceptConfig {
    pub fn allows(&self, method: Method) -> bool {
        match method {
            Method::GetSecurityLevel => self.get_security_level,
            Method::GetKeyEntry => self.get_key_entry,
            Method::UpdateSubcomponent => self.update_subcomponent,
            Method::ListEntries => self.list_entries,
            Method::DeleteKey => self.delete_key,
            Method::Grant => self.grant,
            Method::Ungrant => self.ungrant,
            Method::GetNumberOfEntries => self.get_number_of_entries,
            Method::ListEntriesBatched => self.list_entries_batched,
            Method::GetSupplementaryAttestationInfo => self.get_supplementary_attestation_info,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::FilterConfig;
    use std::collections::BTreeMap;

    fn base_config() -> FilterConfig {
        FilterConfig::default()
    }

    fn base_scope() -> Vec<String> {
        vec!["com.allowed".to_string()]
    }

    #[test]
    fn disabled_filter_reports_disabled_and_allows() {
        let mut config = base_config();
        config.enabled = false;

        let decision = evaluate(&base_scope(), &config, 10_000, &PackageResolution::Unknown);
        assert!(decision.allowed());
        assert_eq!(decision, FilterDecision::Disabled);
    }

    #[test]
    fn android_package_is_rejected_when_blocking_is_enabled() {
        let config = base_config();
        let scope = vec!["android".to_string()];

        let decision = evaluate(
            &scope,
            &config,
            10_000,
            &PackageResolution::Known(vec!["android".to_string()]),
        );
        assert!(!decision.allowed());
        assert_eq!(decision, FilterDecision::RejectedAndroidPackage);
    }

    #[test]
    fn denylist_rejection_takes_precedence_over_scope() {
        let mut config = base_config();
        config.block_android_package = false;
        config.deny_packages = vec!["com.example.app".to_string()];
        let scope = vec!["com.example.app".to_string()];

        let decision = evaluate(
            &scope,
            &config,
            10_000,
            &PackageResolution::Known(vec!["com.example.app".to_string()]),
        );
        assert!(!decision.allowed());
        assert_eq!(decision, FilterDecision::RejectedByDenylist);
    }

    #[test]
    fn known_package_outside_scope_is_rejected() {
        let config = base_config();
        let decision = evaluate(
            &base_scope(),
            &config,
            10_000,
            &PackageResolution::Known(vec!["com.other".to_string()]),
        );
        assert!(!decision.allowed());
        assert_eq!(decision, FilterDecision::RejectedNotInScope);
    }

    #[test]
    fn unknown_package_follows_allow_unknown_flag() {
        let mut config = base_config();
        config.allow_unknown_package = false;
        assert_eq!(
            evaluate(&base_scope(), &config, 10_000, &PackageResolution::Unknown),
            FilterDecision::RejectedUnknownPackage
        );

        config.allow_unknown_package = true;
        assert_eq!(
            evaluate(&base_scope(), &config, 10_000, &PackageResolution::Unknown),
            FilterDecision::Allowed
        );
    }

    #[test]
    fn system_uid_is_rejected_even_when_listed_in_scope() {
        let config = base_config();
        let decision = evaluate(
            &base_scope(),
            &config,
            1000,
            &PackageResolution::Known(vec!["com.allowed".to_string()]),
        );
        assert_eq!(decision, FilterDecision::RejectedAndroidPackage);
    }

    #[test]
    fn shared_uid_is_allowed_when_any_package_is_in_scope() {
        let config = base_config();
        let decision = evaluate(
            &base_scope(),
            &config,
            10_000,
            &PackageResolution::Known(vec!["com.other".to_string(), "com.allowed".to_string()]),
        );
        assert_eq!(decision, FilterDecision::Allowed);
    }

    #[test]
    fn every_method_round_trips_through_its_config_key() {
        for method in Method::ALL {
            assert_eq!(Method::parse(method.config_key()), Some(method));
            assert!(InterceptConfig::default().allows(method));
        }
        assert_eq!(Method::parse("not_a_method"), None);
    }

    fn system_app_config() -> (crate::config::FilterConfig, Vec<String>) {
        let config = FilterConfig {
            system_app_contexts: BTreeMap::from([(
                "com.oplus.engineermode".to_string(),
                "u:r:engineermode_app:s0".to_string(),
            )]),
            ..Default::default()
        };
        (config, vec!["com.oplus.engineermode".to_string()])
    }

    #[test]
    fn configured_system_app_is_allowed_despite_uid_1000() {
        let (config, scoop) = system_app_config();
        let decision = evaluate_system_app(
            &scoop,
            &config,
            AID_SYSTEM,
            "u:r:engineermode_app:s0",
            "com.oplus.engineermode",
        );
        assert_eq!(decision, Some(FilterDecision::Allowed));
    }

    #[test]
    fn system_app_exception_still_respects_scoop_and_denylist() {
        let (config, scoop) = system_app_config();
        let not_scoped = evaluate_system_app(
            &[],
            &config,
            AID_SYSTEM,
            "u:r:engineermode_app:s0",
            "com.oplus.engineermode",
        );
        assert_eq!(not_scoped, Some(FilterDecision::RejectedNotInScope));

        let mut denied = config.clone();
        denied.deny_packages = vec!["com.oplus.engineermode".to_string()];
        let denied_decision = evaluate_system_app(
            &scoop,
            &denied,
            AID_SYSTEM,
            "u:r:engineermode_app:s0",
            "com.oplus.engineermode",
        );
        assert_eq!(denied_decision, Some(FilterDecision::RejectedByDenylist));
    }

    #[test]
    fn system_app_exception_requires_the_exact_sid() {
        let (config, scoop) = system_app_config();
        assert_eq!(
            evaluate_system_app(
                &scoop,
                &config,
                AID_SYSTEM,
                "u:r:platform_app:s0",
                "com.oplus.engineermode"
            ),
            None
        );
    }

    #[test]
    fn system_app_exception_never_covers_platform_domains() {
        let (config, scoop) = system_app_config();
        for (sid, process) in
            [("u:r:system_server:s0", "com.oplus.engineermode"), ("u:r:system_app:s0", "android")]
        {
            assert_eq!(evaluate_system_app(&scoop, &config, AID_SYSTEM, sid, process), None);
        }
    }

    #[test]
    fn system_app_exception_only_applies_to_uid_1000() {
        let (config, scoop) = system_app_config();
        for uid in [0, 10_000, 10_100] {
            assert_eq!(
                evaluate_system_app(
                    &scoop,
                    &config,
                    uid,
                    "u:r:engineermode_app:s0",
                    "com.oplus.engineermode"
                ),
                None,
                "uid {uid}"
            );
        }
    }

    #[test]
    fn system_app_exception_rejects_non_package_process_names() {
        for name in ["", "engineermode", "com..oplus", ".oplus", "com.oplus."] {
            assert!(!valid_package_process(name), "{name}");
        }
        assert!(valid_package_process("com.oplus.engineermode"));
        assert!(valid_package_process("a_b.c_d1"));
    }

    #[test]
    fn isolated_uid_is_decided_by_its_host_packages() {
        // Regression guard for the class of bug reported as issue #98: an
        // isolated child of a scooped app must be routed by the host's
        // packages, not by its own UID. The injector resolves the host through
        // ActivityManager and passes those package names here.
        let config = FilterConfig::default();
        let scoop = vec!["com.google.android.gms".to_string()];

        let attributed = evaluate(
            &scoop,
            &config,
            99_014,
            &PackageResolution::Known(vec!["com.google.android.gms".to_string()]),
        );
        assert_eq!(attributed, FilterDecision::Allowed);

        // When attribution fails the default must stay on System rather than
        // guessing, which is why a broken helper looks like "the grant is not
        // readable" instead of a routing error.
        assert_eq!(
            evaluate(&scoop, &config, 99_014, &PackageResolution::Unknown),
            FilterDecision::RejectedUnknownPackage
        );

        // allow_unknown_package is the deliberate way to opt out of that
        // safety, at the cost of routing every unresolved caller to OMK.
        let mut permissive = config.clone();
        permissive.allow_unknown_package = true;
        assert_eq!(
            evaluate(&scoop, &permissive, 99_014, &PackageResolution::Unknown),
            FilterDecision::Allowed
        );
    }

    #[test]
    fn android_package_names_are_rejected_even_for_app_uids() {
        let config = base_config();
        for name in ["android", "android.ext.shared"] {
            let decision = evaluate(
                &base_scope(),
                &config,
                10_000,
                &PackageResolution::Known(vec![name.to_string()]),
            );
            assert_eq!(decision, FilterDecision::RejectedAndroidPackage, "{name}");
        }
    }
}
