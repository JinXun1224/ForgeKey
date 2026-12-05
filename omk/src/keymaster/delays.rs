//! Optional timing jitter for software KeyMint work.
//!
//! A software backend answers much faster than a TEE. Clients that classify the
//! backend by timing can notice that. These helpers add a configurable,
//! bounded, inclusive random delay before work starts, so the observed latency
//! distribution is closer to hardware without pretending to provide hardware
//! security.
//!
//! The delay is applied before the work and before any database or RPC lock is
//! taken, so it holds only the calling thread. It does not change routing,
//! permissions, key metadata, or reported security levels, and it cannot make a
//! detector accept the device.
//!
//! Defaults match the reference implementation: `[9, 21]` for operations,
//! `[6, 16]` for generation, `[1, 4]` for control calls. Setting a range to
//! `[0, 0]` disables it.

use std::time::Duration;

use crate::config;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Category {
    /// `createOperation`, `updateAad`, `update`, `finish`, `abort`.
    Operation,
    /// `generateKey`, `importKey`, `importWrappedKey`, and their retries.
    Generation,
    /// Cheap control calls: `getHardwareInfo`, `addRngEntropy`, `deleteKey`,
    /// `deleteAllKeys`, `earlyBootEnded`.
    Control,
}

impl Category {
    fn range(self) -> [u16; 2] {
        // Tests and early startup may reach this code before the runtime
        // configuration is installed; no configuration means no extra wait.
        let Some(lock) = config::CONFIG.get() else {
            return [0, 0];
        };
        let guard = lock.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        match self {
            Category::Operation => guard.main.ta_operation_delay_ms,
            Category::Generation => guard.main.ta_generation_delay_ms,
            Category::Control => guard.main.ta_control_delay_ms,
        }
    }
}

/// Sleeps for a random duration inside the configured inclusive range.
///
/// A disabled range returns immediately. An inverted or zero-width range is
/// treated as "no extra wait" rather than panicking: configuration validation
/// rejects it at load time, and a request reaching this point must still be
/// served.
pub fn apply(category: Category) {
    let [minimum, maximum] = category.range();
    if maximum == 0 || minimum > maximum {
        return;
    }
    let span = u32::from(maximum) - u32::from(minimum) + 1;
    let millis = u32::from(minimum) + u32::from(rand::random::<u16>()) % span;
    if millis > 0 {
        std::thread::sleep(Duration::from_millis(u64::from(millis)));
    }
}

/// Validates one configured range: `0 <= minimum <= maximum <= 250`.
pub fn range_is_valid(value: [u16; 2]) -> bool {
    value[0] <= value[1] && value[1] <= 250
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges_are_bounded_and_ordered() {
        assert!(range_is_valid([0, 0]));
        assert!(range_is_valid([9, 21]));
        assert!(range_is_valid([250, 250]));
        assert!(!range_is_valid([21, 9]));
        assert!(!range_is_valid([0, 251]));
    }
}
