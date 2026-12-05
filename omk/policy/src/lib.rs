//! Routing policy and injector configuration schema.
//!
//! This crate holds the parts of the injector that decide whether a caller may
//! use OMK. It deliberately has no Android dependency so that the same code can
//! be compiled, tested, and linked by host-side tools such as `omkctl`.
//!
//! Anything that reads files, watches paths, or touches Binder stays in the
//! `injector` crate.

pub mod config;
pub mod filter;
