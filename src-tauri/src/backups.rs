//! World backups as zip files in <server>/backups.
use crate::{config::Store, files, process::Running, properties};
use serde::Serialize;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{AppHandle, Manager, State};

const KEEP_AUTO: usize = 20;

pub fn level_name(server_dir: &Path) -> String {
    properties::read(server_dir)
        .remove("level-name")
        .filter(|n| !n.is_empty() && !n.contains(['/', '\\', ':']) && n != "." && n != "..")
        .unwrap_or_else(|| "world".into())
}

fn world_names(server_dir: &Path) -> Vec<String> {
    let level = level_name(server_dir);
    [level.clone(), format!("{level}_nether"), format!("{level}_the_end")]
        .into_iter()
        .filter(|n| server_dir.join(n).is_dir())
        .collect()
}

fn add_dir(zip: &mut zip::ZipWriter<fs::File>, dir: &Path, prefix: &str) -> Result<(), String> {
    let options = zip::write::SimpleFileOptions::default().large_file(true);
    zip.add_directory(prefix, options).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = format!("{prefix}/{}", entry.file_name().to_string_lossy());
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_dir() {
            add_dir(zip, &entry.path(), &name)?;
        } else if kind.is_file() && entry.file_name() != "session.lock" {
            // session.lock is held open by the server and is recreated on start.
            let mut file = fs::File::open(entry.path()).map_err(|e| e.to_string())?;
            zip.start_file(&name, options).map_err(|e| e.to_string())?;
            std::io::copy(&mut file, zip).map_err(|e| format!("{name}: {e}"))?;
        }
    }
    Ok(())
}

fn zip_worlds(server_dir: &Path, prefix: &str) -> Result<String, String> {
    let worlds = world_names(server_dir);
    if worlds.is_empty() {
        return Err("There is no world yet. Start the server once first.".into());
    }
    let dir = server_dir.join("backups");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = format!("{prefix}-{}.zip", chrono::Local::now().format("%Y-%m-%d_%H-%M-%S"));
    let part = dir.join(format!("{name}.part"));
    let result = (|| {
        let mut zip = zip::ZipWriter::new(fs::File::create(&part).map_err(|e| e.to_string())?);
        for world in &worlds {
            add_dir(&mut zip, &server_dir.join(world), world)?;
        }
        zip.finish().map_err(|e| e.to_string())?.flush().map_err(|e| e.to_string())?;
        fs::rename(&part, dir.join(&name)).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    result.map(|_| name)
}

fn prune_auto(server_dir: &Path) {
    let mut autos: Vec<PathBuf> = fs::read_dir(server_dir.join("backups"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("auto-") && n.to_string_lossy().ends_with(".zip")))
        .collect();
    autos.sort();
    for old in autos.iter().rev().skip(KEEP_AUTO) {
        let _ = fs::remove_file(old);
    }
}

pub async fn run(app: &AppHandle, id: &str, auto: bool) -> Result<String, String> {
    let dir = PathBuf::from(app.state::<Store>().server(id)?.path);
    let running = app.state::<Running>().inner().clone();
    let live = running.active_id().as_deref() == Some(id);
    if live {
        if !running.is_ready(id) {
            return Err("Wait until the server has finished starting or stopping".into());
        }
        // Flush the world and pause autosave so the zip is consistent.
        let before = running.saved_count(id);
        running.send(id, "save-off")?;
        running.send(id, "save-all flush")?;
        for _ in 0..120 {
            if running.saved_count(id) > before {
                break;
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }
    let work_dir = dir.clone();
    let result = tokio::task::spawn_blocking(move || {
        let name = zip_worlds(&work_dir, if auto { "auto" } else { "world" });
        if auto && name.is_ok() {
            prune_auto(&work_dir);
        }
        name
    })
    .await
    .map_err(|e| e.to_string());
    if live {
        let _ = running.send(id, "save-on");
    }
    result?
}

#[derive(Serialize)]
pub struct Backup {
    name: String,
    size: u64,
}

#[tauri::command]
pub fn list_backups(store: State<Store>, id: String) -> Result<Vec<Backup>, String> {
    let dir = Path::new(&store.server(&id)?.path).join("backups");
    let mut list: Vec<(std::time::SystemTime, Backup)> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let meta = e.metadata().ok()?;
            name.ends_with(".zip").then(|| (meta.modified().unwrap_or(std::time::UNIX_EPOCH), Backup { name, size: meta.len() }))
        })
        .collect();
    list.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(list.into_iter().map(|(_, b)| b).collect())
}

#[tauri::command]
pub async fn create_backup(app: AppHandle, id: String) -> Result<String, String> {
    run(&app, &id, false).await
}

/// Unpacks to a staging folder first, so a broken zip can never destroy the current world.
fn restore(server_dir: &Path, name: &str) -> Result<(), String> {
    let archive = files::safe(&server_dir.join("backups"), name)?;
    let staging = server_dir.join(".restore-staging");
    let old = server_dir.join(".restore-old");
    let _ = fs::remove_dir_all(&staging);
    if old.exists() {
        return Err("A previous restore left .restore-old behind. Check it in the file manager first.".into());
    }
    files::unzip(&archive, &staging).inspect_err(|_| {
        let _ = fs::remove_dir_all(&staging);
    })?;
    let restored: Vec<_> = fs::read_dir(&staging).map_err(|e| e.to_string())?.flatten().map(|e| e.file_name()).collect();
    if restored.is_empty() {
        return Err("That backup is empty".into());
    }
    fs::create_dir_all(&old).map_err(|e| e.to_string())?;
    let mut moved = Vec::new();
    let mut swap = || -> Result<(), String> {
        for world in &restored {
            let current = server_dir.join(world);
            if current.exists() {
                fs::rename(&current, old.join(world)).map_err(|e| format!("The world is in use: {e}"))?;
            }
            moved.push(world.clone());
            fs::rename(staging.join(world), &current).map_err(|e| e.to_string())?;
        }
        Ok(())
    };
    if let Err(e) = swap() {
        for world in moved {
            let current = server_dir.join(&world);
            if old.join(&world).exists() {
                let _ = fs::remove_dir_all(&current);
                let _ = fs::rename(old.join(&world), current);
            }
        }
        let _ = fs::remove_dir(&old);
        return Err(e);
    }
    let _ = fs::remove_dir_all(&staging);
    let _ = fs::remove_dir_all(&old);
    Ok(())
}

#[tauri::command]
pub async fn restore_backup(store: State<'_, Store>, running: State<'_, Running>, id: String, name: String) -> Result<(), String> {
    if running.active_id().as_deref() == Some(id.as_str()) {
        return Err("Stop the server before restoring a backup".into());
    }
    let dir = PathBuf::from(store.server(&id)?.path);
    tokio::task::spawn_blocking(move || restore(&dir, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn delete_backup(store: State<Store>, id: String, name: String) -> Result<(), String> {
    if !name.ends_with(".zip") {
        return Err("Not a backup".into());
    }
    let dir = Path::new(&store.server(&id)?.path).join("backups");
    fs::remove_file(files::safe(&dir, &name)?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_then_restore() {
        let root = std::env::temp_dir().join(format!("kyrion-backup-{}", std::process::id()));
        fs::create_dir_all(root.join("world/region")).unwrap();
        fs::write(root.join("world/region/r.0.0.mca"), b"original").unwrap();
        fs::write(root.join("world/session.lock"), b"lock").unwrap();
        let name = zip_worlds(&root, "world").unwrap();
        fs::write(root.join("world/region/r.0.0.mca"), b"griefed").unwrap();
        restore(&root, &name).unwrap();
        assert_eq!(fs::read(root.join("world/region/r.0.0.mca")).unwrap(), b"original");
        assert!(!root.join("world/session.lock").exists());
        assert!(!root.join(".restore-old").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
