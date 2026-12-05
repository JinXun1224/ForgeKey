# omkctl

`omkctl` answers "what is the module doing right now, and why?" without reading
logs by hand. It is read-only: it never writes to `/data/misc/keystore/omk`,
never starts or stops a daemon, and only touches the RPC socket when you ask for
`--deep`.

It ships in the module ZIP and is installed as a stable wrapper at
`/data/adb/modules/oh_my_keymint/omkctl`, which picks the binary for the device
ABI. Run it from a root shell:

```sh
/data/adb/modules/oh_my_keymint/omkctl status
```

From a WebUI (KernelSU/Magisk WebUI, or any root shell) use `--json` and parse
`schema: 1`.

## Commands

### `status`

Prints the module version, daemon processes, RPC socket, keybox summary and one
line per check. Exit code is always 0: the report is informational.

```text
omkctl 1.3.0 — /data/misc/keystore/omk
module     Oh My Keymint 1.3.0
daemon     keymint pid 4321
daemon     injector pid 4322
keybox     1 chain(s), 4 certificate(s), present

PASS  module.present              Oh My Keymint 1.3.0
PASS  daemon.keymint              keymint running as pid 4321
FAIL  rpc.socket                  /data/misc/keystore/omk/rpc.sock is missing
      ↳ The KeyMint backend creates it at startup; check keymint.log
...
```

### `doctor`

The same report, but the exit code reflects the result: `0` all good, `1` at
least one warning, `2` at least one failure. Use this for scripts and for a
WebUI status badge.

### `route`

Explains the routing decision for one package. The decision comes from the same
`omk-policy` code the injector runs, so this cannot disagree with the daemon
about configuration.

```text
route com.google.android.gms (uid 10000)
  pass   injector.enabled       injector.toml has main.enabled = true
  pass   filter.enabled         filter is enabled
  pass   filter.uid             uid 10000 is an application identity
  pass   filter.scoop           com.google.android.gms is listed in scoop
  pass   filter.result          filter decision: allowed

=> OMK   (filter decision: allowed)
```

Options:

- `--uid N` models a specific caller UID. Without it, `uid 10000` (user 0's
  first app UID) is assumed. Use `--uid 1000` to see why a platform identity is
  rejected, or an isolated UID (99000-99999) to see how it is treated.
- `--sid LABEL` models the caller's Binder SELinux label. It is only meaningful
  together with `--uid 1000`: that is how a shared-system-UID application listed
  in `system_app_contexts` becomes visible as an allowed caller. Without a
  matching label the platform rejection stands.
- `--uid` in the isolated range (`90000`-`99999`) prints a note explaining that
  the injector resolves the host application through ActivityManager; pass the
  host package name to model the resolved decision, or omit it to see the
  unknown-package behaviour.
- `--method NAME` asks about one KeyStore operation and adds the `[intercept]`
  verdict for it. Without it, the reported backend assumes the method is
  intercepted and the JSON lists the verdict for every method.

The answer is a prediction from `injector.toml`, not a query of the running
daemon: if the daemon rejected the last file change, the running configuration
differs from the file. The report says so in its notes.

### `keybox`

Inspects `keybox.xml` (or `keybox_strongbox.xml` with `--strongbox`, or any file
with `--file`). It checks the chain parses, links up, has not expired, and that
the leaf carries the Android attestation extension. It does not verify
signatures: that is the backend's job and needs the trust anchors.

## JSON output

Every command accepts `--json`. `status`/`doctor` emit a `StatusReport`:

```json
{
  "schema": 1,
  "tool": "omkctl 1.3.0",
  "generated_at": 1796391372,
  "root": "/data/misc/keystore/omk",
  "summary": {"pass": 8, "warn": 2, "fail": 4, "skip": 3},
  "checks": [{"id": "module.present", "status": "pass", "detail": "Oh My Keymint 1.3.0"}],
  "module": {"present": true, "id": "oh_my_keymint", "version": "1.3.0"},
  "daemons": [{"role": "keymint", "running": true, "pids": [4321]}],
  "rpc": {"path": "...", "exists": true, "is_socket": true},
  "keybox": {"present": true, "certificate_count": 4, "keyboxes": []},
  "configs": {"keymint": {"parse_ok": true}, "injector": {"parse_ok": true, "version": 1}},
  "logs": [{"name": "keymint", "exists": true, "error_lines": 0}],
  "pending_restart": []
}
```

`status` values are `pass`, `warn`, `fail` and `skip`. A `skip` means the check
does not apply (for example no separate StrongBox keybox is installed); it is
not a failure.

Check identifiers are stable and may be used as translation or action keys:

| id | meaning |
| --- | --- |
| `module.present`, `module.version` | module ZIP installed and its `module.prop` |
| `daemon.keymint`, `daemon.injector` | processes found in procfs by executable name |
| `rpc.socket` | socket exists, is a Unix socket, accepts connections with `--deep` |
| `config.keymint`, `config.keymint.version`, `config.keymint.crypto` | `config.toml` parse, version, seeds |
| `config.keymint.security_patch`, `config.keymint.backend` | `[trust]`/`[main]` sanity |
| `config.keymint.delays` | `[main].ta_*_delay_ms` ranges are ordered and within 0..=250 |
| `config.keymint.app_patch_levels` | `[app_patch_levels]` targets and values are valid |
| `config.keymint.strongbox_mask` | `[main].mask_strongbox_feature` state |
| `config.injector`, `config.injector.version`, `config.injector.log_level`, `config.injector.scoop` | `injector.toml` (including `system_app_contexts`) |
| `keybox.present`, `keybox.parse`, `keybox.chain`, `keybox.expiry`, `keybox.attestation_extension` | `keybox.xml` |
| `keybox.strongbox` | separate StrongBox keybox, skipped when absent |
| `log.keymint`, `log.injector` | error lines in the tail of each log |
| `restart.pending` | queued `restart.*` flags in `/data/adb/omk` |
| `data.dir` | `/data/misc/keystore/omk/data` |

## Exit codes

| code | meaning |
| --- | --- |
| 0 | success (`status`, `route`, `keybox`) or every check passed (`doctor`) |
| 1 | `doctor` saw a warning |
| 2 | `doctor` saw a failure, or the command could not run (bad arguments, unreadable config) |

## Why it cannot drift from the injector

The routing decision and the `injector.toml` schema live in the `omk-policy`
crate, which the injector and `omkctl` both depend on. The host test suite in
`omkctl/` and `policy/` runs on every pull request, so the explanation the tool
prints is exercised even when no Android device is available.

## Limits

- It reads the configuration files, not the daemon's in-memory state. A file
  that the daemon refused to load is still shown as the file contents, with a
  note.
- It cannot resolve shared UIDs, isolated processes or SDK sandboxes by itself;
  pass `--uid` to model them. The injector does that resolution at runtime via
  ActivityManager.
- `--deep` connects to the RPC socket, which makes the backend accept and drop
  one client. It is opt-in for that reason.