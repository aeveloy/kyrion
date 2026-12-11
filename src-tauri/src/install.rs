//! Server creation: pick Java, download the server, run installers, write config.
use crate::{
    config::{Server, Store},
    java, net, process, properties,
    versions::{self, key},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    process::Stdio,
};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, BufReader};

const BUILDTOOLS: &str = "https://hub.spigotmc.org/jenkins/job/BuildTools/lastSuccessfulBuild/artifact/target/BuildTools.jar";
// Mojang's official log4shell mitigation files for old versions.
const LOG4J_17: &str = "https://launcher.mojang.com/v1/objects/4bb89a97a66f350bc9f73b3ca8509632682aea2e/log4j2_17-111.xml";
const LOG4J_112: &str = "https://launcher.mojang.com/v1/objects/02937d122c86ce73319ef9975b58896fc1b491d1/log4j2_112-116.xml";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewServer {
    name: String,
    kind: String,
    mc_version: String,
    folder: String,
    ram_mb: u32,
    properties: BTreeMap<String, String>,
    icon_source: Option<String>,
    eula_accepted: bool,
}

#[derive(Serialize)]
pub struct Created {
    server: Server,
    total: u32,
}

#[derive(Serialize, Clone)]
struct Progress<'a> {
    stage: &'a str,
    progress: f64,
    message: &'a str,
}

#[derive(Clone)]
pub(crate) struct Reporter(pub(crate) AppHandle);

impl Reporter {
    pub(crate) fn send(&self, stage: &str, progress: f64, message: &str) {
        let _ = self.0.emit("install-progress", Progress { stage, progress, message });
    }
}

fn is_empty_dir(path: &Path) -> bool {
    fs::read_dir(path).map(|mut d| d.next().is_none()).unwrap_or(false)
}

fn folder_name(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_alphanumeric() || " -_".contains(c) { c } else { '_' }).collect();
    let clean = clean.trim().chars().take(40).collect::<String>().trim().to_owned();
    // The prefix also sidesteps reserved Windows names such as CON or NUL.
    format!("server-{}", if clean.is_empty() { "new".into() } else { clean })
}

/// An empty chosen folder is used directly; otherwise a new sub-folder, so nothing is overwritten.
fn target_dir(folder: &Path, name: &str) -> PathBuf {
    if !folder.exists() || is_empty_dir(folder) {
        return folder.to_path_buf();
    }
    let base = folder_name(name);
    (1..)
        .map(|n| folder.join(if n == 1 { base.clone() } else { format!("{base}-{n}") }))
        .find(|p| !p.exists() || is_empty_dir(p))
        .expect("unbounded range")
}

#[tauri::command]
pub fn inspect_folder(folder: String, name: String) -> String {
    target_dir(Path::new(&folder), &name).to_string_lossy().into_owned()
}

async fn mojang_java(mc: &str) -> u32 {
    let declared = async {
        let manifest = net::json(versions::MOJANG).await.ok()?;
        let url = manifest["versions"].as_array()?.iter().find(|v| v["id"] == mc)?["url"].as_str()?.to_owned();
        let meta = net::json(&url).await.ok()?;
        meta["javaVersion"]["majorVersion"].as_u64().map(|v| v as u32)
    }
    .await;
    java::normalize_major(declared.unwrap_or_else(|| guess_java(mc)))
}

/// The version ends up in URLs and folder names.
fn valid_version(v: &str) -> bool {
    !v.is_empty() && !v.contains("..") && v != "." && v.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

/// Fallback when Mojang metadata is missing.
fn guess_java(mc: &str) -> u32 {
    let k = key(mc);
    if k >= vec![26] {
        25
    } else if k >= vec![1, 20, 5] {
        21
    } else if k >= vec![1, 17] {
        17
    } else {
        8
    }
}

pub(crate) async fn run_tool(java: &str, args: &[&str], cwd: &Path, rep: &Reporter) -> Result<(), String> {
    let mut cmd = tokio::process::Command::new(java);
    cmd.args(args).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    process::hide_tokio(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("Could not run Java: {e}"))?;
    let mut pumps = Vec::new();
    let streams: [Option<Box<dyn tokio::io::AsyncRead + Unpin + Send>>; 2] =
        [child.stdout.take().map(|s| Box::new(s) as _), child.stderr.take().map(|s| Box::new(s) as _)];
    for stream in streams.into_iter().flatten() {
        let rep = rep.clone();
        pumps.push(tokio::spawn(async move {
            let mut reader = BufReader::new(stream);
            let mut buf = Vec::new();
            while matches!(reader.read_until(b'\n', &mut buf).await, Ok(n) if n > 0) {
                rep.send("install", -1.0, String::from_utf8_lossy(&buf).trim_end());
                buf.clear();
            }
        }));
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    for p in pumps {
        let _ = p.await;
    }
    if status.success() {
        Ok(())
    } else {
        Err(format!("The installer failed ({status}). Check the log above."))
    }
}

/// Forge/NeoForge installers describe how to launch in run.bat; older Forge just leaves a jar.
fn forge_launch(dir: &Path) -> Result<Vec<String>, String> {
    if let Ok(bat) = fs::read_to_string(dir.join("run.bat")) {
        if let Some(args) = launch_from_run_bat(&bat) {
            return Ok(args);
        }
    }
    let jar = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .find(|n| n.starts_with("forge-") && n.ends_with(".jar") && !n.contains("installer"))
        .ok_or("The installer finished but no server jar was found")?;
    Ok(vec!["-jar".into(), jar])
}

fn launch_from_run_bat(bat: &str) -> Option<Vec<String>> {
    let line = bat.lines().map(str::trim).find(|l| l.starts_with("java "))?;
    Some(line.split_whitespace().skip(1).filter(|t| *t != "%*" && *t != "nogui").map(str::to_owned).collect())
}

async fn fetch_jar(url: &str, dir: &Path, sum: net::Checksum, rep: &Reporter) -> Result<Vec<String>, String> {
    net::download(url, &dir.join("server.jar"), sum, |p| rep.send("download", p, "Downloading server")).await?;
    Ok(vec!["-jar".into(), "server.jar".into()])
}

async fn install_server_files(kind: &str, mc: &str, dir: &Path, java_exe: &str, store: &Store, rep: &Reporter) -> Result<Vec<String>, String> {
    use net::Checksum;
    match kind {
        "paper" => {
            let v = net::json(&format!("https://fill.papermc.io/v3/projects/paper/versions/{mc}/builds/latest")).await?;
            let d = &v["downloads"]["server:default"];
            let url = d["url"].as_str().ok_or("Paper has no download for this version")?;
            let sum = d["checksums"]["sha256"].as_str().map_or(Checksum::None, |s| Checksum::Sha256(s.into()));
            fetch_jar(url, dir, sum, rep).await
        }
        "purpur" => fetch_jar(&format!("https://api.purpurmc.org/v2/purpur/{mc}/latest/download"), dir, Checksum::None, rep).await,
        "fabric" => {
            let loaders = net::json(&format!("https://meta.fabricmc.net/v2/versions/loader/{mc}")).await?;
            let list = loaders.as_array().ok_or("Unexpected Fabric response")?;
            let loader = list
                .iter()
                .find(|l| l["loader"]["stable"] == true)
                .or_else(|| list.first())
                .and_then(|l| l["loader"]["version"].as_str())
                .ok_or("Fabric does not support this version")?
                .to_owned();
            let installers = net::json("https://meta.fabricmc.net/v2/versions/installer").await?;
            let installer = installers[0]["version"].as_str().ok_or("No Fabric installer")?;
            let url = format!("https://meta.fabricmc.net/v2/versions/loader/{mc}/{loader}/{installer}/server/jar");
            fetch_jar(&url, dir, Checksum::None, rep).await
        }
        "sponge" => {
            let base = "https://dl-api.spongepowered.org/v2/groups/org.spongepowered/artifacts/spongevanilla/versions";
            let mut found = None;
            for filter in ["&recommended=true", ""] {
                let v = net::json(&format!("{base}?tags=minecraft:{mc}&limit=1{filter}")).await?;
                found = v["artifacts"].as_object().and_then(|a| a.keys().next().cloned());
                if found.is_some() {
                    break;
                }
            }
            let build = found.ok_or("Sponge has no build for this version")?;
            let meta = net::json(&format!("{base}/{build}")).await?;
            let asset = meta["assets"]
                .as_array()
                .and_then(|a| a.iter().find(|a| a["classifier"] == "universal" && a["extension"] == "jar"))
                .ok_or("Sponge build has no server jar")?;
            let url = asset["downloadUrl"].as_str().ok_or("Sponge build has no download link")?;
            let sum = asset["sha1"].as_str().map_or(Checksum::None, |s| Checksum::Sha1(s.into()));
            fetch_jar(url, dir, sum, rep).await
        }
        "forge" | "neoforge" => {
            let url = if kind == "forge" {
                let promos = net::json("https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json").await?;
                let number = promos["promos"][format!("{mc}-recommended")]
                    .as_str()
                    .or_else(|| promos["promos"][format!("{mc}-latest")].as_str())
                    .ok_or("Forge has no build for this version")?
                    .to_owned();
                let wanted = format!("{mc}-{number}");
                let id = versions::forge_builds()
                    .await?
                    .into_iter()
                    .find(|b| *b == wanted || b.starts_with(&format!("{wanted}-")))
                    .ok_or("Forge build is missing from the repository")?;
                format!("https://maven.minecraftforge.net/net/minecraftforge/forge/{id}/forge-{id}-installer.jar")
            } else {
                let all = net::json(versions::NEOFORGE).await?;
                let best = all["versions"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|v| v.as_str())
                    .filter(|v| versions::neoforge_mc(v).as_deref() == Some(mc))
                    .max_by_key(|v| (!v.contains('-'), key(v)))
                    .ok_or("NeoForge has no build for this version")?
                    .to_owned();
                format!("https://maven.neoforged.net/releases/net/neoforged/neoforge/{best}/neoforge-{best}-installer.jar")
            };
            let installer = dir.join("installer.jar");
            net::download(&url, &installer, Checksum::None, |p| rep.send("download", p, "Downloading installer")).await?;
            rep.send("install", -1.0, "Running installer (this can take a few minutes)");
            run_tool(java_exe, &["-jar", "installer.jar", "--installServer"], dir, rep).await?;
            let _ = fs::remove_file(installer);
            let _ = fs::remove_file(dir.join("installer.jar.log"));
            forge_launch(dir)
        }
        "spigot" | "bukkit" => {
            // BuildTools compiles from source and needs a JDK in a specific range.
            let meta = net::json(&format!("https://hub.spigotmc.org/versions/{mc}.json")).await?;
            let range: Vec<u32> = meta["javaVersions"].as_array().into_iter().flatten().filter_map(|v| v.as_u64()).map(|v| v as u32 - 44).collect();
            let want = mojang_java(mc).await;
            let major = match range.as_slice() {
                [lo, hi] if want < *lo || want > *hi => *lo,
                [] => 8,
                _ => want,
            };
            let jdk = java::ensure(&store.runtimes_dir(), major, true, |_, p| rep.send("java", p, "Downloading Java development kit")).await?;
            let work = store.dir.join("buildtools").join(mc);
            fs::create_dir_all(&work).map_err(|e| e.to_string())?;
            net::download(BUILDTOOLS, &work.join("BuildTools.jar"), Checksum::None, |p| rep.send("download", p, "Downloading BuildTools")).await?;
            rep.send("install", -1.0, "Compiling with BuildTools (5-15 minutes)");
            let target = if kind == "spigot" { "spigot" } else { "craftbukkit" };
            let out = dir.to_string_lossy();
            run_tool(&jdk.path, &["-jar", "BuildTools.jar", "--rev", mc, "--compile", target, "--output-dir", &out], &work, rep).await?;
            let built = fs::read_dir(dir)
                .map_err(|e| e.to_string())?
                .flatten()
                .map(|e| e.path())
                .find(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with(target) && n.to_string_lossy().ends_with(".jar")))
                .ok_or("BuildTools finished but produced no jar")?;
            fs::rename(built, dir.join("server.jar")).map_err(|e| e.to_string())?;
            Ok(vec!["-jar".into(), "server.jar".into()])
        }
        other => Err(format!("Unknown server type: {other}")),
    }
}

async fn log4j_fix(mc: &str, dir: &Path) -> Result<(), String> {
    let k = key(mc);
    let (url, file) = if k >= vec![1, 12] && k < vec![1, 17] {
        (LOG4J_112, "log4j2_112-116.xml")
    } else if k >= vec![1, 7] && k < vec![1, 12] {
        (LOG4J_17, "log4j2_17-111.xml")
    } else {
        return Ok(());
    };
    net::download(url, &dir.join(file), net::Checksum::None, |_| {}).await
}

#[tauri::command]
pub async fn create_server(app: AppHandle, store: State<'_, Store>, spec: NewServer) -> Result<Created, String> {
    if !spec.eula_accepted {
        return Err("You need to accept the Minecraft EULA to create a server".into());
    }
    if !valid_version(&spec.mc_version) {
        return Err("Invalid version".into());
    }
    let dir = target_dir(Path::new(&spec.folder), &spec.name);
    let existed = dir.exists();
    fs::create_dir_all(&dir).map_err(|e| format!("Cannot use that folder: {e}"))?;

    let result = build(&app, &store, &spec, &dir).await;
    if result.is_err() {
        // The folder was empty when we started, so everything in it came from this attempt.
        if existed {
            for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
                let p = entry.path();
                let _ = if p.is_dir() { fs::remove_dir_all(p) } else { fs::remove_file(p) };
            }
        } else {
            let _ = fs::remove_dir_all(&dir);
        }
    }
    result
}

fn write_start_bat(dir: &Path, java_exe: &str, server: &Server) -> Result<(), String> {
    let args: Vec<String> = process::jvm_args(server).iter().map(|a| format!("\"{a}\"")).collect();
    let bat = format!("@echo off\r\ncd /d \"%~dp0\"\r\n\"{java_exe}\" {}\r\npause\r\n", args.join(" "));
    fs::write(dir.join("start.bat"), bat).map_err(|e| e.to_string())
}

/// Backs up the world, then swaps in the server files for another Minecraft version.
#[tauri::command]
pub async fn upgrade_server(app: AppHandle, store: State<'_, Store>, running: State<'_, process::Running>, id: String, mc_version: String) -> Result<Server, String> {
    if running.active_id().as_deref() == Some(id.as_str()) {
        return Err("Stop the server first".into());
    }
    if !valid_version(&mc_version) {
        return Err("Invalid version".into());
    }
    let server = store.server(&id)?;
    let dir = PathBuf::from(&server.path);
    let rep = Reporter(app.clone());
    rep.send("java", -1.0, "Backing up your world first");
    match crate::backups::run(&app, &id, false).await {
        Ok(_) => {}
        Err(e) if e.starts_with("There is no world") => {}
        Err(e) => return Err(format!("The backup failed, so nothing was changed: {e}")),
    }
    let major = mojang_java(&mc_version).await;
    let runtime = java::ensure(&store.runtimes_dir(), major, false, |_, p| rep.send("java", p, "Downloading Java")).await?;
    log4j_fix(&mc_version, &dir).await?;

    // Keep the old jar until the new one is in place.
    let jar = dir.join("server.jar");
    let old = dir.join("server.jar.old");
    let had_jar = jar.exists();
    if had_jar {
        fs::rename(&jar, &old).map_err(|e| e.to_string())?;
    }
    let launch = match install_server_files(&server.kind, &mc_version, &dir, &runtime.path, &store, &rep).await {
        Ok(l) => l,
        Err(e) => {
            if had_jar {
                let _ = fs::remove_file(&jar);
                let _ = fs::rename(&old, &jar);
            }
            return Err(e);
        }
    };
    let _ = fs::remove_file(&old);

    let mut updated = server.clone();
    updated.mc_version = mc_version;
    updated.java_major = major;
    updated.launch = launch;
    write_start_bat(&dir, &runtime.path, &updated)?;
    store.update(|c| {
        if let Some(s) = c.servers.iter_mut().find(|s| s.id == id) {
            *s = updated.clone();
        }
    })?;
    rep.send("done", 1.0, "Done");
    Ok(updated)
}

#[derive(Serialize)]
pub struct Detected {
    launch_ok: bool,
    kind: Option<String>,
    version: Option<String>,
    eula: bool,
    name: String,
}

fn has_jar_starting(dir: &Path, prefix: &str) -> bool {
    fs::read_dir(dir).into_iter().flatten().flatten().any(|e| {
        let n = e.file_name().to_string_lossy().to_lowercase();
        n.starts_with(prefix) && n.ends_with(".jar")
    })
}

fn guess_kind(dir: &Path) -> Option<&'static str> {
    let has = |p: &str| dir.join(p).exists();
    Some(if has("libraries/net/neoforged") {
        "neoforge"
    } else if has("libraries/net/minecraftforge") {
        "forge"
    } else if has("fabric-server-launch.jar") || has(".fabric") {
        "fabric"
    } else if has("purpur.yml") || has_jar_starting(dir, "purpur") {
        "purpur"
    } else if has("config/paper-global.yml") || has("paper.yml") || has_jar_starting(dir, "paper") {
        "paper"
    } else if has("config/sponge") || has_jar_starting(dir, "spongevanilla") {
        "sponge"
    } else if has("spigot.yml") {
        "spigot"
    } else if has("bukkit.yml") {
        "bukkit"
    } else {
        return None;
    })
}

fn guess_launch(dir: &Path) -> Option<Vec<String>> {
    if dir.join("server.jar").is_file() {
        return Some(vec!["-jar".into(), "server.jar".into()]);
    }
    if let Some(args) = fs::read_to_string(dir.join("run.bat")).ok().and_then(|b| launch_from_run_bat(&b)) {
        return Some(args);
    }
    let mut jars: Vec<String> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".jar") && !n.to_lowercase().contains("installer"))
        .collect();
    jars.sort();
    jars.into_iter().next().map(|j| vec!["-jar".into(), j])
}

fn guess_version(dir: &Path) -> Option<String> {
    let log = fs::read_to_string(dir.join("logs/latest.log")).ok()?;
    let marker = "Starting minecraft server version ";
    let line = log.lines().take(300).find(|l| l.contains(marker))?;
    let v = line.split_once(marker)?.1.split_whitespace().next()?.to_owned();
    valid_version(&v).then_some(v)
}

fn eula_accepted(dir: &Path) -> bool {
    fs::read_to_string(dir.join("eula.txt")).is_ok_and(|t| t.lines().any(|l| l.trim().eq_ignore_ascii_case("eula=true")))
}

/// Looks at a folder the user wants to add and guesses what is in it.
#[tauri::command]
pub fn detect_import(folder: String) -> Result<Detected, String> {
    let dir = Path::new(&folder);
    if !dir.is_dir() {
        return Err("That is not a folder".into());
    }
    Ok(Detected {
        launch_ok: guess_launch(dir).is_some(),
        kind: guess_kind(dir).map(str::to_owned),
        version: guess_version(dir),
        eula: eula_accepted(dir),
        name: dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "My Server".into()),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSpec {
    name: String,
    kind: String,
    mc_version: String,
    folder: String,
    ram_mb: u32,
    eula_accepted: bool,
}

/// Adds a server folder that already exists. Nothing in it is changed except a missing eula.txt.
#[tauri::command]
pub async fn import_server(store: State<'_, Store>, spec: ImportSpec) -> Result<Server, String> {
    if !["fabric", "forge", "neoforge", "paper", "purpur", "bukkit", "sponge", "spigot"].contains(&spec.kind.as_str()) {
        return Err("Unknown server type".into());
    }
    if !valid_version(&spec.mc_version) {
        return Err("Invalid version".into());
    }
    let dir = PathBuf::from(&spec.folder);
    if !dir.is_dir() {
        return Err("That is not a folder".into());
    }
    let same = |p: &str| p.eq_ignore_ascii_case(&spec.folder);
    if store.get().servers.iter().any(|s| same(&s.path)) {
        return Err("This folder is already in Kyrion".into());
    }
    let launch = guess_launch(&dir).ok_or("No server jar found. Kyrion needs a server.jar, or the run.bat that the Forge or NeoForge installer creates.")?;
    if !eula_accepted(&dir) {
        if !spec.eula_accepted {
            return Err("You need to accept the Minecraft EULA".into());
        }
        fs::write(dir.join("eula.txt"), "# Accepted in Kyrion: https://aka.ms/MinecraftEULA\neula=true\n").map_err(|e| e.to_string())?;
    }
    let server = Server {
        id: format!("{:x}", chrono::Utc::now().timestamp_millis()),
        name: if spec.name.trim().is_empty() { "My Server".into() } else { spec.name.trim().into() },
        kind: spec.kind,
        java_major: mojang_java(&spec.mc_version).await,
        mc_version: spec.mc_version,
        path: spec.folder,
        ram_mb: spec.ram_mb.max(512),
        launch,
        auto_backup_minutes: 0,
        auto_restart: false,
        auto_start: false,
        daily_restart: String::new(),
    };
    store.update(|c| c.servers.push(server.clone()))?;
    Ok(server)
}

async fn build(app: &AppHandle, store: &Store, spec: &NewServer, dir: &Path) -> Result<Created, String> {
    let rep = Reporter(app.clone());
    rep.send("java", -1.0, "Checking Java");
    let major = mojang_java(&spec.mc_version).await;
    let runtime = java::ensure(&store.runtimes_dir(), major, false, |_, p| rep.send("java", p, "Downloading Java")).await?;

    let launch = install_server_files(&spec.kind, &spec.mc_version, dir, &runtime.path, store, &rep).await?;

    rep.send("config", 0.2, "Writing configuration");
    log4j_fix(&spec.mc_version, dir).await?;
    fs::write(dir.join("eula.txt"), "# Accepted in Kyrion: https://aka.ms/MinecraftEULA\neula=true\n").map_err(|e| e.to_string())?;
    properties::write(dir, &spec.properties)?;
    if let Some(source) = &spec.icon_source {
        fs::write(dir.join("server-icon.png"), properties::make_icon(Path::new(source))?).map_err(|e| e.to_string())?;
    }

    let id = format!("{:x}", chrono::Utc::now().timestamp_millis());
    let server = Server {
        id,
        name: if spec.name.trim().is_empty() { "My Server".into() } else { spec.name.trim().into() },
        kind: spec.kind.clone(),
        mc_version: spec.mc_version.clone(),
        path: dir.to_string_lossy().into_owned(),
        ram_mb: spec.ram_mb.max(512),
        java_major: major,
        launch,
        auto_backup_minutes: 0,
        auto_restart: false,
        auto_start: false,
        daily_restart: String::new(),
    };
    write_start_bat(dir, &runtime.path, &server)?;

    let total = store.update(|c| {
        c.total_servers_created += 1;
        c.servers.push(server.clone());
        c.total_servers_created
    })?;
    rep.send("done", 1.0, "Done");
    Ok(Created { server, total })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn java_by_version() {
        assert_eq!(guess_java("1.8.9"), 8);
        assert_eq!(guess_java("1.16.5"), 8);
        assert_eq!(guess_java("1.17"), 17);
        assert_eq!(guess_java("1.20.4"), 17);
        assert_eq!(guess_java("1.20.5"), 21);
        assert_eq!(guess_java("1.21.11"), 21);
        assert_eq!(guess_java("26.1"), 25);
    }

    #[test]
    fn version_strings() {
        assert!(valid_version("1.21.4") && valid_version("26.4-rc-1"));
        assert!(!valid_version("..") && !valid_version("") && !valid_version("1/2") && !valid_version("a..b"));
    }

    #[test]
    fn import_detection() {
        let dir = std::env::temp_dir().join(format!("kyrion-import-{}", std::process::id()));
        fs::create_dir_all(dir.join("logs")).unwrap();
        fs::write(dir.join("purpur.yml"), "").unwrap();
        fs::write(dir.join("purpur-1.21.jar"), "").unwrap();
        fs::write(dir.join("eula.txt"), "eula=true\n").unwrap();
        fs::write(dir.join("logs/latest.log"), "[10:00:00] [Server thread/INFO]: Starting minecraft server version 1.21.4\n").unwrap();
        assert_eq!(guess_kind(&dir), Some("purpur"));
        assert_eq!(guess_launch(&dir).unwrap(), ["-jar", "purpur-1.21.jar"]);
        assert_eq!(guess_version(&dir).as_deref(), Some("1.21.4"));
        assert!(eula_accepted(&dir));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn run_bat() {
        let bat = "REM x\r\njava @user_jvm_args.txt @libraries/net/neoforged/neoforge/21.4.1/win_args.txt %*\r\npause";
        assert_eq!(launch_from_run_bat(bat).unwrap(), ["@user_jvm_args.txt", "@libraries/net/neoforged/neoforge/21.4.1/win_args.txt"]);
    }
}
