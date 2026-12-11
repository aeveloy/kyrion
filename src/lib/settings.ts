/** Every server.properties option the UI exposes, adapted to the server's Minecraft version. */
import type { Props } from "./api.ts";
import { versionAtLeast } from "./text.ts";

export interface Field {
  key: string;
  label: string;
  hint: string;
  type: "toggle" | "select" | "number" | "text";
  def: string;
  options?: [value: string, label: string][];
  min?: number;
  max?: number;
  /** Toggle shown as ON when the stored value is "false". */
  invert?: boolean;
  since?: string;
}

export interface Group {
  title: string;
  fields: Field[];
}

const toggle = (key: string, label: string, def: string, hint: string, extra: Partial<Field> = {}): Field =>
  ({ key, label, def, hint, type: "toggle", ...extra });
const number = (key: string, label: string, def: string, min: number, max: number, hint: string, extra: Partial<Field> = {}): Field =>
  ({ key, label, def, min, max, hint, type: "number", ...extra });
const text = (key: string, label: string, hint: string): Field => ({ key, label, hint, def: "", type: "text" });

export function settingsFor(mc: string): Group[] {
  // Before 1.14 these were stored as numbers.
  const named = versionAtLeast(mc, "1.14");
  const choice = (names: string[]): [string, string][] =>
    names.map((n, i) => [named ? n : String(i), n[0].toUpperCase() + n.slice(1)]);
  const levels: [string, string][] = versionAtLeast(mc, "1.19")
    ? [["minecraft:normal", "Normal"], ["minecraft:flat", "Superflat"], ["minecraft:large_biomes", "Large Biomes"], ["minecraft:amplified", "Amplified"]]
    : versionAtLeast(mc, "1.16")
      ? [["default", "Normal"], ["flat", "Superflat"], ["largeBiomes", "Large Biomes"], ["amplified", "Amplified"]]
      : [["DEFAULT", "Normal"], ["FLAT", "Superflat"], ["LARGEBIOMES", "Large Biomes"], ["AMPLIFIED", "Amplified"]];

  const groups: Group[] = [
    {
      title: "Gameplay",
      fields: [
        toggle("online-mode", "Cracked / Offline Mode", "true", "Lets players without a paid account join. Anyone can then use any name, so use a whitelist or login plugin.", { invert: true }),
        { key: "gamemode", label: "Default Gamemode", hint: "The mode new players start in.", type: "select", def: named ? "survival" : "0", options: choice(["survival", "creative", "adventure", "spectator"]) },
        { key: "difficulty", label: "Difficulty", hint: "How much damage mobs and hunger do.", type: "select", def: named ? "easy" : "1", options: choice(["peaceful", "easy", "normal", "hard"]) },
        number("max-players", "Max Players", "20", 1, 1000, "How many people can play at once."),
        toggle("force-gamemode", "Force Gamemode", "false", "Reset players to the default gamemode on join."),
        toggle("pvp", "PvP", "true", "Can players hurt each other?"),
        toggle("allow-flight", "Allow Flight", "false", "Don't kick players for flying. Many mods need this."),
        toggle("enable-command-block", "Command Blocks", "false", "Allow command blocks to run."),
        toggle("white-list", "Whitelist", "false", "Only listed players can join."),
        toggle("enforce-whitelist", "Enforce Whitelist", "false", "Kick unlisted players when the list reloads."),
        toggle("hardcore", "Hardcore", "false", "Players who die can only spectate."),
        number("spawn-protection", "Spawn Protection", "16", 0, 512, "Radius around spawn only operators can edit."),
        number("player-idle-timeout", "Idle Timeout (min)", "0", 0, 1440, "Kick idle players. 0 = never."),
        toggle("spawn-monsters", "Spawn Monsters", "true", "Hostile mobs at night and in caves."),
      ],
    },
    {
      title: "World",
      fields: [
        number("view-distance", "View Distance", "10", 3, 32, "How many chunks players receive. Lowering it helps most with lag."),
        number("simulation-distance", "Simulation Distance", "10", 3, 32, "How far from players mobs and farms stay active.", { since: "1.18" }),
        toggle("allow-nether", "Allow Nether", "true", "Enable nether portals."),
        text("level-seed", "World Seed", "Leave empty for a random world."),
        { key: "level-type", label: "Level Type", hint: "Terrain style for new worlds.", type: "select", def: levels[0][0], options: levels },
        text("level-name", "World Folder", "Name of the world directory."),
        toggle("generate-structures", "Structures", "true", "Generate villages and strongholds."),
        number("max-world-size", "Max World Radius", "29999984", 100, 29999984, "World border limit in blocks."),
      ],
    },
    {
      title: "Network",
      fields: [
        number("server-port", "Server Port", "25565", 1024, 65535, "Must match the port forwarded on your router."),
        text("resource-pack", "Resource Pack URL", "Direct download link offered to players."),
        text("resource-pack-sha1", "Resource Pack SHA-1", "Optional checksum of the pack."),
        toggle("require-resource-pack", "Require Resource Pack", "false", "Disconnect players who decline.", { since: "1.17" }),
        toggle("enable-status", "Show In Server List", "true", "Respond to server list pings."),
        toggle("hide-online-players", "Hide Player List", "false", "Hide who is online from the server list.", { since: "1.18" }),
      ],
    },
    {
      title: "Advanced",
      fields: [
        toggle("enforce-secure-profile", "Require Signed Chat", "true", "Reject players without a Mojang chat key.", { since: "1.19" }),
        number("op-permission-level", "Operator Level", "4", 1, 4, "What operators may do."),
        number("network-compression-threshold", "Compression Threshold", "256", -1, 65535, "Packet size to compress. -1 turns it off."),
        number("entity-broadcast-range-percentage", "Entity Range %", "100", 10, 1000, "How far away entities are visible.", { since: "1.16" }),
        number("max-tick-time", "Watchdog (ms)", "60000", -1, 600000, "Stop the server if one tick takes longer than this. -1 turns it off."),
      ],
    },
  ];
  return groups.map((g) => ({ ...g, fields: g.fields.filter((f) => !f.since || versionAtLeast(mc, f.since)) }));
}

export const DEFAULT_MOTD = "§aA Kyrion server\n§7Come build with us!";

export function defaultsFor(mc: string): Props {
  const props: Props = { motd: DEFAULT_MOTD };
  for (const f of settingsFor(mc).flatMap((g) => g.fields)) props[f.key] = f.def;
  props["level-name"] = "world";
  return props;
}
