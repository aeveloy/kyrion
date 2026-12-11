# Kyrion

Kyrion is a free, open source Windows app for hosting Minecraft Java servers on your own PC. It sets up Java, downloads the server you pick and gives you one window to run, watch and manage it.

**[Download the latest installer](https://github.com/aeveloy/kyrion/releases/latest)** or visit the [website](https://aeveloy.github.io/kyrion/).

Windows 10 or 11, 64-bit. The installer is not code-signed, so SmartScreen may warn you the first time: choose More info, then Run anyway.

## What it does

- Creates servers with Fabric, Forge, NeoForge, Paper, Purpur, Spigot, CraftBukkit or Sponge, for any Minecraft version the project supports.
- Finds Java on your PC and downloads the right Eclipse Temurin build when a version needs one.
- Checks from the internet whether your port is reachable before you create a server, and links a port forwarding guide if it isn't.
- Edits server.properties with toggles, dropdowns and sliders, including a MOTD editor with a live preview, a 64x64 server icon picker and a RAM selector that stays below your PC's memory.
- Shows a colored console with search, log levels and command history, plus live RAM, disk, TPS and ping.
- Includes a file manager with an editor, uploads, zip extraction and drag and drop.
- Installs mods and plugins from Modrinth for your loader and version, or from a pasted Modrinth link.
- Manages players (ops, whitelist, bans, kick, whisper) with player heads.
- Backs up and restores worlds, manually or on a timer.
- Imports a Bedrock .mcworld by converting it to a Java world with [Chunker](https://github.com/HiveGamesOSS/Chunker).
- Switches a server to another Minecraft version after making a backup.
- Copies an invite message for friends, restarts after a crash, restarts daily and can start a server when Kyrion opens.
- Keeps the PC awake while the server runs, if you ask it to.
- Adds an existing server folder, so you don't have to start over.

Only one server runs at a time. The server stops when your PC sleeps or shuts down, and Kyrion asks before closing while one is running.

## Using it

1. Install Kyrion and open it. On the first launch it checks for Java 8, 17, 21 and 25 and downloads what's missing.
2. Forward port 25565 (or your own port) on your router. Kyrion cannot change router settings, but it tests the result.
3. Press Create New Server, pick a folder, a type and a version, and set the name, MOTD and memory.
4. Accept the Minecraft EULA and press Create Server. Start it from the dashboard and use the Invite button to send friends the address.

Friends join with normal Minecraft Java Edition. For a modded server they need the same loader and mods.

## Build from source

You need Node.js 22.6 or newer, a stable Rust toolchain (MSVC), Visual Studio 2022 Build Tools with the C++ workload, and WebView2 (included in Windows 11).

Keep the project outside OneDrive or Dropbox. Syncing `node_modules` and `target` breaks builds.

```powershell
npm install
npm run tauri dev
```

```powershell
npm run tauri build
```

The installers appear in `src-tauri\target\release\bundle\` (`nsis\` for the .exe, `msi\` for the .msi).

## Tests

```powershell
npm test
```

```powershell
cargo test --manifest-path src-tauri\Cargo.toml
```

## Project layout

| Path | What it holds |
| --- | --- |
| `src-tauri/src/java.rs` | Java detection and Temurin downloads |
| `src-tauri/src/ports.rs` | Port reachability check |
| `src-tauri/src/versions.rs`, `install.rs` | Version lists, installs, upgrades, imports |
| `src-tauri/src/process.rs` | Running the server, console, TPS, players, stopping |
| `src-tauri/src/properties.rs` | server.properties and the server icon |
| `src-tauri/src/files.rs`, `players.rs`, `backups.rs`, `mcworld.rs` | File manager, player lists, backups, .mcworld import |
| `src/components/` | Screens. `Kubo.tsx` is the mascot |
| `src/lib/` | API bindings, settings schema, Modrinth, themes, sound |
| `site/` | The website, published with GitHub Pages |

App data lives in `%APPDATA%\app.kyrion.desktop\`: `config.json`, downloaded Java runtimes, the Chunker converter and BuildTools work folders.

## Network use

Kyrion has no accounts and no telemetry. It contacts these services only when a feature needs them:

- Adoptium (Java downloads), Mojang (version data and player names), PaperMC, Purpur, FabricMC, Forge, NeoForge, SpongePowered and SpigotMC (server files and version lists)
- Modrinth (mod and plugin search and downloads)
- ifconfig.co (port check) and ipify (your public IP)
- Minotar (player heads)
- GitHub (the Chunker converter, downloaded once when you import a .mcworld, and checked against a fixed SHA-256 hash)

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License and credits

Kyrion is released under the [MIT license](LICENSE).

The loader and server logos in `src/assets/logos` belong to their projects (Fabric, Forge, NeoForge, Paper, Purpur, Spigot, CraftBukkit, Sponge, Modrinth and Adoptium) and only identify the software. Minecraft is a trademark of Mojang and Microsoft, and Kyrion is not affiliated with either. Fonts are Plus Jakarta Sans, Inter, JetBrains Mono and Monocraft, all under the SIL Open Font License.
