//! Explains the routing decision for one package.
//!
//! The decision itself comes from `omk-policy::filter::evaluate`, the function
//! the injector calls for live requests. This module only adds the human
//! explanation around it, so a "why is this app on System?" answer cannot drift
//! away from what the daemon would actually do.

use std::collections::BTreeMap;

use omk_policy::config::InjectorConfig;
use omk_policy::filter::{evaluate, Method, PackageResolution};
use serde::Serialize;

use crate::report::SCHEMA_VERSION;

#[derive(Debug, Clone, Serialize)]
pub struct Step {
    pub id: &'static str,
    /// `pass`, `reject` or `note`.
    pub outcome: &'static str,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct RouteReport {
    pub schema: u32,
    pub package: String,
    pub uid: u32,
    pub filter_decision: &'static str,
    /// `omk` or `system`.
    pub backend: &'static str,
    pub method: Option<String>,
    pub methods: BTreeMap<&'static str, &'static str>,
    pub steps: Vec<Step>,
    pub notes: Vec<String>,
}

/// Default UID assumed when the caller does not supply one: user 0's first app
/// UID. The tool cannot know the real UID without querying ActivityManager,
/// which is exactly what the injector does at runtime.
pub const ASSUMED_APP_UID: u32 = 10_000;

pub fn explain(
    config: &InjectorConfig,
    package: &str,
    uid: u32,
    method: Option<Method>,
    sid: Option<&str>,
) -> RouteReport {
    let mut steps = Vec::new();
    let mut notes = Vec::new();

    if config.main.enabled {
        steps.push(Step {
            id: "injector.enabled",
            outcome: "pass",
            detail: "injector.toml has main.enabled = true".into(),
        });
    } else {
        steps.push(Step {
            id: "injector.enabled",
            outcome: "reject",
            detail: "injector.toml has main.enabled = false, so every request stays on System"
                .into(),
        });
    }

    let mut decision = evaluate(
        &config.scoop,
        &config.filter,
        uid,
        &PackageResolution::Known(vec![package.to_string()]),
    );
    // The shared-system-UID exception is evaluated only when the caller tells us
    // which SELinux identity to model; without it the filter rejects uid 1000.
    let system_app = sid.and_then(|sid| {
        omk_policy::filter::evaluate_system_app(&config.scoop, &config.filter, uid, sid, package)
    });
    if let Some(exception) = system_app {
        decision = exception;
    }

    if !config.filter.enabled {
        steps.push(Step {
            id: "filter.enabled",
            outcome: "note",
            detail: "filter is disabled, so the scoop list and deny list are ignored".into(),
        });
        notes.push(
            "filter.enabled = false routes every caller to OMK, including system processes. \
             This is not the default and is outside the supported configuration."
                .into(),
        );
    } else {
        steps.push(Step {
            id: "filter.enabled",
            outcome: "pass",
            detail: "filter is enabled".into(),
        });
        if config.filter.block_android_package && uid % 100_000 < 10_000 {
            if let (Some(sid), Some(exception)) = (sid, system_app) {
                steps.push(Step {
                    id: "filter.system_app",
                    outcome: if exception.allowed() { "pass" } else { "reject" },
                    detail: format!(
                        "uid {uid} matched system_app_contexts for {package} with {sid}"
                    ),
                });
            } else {
                steps.push(Step {
                    id: "filter.uid",
                    outcome: "reject",
                    detail: format!(
                        "uid {uid} is a platform identity, which block_android_package rejects"
                    ),
                });
            }
        } else {
            steps.push(Step {
                id: "filter.uid",
                outcome: "pass",
                detail: format!("uid {uid} is an application identity"),
            });
        }
        if config.filter.deny_packages.iter().any(|denied| denied == package) {
            steps.push(Step {
                id: "filter.denylist",
                outcome: "reject",
                detail: format!("{package} is listed in filter.deny_packages"),
            });
        } else if config.scoop.iter().any(|scoped| scoped == package) {
            steps.push(Step {
                id: "filter.scoop",
                outcome: "pass",
                detail: format!("{package} is listed in scoop"),
            });
        } else {
            steps.push(Step {
                id: "filter.scoop",
                outcome: "reject",
                detail: format!("{package} is not listed in scoop"),
            });
        }
    }

    finalize_step(&mut steps, "filter.result", decision.code(), decision.allowed());

    let backend = if config.main.enabled && decision.allowed() {
        match method {
            Some(method) => {
                let allowed = config.intercept.allows(method);
                steps.push(Step {
                    id: "intercept.method",
                    outcome: if allowed { "pass" } else { "reject" },
                    detail: format!(
                        "[intercept] {} = {}",
                        method.config_key(),
                        if allowed { "true" } else { "false" }
                    ),
                });
                if allowed {
                    "omk"
                } else {
                    "system"
                }
            }
            None => "omk",
        }
    } else {
        "system"
    };

    let mut methods = BTreeMap::new();
    for candidate in Method::ALL {
        let routed =
            config.main.enabled && decision.allowed() && config.intercept.allows(candidate);
        methods.insert(candidate.config_key(), if routed { "omk" } else { "system" });
    }

    if method.is_none() {
        notes.push(
            "No --method was given, so the backend shown assumes the request method is intercepted."
                .into(),
        );
    }
    notes.push(format!(
        "Answer is derived from injector.toml with uid {uid}. If the daemon rejected the last \
         file change, its running configuration may differ; compare the file's mtime with the \
         injector restart time."
    ));
    if sid.is_none() && uid % 100_000 == 1_000 {
        notes.push(
            "uid 1000 is normally rejected. If this package is configured in \
             system_app_contexts, pass --sid with the process SELinux label to model the exception."
                .into(),
        );
    }
    let app_id = uid % 100_000;
    if (90_000..=99_999).contains(&app_id) {
        notes.push(format!(
            "uid {uid} is an isolated identity. The injector resolves its host application through \
             ActivityManager (pid and uid) and filters by the host's packages. If that lookup fails, \
             the caller is Unknown and allow_unknown_package decides; pass the host package name \
             here to model the resolved case."
        ));
    }
    if uid == ASSUMED_APP_UID {
        notes.push(
            "uid 10000 was assumed. Shared UIDs, isolated processes and SDK sandboxes are \
             resolved at runtime and can differ; pass --uid to model them."
                .into(),
        );
    }

    RouteReport {
        schema: SCHEMA_VERSION,
        package: package.to_string(),
        uid,
        filter_decision: decision.code(),
        backend,
        method: method.map(|method| method.config_key().to_string()),
        methods,
        steps,
        notes,
    }
}

fn finalize_step(steps: &mut Vec<Step>, id: &'static str, code: &str, allowed: bool) {
    steps.push(Step {
        id,
        outcome: if allowed { "pass" } else { "reject" },
        detail: format!("filter decision: {code}"),
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use omk_policy::config::FilterConfig;

    fn config() -> InjectorConfig {
        InjectorConfig { scoop: vec!["com.example.app".into()], ..Default::default() }
    }

    #[test]
    fn scooped_package_routes_to_omk() {
        let report = explain(&config(), "com.example.app", 10_500, None, None);
        assert_eq!(report.backend, "omk");
        assert_eq!(report.filter_decision, "allowed");
        assert_eq!(report.methods["get_key_entry"], "omk");
    }

    #[test]
    fn package_outside_scoop_routes_to_system_with_a_reason() {
        let report = explain(&config(), "com.other.app", 10_500, None, None);
        assert_eq!(report.backend, "system");
        assert_eq!(report.filter_decision, "rejected_not_in_scoop");
        assert!(report
            .steps
            .iter()
            .any(|step| step.id == "filter.scoop" && step.outcome == "reject"));
    }

    #[test]
    fn platform_uid_is_rejected_but_reported_as_its_own_step() {
        let report = explain(&config(), "com.example.app", 1000, None, None);
        assert_eq!(report.backend, "system");
        assert_eq!(report.filter_decision, "rejected_android_package");
    }

    #[test]
    fn disabled_intercept_method_falls_back_per_method() {
        let mut config = config();
        config.intercept.get_key_entry = false;
        let report = explain(&config, "com.example.app", 10_500, Some(Method::GetKeyEntry), None);
        assert_eq!(report.backend, "system");
        assert_eq!(report.methods["get_key_entry"], "system");
        // Other methods stay on OMK.
        assert_eq!(report.methods["grant"], "omk");
    }

    #[test]
    fn denylist_beats_scoop_membership() {
        let mut config = config();
        config.filter.deny_packages = vec!["com.example.app".into()];
        let report = explain(&config, "com.example.app", 10_500, None, None);
        assert_eq!(report.filter_decision, "rejected_denylist");
        assert_eq!(report.backend, "system");
    }

    #[test]
    fn configured_system_app_is_allowed_with_its_sid() {
        let mut config = config();
        config.scoop = vec!["com.oplus.engineermode".into()];
        config.filter.system_app_contexts = std::collections::BTreeMap::from([(
            "com.oplus.engineermode".to_string(),
            "u:r:engineermode_app:s0".to_string(),
        )]);
        let report = explain(
            &config,
            "com.oplus.engineermode",
            1_000,
            None,
            Some("u:r:engineermode_app:s0"),
        );
        assert_eq!(report.backend, "omk");
        assert_eq!(report.filter_decision, "allowed");
        assert!(report.steps.iter().any(|step| step.id == "filter.system_app"));
    }

    #[test]
    fn wrong_sid_keeps_the_platform_rejection() {
        let mut config = config();
        config.scoop = vec!["com.oplus.engineermode".into()];
        config.filter.system_app_contexts = std::collections::BTreeMap::from([(
            "com.oplus.engineermode".to_string(),
            "u:r:engineermode_app:s0".to_string(),
        )]);
        let report =
            explain(&config, "com.oplus.engineermode", 1_000, None, Some("u:r:system_server:s0"));
        assert_eq!(report.backend, "system");
        assert_eq!(report.filter_decision, "rejected_android_package");
    }

    #[test]
    fn isolated_uid_explains_host_attribution() {
        let report = explain(&config(), "com.example.app", 99_014, None, None);
        assert!(
            report.notes.iter().any(|note| note.contains("isolated identity")),
            "{:?}",
            report.notes
        );
    }

    #[test]
    fn disabled_injector_stops_every_route() {
        let mut config = config();
        config.main.enabled = false;
        let report = explain(&config, "com.example.app", 10_500, None, None);
        assert_eq!(report.backend, "system");
        assert!(report.steps.iter().any(|step| step.id == "injector.enabled"));
    }

    #[test]
    fn disabled_filter_allows_everything_and_says_so() {
        let mut config = config();
        config.filter = FilterConfig { enabled: false, ..Default::default() };
        let report = explain(&config, "com.other.app", 10_500, None, None);
        assert_eq!(report.backend, "omk");
        assert_eq!(report.filter_decision, "filter_disabled");
        assert!(report.notes.iter().any(|note| note.contains("filter.enabled = false")));
    }
}
