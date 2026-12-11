use crate::{config::Store, net};
use serde::Serialize;
use std::{
    collections::BTreeSet,
    env, fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Emitter, State};

#[derive(Serialize, Clone)]
pub struct JavaRuntime {
    pub major: u32,
    pub path: String,
    pub is_jdk: bool,
}

/// Maps what Mojang declares to the runtime we actually use.
pub fn normalize_major(declared: u32) -> u32 {
    match declared {
        0..=8 => 8,
        9..=17 => 17,
        other => other,
    }
}

/// "1.8.0_392" -> 8, "17.0.2" -> 17, "25" -> 25
fn parse_major(version: &str) -> Option<u32> {
    let mut parts = version.split(|c: char| !c.is_ascii_digit());
    let first: u32 = parts.next()?.parse().ok()?;
    if first == 1 {
        parts.next()?.parse().ok()
    } else {
        Some(first)
    }
}

fn probe(home: &Path) -> Option<JavaRuntime> {
    let exe = home.join("bin").join("java.exe");
    if !exe.is_file() {
        return None;
    }
    // Every modern JDK/JRE ships a `release` file; reading it avoids spawning java.
    let from_file = fs::read_to_string(home.join("release")).ok().and_then(|r| {
        r.lines().find_map(|l| l.strip_prefix("JAVA_VERSION=")).and_then(|v| parse_major(v.trim_matches('"')))
    });
    let major = from_file.or_else(|| {
        let out = crate::process::hidden(std::process::Command::new(&exe).arg("-version")).output().ok()?;
        let text = String::from_utf8_lossy(&out.stderr);
        parse_major(text.split('"').nth(1)?)
    })?;
    Some(JavaRuntime { major, path: exe.to_string_lossy().into_owned(), is_jdk: home.join("bin").join("javac.exe").is_file() })
}

pub fn scan(runtimes: &Path) -> Vec<JavaRuntime> {
    let mut homes = BTreeSet::new();
    let mut parents = vec![runtimes.to_path_buf()];
    for var in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Ok(base) = env::var(var) {
            for vendor in ["Eclipse Adoptium", "Java", "Eclipse Foundation", "AdoptOpenJDK", "Microsoft", "Zulu"] {
                parents.push(PathBuf::from(&base).join(vendor));
            }
        }
    }
    for parent in parents {
        for entry in fs::read_dir(parent).into_iter().flatten().flatten() {
            homes.insert(entry.path());
        }
    }
    if let Ok(home) = env::var("JAVA_HOME") {
        homes.insert(PathBuf::from(home));
    }
    for dir in env::split_paths(&env::var_os("PATH").unwrap_or_default()) {
        // Resolve links such as Oracle's "javapath" to the real install.
        if let Ok(real) = fs::canonicalize(dir.join("java.exe")) {
            if let Some(home) = real.parent().and_then(Path::parent) {
                let s = home.to_string_lossy();
                homes.insert(PathBuf::from(s.strip_prefix(r"\\?\").unwrap_or(&s)));
            }
        }
    }
    homes.iter().filter_map(|h| probe(h)).collect()
}

/// A runtime of exactly this major, preferring app-managed ones.
pub fn find(runtimes: &Path, major: u32, need_jdk: bool) -> Option<JavaRuntime> {
    let mut all: Vec<_> = scan(runtimes).into_iter().filter(|j| j.major == major && (!need_jdk || j.is_jdk)).collect();
    all.sort_by_key(|j| !Path::new(&j.path).starts_with(runtimes));
    all.into_iter().next()
}

/// Downloads Eclipse Temurin and unpacks it into <app data>/runtimes (no admin rights needed).
pub async fn ensure(runtimes: &Path, major: u32, need_jdk: bool, progress: impl Fn(&str, f64)) -> Result<JavaRuntime, String> {
    if let Some(found) = find(runtimes, major, need_jdk) {
        return Ok(found);
    }
    let image = if need_jdk { "jdk" } else { "jre" };
    let url = format!("https://api.adoptium.net/v3/assets/latest/{major}/hotspot?architecture=x64&image_type={image}&os=windows&vendor=eclipse");
    let meta = net::json(&url).await?;
    let pkg = &meta[0]["binary"]["package"];
    let (Some(link), Some(sum)) = (pkg["link"].as_str(), pkg["checksum"].as_str()) else {
        return Err(format!("Adoptium has no Java {major} {image} for Windows"));
    };
    fs::create_dir_all(runtimes).map_err(|e| e.to_string())?;
    let archive = runtimes.join(format!("temurin-{major}-{image}.zip"));
    net::download(link, &archive, net::Checksum::Sha256(sum.into()), |p| progress("download", p)).await?;
    progress("extract", 1.0);
    let (zip_path, into) = (archive.clone(), runtimes.to_path_buf());
    tokio::task::spawn_blocking(move || crate::files::unzip(&zip_path, &into))
        .await
        .map_err(|e| e.to_string())??;
    let _ = fs::remove_file(&archive);
    find(runtimes, major, need_jdk).ok_or_else(|| format!("Java {major} was unpacked but could not be detected"))
}

#[tauri::command]
pub async fn detect_java(store: State<'_, Store>) -> Result<Vec<JavaRuntime>, String> {
    let dir = store.runtimes_dir();
    tokio::task::spawn_blocking(move || scan(&dir)).await.map_err(|e| e.to_string())
}

#[derive(Serialize, Clone)]
struct JavaProgress {
    major: u32,
    stage: String,
    progress: f64,
}

#[tauri::command]
pub async fn install_java(app: AppHandle, store: State<'_, Store>, major: u32) -> Result<JavaRuntime, String> {
    let dir = store.runtimes_dir();
    ensure(&dir, major, false, |stage, progress| {
        let _ = app.emit("java-progress", JavaProgress { major, stage: stage.into(), progress });
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        assert_eq!(parse_major("1.8.0_392"), Some(8));
        assert_eq!(parse_major("17.0.2"), Some(17));
        assert_eq!(parse_major("25"), Some(25));
        assert_eq!(normalize_major(16), 17);
        assert_eq!(normalize_major(8), 8);
        assert_eq!(normalize_major(21), 21);
        assert_eq!(normalize_major(25), 25);
    }
}
