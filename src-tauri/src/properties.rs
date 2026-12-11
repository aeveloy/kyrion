//! server.properties and server-icon.png.
use crate::config::Store;
use base64::Engine;
use std::{collections::BTreeMap, fs, path::Path};
use tauri::State;

fn escape(value: &str) -> String {
    let mut out = String::new();
    for (i, c) in value.chars().enumerate() {
        match c {
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            ' ' if i == 0 => out.push_str("\\ "),
            c if (' '..='~').contains(&c) => out.push(c),
            // Escapes are read correctly by every Minecraft version, raw UTF-8 is not.
            c => {
                for unit in c.encode_utf16(&mut [0; 2]) {
                    out.push_str(&format!("\\u{unit:04X}"));
                }
            }
        }
    }
    out
}

fn unescape(value: &str) -> String {
    let mut units: Vec<u16> = Vec::new();
    let mut chars = value.chars();
    while let Some(c) = chars.next() {
        let c = if c != '\\' {
            c
        } else {
            match chars.next() {
                Some('n') => '\n',
                Some('r') => '\r',
                Some('t') => '\t',
                Some('u') => {
                    let hex: String = chars.by_ref().take(4).collect();
                    if let Ok(u) = u16::from_str_radix(&hex, 16) {
                        units.push(u);
                    }
                    continue;
                }
                Some(other) => other,
                None => break,
            }
        };
        units.extend_from_slice(c.encode_utf16(&mut [0; 2]));
    }
    String::from_utf16_lossy(&units)
}

fn split(line: &str) -> Option<(&str, &str)> {
    let t = line.trim_start();
    if t.is_empty() || t.starts_with('#') || t.starts_with('!') {
        return None;
    }
    let at = t.find(['=', ':'])?;
    Some((t[..at].trim_end(), t[at + 1..].trim_start()))
}

pub fn parse(text: &str) -> BTreeMap<String, String> {
    text.lines().filter_map(split).map(|(k, v)| (k.to_owned(), unescape(v))).collect()
}

/// Applies `changes` to `text`, keeping comments, order and unknown keys.
pub fn merge(text: &str, changes: &BTreeMap<String, String>) -> String {
    let mut pending = changes.clone();
    let mut out: Vec<String> = text
        .lines()
        .map(|line| match split(line) {
            Some((k, _)) => match pending.remove(k) {
                Some(v) => format!("{k}={}", escape(&v)),
                None => line.to_owned(),
            },
            None => line.to_owned(),
        })
        .collect();
    out.extend(pending.iter().map(|(k, v)| format!("{k}={}", escape(v))));
    out.join("\n") + "\n"
}

pub fn read(server_dir: &Path) -> BTreeMap<String, String> {
    fs::read(server_dir.join("server.properties")).map(|b| parse(&String::from_utf8_lossy(&b))).unwrap_or_default()
}

pub fn write(server_dir: &Path, changes: &BTreeMap<String, String>) -> Result<(), String> {
    if changes.keys().any(|k| k.is_empty() || k.contains(['=', ':', '\n', '\r', ' '])) {
        return Err("Invalid property name".into());
    }
    let file = server_dir.join("server.properties");
    let old = match fs::read(&file) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => "#Minecraft server properties\n".into(),
        Err(e) => return Err(e.to_string()),
    };
    fs::write(file, merge(&old, changes)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn read_properties(store: State<Store>, id: String) -> Result<BTreeMap<String, String>, String> {
    Ok(read(Path::new(&store.server(&id)?.path)))
}

#[tauri::command]
pub fn write_properties(store: State<Store>, id: String, changes: BTreeMap<String, String>, ram_mb: u32, name: String) -> Result<(), String> {
    let server = store.server(&id)?;
    write(Path::new(&server.path), &changes)?;
    store.update(|c| {
        if let Some(s) = c.servers.iter_mut().find(|s| s.id == id) {
            s.ram_mb = ram_mb.max(512);
            if !name.trim().is_empty() {
                s.name = name.trim().to_owned();
            }
        }
    })
}

/// Center-crops any PNG/JPG/WEBP to the 64x64 PNG Minecraft expects.
pub fn make_icon(source: &Path) -> Result<Vec<u8>, String> {
    let img = image::ImageReader::open(source)
        .map_err(|e| e.to_string())?
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .decode()
        .map_err(|e| format!("Could not read that image: {e}"))?;
    let icon = img.resize_to_fill(64, 64, image::imageops::FilterType::Lanczos3);
    let mut out = std::io::Cursor::new(Vec::new());
    icon.write_to(&mut out, image::ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(out.into_inner())
}

fn data_url(png: &[u8]) -> String {
    format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))
}

#[tauri::command]
pub async fn preview_icon(source: String) -> Result<String, String> {
    Ok(data_url(&make_icon(Path::new(&source))?))
}

#[tauri::command]
pub async fn save_icon(store: State<'_, Store>, id: String, source: String) -> Result<String, String> {
    let png = make_icon(Path::new(&source))?;
    fs::write(Path::new(&store.server(&id)?.path).join("server-icon.png"), &png).map_err(|e| e.to_string())?;
    Ok(data_url(&png))
}

#[tauri::command]
pub fn read_icon(store: State<Store>, id: String) -> Result<Option<String>, String> {
    Ok(fs::read(Path::new(&store.server(&id)?.path).join("server-icon.png")).ok().map(|b| data_url(&b)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_keeps_unknown_keys_and_color_codes() {
        let original = "#header\ncustom-key=keep me\nmotd=old\n";
        let motd = "§aHello §lWorld\nline two 🎮 \\ done";
        let changes = BTreeMap::from([("motd".to_string(), motd.to_string()), ("pvp".to_string(), "true".to_string())]);
        let merged = merge(original, &changes);
        assert!(merged.is_ascii());
        assert!(merged.starts_with("#header\ncustom-key=keep me\n"));
        assert!(merged.contains("motd=\\u00A7aHello"));
        let back = parse(&merged);
        assert_eq!(back["motd"], motd);
        assert_eq!(back["custom-key"], "keep me");
        assert_eq!(back["pvp"], "true");
    }

    #[test]
    fn reads_java_written_escapes() {
        assert_eq!(parse("resource-pack=https\\://x.test/p.zip")["resource-pack"], "https://x.test/p.zip");
    }
}
