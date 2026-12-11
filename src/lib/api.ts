import { invoke } from "@tauri-apps/api/core";

export type Kind = "fabric" | "forge" | "neoforge" | "paper" | "purpur" | "bukkit" | "sponge" | "spigot";

export interface Server {
  id: string;
  name: string;
  kind: Kind;
  mc_version: string;
  path: string;
  ram_mb: number;
  java_major: number;
  auto_backup_minutes: number;
  auto_restart: boolean;
  auto_start: boolean;
  daily_restart: string;
}

export interface AppConfig {
  first_run_completed: boolean;
  tutorial_done: boolean;
  total_servers_created: number;
  servers: Server[];
}

export type Phase = "starting" | "running" | "stopping";
export type Props = Record<string, string>;

export interface Status {
  id: string | null;
  phase: Phase | null;
  players: string[];
  lines: string[];
}

export interface JavaRuntime { major: number; path: string; is_jdk: boolean }
export interface PortResult { status: "open" | "closed" | "unknown"; detail: string }
export interface McVersion { id: string; stable: boolean }
export interface Stats { ram_used_mb: number | null; tps: number | null; mspt: number | null; ping_ms: number | null; internet_ms: number | null }
export interface SystemInfo {
  total_ram_mb: number;
  used_ram_mb: number;
  max_server_ram_mb: number;
  folder_bytes: number;
  disk_free_bytes: number;
  disk_total_bytes: number;
}
export interface Detected { launch_ok: boolean; kind: Kind | null; version: string | null; eula: boolean; name: string }
export interface Entry { name: string; is_dir: boolean; size: number; modified: number }
export interface Backup { name: string; size: number }
export interface PlayerEntry { name: string; uuid?: string }
export type ListName = "ops" | "whitelist" | "banned";

export const api = {
  config: () => invoke<AppConfig>("get_config"),
  finishFirstRun: () => invoke<void>("finish_first_run"),
  finishTutorial: () => invoke<void>("finish_tutorial"),
  setAutoBackup: (id: string, minutes: number) => invoke<void>("set_auto_backup", { id, minutes }),
  removeServer: (id: string) => invoke<void>("remove_server", { id }),
  setSchedule: (id: string, autoRestart: boolean, autoStart: boolean, dailyRestart: string) =>
    invoke<void>("set_schedule", { id, autoRestart, autoStart, dailyRestart }),
  upgradeServer: (id: string, mcVersion: string) => invoke<Server>("upgrade_server", { id, mcVersion }),
  detectImport: (folder: string) => invoke<Detected>("detect_import", { folder }),
  importServer: (spec: { name: string; kind: Kind; mcVersion: string; folder: string; ramMb: number; eulaAccepted: boolean }) =>
    invoke<Server>("import_server", { spec }),

  detectJava: () => invoke<JavaRuntime[]>("detect_java"),
  installJava: (major: number) => invoke<JavaRuntime>("install_java", { major }),

  checkPort: (port: number) => invoke<PortResult>("check_port", { port }),
  versions: (kind: Kind) => invoke<McVersion[]>("list_versions", { kind }),
  inspectFolder: (folder: string, name: string) => invoke<string>("inspect_folder", { folder, name }),
  createServer: (spec: {
    name: string;
    kind: Kind;
    mcVersion: string;
    folder: string;
    ramMb: number;
    properties: Props;
    iconSource: string | null;
    eulaAccepted: boolean;
  }) => invoke<{ server: Server; total: number }>("create_server", { spec }),

  start: (id: string) => invoke<void>("start_server", { id }),
  stop: (id: string) => invoke<void>("stop_server", { id }),
  kill: (id: string) => invoke<void>("kill_server", { id }),
  command: (id: string, command: string) => invoke<void>("send_command", { id, command }),
  status: () => invoke<Status>("server_status"),
  stats: (id: string) => invoke<Stats>("server_stats", { id }),

  readProps: (id: string) => invoke<Props>("read_properties", { id }),
  writeProps: (id: string, changes: Props, ramMb: number, name: string) =>
    invoke<void>("write_properties", { id, changes, ramMb, name }),
  previewIcon: (source: string) => invoke<string>("preview_icon", { source }),
  saveIcon: (id: string, source: string) => invoke<string>("save_icon", { id, source }),
  readIcon: (id: string) => invoke<string | null>("read_icon", { id }),

  listDir: (id: string, rel: string) => invoke<Entry[]>("list_dir", { id, rel }),
  readText: (id: string, rel: string) => invoke<string>("read_text", { id, rel }),
  writeText: (id: string, rel: string, content: string) => invoke<void>("write_text", { id, rel, content }),
  makeDir: (id: string, rel: string, name: string) => invoke<void>("make_dir", { id, rel, name }),
  rename: (id: string, rel: string, name: string) => invoke<void>("rename_entry", { id, rel, name }),
  remove: (id: string, rel: string) => invoke<void>("delete_entry", { id, rel }),
  upload: (id: string, rel: string, sources: string[], overwrite: boolean) =>
    invoke<string[]>("upload_files", { id, rel, sources, overwrite }),
  extract: (id: string, rel: string) => invoke<void>("extract_zip", { id, rel }),
  downloadMod: (id: string, folder: string, filename: string, url: string, sha1: string) =>
    invoke<void>("download_mod", { id, folder, filename, url, sha1 }),

  playerList: (id: string, list: ListName) => invoke<PlayerEntry[]>("read_player_list", { id, list }),
  editPlayerList: (id: string, list: ListName, name: string, add: boolean) =>
    invoke<void>("edit_player_list", { id, list, name, add }),

  backups: (id: string) => invoke<Backup[]>("list_backups", { id }),
  createBackup: (id: string) => invoke<string>("create_backup", { id }),
  restoreBackup: (id: string, name: string) => invoke<void>("restore_backup", { id, name }),
  deleteBackup: (id: string, name: string) => invoke<void>("delete_backup", { id, name }),
  importMcworld: (id: string, path: string) => invoke<void>("import_mcworld", { id, path }),

  systemInfo: (id: string | null) => invoke<SystemInfo>("system_info", { id }),
  publicIp: () => invoke<string>("public_ip"),
  keepAwake: (on: boolean) => invoke<void>("set_keep_awake", { on }),
};
