//! Read-only inspection of an Android keybox file.
//!
//! This does not verify signatures: signature verification needs the trust
//! anchors and is the KeyMint backend's job. What it does check is everything a
//! user can act on: is the file parseable, does every certificate chain link
//! up, has anything expired, and does the leaf actually carry the Android
//! attestation extension.

use std::fs;
use std::path::Path;

use base64::Engine as _;
use regex::Regex;
use serde::Serialize;
use x509_cert::der::Decode;
use x509_cert::Certificate;

use crate::report::Checks;

/// OID of the Android attestation extension, carried by the leaf certificate of
/// a real keybox.
const ATTESTATION_OID: &str = "1.3.6.1.4.1.11129.2.1.17";

#[derive(Debug, Clone, Serialize)]
pub struct CertInfo {
    pub subject: String,
    pub issuer: String,
    pub not_before_unix: i64,
    pub not_after_unix: i64,
    pub days_remaining: i64,
    pub expired: bool,
    pub attestation_extension: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct KeyEntry {
    pub algorithm: String,
    pub private_key_format: Option<String>,
    pub declared_certificates: Option<usize>,
    pub certificates: Vec<CertInfo>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct KeyboxEntry {
    pub device_id: Option<String>,
    pub keys: Vec<KeyEntry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChainShape {
    Unknown,
    Tee,
    Strongbox,
    Rkp,
    Software,
}

impl ChainShape {
    pub fn label(self) -> &'static str {
        match self {
            Self::Unknown => "unknown",
            Self::Tee => "TEE",
            Self::Strongbox => "StrongBox",
            Self::Rkp => "RKP",
            Self::Software => "software",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct KeyboxInfo {
    pub path: String,
    pub present: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub keyboxes: Vec<KeyboxEntry>,
    pub certificate_count: usize,
    pub chain_shape: ChainShape,
}

impl KeyboxInfo {
    fn empty(path: &Path) -> Self {
        Self {
            path: path.display().to_string(),
            present: false,
            error: None,
            keyboxes: Vec::new(),
            certificate_count: 0,
            chain_shape: ChainShape::Unknown,
        }
    }
}

pub fn inspect(path: &Path, now_unix: i64, checks: &mut Checks) -> KeyboxInfo {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string());

    let contents = match fs::read_to_string(path) {
        Ok(contents) => contents,
        Err(error) => {
            let info = KeyboxInfo::empty(path);
            if error.kind() == std::io::ErrorKind::NotFound {
                checks.fail(
                    "keybox.present",
                    format!("{name} is missing; KeyMint cannot sign attestations"),
                    "Put a valid keybox.xml at /data/misc/keystore/omk/keybox.xml",
                );
            } else {
                checks.fail(
                    "keybox.present",
                    format!("{name} cannot be read: {error}"),
                    "Check file permissions: the KeyMint process must be able to read it",
                );
            }
            return info;
        }
    };

    let mut info = KeyboxInfo {
        path: path.display().to_string(),
        present: true,
        error: None,
        keyboxes: Vec::new(),
        certificate_count: 0,
        chain_shape: ChainShape::Unknown,
    };

    if let Err(error) = parse_keyboxes(&contents, now_unix, &mut info) {
        info.error = Some(error.clone());
        checks.fail(
            "keybox.parse",
            format!("{name} is not a usable keybox: {error}"),
            "Replace the file with a complete, unmodified keybox.xml",
        );
        return info;
    }

    if info.certificate_count == 0 {
        checks.fail(
            "keybox.parse",
            format!("{name} contains no readable certificate"),
            "Replace the file with a complete, unmodified keybox.xml",
        );
        return info;
    }

    info.chain_shape = detect_chain_shape(&info);
    checks.pass(
        "keybox.present",
        format!(
            "{name}: {stacks} key(s), {certs} certificate(s), {shape} chain",
            stacks = info.keyboxes.iter().map(|k| k.keys.len()).sum::<usize>(),
            certs = info.certificate_count,
            shape = info.chain_shape.label()
        ),
    );

    evaluate_chains(&name, &info, now_unix, checks);
    info
}

fn detect_chain_shape(info: &KeyboxInfo) -> ChainShape {
    let mut names = String::new();
    for keybox in &info.keyboxes {
        for key in &keybox.keys {
            for cert in &key.certificates {
                names.push_str(&cert.subject);
                names.push('|');
                names.push_str(&cert.issuer);
                names.push('|');
            }
        }
    }
    let names = names.to_ascii_lowercase();
    if names.contains("remote key provisioning")
        || names.contains("google hardware attestation root")
        || names.contains("google rkp")
    {
        ChainShape::Rkp
    } else if names.contains("strongbox") {
        ChainShape::Strongbox
    } else if names.contains("trusted execution") || names.contains("tee") {
        ChainShape::Tee
    } else if names.contains("software attestation")
        || names.contains("android keystore software")
        || names.contains("aosp software")
    {
        ChainShape::Software
    } else if info.keyboxes.iter().any(|keybox| {
        keybox.device_id.as_deref().is_some_and(|id| id.eq_ignore_ascii_case("sw"))
    }) {
        ChainShape::Software
    } else {
        ChainShape::Unknown
    }
}

fn parse_keyboxes(contents: &str, now_unix: i64, info: &mut KeyboxInfo) -> Result<(), String> {
    if !contents.contains("<AndroidAttestation") && !contents.contains("<Keybox") {
        return Err("missing <Keybox> or <AndroidAttestation> root element".into());
    }

    let keybox_re = Regex::new(r#"(?s)<Keybox\b([^>]*)>(.*?)</Keybox>"#).expect("static regex");
    let key_re =
        Regex::new(r#"(?s)<Key\s+algorithm="([^"]+)"[^>]*>(.*?)</Key>"#).expect("static regex");
    let cert_re =
        Regex::new(r#"(?s)<Certificate(?:\s+[^>]*)?>(.*?)</Certificate>"#).expect("static regex");
    let count_re = Regex::new(r#"(?s)<NumberOfCertificates>\s*(\d+)\s*</NumberOfCertificates>"#)
        .expect("static regex");
    let pem_re = Regex::new(r#"(?s)<PrivateKey[^>]*\bformat="([^"]+)""#).expect("static regex");
    let device_re = Regex::new(r#"DeviceID="([^"]+)""#).expect("static regex");

    for keybox in keybox_re.captures_iter(contents) {
        let device_id = device_re.captures(&keybox[1]).map(|capture| capture[1].to_string());
        let body = &keybox[2];
        let mut entry = KeyboxEntry { device_id, keys: Vec::new() };

        for key in key_re.captures_iter(body) {
            let algorithm = key[1].to_string();
            let key_body = &key[2];
            let private_key_format = pem_re
                .captures(key_body)
                .map(|capture| capture[1].to_string())
                .or_else(|| key_body.contains("<PrivateKey").then(|| "unknown".to_string()));
            let declared_certificates =
                count_re.captures(key_body).and_then(|capture| capture[1].parse::<usize>().ok());

            let mut certificates = Vec::new();
            let mut errors = Vec::new();
            for certificate in cert_re.captures_iter(key_body) {
                match decode_certificate(&certificate[1], now_unix) {
                    Ok(cert) => certificates.push(cert),
                    Err(error) => errors.push(error),
                }
            }

            info.certificate_count += certificates.len();
            entry.keys.push(KeyEntry {
                algorithm,
                private_key_format,
                declared_certificates,
                certificates,
                errors,
            });
        }

        if !entry.keys.is_empty() {
            info.keyboxes.push(entry);
        }
    }

    if info.keyboxes.is_empty() {
        return Err("no <Key algorithm=...> entry found".into());
    }
    Ok(())
}

fn decode_certificate(body: &str, now_unix: i64) -> Result<CertInfo, String> {
    let base64: String =
        body.lines().filter(|line| !line.contains("-----")).map(str::trim).collect();
    if base64.is_empty() {
        return Err("empty certificate block".into());
    }
    let der = base64::engine::general_purpose::STANDARD
        .decode(base64.as_bytes())
        .map_err(|error| format!("certificate is not valid base64: {error}"))?;
    let certificate = Certificate::from_der(&der)
        .map_err(|error| format!("certificate is not valid DER: {error}"))?;

    let not_before_unix =
        certificate.tbs_certificate().validity().not_before.to_unix_duration().as_secs() as i64;
    let not_after_unix =
        certificate.tbs_certificate().validity().not_after.to_unix_duration().as_secs() as i64;
    let days_remaining = (not_after_unix - now_unix).div_euclid(86_400);
    let attestation_extension =
        certificate.tbs_certificate().extensions().as_ref().is_some_and(|extensions| {
            extensions.iter().any(|extension| extension.extn_id.to_string() == ATTESTATION_OID)
        });

    Ok(CertInfo {
        subject: certificate.tbs_certificate().subject().to_string(),
        issuer: certificate.tbs_certificate().issuer().to_string(),
        not_before_unix,
        not_after_unix,
        days_remaining,
        expired: not_after_unix <= now_unix,
        attestation_extension,
    })
}

fn evaluate_chains(name: &str, info: &KeyboxInfo, _now_unix: i64, checks: &mut Checks) {
    let mut chain_problem: Option<String> = None;
    let mut expired: Vec<String> = Vec::new();
    let mut expiring: Vec<String> = Vec::new();
    let mut missing_extension: Vec<String> = Vec::new();
    let mut unreadable: Vec<String> = Vec::new();

    for keybox in &info.keyboxes {
        for key in &keybox.keys {
            let label = format!("{} key", key.algorithm);
            for error in &key.errors {
                unreadable.push(format!("{label}: {error}"));
            }
            if key.certificates.is_empty() {
                chain_problem.get_or_insert_with(|| format!("{label}: no certificate"));
                continue;
            }
            if let Some(declared) = key.declared_certificates {
                if declared != key.certificates.len() && unreadable.is_empty() {
                    chain_problem.get_or_insert_with(|| {
                        format!(
                            "{label}: declares {declared} certificate(s) but contains {}",
                            key.certificates.len()
                        )
                    });
                }
            }
            for window in key.certificates.windows(2) {
                let (child, parent) = (&window[0], &window[1]);
                if child.issuer != parent.subject {
                    chain_problem.get_or_insert_with(|| {
                        format!(
                            "{label}: certificate chain is not linked ({child} -> {parent})",
                            child = child.subject,
                            parent = parent.subject
                        )
                    });
                }
            }
            let leaf = &key.certificates[0];
            if leaf.expired {
                expired.push(format!("{label} ({})", leaf.subject));
            } else if leaf.days_remaining < 30 {
                expiring.push(format!("{label}: {} day(s) left", leaf.days_remaining));
            }
            if !leaf.attestation_extension {
                missing_extension.push(label);
            }
        }
    }

    match info.chain_shape {
        ChainShape::Rkp => checks.pass("keybox.shape", format!("{name}: RKP certificate chain")),
        ChainShape::Tee | ChainShape::Strongbox => checks.pass(
            "keybox.shape",
            format!("{name}: {} certificate chain", info.chain_shape.label()),
        ),
        ChainShape::Software => checks.warn(
            "keybox.shape",
            format!("{name}: software attestation chain, not a TEE/RKP chain"),
            "Use a device keybox or an RKP-provisioned chain for hardware-backed attestation",
        ),
        ChainShape::Unknown => checks.warn(
            "keybox.shape",
            format!("{name}: certificate chain shape is not recognized"),
            "Inspect the keybox issuer names; a hardware keybox usually names TEE, StrongBox or RKP",
        ),
    }

    match chain_problem {
        Some(detail) => checks.fail(
            "keybox.chain",
            format!("{name}: {detail}"),
            "Use an unmodified keybox file",
        ),
        None if !unreadable.is_empty() => checks.fail(
            "keybox.chain",
            format!("{name}: {}", unreadable.join("; ")),
            "Replace the file: a partial chain cannot sign attestations",
        ),
        None => checks.pass("keybox.chain", format!("{name}: chains parse and link up")),
    }

    if !expired.is_empty() {
        checks.fail(
            "keybox.expiry",
            format!("{name}: expired: {}", expired.join(", ")),
            "A revoked or expired keybox cannot produce a passing attestation",
        );
    } else if !expiring.is_empty() {
        checks.warn(
            "keybox.expiry",
            format!("{name}: expiring soon: {}", expiring.join(", ")),
            "Replace the keybox before it expires",
        );
    } else {
        checks.pass(
            "keybox.expiry",
            format!("{name}: leaf certificates are within their validity window"),
        );
    }

    if missing_extension.is_empty() {
        checks.pass(
            "keybox.attestation_extension",
            format!("{name}: leaf carries the Android attestation extension"),
        );
    } else {
        checks.warn(
            "keybox.attestation_extension",
            format!(
                "{name}: no attestation extension in {}",
                missing_extension.join(", ")
            ),
            "This does not look like an attestation keybox; Play Integrity will not accept its output",
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bundle_path() -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../template/keybox.xml")
    }

    #[test]
    fn bundled_template_parses_into_two_key_chains() {
        let mut checks = Checks::default();
        let info = inspect(&bundle_path(), 0, &mut checks);
        assert!(info.present);
        assert_eq!(info.keyboxes.len(), 1);
        assert_eq!(info.keyboxes[0].device_id.as_deref(), Some("sw"));
        assert_eq!(info.keyboxes[0].keys.len(), 2);
        assert_eq!(info.certificate_count, 4);
        for key in &info.keyboxes[0].keys {
            assert_eq!(key.declared_certificates, Some(2));
            assert_eq!(key.certificates.len(), 2);
            assert!(key.errors.is_empty(), "{:?}", key.errors);
            assert!(key.private_key_format.is_some());
        }
    }

    #[test]
    fn missing_file_is_reported_as_a_failure() {
        let mut checks = Checks::default();
        let info = inspect(std::path::Path::new("/nonexistent/keybox.xml"), 0, &mut checks);
        assert!(!info.present);
        assert_eq!(checks.worst(), crate::report::Status::Fail);
        assert!(checks.as_slice().iter().any(|check| check.id == "keybox.present"));
    }

    #[test]
    fn truncated_chain_is_not_silently_accepted() {
        let source = std::fs::read_to_string(bundle_path()).expect("template readable");
        // Drop one complete certificate block so NumberOfCertificates no
        // longer matches, while leaving the XML itself well formed.
        let start = source.rfind("<Certificate").expect("certificate present");
        let end = source[start..].find("</Certificate>").expect("certificate close") + start;
        let end = end + "</Certificate>".len();
        let truncated = format!("{}{}", &source[..start], &source[end..]);
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("keybox.xml");
        std::fs::write(&path, truncated).expect("write");

        let mut checks = Checks::default();
        inspect(&path, 0, &mut checks);
        let statuses: Vec<_> = checks.as_slice().iter().map(|c| (c.id, c.status)).collect();
        assert!(
            statuses.iter().any(|(id, status)| *id == "keybox.chain"
                && *status == crate::report::Status::Fail),
            "{statuses:?}"
        );
    }
}
