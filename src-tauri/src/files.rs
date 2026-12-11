//! File manager. Every path coming from the UI is relative and confined to the server folder.
use crate::{config::Store, net};
use serde::Serialize;
use std::{
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};
use tauri::State;

const MAX_EDIT: u64 = 2 * 1024 * 1024;

pub fn safe(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = Path::new(rel);
    let plain = rel.components().all(|c| matches!(c, Component::Normal(n) if !n.to_string_lossy().contains(':')));
    if !plain {
        return Err("Path is outside the server folder".into());
    }
    let full = root.join(rel);
    // Links inside the folder must not lead out of it.
    let existing = full.ancestors().find(|p| fs::symlink_metadata(p).is_ok()).ok_or("Server folder is missing")?;
    let real_root = fs::canonicalize(root).map_err(|e| e.to_string())?;
    let real = fs::canonicalize(existing).map_err(|_| "Path is outside the server folder")?;
    if !real.starts_with(&real_root) {
        return Err("Path is outside the server folder".into());
    }
    Ok(full)
}

fn single_name(name: &str) -> Result<&str, String> {
    let ok = !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !name.ends_with(['.', ' ']);
    ok.then_some(name).ok_or_else(|| "That is not a valid file name".into())
}

fn root(store: &Store, id: &str) -> Result<PathBuf, String> {
    Ok(PathBuf::from(store.server(id)?.path))
}

/// Extracts a zip, refusing any entry that would land outside `dest`.
pub fn unzip(archive: &Path, dest: &Path) -> Result<(), String> {
    let file = fs::File::open(archive).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("Not a readable zip: {e}"))?;
    fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.enclosed_name().ok_or_else(|| format!("Unsafe path in zip: {}", entry.name()))?;
        let out = safe(dest, &name.to_string_lossy())?;
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut target = fs::File::create(&out).map_err(|e| format!("{}: {e}", out.display()))?;
        std::io::copy(&mut entry, &mut target).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Entry {
    name: String,
    is_dir: bool,
    size: u64,
    modified: u64,
}

#[tauri::command]
pub fn list_dir(store: State<Store>, id: String, rel: String) -> Result<Vec<Entry>, String> {
    let dir = safe(&root(&store, &id)?, &rel)?;
    let mut entries: Vec<Entry> = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let modified = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
            Some(Entry { name: e.file_name().to_string_lossy().into_owned(), is_dir: m.is_dir(), size: m.len(), modified })
        })
        .collect();
    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(entries)
}

#[tauri::command]
pub fn read_text(store: State<Store>, id: String, rel: String) -> Result<String, String> {
    let path = safe(&root(&store, &id)?, &rel)?;
    let mut bytes = Vec::new();
    fs::File::open(path).and_then(|f| f.take(MAX_EDIT + 1).read_to_end(&mut bytes)).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_EDIT {
        return Err("File is larger than 2 MB, edit it outside Kyrion".into());
    }
    // Refuse rather than silently damage a non-UTF-8 file on the next save.
    String::from_utf8(bytes).map_err(|_| "This file is not UTF-8 text".into())
}

#[tauri::command]
pub fn write_text(store: State<Store>, id: String, rel: String, content: String) -> Result<(), String> {
    fs::write(safe(&root(&store, &id)?, &rel)?, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn make_dir(store: State<Store>, id: String, rel: String, name: String) -> Result<(), String> {
    let dir = safe(&root(&store, &id)?, &rel)?.join(single_name(&name)?);
    fs::create_dir(dir).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_entry(store: State<Store>, id: String, rel: String, name: String) -> Result<(), String> {
    if rel.is_empty() {
        return Err("Cannot rename the server folder".into());
    }
    let from = safe(&root(&store, &id)?, &rel)?;
    let to = from.parent().ok_or("Invalid path")?.join(single_name(&name)?);
    let same_file = to.to_string_lossy().eq_ignore_ascii_case(&from.to_string_lossy());
    if to.exists() && !same_file {
        return Err("Something with that name already exists".into());
    }
    fs::rename(from, to).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_entry(store: State<Store>, id: String, rel: String) -> Result<(), String> {
    if rel.is_empty() {
        return Err("Cannot delete the server folder".into());
    }
    let path = safe(&root(&store, &id)?, &rel)?;
    let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
    let result = if meta.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) };
    result.map_err(|e| e.to_string())
}

fn copy_into(from: &Path, to: &Path) -> std::io::Result<()> {
    if from.is_dir() {
        fs::create_dir_all(to)?;
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            copy_into(&entry.path(), &to.join(entry.file_name()))?;
        }
    } else {
        fs::copy(from, to)?;
    }
    Ok(())
}

/// Copies dropped or picked files. Returns names that already exist (nothing is copied then).
#[tauri::command]
pub async fn upload_files(store: State<'_, Store>, id: String, rel: String, sources: Vec<String>, overwrite: bool) -> Result<Vec<String>, String> {
    let dir = safe(&root(&store, &id)?, &rel)?;
    tokio::task::spawn_blocking(move || {
        let mut plan = Vec::new();
        for source in sources.iter().map(PathBuf::from) {
            let name = source.file_name().ok_or("Invalid file")?.to_owned();
            let target = dir.join(&name);
            if dir.starts_with(&source) {
                return Err("Cannot copy a folder into itself".to_string());
            }
            if target != source {
                plan.push((source, target, name.to_string_lossy().into_owned()));
            }
        }
        let clashes: Vec<String> = plan.iter().filter(|p| p.1.exists()).map(|p| p.2.clone()).collect();
        if overwrite || clashes.is_empty() {
            for (from, to, name) in &plan {
                copy_into(from, to).map_err(|e| format!("{name}: {e}"))?;
            }
            return Ok(vec![]);
        }
        Ok(clashes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn extract_zip(store: State<'_, Store>, id: String, rel: String) -> Result<(), String> {
    let archive = safe(&root(&store, &id)?, &rel)?;
    let dest = archive.parent().ok_or("Invalid path")?.to_path_buf();
    tokio::task::spawn_blocking(move || unzip(&archive, &dest)).await.map_err(|e| e.to_string())?
}

/// Downloads a Modrinth file into mods/ or plugins/.
#[tauri::command]
pub async fn download_mod(store: State<'_, Store>, id: String, folder: String, filename: String, url: String, sha1: String) -> Result<(), String> {
    if !matches!(folder.as_str(), "mods" | "plugins") || !url.starts_with("https://cdn.modrinth.com/") {
        return Err("Refusing to download from outside Modrinth".into());
    }
    if !filename.to_lowercase().ends_with(".jar") {
        return Err("That file is not a .jar".into());
    }
    let dir = safe(&root(&store, &id)?, &folder)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    net::download(&url, &dir.join(single_name(&filename)?), net::Checksum::Sha1(sha1), |_| {}).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn confines_paths_and_zips() {
        let base = std::env::temp_dir().join(format!("kyrion-test-{}", std::process::id()));
        let root = base.join("server");
        fs::create_dir_all(&root).unwrap();
        assert!(safe(&root, "world/level.dat").is_ok());
        assert!(safe(&root, "").is_ok());
        for bad in ["..", "../x", "world/../../x", "C:\\Windows", "\\Windows", "a:stream"] {
            assert!(safe(&root, bad).is_err(), "{bad}");
        }
        let evil = base.join("evil.zip");
        let mut zip = zip::ZipWriter::new(fs::File::create(&evil).unwrap());
        zip.start_file("../escaped.txt", zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(b"x").unwrap();
        zip.finish().unwrap();
        assert!(unzip(&evil, &root).is_err());
        assert!(!base.join("escaped.txt").exists());
        assert!(single_name("a/b").is_err() && single_name("..").is_err() && single_name("ok.yml").is_ok());
        fs::remove_dir_all(base).unwrap();
    }
}
