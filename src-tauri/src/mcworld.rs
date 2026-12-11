//! Bedrock .mcworld import. Chunker (MIT licensed, by HiveGames) converts the world to Java format.
use crate::{
    backups,
    config::Store,
    files,
    install::{run_tool, Reporter},
    java, net,
    process::Running,
};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, State};

const CHUNKER_VERSION: &str = "1.21.0";
// SHA-256 of chunker-cli-1.21.0.jar as published on the GitHub release.
const CHUNKER_SHA256: &str = "63148e587f5ee5a2ca7ebae1079b235c82ae4d1eff8f7a8a8a3398332513dda6";

/// "1.21.11" becomes "JAVA_1_21_11", the name Chunker uses for an output format.
fn java_format(mc: &str) -> Result<String, String> {
    if mc.is_empty() || !mc.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return Err(format!("Cannot convert for Minecraft {mc}. Snapshots are not supported."));
    }
    Ok(format!("JAVA_{}", mc.replace('.', "_")))
}

/// Refuses anything that is not a Bedrock world, with a hint for the common mix-ups.
fn check_bedrock(archive: &Path) -> Result<(), String> {
    let file = fs::File::open(archive).map_err(|e| e.to_string())?;
    let zip = zip::ZipArchive::new(file).map_err(|_| "That file is not a valid .mcworld. It should be a zip archive.".to_string())?;
    let names: Vec<String> = zip.file_names().map(str::to_owned).collect();
    let has = |part: &str| names.iter().any(|n| n == part || n.ends_with(&format!("/{part}")) || n.starts_with(&format!("{part}/")) || n.contains(&format!("/{part}/")));
    if !has("level.dat") {
        return Err("There is no level.dat inside, so this is not a Minecraft world.".into());
    }
    if !has("db") {
        return Err(if has("region") {
            "This is a Java world, not a Bedrock one. Upload it in File Explorer instead.".into()
        } else {
            "This does not look like a Bedrock world (it has no db folder).".into()
        });
    }
    Ok(())
}

/// Chunker writes the world either straight into the output folder or into one sub-folder.
fn world_root(out: &Path) -> Option<PathBuf> {
    if out.join("level.dat").is_file() {
        return Some(out.to_path_buf());
    }
    let dirs: Vec<PathBuf> = fs::read_dir(out).ok()?.flatten().map(|e| e.path()).filter(|p| p.join("level.dat").is_file()).collect();
    (dirs.len() == 1).then(|| dirs[0].clone())
}

/// Moves the converted world into place. The old world folders go aside first and come back if anything fails.
fn swap_in(server_dir: &Path, work: &Path, converted: &Path) -> Result<(), String> {
    let level = backups::level_name(server_dir);
    let old = work.join("old");
    fs::create_dir_all(&old).map_err(|e| e.to_string())?;
    let mut moved = Vec::new();
    let mut run = || -> Result<(), String> {
        for name in [level.clone(), format!("{level}_nether"), format!("{level}_the_end")] {
            let current = server_dir.join(&name);
            if current.exists() {
                fs::rename(&current, old.join(&name)).map_err(|e| format!("The world is in use: {e}"))?;
                moved.push(name);
            }
        }
        fs::rename(converted, server_dir.join(&level)).map_err(|e| e.to_string())
    };
    let result = run();
    if result.is_err() {
        for name in moved {
            let _ = fs::remove_dir_all(server_dir.join(&name));
            let _ = fs::rename(old.join(&name), server_dir.join(&name));
        }
    }
    result
}

async fn convert(app: &AppHandle, store: &Store, id: &str, source: &Path, server_dir: &Path, work: &Path, mc: &str) -> Result<(), String> {
    let rep = Reporter(app.clone());
    let format = java_format(mc)?;

    rep.send("java", -1.0, "Backing up your current world first");
    match backups::run(app, id, false).await {
        Ok(_) => {}
        Err(e) if e.starts_with("There is no world") => {}
        Err(e) => return Err(format!("The backup failed, so nothing was changed: {e}")),
    }

    // Chunker needs Java 17 or newer.
    let runtime = java::ensure(&store.runtimes_dir(), 21, false, |_, p| rep.send("java", p, "Downloading Java")).await?;
    let jar = store.dir.join("tools").join(format!("chunker-cli-{CHUNKER_VERSION}.jar"));
    if !jar.exists() {
        fs::create_dir_all(jar.parent().unwrap()).map_err(|e| e.to_string())?;
        let url = format!("https://github.com/HiveGamesOSS/Chunker/releases/download/{CHUNKER_VERSION}/chunker-cli-{CHUNKER_VERSION}.jar");
        net::download(&url, &jar, net::Checksum::Sha256(CHUNKER_SHA256.into()), |p| rep.send("download", p, "Downloading the Chunker converter (30 MB, once)")).await?;
    }

    rep.send("install", -1.0, "Unpacking the world");
    let (input, output) = (work.join("in"), work.join("out"));
    let (archive, dest) = (source.to_path_buf(), input.clone());
    tokio::task::spawn_blocking(move || files::unzip(&archive, &dest)).await.map_err(|e| e.to_string())??;
    fs::create_dir_all(&output).map_err(|e| e.to_string())?;

    rep.send("install", -1.0, "Converting the world (this can take several minutes)");
    let (i, o, j) = (input.to_string_lossy(), output.to_string_lossy(), jar.to_string_lossy());
    run_tool(&runtime.path, &["-Xmx3G", "-jar", &j, "-i", &i, "-f", &format, "-o", &o], work, &rep)
        .await
        .map_err(|_| "The conversion failed. Check the log for the reason.".to_string())?;

    let converted = world_root(&output).ok_or("The conversion finished but produced no world")?;
    rep.send("config", 0.5, "Putting the world in place");
    let (dir, work, converted) = (server_dir.to_path_buf(), work.to_path_buf(), converted);
    tokio::task::spawn_blocking(move || swap_in(&dir, &work, &converted)).await.map_err(|e| e.to_string())??;
    rep.send("done", 1.0, "Done");
    Ok(())
}

/// Replaces the server's world with a converted copy of a Bedrock .mcworld.
#[tauri::command]
pub async fn import_mcworld(app: AppHandle, store: State<'_, Store>, running: State<'_, Running>, id: String, path: String) -> Result<(), String> {
    if running.active_id().as_deref() == Some(id.as_str()) {
        return Err("Stop the server first".into());
    }
    let source = PathBuf::from(&path);
    if !source.extension().is_some_and(|e| e.eq_ignore_ascii_case("mcworld")) {
        return Err("Pick a .mcworld file".into());
    }
    check_bedrock(&source)?;
    let server = store.server(&id)?;
    let server_dir = PathBuf::from(&server.path);
    let work = server_dir.join(".mcworld-import");
    if work.exists() {
        fs::remove_dir_all(&work).map_err(|e| format!("Could not clear an earlier import: {e}"))?;
    }
    fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let result = convert(&app, &store, &id, &source, &server_dir, &work, &server.mc_version).await;
    let _ = fs::remove_dir_all(&work);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zip_with(path: &Path, names: &[&str]) {
        let mut zip = zip::ZipWriter::new(fs::File::create(path).unwrap());
        for n in names {
            zip.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(b"x").unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn formats() {
        assert_eq!(java_format("1.21.11").unwrap(), "JAVA_1_21_11");
        assert_eq!(java_format("26.1").unwrap(), "JAVA_26_1");
        assert!(java_format("1.21-rc1").is_err() && java_format("").is_err());
    }

    #[test]
    fn world_kinds() {
        let dir = std::env::temp_dir().join(format!("kyrion-mcworld-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let bedrock = dir.join("a.mcworld");
        zip_with(&bedrock, &["level.dat", "levelname.txt", "db/CURRENT"]);
        assert!(check_bedrock(&bedrock).is_ok());
        let wrapped = dir.join("b.mcworld");
        zip_with(&wrapped, &["My World/level.dat", "My World/db/000005.ldb"]);
        assert!(check_bedrock(&wrapped).is_ok());
        let java = dir.join("c.mcworld");
        zip_with(&java, &["level.dat", "region/r.0.0.mca"]);
        assert!(check_bedrock(&java).unwrap_err().contains("Java world"));
        let junk = dir.join("d.mcworld");
        zip_with(&junk, &["readme.txt"]);
        assert!(check_bedrock(&junk).unwrap_err().contains("level.dat"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn swap_restores_on_failure() {
        let root = std::env::temp_dir().join(format!("kyrion-swap-{}", std::process::id()));
        fs::create_dir_all(root.join("world")).unwrap();
        fs::write(root.join("world/level.dat"), b"old").unwrap();
        let work = root.join(".work");
        fs::create_dir_all(work.join("out")).unwrap();
        fs::write(work.join("out/level.dat"), b"new").unwrap();
        swap_in(&root, &work, &work.join("out")).unwrap();
        assert_eq!(fs::read(root.join("world/level.dat")).unwrap(), b"new");
        // A missing converted folder fails, and the world that is now in place must survive.
        assert!(swap_in(&root, &work, &work.join("missing")).is_err());
        assert_eq!(fs::read(root.join("world/level.dat")).unwrap(), b"new");
        fs::remove_dir_all(root).unwrap();
    }
}
