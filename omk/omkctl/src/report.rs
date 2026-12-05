//! Check results and the machine-readable report shape.
//!
//! The `schema` field is versioned on purpose: the WebUI consumes this JSON, so
//! adding fields is fine but changing the meaning of an existing one is not.

use serde::Serialize;

pub const SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Pass,
    Warn,
    Fail,
    Skip,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pass => "pass",
            Self::Warn => "warn",
            Self::Fail => "fail",
            Self::Skip => "skip",
        }
    }

    pub fn is_bad(self) -> bool {
        matches!(self, Self::Fail)
    }

    pub fn needs_attention(self) -> bool {
        matches!(self, Self::Fail | Self::Warn)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Check {
    /// Stable identifier. The WebUI may key translations or actions off it.
    pub id: &'static str,
    pub status: Status,
    pub detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<&'static str>,
}

#[derive(Debug, Default, Clone, Copy, Serialize)]
pub struct Summary {
    pub pass: u32,
    pub warn: u32,
    pub fail: u32,
    pub skip: u32,
}

#[derive(Debug, Default)]
pub struct Checks {
    items: Vec<Check>,
}

impl Checks {
    pub fn pass(&mut self, id: &'static str, detail: impl Into<String>) {
        self.push(id, Status::Pass, detail.into(), None)
    }

    pub fn warn(&mut self, id: &'static str, detail: impl Into<String>, hint: &'static str) {
        self.push(id, Status::Warn, detail.into(), Some(hint))
    }

    pub fn fail(&mut self, id: &'static str, detail: impl Into<String>, hint: &'static str) {
        self.push(id, Status::Fail, detail.into(), Some(hint))
    }

    pub fn skip(&mut self, id: &'static str, detail: impl Into<String>) {
        self.push(id, Status::Skip, detail.into(), None)
    }

    fn push(
        &mut self,
        id: &'static str,
        status: Status,
        detail: String,
        hint: Option<&'static str>,
    ) {
        // A repeated id means two code paths disagreed; keep the more severe
        // result so a failure cannot be masked by a later pass.
        if let Some(existing) = self.items.iter_mut().find(|check| check.id == id) {
            let severity = |s: Status| match s {
                Status::Skip => 0,
                Status::Pass => 1,
                Status::Warn => 2,
                Status::Fail => 3,
            };
            if severity(status) > severity(existing.status) {
                existing.status = status;
                existing.detail = detail;
                existing.hint = hint;
            }
            return;
        }
        self.items.push(Check { id, status, detail, hint });
    }

    pub fn summary(&self) -> Summary {
        let mut summary = Summary::default();
        for check in &self.items {
            match check.status {
                Status::Pass => summary.pass += 1,
                Status::Warn => summary.warn += 1,
                Status::Fail => summary.fail += 1,
                Status::Skip => summary.skip += 1,
            }
        }
        summary
    }

    pub fn worst(&self) -> Status {
        if self.items.iter().any(|c| c.status == Status::Fail) {
            Status::Fail
        } else if self.items.iter().any(|c| c.status == Status::Warn) {
            Status::Warn
        } else {
            Status::Pass
        }
    }

    pub fn into_vec(self) -> Vec<Check> {
        self.items
    }

    pub fn as_slice(&self) -> &[Check] {
        &self.items
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_check_id_keeps_the_more_severe_result() {
        let mut checks = Checks::default();
        checks.pass("keybox", "ok");
        checks.fail("keybox", "expired", "replace it");
        checks.pass("keybox", "ok again");

        let summary = checks.summary();
        assert_eq!(summary.fail, 1);
        assert_eq!(summary.pass, 0);
        assert_eq!(checks.worst(), Status::Fail);
    }

    #[test]
    fn summary_counts_every_status() {
        let mut checks = Checks::default();
        checks.pass("a", "");
        checks.warn("b", "", "hint");
        checks.skip("c", "");
        let summary = checks.summary();
        assert_eq!((summary.pass, summary.warn, summary.fail, summary.skip), (1, 1, 0, 1));
        assert_eq!(checks.worst(), Status::Warn);
    }
}
