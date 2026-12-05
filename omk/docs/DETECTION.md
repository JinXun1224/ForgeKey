# Detection surface

This page lists what can be observed about a device running OMK, who can observe
it, and what the module does about it today. It exists so that changes to the
module's footprint are reviewed on purpose instead of being discovered by a
detector first.

It is not a promise that any particular app will pass. Read the limits at the
bottom before drawing conclusions.

## How to enumerate the footprint

```sh
/data/adb/modules/oh_my_keymint/omkctl surface --json
```

The report contains:

- every file the module installs, with mode, owner and size;
- the OMK data root entries, with mode and owner;
- for the KeyMint backend, the injector and `keystore2`: uid, SELinux label,
  thread count, open file descriptor count, and the mapped files that live under
  the module directory or the OMK root.

Run it before and after a change: a new mapped file, a changed mode, or an extra
process is a footprint change and deserves a justification in review.

### Reproducible snapshot

Run this from a root shell after the module has been up for a while, and again
after any change:

```sh
D=/data/local/tmp/omk-report-$(date +%Y%m%d-%H%M%S)
mkdir -p "$D"
O=/data/adb/modules/oh_my_keymint/omkctl
"$O" status --json  > "$D/status.json"
"$O" surface --json > "$D/surface.json"
"$O" keybox  --json > "$D/keybox.json"
"$O" doctor                > "$D/doctor.txt"; echo "doctor exit: $?" >> "$D/doctor.txt"
echo "$D"
```

Diff `surface.json` between two snapshots to see a footprint change: modules
files, modes, mapped payloads, process identities. `doctor.txt` gives the exit
code that a WebUI badge can use.

## What each layer can see

| Layer | Observer | What OMK does today | Residual |
| --- | --- | --- | --- |
| Attestation certificate chain | Any app, then Google's servers | Signs with the keybox identities, EC chain reused for RSA keys when no RSA entry exists | Revoked or leaked keyboxes are rejected server-side; OMK cannot repair that |
| `KeyDescription` fields | Any app | Reports configured verified-boot state, lock state, OS version, patch levels, device identifiers | Values must be plausible for the device model; a wrong combination is visible |
| KeyStore API behaviour | Any app | Full AOSP AIDL implementation, real business errors, per-method routing | A method the backend does not support returns its own error code, which may differ from the device's TEE |
| Operation latency | Any app | One extra Unix-socket round trip per routed request | Measurable with enough samples; see the protocol below |
| Process footprint | Root, or an on-device inspector with root | Backend daemon, injector daemon, payload mapped into `keystore2` | Inherent to the design; `omkctl surface` makes it auditable |
| Filesystem footprint | Root | Module directory, `/data/misc/keystore/omk`, `/data/adb/omk` | Inherent; keep modes tight (see below) |
| Property changes | Any app | None by default; verified-boot values are reported through attestation, not by editing properties | If you use another module to edit properties, that is outside OMK |
| Binder service names | Any app that enumerates services | No new public service names; the backend is reached over a private Unix socket | Verify after adding any new service |
| Root and module traces | Apps that look for them | OMK does not hide root, the module directory, or the module manager | Out of scope: use a root-hiding setup if you need that |

## Measuring what is measurable

### Attestation content

Use any attestation viewer on the device, for example
`io.github.vvb2060.keyattestation`, and compare the chain and `KeyDescription`
before and after a configuration change:

```sh
omkctl route io.github.vvb2060.keyattestation   # confirm it is routed to OMK
```

Then record: chain subjects, chain length, `attestationSecurityLevel`,
`verifiedBootState`, `osVersion`, `patchLevel`, `vendorPatchLevel`,
`bootPatchLevel`, `AttestationApplicationId`, and the device identifiers.

Two facts are worth checking explicitly:

- the leaf must carry the Android attestation extension, which `omkctl keybox`
  reports per key;
- the leaf must not be expired, which `omkctl keybox` also reports. An expired
  or revoked keybox is the most common reason a detector reports a problem, and
  it is a keybox problem, not a patch-level setting.

### Latency

Latency needs an app that performs the same KeyStore operation repeatedly
against OMK and against the system service. This repository does not ship that
harness, because the only honest baseline is the device's own TEE on the same
build. If you build one, compare distributions, not single calls: report p50 and
p95 over at least a few hundred operations, with the app inside `scoop` and then
removed from it on the same install.

Do not read a single slow call as a fingerprint: key generation on a real TEE is
also slow and highly variable, and the first call after boot is dominated by
one-time initialisation.

### Process and file footprint

`omkctl surface` is the reproducible part: it prints exactly the mapped paths
under the module directory and the OMK root, so a change is visible. On a
production device the file modes should be:

- module files owned by `root:root`, not world-writable;
- `keybox.xml` readable only by the KeyStore identity, never world-readable;
- the OMK data root not group- or world-accessible.

An app cannot read another process's map file or the module directory on a
normal Android build, so this layer mostly matters to root-aware detectors and
to the maintainer.

## Known residual risks, in the order they matter

1. **Keybox identity.** Play Integrity can revoke a keybox server-side. Nothing
   on the device can undo that; the only fix is a currently valid keybox. This is
   also why the attestation fingerprint changes when a keybox is replaced.
2. **Chain shape versus RKP.** Devices on Android 13 and newer increasingly get
   attestation keys from remote key provisioning instead of a shipped keybox.
   A keybox-signed chain and an RKP-provisioned chain are not structurally
   identical. Treat this as an open question to measure on real devices, not as
   a solved problem; no switch in the module changes it.
3. **Timing.** The extra hop is inherent to running the backend out of process.
   Reduce it only with measurements in hand.
4. **Behavioural edges.** Methods that a real TEE supports differently (key
   sizes, digest sets, concurrent operation limits) can differ. `omkctl route`
   can show which methods are routed; it cannot show whether every edge case
   matches the device's TEE.

## What this page does not claim

- It does not claim any detector passes.
- It does not claim the footprint is invisible: it is enumerable, and root-aware
  observers can see it.
- Values in the table marked as "inherent" are design consequences, not bugs. If
  you need them gone, you need a different design, not a patch.
- Measurements taken on one device do not transfer to another: the honest
  baseline is the same device with the module disabled.