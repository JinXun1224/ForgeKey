//! Routing decision, re-exported from `omk-policy`.
//!
//! The implementation lives in the shared crate so that host-side tooling
//! (`omkctl`) answers routing questions with exactly the code the injector
//! runs. Nothing here may duplicate that logic.

pub use omk_policy::filter::{evaluate, evaluate_system_app, FilterDecision, PackageResolution};

#[cfg(test)]
mod tests {
    use kmr_common::consts::{AID_APP_START, AID_USER_OFFSET};

    /// The shared crate cannot depend on `kmr-common` because that pulls in the
    /// NDK Binder shim. Keep the two definitions pinned together instead: if
    /// Android ever changes the AID layout, this fails on the device gate.
    #[test]
    fn shared_aid_constants_match_platform_constants() {
        assert_eq!(omk_policy::filter::AID_APP_START, AID_APP_START);
        assert_eq!(omk_policy::filter::AID_USER_OFFSET, AID_USER_OFFSET);
    }
}
