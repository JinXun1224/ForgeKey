//! Command-line entry point for `omkctl`.
//!
//! Exit codes are meaningful so the WebUI can branch on them:
//!   0 = everything passed (or informational output only)
//!   1 = warnings
//!   2 = failures, or the command could not be completed

use std::path::PathBuf;
use std::process::ExitCode;

use omk_policy::filter::Method;

use omkctl::checks::{self, StatusReport};
use omkctl::keybox;
use omkctl::paths::Layout;
use omkctl::probe;
use omkctl::report::{Check, Checks, Status};
use omkctl::route;

const USAGE: &str = "\
omkctl - read-only diagnostics for OhMyKeymint

USAGE:
  omkctl [OPTIONS] status [--deep] [--json]
  omkctl [OPTIONS] doctor [--deep] [--json]
  omkctl [OPTIONS] route <package> [--uid N] [--sid LABEL] [--method METHOD] [--json]
  omkctl [OPTIONS] keybox [--strongbox] [--file PATH] [--json]
  omkctl [OPTIONS] surface [--json]
  omkctl --help | --version

OPTIONS:
  --root PATH        OMK data root      (default /data/misc/keystore/omk)
  --state-dir PATH   daemon state dir   (default /data/adb/omk)
  --module-dir PATH  module directory   (default /data/adb/modules/oh_my_keymint)
  --proc-root PATH   procfs mount       (default /proc)
  --sid LABEL        model the caller SELinux label (for system_app_contexts)
  --deep             probe the RPC socket by connecting to it
  --json             machine-readable output (schema version 1)
  -h, --help         print this help
  -V, --version      print the tool version

COMMANDS:
  status   report module, daemon, socket, keybox, config and log state
  doctor   same report, but exits 1 on warnings and 2 on failures
  route    explain whether a package would be routed to OMK, and why
  keybox   inspect a keybox file without the module layout
  surface  list the on-device footprint: module files, processes, mapped payload

METHODS:
  get_security_level, get_key_entry, update_subcomponent, list_entries,
  delete_key, grant, ungrant, get_number_of_entries, list_entries_batched,
  get_supplementary_attestation_info
";

enum Command {
    Status,
    Doctor,
    Route { package: String, uid: u32, method: Option<Method>, sid: Option<String> },
    Keybox { strongbox: bool, file: Option<PathBuf> },
    Surface,
}

fn main() -> ExitCode {
    match run() {
        Ok(code) => code,
        Err(message) => {
            eprintln!("omkctl: {message}");
            ExitCode::from(2)
        }
    }
}

fn run() -> Result<ExitCode, String> {
    let mut layout = Layout::default();
    let mut json = false;
    let mut deep = false;
    let mut command: Option<Command> = None;

    let mut args = std::env::args().skip(1).peekable();
    while let Some(arg) = args.next() {
        let (name, inline_value) = match arg.split_once('=') {
            Some((name, value)) => (name.to_string(), Some(value.to_string())),
            None => (arg.clone(), None),
        };
        let mut take_value = |flag: &str| -> Result<String, String> {
            inline_value
                .clone()
                .or_else(|| args.next())
                .ok_or_else(|| format!("{flag} needs a value"))
        };

        match name.as_str() {
            "-h" | "--help" => {
                print!("{USAGE}");
                return Ok(ExitCode::SUCCESS);
            }
            "-V" | "--version" => {
                println!("{}", checks::tool_version());
                return Ok(ExitCode::SUCCESS);
            }
            "--json" => json = true,
            "--deep" => deep = true,
            "--root" => layout.omk_root = PathBuf::from(take_value("--root")?),
            "--state-dir" => layout.state_dir = PathBuf::from(take_value("--state-dir")?),
            "--module-dir" => layout.module_dir = PathBuf::from(take_value("--module-dir")?),
            "--proc-root" => layout.proc_root = PathBuf::from(take_value("--proc-root")?),
            "status" => command = Some(Command::Status),
            "surface" => command = Some(Command::Surface),
            "doctor" => command = Some(Command::Doctor),
            "keybox" => {
                let mut strongbox = false;
                let mut file = None;
                while let Some(extra) = args.peek() {
                    match extra.as_str() {
                        "--strongbox" => {
                            args.next();
                            strongbox = true;
                        }
                        "--file" => {
                            args.next();
                            file = Some(PathBuf::from(args.next().ok_or("--file needs a path")?));
                        }
                        _ => break,
                    }
                }
                command = Some(Command::Keybox { strongbox, file });
            }
            "route" => {
                let package = args.next().ok_or("route needs a package name")?;
                let mut uid = route::ASSUMED_APP_UID;
                let mut method = None;
                let mut sid = None;
                while let Some(extra) = args.next() {
                    match extra.as_str() {
                        "--uid" => {
                            let value = args.next().ok_or("--uid needs a number")?;
                            uid = value.parse().map_err(|_| format!("invalid --uid: {value}"))?;
                        }
                        "--method" => {
                            let value = args.next().ok_or("--method needs a name")?;
                            method = Some(
                                Method::parse(&value)
                                    .ok_or_else(|| format!("unknown method: {value}"))?,
                            );
                        }
                        "--sid" => {
                            sid = Some(args.next().ok_or("--sid needs a SELinux label")?);
                        }
                        "--json" => json = true,
                        "--deep" => deep = true,
                        other => return Err(format!("unexpected argument to route: {other}")),
                    }
                }
                command = Some(Command::Route { package, uid, method, sid });
            }
            other => return Err(format!("unknown argument: {other} (try --help)")),
        }
    }

    let Some(command) = command else {
        print!("{USAGE}");
        return Ok(ExitCode::SUCCESS);
    };
    let doctor = matches!(&command, Command::Doctor);

    match command {
        Command::Status | Command::Doctor => {
            let report = checks::build(&layout, deep);
            if json {
                println!("{}", serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?);
            } else {
                print_status(&report);
            }
            Ok(exit_for_doctor(&report.checks, doctor))
        }
        Command::Route { package, uid, method, sid } => {
            let config = load_injector_config(&layout)?;
            let report = route::explain(&config, &package, uid, method, sid.as_deref());
            if json {
                println!("{}", serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?);
            } else {
                print_route(&report);
            }
            Ok(ExitCode::SUCCESS)
        }
        Command::Surface => {
            let report = omkctl::surface::collect(&layout);
            if json {
                println!("{}", serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?);
            } else {
                print_surface(&report);
            }
            Ok(ExitCode::SUCCESS)
        }
        Command::Keybox { strongbox, file } => {
            let path = file.unwrap_or_else(|| {
                if strongbox {
                    layout.strongbox_keybox()
                } else {
                    layout.keybox()
                }
            });
            let mut checks = Checks::default();
            let info = keybox::inspect(&path, probe::now_unix(), &mut checks);
            if json {
                let payload = serde_json::json!({
                    "schema": omkctl::report::SCHEMA_VERSION,
                    "keybox": info,
                    "checks": checks.as_slice(),
                });
                println!("{}", serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?);
            } else {
                print_keybox(&info);
                print_checks(checks.as_slice());
            }
            Ok(exit_for_doctor(checks.as_slice(), true))
        }
    }
}

fn load_injector_config(layout: &Layout) -> Result<omk_policy::config::InjectorConfig, String> {
    let path = layout.injector_config();
    let contents = std::fs::read_to_string(&path)
        .map_err(|error| format!("cannot read {}: {error}", path.display()))?;
    omk_policy::config::parse_versioned_config(&contents, true)
        .map(|(config, _)| config)
        .map_err(|error| format!("cannot parse {}: {error}", path.display()))
}

fn exit_for_doctor(checks: &[Check], doctor: bool) -> ExitCode {
    if !doctor {
        return ExitCode::SUCCESS;
    }
    let worst = checks.iter().fold(Status::Pass, |worst, check| match (worst, check.status) {
        (Status::Fail, _) | (_, Status::Fail) => Status::Fail,
        (Status::Warn, _) | (_, Status::Warn) => Status::Warn,
        _ => worst,
    });
    match worst {
        Status::Fail => ExitCode::from(2),
        Status::Warn => ExitCode::from(1),
        _ => ExitCode::SUCCESS,
    }
}

fn print_status(report: &StatusReport) {
    println!("{} — {}", report.tool, report.root);
    if let Some(version) = &report.module.version {
        println!(
            "module     {name} {version}",
            name = report.module.name.as_deref().unwrap_or("Oh My Keymint")
        );
    }
    for daemon in &report.daemons {
        if daemon.running {
            println!(
                "daemon     {role} pid {pids}",
                role = daemon.role,
                pids = daemon.pids.iter().map(u32::to_string).collect::<Vec<_>>().join(", ")
            );
        } else {
            println!("daemon     {role} not running", role = daemon.role);
        }
    }
    println!(
        "keybox     {count} chain(s), {certs} certificate(s), {state}",
        count = report.keybox.keyboxes.len(),
        certs = report.keybox.certificate_count,
        state = if report.keybox.present { "present" } else { "missing" }
    );
    println!();
    print_checks(&report.checks);
}

fn print_checks(checks: &[Check]) {
    let mut pass = 0;
    let mut warn = 0;
    let mut fail = 0;
    let mut skip = 0;
    for check in checks {
        match check.status {
            Status::Pass => pass += 1,
            Status::Warn => warn += 1,
            Status::Fail => fail += 1,
            Status::Skip => skip += 1,
        }
        println!(
            "{status:4}  {id:26}  {detail}",
            status = check.status.as_str().to_uppercase(),
            id = check.id,
            detail = check.detail
        );
        if let Some(hint) = check.hint {
            println!("      ↳ {hint}");
        }
    }
    println!();
    println!("{pass} pass, {warn} warn, {fail} fail, {skip} skip");
}

fn print_route(report: &route::RouteReport) {
    println!("route {} (uid {})", report.package, report.uid);
    for step in &report.steps {
        println!(
            "  {outcome:6} {id:22} {detail}",
            outcome = step.outcome,
            id = step.id,
            detail = step.detail
        );
    }
    println!();
    println!(
        "=> {backend}   (filter decision: {decision})",
        backend = report.backend.to_uppercase(),
        decision = report.filter_decision
    );
    if !report.notes.is_empty() {
        println!();
        for note in &report.notes {
            println!("note: {note}");
        }
    }
}

fn print_surface(report: &omkctl::surface::SurfaceReport) {
    println!("module dir {}", report.module_dir);
    for file in &report.module_files {
        println!(
            "  {mode:04o} {uid}:{gid} {size:>9}  {path}",
            mode = file.mode & 0o7777,
            uid = file.uid,
            gid = file.gid,
            size = file.size,
            path = file.path
        );
    }
    println!("omk root   {}", report.omk_root);
    for file in &report.omk_entries {
        println!(
            "  {mode:04o} {uid}:{gid} {size:>9}  {path}",
            mode = file.mode & 0o7777,
            uid = file.uid,
            gid = file.gid,
            size = file.size,
            path = file.path
        );
    }
    if report.processes.is_empty() {
        println!("processes  none found");
        return;
    }
    for process in &report.processes {
        println!(
            "proc {role} pid {pid} uid {uid} selinux {selinux} threads {threads} fds {fds}",
            role = process.role,
            pid = process.pid,
            uid = process.uid.map(|v| v.to_string()).unwrap_or_else(|| "?".into()),
            selinux = process.selinux.as_deref().unwrap_or("?"),
            threads = process.threads.map(|v| v.to_string()).unwrap_or_else(|| "?".into()),
            fds = process.fd_count.map(|v| v.to_string()).unwrap_or_else(|| "?".into()),
        );
        for path in &process.mapped_module_paths {
            println!("      maps: {path}");
        }
        for path in &process.mapped_omk_paths {
            println!("      maps: {path}");
        }
    }
}

fn print_keybox(info: &keybox::KeyboxInfo) {
    println!("keybox {}", info.path);
    if !info.present {
        println!("  not present");
        return;
    }
    println!("  chain shape: {}", info.chain_shape.label());
    for (index, keybox) in info.keyboxes.iter().enumerate() {
        println!(
            "  [{index}] device {device}",
            device = keybox.device_id.as_deref().unwrap_or("(none)")
        );
        for key in &keybox.keys {
            println!(
                "      key {alg} {fmt}",
                alg = key.algorithm,
                fmt = key.private_key_format.as_deref().unwrap_or("(no private key)")
            );
            for (cert_index, cert) in key.certificates.iter().enumerate() {
                println!(
                    "        cert {cert_index}: {subject} expires {expiry} ({days} day(s))",
                    subject = cert.subject,
                    expiry = cert.not_after_unix,
                    days = cert.days_remaining
                );
                if cert.issuer != cert.subject {
                    println!("                 issuer: {}", cert.issuer);
                }
            }
            for error in &key.errors {
                println!("        error: {error}");
            }
        }
    }
}
