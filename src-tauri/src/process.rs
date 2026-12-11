//! The one running server: spawn, stream console, poll metrics, stop.
use crate::{
    backups,
    config::{Server, Store},
    java, properties,
    versions::key,
};
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    path::Path,
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    sync::{mpsc, oneshot},
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const LOG_LIMIT: usize = 2000;
const POLL: Duration = Duration::from_secs(5);

pub fn hidden(cmd: &mut std::process::Command) -> &mut std::process::Command {
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(cmd, CREATE_NO_WINDOW);
    cmd
}

pub fn hide_tokio(cmd: &mut tokio::process::Command) {
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
}

pub fn jvm_args(s: &Server) -> Vec<String> {
    let mut args = vec![
        format!("-Xms{}M", s.ram_mb.min(1024)),
        format!("-Xmx{}M", s.ram_mb),
        "-Dfile.encoding=UTF-8".into(),
        "-Dstdout.encoding=UTF-8".into(),
        "-Dlog4j2.formatMsgNoLookups=true".into(),
    ];
    for file in ["log4j2_112-116.xml", "log4j2_17-111.xml"] {
        if Path::new(&s.path).join(file).is_file() {
            args.push(format!("-Dlog4j.configurationFile={file}"));
        }
    }
    if matches!(s.kind.as_str(), "paper" | "purpur" | "spigot" | "bukkit") {
        args.push("-Dterminal.jline=false".into());
        args.push("-Dterminal.ansi=true".into());
    }
    args.extend(s.launch.iter().cloned());
    args.push("nogui".into());
    args
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Starting,
    Running,
    Stopping,
}

struct Active {
    id: String,
    phase: Phase,
    pid: u32,
    stdin: mpsc::UnboundedSender<String>,
    kill: Option<oneshot::Sender<()>>,
    players: BTreeSet<String>,
    tps: Option<f64>,
    mspt: Option<f64>,
    log: VecDeque<String>,
    /// Replies to our own polls are hidden until this instant.
    hide_until: Instant,
    /// A command typed by the user must always show its reply.
    show_until: Instant,
    saved_seq: u64,
    /// Sent once the world has loaded.
    on_ready: Vec<String>,
}

#[derive(Default, Clone)]
pub struct Running(Arc<Mutex<Option<Active>>>);

impl Running {
    pub fn active_id(&self) -> Option<String> {
        self.0.lock().unwrap().as_ref().map(|a| a.id.clone())
    }

    fn with<T>(&self, id: &str, f: impl FnOnce(&mut Active) -> T) -> Option<T> {
        self.0.lock().unwrap().as_mut().filter(|a| a.id == id).map(f)
    }

    pub fn send(&self, id: &str, command: &str) -> Result<(), String> {
        // One line only, so a name or message can never smuggle in a second command.
        let line = command.replace(['\r', '\n'], " ");
        self.with(id, |a| a.stdin.send(line).map_err(|e| e.to_string())).unwrap_or_else(|| Err("Server is not running".into()))
    }

    pub fn saved_count(&self, id: &str) -> u64 {
        self.with(id, |a| a.saved_seq).unwrap_or(0)
    }

    pub fn is_ready(&self, id: &str) -> bool {
        self.with(id, |a| a.phase == Phase::Running).unwrap_or(false)
    }
}

#[derive(Serialize, Clone)]
pub struct Status {
    id: Option<String>,
    phase: Option<Phase>,
    players: Vec<String>,
    lines: Vec<String>,
}

#[derive(Serialize, Clone)]
struct StateEvent {
    id: String,
    phase: Option<Phase>,
    exit_code: Option<i32>,
}

#[derive(Serialize, Clone)]
struct LineEvent<'a> {
    id: &'a str,
    line: &'a str,
}

#[derive(Serialize, Clone)]
struct PlayersEvent<'a> {
    id: &'a str,
    players: Vec<String>,
}

#[derive(Debug, PartialEq)]
enum Parsed {
    Done,
    Saved,
    Joined(String),
    Left(String),
    List(Vec<String>),
    Tps(f64),
    Mspt(f64),
    TickReport { tps: f64, mspt: f64 },
    /// Part of a poll reply that carries nothing.
    Noise,
}

/// Removes ANSI escapes and Minecraft § codes.
fn plain(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        match c {
            '\u{1b}' => {
                for n in chars.by_ref() {
                    if n.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            '§' => {
                chars.next();
            }
            _ => out.push(c),
        }
    }
    out
}

pub fn valid_player(name: &str) -> bool {
    let bare = name.strip_prefix('.').unwrap_or(name); // Bedrock players via Geyser
    !bare.is_empty() && bare.len() <= 16 && bare.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn number_before(text: &str, marker: &str) -> Option<f64> {
    let head = &text[..text.find(marker)?];
    head.split_whitespace().last()?.trim_start_matches('(').replace(',', ".").parse().ok()
}

fn number_after(text: &str, marker: &str) -> Option<f64> {
    let tail = &text[text.find(marker)? + marker.len()..];
    let digits: String = tail
        .trim_start_matches([' ', '*', ':'])
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    digits.trim_end_matches('.').parse().ok()
}

fn parse(line: &str) -> Option<Parsed> {
    let clean = plain(line);
    let msg = clean.split_once("]: ").map_or(clean.as_str(), |(_, m)| m).trim();
    // Chat and /say start with these, so players cannot fake server messages.
    if msg.starts_with('<') || msg.starts_with("[Not Secure]") || msg.starts_with("[Server]") {
        return None;
    }
    if msg.starts_with("Done (") {
        return Some(Parsed::Done);
    }
    if msg == "Saved the game" || msg.ends_with("Saved the world") {
        return Some(Parsed::Saved);
    }
    for (suffix, joined) in [(" joined the game", true), (" left the game", false)] {
        if let Some(name) = msg.strip_suffix(suffix).filter(|n| valid_player(n)) {
            return Some(if joined { Parsed::Joined(name.into()) } else { Parsed::Left(name.into()) });
        }
    }
    if msg.starts_with("There are ") && msg.contains("players online") {
        let names = msg.split_once(':').map_or("", |(_, n)| n);
        return Some(Parsed::List(names.split(',').map(str::trim).filter(|n| valid_player(n)).map(str::to_owned).collect()));
    }
    // Paper / Spigot: "TPS from last 1m, 5m, 15m: *20.0, 20.0, 20.0"
    if msg.starts_with("TPS from last") {
        return number_after(msg, "15m").or_else(|| number_after(msg, "15m:")).map(|t| Parsed::Tps(t.min(20.0)));
    }
    // Paper mspt: "◴ 1.2/0.9/3.4, ..."
    if let Some(rest) = msg.strip_prefix('◴') {
        return rest.trim().split('/').next()?.parse().ok().map(Parsed::Mspt);
    }
    if msg.starts_with("Overall") {
        // Forge: "Mean tick time: 1.2 ms. Mean TPS: 20.000" or "20.000 TPS (1.200 ms/tick)"
        let old = number_after(msg, "Mean TPS").zip(number_after(msg, "Mean tick time"));
        let new = number_before(msg, " TPS").zip(number_before(msg, " ms/tick"));
        return old.or(new).map(|(tps, mspt)| Parsed::TickReport { tps, mspt });
    }
    // Vanilla 1.20.3+ "tick query"
    if let Some(ms) = number_after(msg, "Average time per tick") {
        return Some(Parsed::TickReport { tps: (1000.0 / ms.max(0.001)).min(20.0), mspt: ms });
    }
    let noise = msg.starts_with("Server tick times")
        || msg.starts_with("Dim ")
        || msg.starts_with("The game is ")
        || msg.starts_with("Target tick rate")
        || msg.starts_with("Percentiles:");
    noise.then_some(Parsed::Noise)
}

fn poll_commands(kind: &str, mc: &str) -> Vec<&'static str> {
    let mut cmds = vec!["list"];
    match kind {
        "paper" | "purpur" => cmds.extend(["tps", "mspt"]),
        "spigot" => cmds.push("tps"),
        "forge" => cmds.push("forge tps"),
        "neoforge" => cmds.push("neoforge tps"),
        _ if key(mc) >= vec![1, 20, 3] => cmds.push("tick query"),
        _ => {}
    }
    cmds
}

/// 1.21.9 moved these server.properties switches into game rules; 1.21.11 renamed them.
fn gamerules(mc: &str, props: &BTreeMap<String, String>) -> Vec<String> {
    if key(mc) < vec![1, 21, 9] {
        return vec![];
    }
    let renamed = key(mc) >= vec![1, 21, 11];
    [
        ("pvp", "pvp", "pvp"),
        ("enable-command-block", "commandBlocksEnabled", "command_blocks_work"),
        ("spawn-monsters", "spawnMonsters", "spawn_monsters"),
        ("allow-nether", "allowEnteringNetherUsingPortals", "allow_entering_nether_using_portals"),
    ]
    .into_iter()
    .filter_map(|(property, old, new)| {
        let value = props.get(property).filter(|v| *v == "true" || *v == "false")?;
        Some(format!("gamerule {} {value}", if renamed { new } else { old }))
    })
    .collect()
}

fn emit_state(app: &AppHandle, id: &str, phase: Option<Phase>, exit_code: Option<i32>) {
    let _ = app.emit("server-state", StateEvent { id: id.into(), phase, exit_code });
}

fn handle_line(app: &AppHandle, running: &Running, id: &str, line: String) {
    let parsed = parse(&line);
    let outcome = running.with(id, |a| {
        let now = Instant::now();
        let polled = matches!(parsed, Some(Parsed::List(_) | Parsed::Tps(_) | Parsed::Mspt(_) | Parsed::TickReport { .. } | Parsed::Noise));
        let hide = polled && now < a.hide_until && now >= a.show_until;
        let (mut ready, mut players_changed) = (false, false);
        match parsed {
            Some(Parsed::Done) if a.phase == Phase::Starting => {
                a.phase = Phase::Running;
                ready = true;
                for command in a.on_ready.drain(..) {
                    let _ = a.stdin.send(command);
                }
            }
            Some(Parsed::Saved) => a.saved_seq += 1,
            Some(Parsed::Joined(n)) => players_changed = a.players.insert(n),
            Some(Parsed::Left(n)) => players_changed = a.players.remove(&n),
            Some(Parsed::List(names)) => {
                let names: BTreeSet<String> = names.into_iter().collect();
                players_changed = names != a.players;
                a.players = names;
            }
            Some(Parsed::Tps(t)) => a.tps = Some(t),
            Some(Parsed::Mspt(m)) => a.mspt = Some(m),
            Some(Parsed::TickReport { tps, mspt }) => {
                a.tps = Some(tps);
                a.mspt = Some(mspt);
            }
            _ => {}
        }
        if !hide {
            a.log.push_back(line.clone());
            if a.log.len() > LOG_LIMIT {
                a.log.pop_front();
            }
        }
        (hide, ready, players_changed.then(|| a.players.iter().cloned().collect::<Vec<_>>()))
    });
    let Some((hide, ready, players)) = outcome else { return };
    if !hide {
        let _ = app.emit("console", LineEvent { id, line: &line });
    }
    if ready {
        emit_state(app, id, Some(Phase::Running), None);
    }
    if let Some(players) = players {
        let _ = app.emit("players", PlayersEvent { id, players });
    }
}

async fn pump(app: AppHandle, running: Running, id: String, stream: impl tokio::io::AsyncRead + Unpin) {
    let mut reader = BufReader::new(stream);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        // Capped so a runaway line without a newline cannot exhaust memory.
        match (&mut reader).take(64 * 1024).read_until(b'\n', &mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(_) => handle_line(&app, &running, &id, String::from_utf8_lossy(&buf).trim_end().to_owned()),
        }
    }
}

/// Ties java to this process, so a crash of Kyrion cannot leave an orphan server behind.
#[cfg(windows)]
struct Job(isize);

#[cfg(windows)]
impl Job {
    fn attach(process: std::os::windows::io::RawHandle) -> Option<Self> {
        use windows_sys::Win32::System::JobObjects::*;
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of_val(&info) as u32,
            );
            AssignProcessToJobObject(job, process as _);
            Some(Job(job as isize))
        }
    }
}

#[cfg(windows)]
impl Drop for Job {
    fn drop(&mut self) {
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0 as _) };
    }
}

#[tauri::command]
pub async fn start_server(app: AppHandle, store: State<'_, Store>, running: State<'_, Running>, id: String) -> Result<(), String> {
    let server = store.server(&id)?;
    if running.active_id().is_some() {
        return Err("Another server is already running".into());
    }
    let dir = Path::new(&server.path);
    if !dir.is_dir() {
        return Err(format!("Server folder is missing: {}", server.path));
    }
    let runtime = java::ensure(&store.runtimes_dir(), server.java_major, false, |_, _| {}).await?;
    let port: u16 = properties::read(dir).get("server-port").and_then(|p| p.parse().ok()).unwrap_or(25565);
    std::net::TcpListener::bind(("0.0.0.0", port)).map_err(|_| format!("Port {port} is already in use by another program"))?;

    let mut cmd = tokio::process::Command::new(&runtime.path);
    cmd.args(jvm_args(&server)).current_dir(dir).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    hide_tokio(&mut cmd);

    let running = running.inner().clone();
    let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<String>();
    let (kill_tx, kill_rx) = oneshot::channel();
    let mut child = {
        let mut slot = running.0.lock().unwrap();
        if slot.is_some() {
            return Err("Another server is already running".into());
        }
        let child = cmd.spawn().map_err(|e| format!("Could not start Java: {e}"))?;
        *slot = Some(Active {
            id: id.clone(),
            phase: Phase::Starting,
            pid: child.id().unwrap_or(0),
            stdin: stdin_tx,
            kill: Some(kill_tx),
            players: BTreeSet::new(),
            tps: None,
            mspt: None,
            log: VecDeque::new(),
            hide_until: Instant::now(),
            show_until: Instant::now(),
            saved_seq: 0,
            on_ready: gamerules(&server.mc_version, &properties::read(dir)),
        });
        child
    };
    #[cfg(windows)]
    let job = child.raw_handle().and_then(Job::attach);
    emit_state(&app, &id, Some(Phase::Starting), None);

    let mut stdin = child.stdin.take().expect("piped");
    tokio::spawn(async move {
        while let Some(line) = stdin_rx.recv().await {
            if stdin.write_all(format!("{line}\n").as_bytes()).await.is_err() || stdin.flush().await.is_err() {
                break;
            }
        }
    });
    let out = tokio::spawn(pump(app.clone(), running.clone(), id.clone(), child.stdout.take().expect("piped")));
    let err = tokio::spawn(pump(app.clone(), running.clone(), id.clone(), child.stderr.take().expect("piped")));

    // Metric polling and auto-backup, only while the server is up.
    let poller = {
        let (app, running, id) = (app.clone(), running.clone(), id.clone());
        let commands = poll_commands(&server.kind, &server.mc_version);
        tauri::async_runtime::spawn(async move {
            let mut last_backup = Instant::now();
            loop {
                tokio::time::sleep(POLL).await;
                let ready = running.with(&id, |a| {
                    if a.phase == Phase::Running {
                        a.hide_until = Instant::now() + Duration::from_secs(2);
                        for c in &commands {
                            let _ = a.stdin.send((*c).into());
                        }
                    }
                    a.phase == Phase::Running
                });
                let Some(ready) = ready else { break };
                let minutes = app.state::<Store>().server(&id).map(|s| s.auto_backup_minutes).unwrap_or(0);
                if ready && minutes > 0 && last_backup.elapsed() >= Duration::from_secs(u64::from(minutes) * 60) {
                    last_backup = Instant::now();
                    let result = backups::run(&app, &id, true).await;
                    let message = match result {
                        Ok(name) => format!("[Kyrion] Auto-backup saved: {name}"),
                        Err(e) => format!("[Kyrion] ERROR Auto-backup failed: {e}"),
                    };
                    handle_line(&app, &running, &id, message);
                }
            }
        })
    };

    tokio::spawn(async move {
        let status = tokio::select! {
            s = child.wait() => s,
            _ = kill_rx => { let _ = child.start_kill(); child.wait().await }
        };
        // A mod can leave a grandchild holding the pipes open; do not wait for it forever.
        let _ = tokio::time::timeout(Duration::from_secs(3), async { let _ = tokio::join!(out, err); }).await;
        poller.abort();
        #[cfg(windows)]
        drop(job);
        let code = status.ok().and_then(|s| s.code());
        *running.0.lock().unwrap() = None;
        let _ = app.emit("players", PlayersEvent { id: &id, players: vec![] });
        emit_state(&app, &id, None, code);
    });
    Ok(())
}

#[tauri::command]
pub fn stop_server(app: AppHandle, running: State<Running>, id: String) -> Result<(), String> {
    running.send(&id, "stop")?;
    running.with(&id, |a| a.phase = Phase::Stopping);
    emit_state(&app, &id, Some(Phase::Stopping), None);
    Ok(())
}

#[tauri::command]
pub fn kill_server(running: State<Running>, id: String) -> Result<(), String> {
    if let Some(kill) = running.with(&id, |a| a.kill.take()).flatten() {
        let _ = kill.send(());
    }
    Ok(())
}

#[tauri::command]
pub fn send_command(app: AppHandle, running: State<Running>, id: String, command: String) -> Result<(), String> {
    let command = command.trim().trim_start_matches('/').to_owned();
    if command.is_empty() {
        return Ok(());
    }
    running.with(&id, |a| a.show_until = Instant::now() + Duration::from_secs(3));
    running.send(&id, &command)?;
    handle_line(&app, &running, &id, format!("> {command}"));
    if command == "stop" {
        running.with(&id, |a| a.phase = Phase::Stopping);
        emit_state(&app, &id, Some(Phase::Stopping), None);
    }
    Ok(())
}

#[tauri::command]
pub fn server_status(running: State<Running>) -> Status {
    let slot = running.0.lock().unwrap();
    match slot.as_ref() {
        Some(a) => Status {
            id: Some(a.id.clone()),
            phase: Some(a.phase),
            players: a.players.iter().cloned().collect(),
            lines: a.log.iter().cloned().collect(),
        },
        None => Status { id: None, phase: None, players: vec![], lines: vec![] },
    }
}

#[derive(Serialize, Default)]
pub struct Stats {
    ram_used_mb: Option<u64>,
    tps: Option<f64>,
    mspt: Option<f64>,
    ping_ms: Option<u64>,
    internet_ms: Option<u64>,
}

/// Minecraft "server list ping": the same request a player's multiplayer list sends.
async fn status_ping(port: u16) -> Option<u64> {
    let work = async {
        let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.ok()?;
        let started = Instant::now();
        // handshake: length, id 0, protocol -1 (varint), host "localhost", port, next state 1
        let mut body = vec![0x00, 0xff, 0xff, 0xff, 0xff, 0x0f, 9];
        body.extend_from_slice(b"localhost");
        body.extend_from_slice(&port.to_be_bytes());
        body.push(1);
        let mut packet = vec![body.len() as u8];
        packet.extend(body);
        packet.extend([1, 0]); // status request
        s.write_all(&packet).await.ok()?;
        s.read_u8().await.ok()?;
        Some(started.elapsed().as_millis() as u64)
    };
    tokio::time::timeout(Duration::from_secs(2), work).await.ok().flatten()
}

async fn internet_ping() -> Option<u64> {
    let started = Instant::now();
    tokio::time::timeout(Duration::from_secs(3), tokio::net::TcpStream::connect(("api.mojang.com", 443))).await.ok()?.ok()?;
    Some(started.elapsed().as_millis() as u64)
}

#[tauri::command]
pub async fn server_stats(store: State<'_, Store>, running: State<'_, Running>, id: String) -> Result<Stats, String> {
    let server = store.server(&id)?;
    let Some((pid, tps, mspt, ready)) = running.with(&id, |a| (a.pid, a.tps, a.mspt, a.phase == Phase::Running)) else {
        return Ok(Stats::default());
    };
    let mut system = sysinfo::System::new();
    let pid = sysinfo::Pid::from_u32(pid);
    system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
    let port: u16 = properties::read(Path::new(&server.path)).get("server-port").and_then(|p| p.parse().ok()).unwrap_or(25565);
    let (ping_ms, internet_ms) = tokio::join!(async { if ready { status_ping(port).await } else { None } }, internet_ping());
    Ok(Stats { ram_used_mb: system.process(pid).map(|p| p.memory() / 1024 / 1024), tps, mspt, ping_ms, internet_ms })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_console() {
        let p = |s: &str| parse(&format!("[12:00:00 INFO]: {s}"));
        assert_eq!(p("Done (3.2s)! For help, type \"help\""), Some(Parsed::Done));
        assert_eq!(p("Steve joined the game"), Some(Parsed::Joined("Steve".into())));
        assert_eq!(p("<Eve> Steve joined the game"), None);
        assert_eq!(p("There are 2 of a max of 20 players online: Steve, Alex"), Some(Parsed::List(vec!["Steve".into(), "Alex".into()])));
        assert_eq!(p("§6TPS from last 1m, 5m, 15m: §a*20.0, 19.5, 19.0"), Some(Parsed::Tps(20.0)));
        assert_eq!(parse("◴ 1.5/0.9/3.4, 1.2/0.8/4.0, 1.1/0.7/9.0"), Some(Parsed::Mspt(1.5)));
        assert_eq!(p("Overall: Mean tick time: 2.500 ms. Mean TPS: 20.000"), Some(Parsed::TickReport { tps: 20.0, mspt: 2.5 }));
        assert_eq!(p("Overall: 19.500 TPS (51.200 ms/tick)"), Some(Parsed::TickReport { tps: 19.5, mspt: 51.2 }));
        assert_eq!(p("Average time per tick: 100.0ms (Target: 50.0ms)"), Some(Parsed::TickReport { tps: 10.0, mspt: 100.0 }));
    }

    #[test]
    fn gamerules_by_version() {
        let props = BTreeMap::from([("pvp".to_string(), "false".to_string()), ("allow-nether".to_string(), "true".to_string())]);
        assert!(gamerules("1.21.8", &props).is_empty());
        assert_eq!(gamerules("1.21.10", &props), ["gamerule pvp false", "gamerule allowEnteringNetherUsingPortals true"]);
        assert_eq!(gamerules("26.4", &props)[1], "gamerule allow_entering_nether_using_portals true");
    }

    #[test]
    fn player_names() {
        assert!(valid_player("Notch_1") && valid_player(".BedrockGuy"));
        assert!(!valid_player("a b") && !valid_player("") && !valid_player("x\nstop"));
    }
}
