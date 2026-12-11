use crate::{config::Store, net};
use serde::Serialize;
use std::{
    path::Path,
    sync::mpsc::{channel, Sender},
    sync::Mutex,
};
use tauri::State;

/// SetThreadExecutionState is per-thread, so one long-lived thread owns it.
pub struct KeepAwake(Mutex<Sender<bool>>);

impl KeepAwake {
    pub fn start() -> Self {
        let (tx, rx) = channel::<bool>();
        std::thread::spawn(move || {
            for on in rx {
                #[cfg(windows)]
                unsafe {
                    use windows_sys::Win32::System::Power::*;
                    SetThreadExecutionState(if on { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS });
                }
                #[cfg(not(windows))]
                let _ = on;
            }
        });
        Self(Mutex::new(tx))
    }
}

#[tauri::command]
pub fn set_keep_awake(state: State<KeepAwake>, on: bool) -> Result<(), String> {
    state.0.lock().unwrap().send(on).map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct SystemInfo {
    total_ram_mb: u64,
    used_ram_mb: u64,
    max_server_ram_mb: u64,
    folder_bytes: u64,
    disk_free_bytes: u64,
    disk_total_bytes: u64,
}

/// Leaves Windows at least 2 GB or a quarter of the machine, whichever is larger.
pub fn max_server_ram(total_mb: u64) -> u64 {
    let reserve = (total_mb / 4).max(2048);
    (total_mb.saturating_sub(reserve) / 512 * 512).max(1024)
}

fn folder_size(path: &Path) -> u64 {
    std::fs::read_dir(path)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| match e.metadata() {
            // DirEntry metadata does not follow links, so junctions cannot loop.
            Ok(m) if m.is_dir() => folder_size(&e.path()),
            Ok(m) if m.is_file() => m.len(),
            _ => 0,
        })
        .sum()
}

#[tauri::command]
pub async fn system_info(store: State<'_, Store>, id: Option<String>) -> Result<SystemInfo, String> {
    let path = id.and_then(|id| store.server(&id).ok()).map(|s| s.path);
    tokio::task::spawn_blocking(move || {
        let mut sys = sysinfo::System::new();
        sys.refresh_memory();
        let total = sys.total_memory() / 1024 / 1024;
        let mut info = SystemInfo {
            total_ram_mb: total,
            used_ram_mb: sys.used_memory() / 1024 / 1024,
            max_server_ram_mb: max_server_ram(total),
            folder_bytes: 0,
            disk_free_bytes: 0,
            disk_total_bytes: 0,
        };
        if let Some(path) = path {
            let path = Path::new(&path);
            info.folder_bytes = folder_size(path);
            let disks = sysinfo::Disks::new_with_refreshed_list();
            if let Some(d) = disks.iter().filter(|d| path.starts_with(d.mount_point())).max_by_key(|d| d.mount_point().as_os_str().len()) {
                info.disk_free_bytes = d.available_space();
                info.disk_total_bytes = d.total_space();
            }
        }
        info
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn public_ip() -> Result<String, String> {
    let ip = net::text("https://api.ipify.org").await?;
    ip.trim().parse::<std::net::IpAddr>().map(|ip| ip.to_string()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn ram_cap() {
        assert_eq!(super::max_server_ram(16384), 12288);
        assert_eq!(super::max_server_ram(8192), 6144);
        assert_eq!(super::max_server_ram(4096), 2048);
        assert_eq!(super::max_server_ram(2048), 1024);
    }
}
