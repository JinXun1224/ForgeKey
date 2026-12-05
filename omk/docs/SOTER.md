# SOTER: why it is not ported

The reference fork ships local SOTER identities. This page records why that
feature cannot be dropped into this tree as-is, so the decision is reviewable
instead of being rediscovered later.

## What the fork does

SOTER is Tencent's attestation framework, independent of Android KeyMint. The
fork implements a local substitute:

- `soter-ta/` (3,749 lines) implements the vendor HAL wire contracts
  (`vendor.qti.hardware.soter.ISoter`, Trustonic, and the HIDL variants), a
  Parcel codec, process-scoped identities, statistics and a bridge.
- `injector/src/hook/soter.rs` intercepts Binder calls to
  `com.tencent.soter.soterserver` and answers them from that crate.
- `injector/src/soter_watch.rs` keeps a service watcher and a bridge socket so
  the hook can reach the identity store.

## Why it does not fit here

1. **It needs the parcel layer this tree removed.** The hook parses and
   re-encodes SoterServer requests and replies (`Args`, `Reply`, pending-call
   tracking). Version 1.3.0 of this module deliberately replaced that machinery
   with native Binder callbacks. Porting SOTER means reintroducing the
   reply-rewrite architecture for one service, alongside the native path.
2. **The crate is AGPL-3.0-or-later.** The module is distributed under the
   project license; combining AGPL code changes the licensing of the whole
   binary and adds source-availability obligations. The fork also references
   another AGPL project as the contract source.
3. **It is a subsystem, not a switch.** Identity storage, a long-running
   watcher, bridge IPC, module packaging and failure handling all come with it.

## If SOTER is required

Pick one:

- build on a base that still has the parcel/rewrite layer, or
- ship SOTER as a separate module that owns its own hook and identity store, or
- reimplement the SOTER contracts on top of the native Binder callback model
  used here, which is a design project rather than a port.

None of these is a configuration change, and none should be attempted without a
device that can run the WeChat/Alipay test path end to end.
