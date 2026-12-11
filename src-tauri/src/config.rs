use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};
use tauri::State;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Server {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub mc_version: String,
    pub path: String,
    pub ram_mb: u32,
    pub java_major: u32,
    /// Arguments after the JVM flags, e.g. ["-jar", "server.jar"] or ["@libraries/.../win_args.txt"].
    pub launch: Vec<String>,
    #[serde(default)]
    pub auto_backup_minutes: u32,
    /// Start again after a crash (the app has to be open).
    #[serde(default)]
    pub auto_restart: bool,
    /// Start this server when Kyrion opens.
    #[serde(default)]
    pub auto_start: bool,
    /// "HH:MM" local time for a daily restart, empty for none.
    #[serde(default)]
    pub daily_restart: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct AppConfig {
    pub first_run_completed: bool,
    pub tutorial_done: bool,
    pub total_servers_created: u32,
    pub servers: Vec<Server>,
}

pub struct Store {
    pub dir: PathBuf,
    data: Mutex<AppConfig>,
}

impl Store {
    pub fn load(dir: PathBuf) -> Result<Self, Box<dyn std::error::Error>> {
        fs::create_dir_all(&dir)?;
        let file = dir.join("config.json");
        let data = match fs::read_to_string(&file) {
            Ok(text) => match serde_json::from_str(&text) {
                Ok(cfg) => cfg,
                Err(_) => {
                    // Keep the unreadable file so the server list can be recovered by hand.
                    fs::rename(&file, dir.join("config.broken.json"))?;
                    AppConfig::default()
                }
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => AppConfig::default(),
            Err(e) => return Err(e.into()),
        };
        Ok(Self { dir, data: Mutex::new(data) })
    }

    pub fn get(&self) -> AppConfig {
        self.data.lock().unwrap().clone()
    }

    pub fn update<T>(&self, f: impl FnOnce(&mut AppConfig) -> T) -> Result<T, String> {
        let mut data = self.data.lock().unwrap();
        let out = f(&mut data);
        let json = serde_json::to_string_pretty(&*data).map_err(|e| e.to_string())?;
        let tmp = self.dir.join("config.json.tmp");
        fs::write(&tmp, json).and_then(|_| fs::rename(&tmp, self.dir.join("config.json"))).map_err(|e| e.to_string())?;
        Ok(out)
    }

    pub fn server(&self, id: &str) -> Result<Server, String> {
        self.get().servers.into_iter().find(|s| s.id == id).ok_or_else(|| "Server not found".into())
    }

    pub fn runtimes_dir(&self) -> PathBuf {
        self.dir.join("runtimes")
    }
}

#[tauri::command]
pub fn get_config(store: State<Store>) -> AppConfig {
    store.get()
}

#[tauri::command]
pub fn finish_first_run(store: State<Store>) -> Result<(), String> {
    store.update(|c| c.first_run_completed = true)
}

#[tauri::command]
pub fn finish_tutorial(store: State<Store>) -> Result<(), String> {
    store.update(|c| c.tutorial_done = true)
}

#[tauri::command]
pub fn set_auto_backup(store: State<Store>, id: String, minutes: u32) -> Result<(), String> {
    store.update(|c| {
        if let Some(s) = c.servers.iter_mut().find(|s| s.id == id) {
            s.auto_backup_minutes = minutes;
        }
    })
}

#[tauri::command]
pub fn set_schedule(store: State<Store>, id: String, auto_restart: bool, auto_start: bool, daily_restart: String) -> Result<(), String> {
    let valid_time = daily_restart.is_empty()
        || daily_restart.split_once(':').is_some_and(|(h, m)| h.parse::<u32>().is_ok_and(|h| h < 24) && m.parse::<u32>().is_ok_and(|m| m < 60));
    if !valid_time {
        return Err("Use a time like 04:00".into());
    }
    store.update(|c| {
        if let Some(s) = c.servers.iter_mut().find(|s| s.id == id) {
            s.auto_restart = auto_restart;
            s.auto_start = auto_start;
            s.daily_restart = daily_restart;
        }
    })
}

/// Removes the server from the app only. Files stay on disk.
#[tauri::command]
pub fn remove_server(store: State<Store>, running: State<crate::process::Running>, id: String) -> Result<(), String> {
    if running.active_id().as_deref() == Some(id.as_str()) {
        return Err("Stop the server first".into());
    }
    store.update(|c| c.servers.retain(|s| s.id != id))
}
