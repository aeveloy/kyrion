import { api, type Kind, type Server } from "./api.ts";

const BASE = "https://api.modrinth.com/v2";

const LOADERS: Record<Kind, string[]> = {
  fabric: ["fabric"],
  forge: ["forge"],
  neoforge: ["neoforge"],
  paper: ["paper", "spigot", "bukkit"],
  purpur: ["purpur", "paper", "spigot", "bukkit"],
  spigot: ["spigot", "bukkit"],
  bukkit: ["bukkit"],
  sponge: ["sponge"],
};

export const loadersFor = (kind: Kind) => LOADERS[kind];
export const folderFor = (kind: Kind) => (["fabric", "forge", "neoforge", "sponge"].includes(kind) ? "mods" : "plugins");

export interface Hit {
  project_id: string;
  slug: string;
  title: string;
  description: string;
  icon_url: string | null;
  downloads: number;
}

interface Version {
  id: string;
  project_id: string;
  version_type: "release" | "beta" | "alpha";
  loaders: string[];
  game_versions: string[];
  files: { url: string; filename: string; primary: boolean; hashes: { sha1: string } }[];
  dependencies: { project_id: string | null; version_id: string | null; dependency_type: string }[];
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(BASE + path);
  if (res.status === 404) throw new Error("Not found on Modrinth");
  if (!res.ok) throw new Error(`Modrinth error ${res.status}`);
  return res.json();
}

export async function search(server: Server, query: string, index: string, offset = 0): Promise<Hit[]> {
  const facets = [
    loadersFor(server.kind).map((l) => `categories:${l}`),
    [`versions:${server.mc_version}`],
    ["server_side!=unsupported"],
  ];
  const params = new URLSearchParams({ query, index, limit: "24", offset: String(offset), facets: JSON.stringify(facets) });
  return (await get<{ hits: Hit[] }>(`/search?${params}`)).hits;
}

async function newest(server: Server, project: string): Promise<Version> {
  const params = new URLSearchParams({
    loaders: JSON.stringify(loadersFor(server.kind)),
    game_versions: JSON.stringify([server.mc_version]),
  });
  const list = await get<Version[]>(`/project/${encodeURIComponent(project)}/version?${params}`);
  const best = list.find((v) => v.version_type === "release") ?? list[0];
  if (!best) throw new Error(`No build of "${project}" for ${server.kind} ${server.mc_version}`);
  return best;
}

export function parseLink(link: string): { project: string; version?: string } {
  const match = /modrinth\.com\/(?:mod|plugin|datapack|project)\/([\w!@$()`.+,"\-']+)(?:\/version\/([^/?#]+))?/i.exec(link.trim());
  if (!match) throw new Error("That is not a Modrinth project or version link");
  return { project: match[1], version: match[2] };
}

/** Remembers which file each project installed, so an update replaces it instead of duplicating the mod. */
function ledger(serverId: string) {
  const key = `mods:${serverId}`;
  const map: Record<string, string> = JSON.parse(localStorage.getItem(key) ?? "{}");
  return { map, save: () => localStorage.setItem(key, JSON.stringify(map)) };
}

/** Installs a project (or exact version) plus required dependencies. Returns the file names added. */
export async function install(server: Server, project: string, exact?: string): Promise<string[]> {
  const folder = folderFor(server.kind);
  const book = ledger(server.id);
  const seen = new Set<string>();
  const added: string[] = [];

  async function add(version: Version, dependency: boolean) {
    if (seen.has(version.project_id)) return;
    seen.add(version.project_id);
    const file = version.files.find((f) => f.primary) ?? version.files[0];
    if (!file) throw new Error("That version has no file");

    for (const dep of version.dependencies.filter((d) => d.dependency_type === "required")) {
      if (dep.version_id) await add(await get<Version>(`/version/${dep.version_id}`), true);
      else if (dep.project_id) await add(await newest(server, dep.project_id), true);
    }

    const present = await api.listDir(server.id, folder).catch(() => []);
    const previous = book.map[version.project_id];
    const has = (name?: string) => present.some((e) => e.name === name);
    // Keep a dependency the user already has, whatever its version.
    if (has(file.filename) || (dependency && has(previous))) {
      book.map[version.project_id] = has(file.filename) ? file.filename : previous;
      return;
    }
    await api.downloadMod(server.id, folder, file.filename, file.url, file.hashes.sha1);
    if (previous && previous !== file.filename && has(previous)) await api.remove(server.id, `${folder}/${previous}`);
    book.map[version.project_id] = file.filename;
    added.push(file.filename);
  }

  let version: Version;
  if (exact) {
    version = await get<Version>(`/project/${encodeURIComponent(project)}/version/${encodeURIComponent(exact)}`);
    const fits = version.loaders.some((l) => loadersFor(server.kind).includes(l)) && version.game_versions.includes(server.mc_version);
    if (!fits) throw new Error(`That version is for ${version.loaders.join("/")} ${version.game_versions.join(", ")}, not ${server.kind} ${server.mc_version}`);
  } else {
    version = await newest(server, project);
  }
  await add(version, false);
  book.save();
  return added;
}
