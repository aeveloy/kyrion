/** Official project logos (each project's GitHub avatar; Bukkit's glyph comes from Modrinth). */
import adoptium from "../assets/logos/adoptium.png";
import bukkit from "../assets/logos/bukkit.svg";
import fabric from "../assets/logos/fabric.png";
import forge from "../assets/logos/forge.jpg";
import modrinth from "../assets/logos/modrinth.jpg";
import neoforge from "../assets/logos/neoforge.png";
import paper from "../assets/logos/paper.png";
import purpur from "../assets/logos/purpur.png";
import spigot from "../assets/logos/spigot.png";
import sponge from "../assets/logos/sponge.png";
import youtube from "../assets/logos/youtube.png";
import type { Kind } from "./api.ts";

export const LOGOS: Record<Kind, string> = { fabric, forge, neoforge, paper, purpur, bukkit, sponge, spigot };
export { adoptium, modrinth, youtube };
