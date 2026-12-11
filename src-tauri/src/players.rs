//! ops.json, whitelist.json, banned-players.json.
use crate::{config::Store, net, process, properties};
use md5::{Digest, Md5};
use serde_json::{json, Value};
use std::{fs, path::Path};
use tauri::State;

fn file_for(list: &str) -> Result<&'static str, String> {
    match list {
        "ops" => Ok("ops.json"),
        "whitelist" => Ok("whitelist.json"),
        "banned" => Ok("banned-players.json"),
        _ => Err("Unknown list".into()),
    }
}

fn load(path: &Path) -> Result<Vec<Value>, String> {
    match fs::read_to_string(path) {
        Ok(t) if t.trim().is_empty() => Ok(vec![]),
        Ok(t) => serde_json::from_str(&t).map_err(|e| format!("{} is not valid JSON: {e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e.to_string()),
    }
}

fn dashed(hex: &str) -> String {
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

/// The UUID an offline-mode server derives from a name (Java's nameUUIDFromBytes).
fn offline_uuid(name: &str) -> String {
    let mut b: [u8; 16] = Md5::digest(format!("OfflinePlayer:{name}")).into();
    b[6] = (b[6] & 0x0f) | 0x30;
    b[8] = (b[8] & 0x3f) | 0x80;
    dashed(&b.iter().map(|x| format!("{x:02x}")).collect::<String>())
}

#[tauri::command]
pub fn read_player_list(store: State<Store>, id: String, list: String) -> Result<Vec<Value>, String> {
    load(&Path::new(&store.server(&id)?.path).join(file_for(&list)?))
}

/// While running the server owns these files, so we send commands; offline we edit the JSON.
#[tauri::command]
pub async fn edit_player_list(
    store: State<'_, Store>,
    running: State<'_, process::Running>,
    id: String,
    list: String,
    name: String,
    add: bool,
) -> Result<(), String> {
    let file = file_for(&list)?;
    if !process::valid_player(&name) {
        return Err("Player names are 1-16 letters, digits or underscores".into());
    }
    if running.active_id().as_deref() == Some(id.as_str()) {
        let command = match (list.as_str(), add) {
            ("ops", true) => "op",
            ("ops", false) => "deop",
            ("whitelist", true) => "whitelist add",
            ("whitelist", false) => "whitelist remove",
            ("banned", true) => "ban",
            _ => "pardon",
        };
        return running.send(&id, &format!("{command} {name}"));
    }

    let dir = Path::new(&store.server(&id)?.path).to_path_buf();
    let path = dir.join(file);
    let mut entries = load(&path)?;
    entries.retain(|e| !e["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(&name)));
    if add {
        let offline = properties::read(&dir).get("online-mode").is_some_and(|v| v == "false");
        let (uuid, real_name) = if offline {
            (offline_uuid(&name), name.clone())
        } else {
            let profile = net::json(&format!("https://api.mojang.com/users/profiles/minecraft/{name}"))
                .await
                .map_err(|_| format!("No Minecraft account called {name} was found"))?;
            let id = profile["id"].as_str().filter(|i| i.len() == 32).ok_or("Mojang sent an unexpected reply")?;
            (dashed(id), profile["name"].as_str().unwrap_or(&name).to_owned())
        };
        entries.push(match list.as_str() {
            "ops" => json!({ "uuid": uuid, "name": real_name, "level": 4, "bypassesPlayerLimit": false }),
            "whitelist" => json!({ "uuid": uuid, "name": real_name }),
            _ => json!({
                "uuid": uuid,
                "name": real_name,
                "created": chrono::Local::now().format("%Y-%m-%d %H:%M:%S %z").to_string(),
                "source": "Kyrion",
                "expires": "forever",
                "reason": "Banned by an operator."
            }),
        });
    }
    fs::write(path, serde_json::to_string_pretty(&entries).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn matches_java_offline_uuid() {
        assert_eq!(super::offline_uuid("Notch"), "b50ad385-829d-3141-a216-7e7d7539ba7f");
    }
}
