mod backups;
mod config;
mod files;
mod install;
mod java;
mod mcworld;
mod net;
mod players;
mod ports;
mod process;
mod properties;
mod system;
mod versions;

use tauri::{Emitter, Manager};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            app.manage(config::Store::load(dir)?);
            app.manage(process::Running::default());
            app.manage(system::KeepAwake::start());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Never let the window close under a live server: the UI asks to stop it first.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<process::Running>().active_id().is_some() {
                    api.prevent_close();
                    let _ = window.emit("close-blocked", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            config::get_config,
            config::finish_first_run,
            config::finish_tutorial,
            config::set_auto_backup,
            config::set_schedule,
            config::remove_server,
            java::detect_java,
            java::install_java,
            ports::check_port,
            versions::list_versions,
            install::inspect_folder,
            install::create_server,
            install::upgrade_server,
            install::detect_import,
            install::import_server,
            process::start_server,
            process::stop_server,
            process::kill_server,
            process::send_command,
            process::server_status,
            process::server_stats,
            properties::read_properties,
            properties::write_properties,
            properties::save_icon,
            properties::read_icon,
            properties::preview_icon,
            files::list_dir,
            files::read_text,
            files::write_text,
            files::make_dir,
            files::rename_entry,
            files::delete_entry,
            files::upload_files,
            files::extract_zip,
            files::download_mod,
            players::read_player_list,
            players::edit_player_list,
            backups::list_backups,
            backups::create_backup,
            backups::restore_backup,
            backups::delete_backup,
            mcworld::import_mcworld,
            system::system_info,
            system::public_ip,
            system::set_keep_awake,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kyrion");
}
