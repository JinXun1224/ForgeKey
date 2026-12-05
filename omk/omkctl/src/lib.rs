//! Read-only diagnostics for OhMyKeymint.
//!
//! Everything in this crate answers questions about the *installed* module:
//! which daemons are alive, what the keybox actually contains, whether a given
//! package would be routed to OMK, and why. It never writes to the module's
//! directories, never starts or stops a daemon, and never talks to the
//! KeyMint service except for an optional socket probe.
//!
//! Routing answers come from `omk-policy`, the same code the injector runs, so
//! this tool cannot disagree with the daemon about a decision.

pub mod checks;
pub mod keybox;
pub mod paths;
pub mod probe;
pub mod report;
pub mod route;
pub mod surface;
