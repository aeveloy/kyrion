use crate::net;
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct McVersion {
    pub id: String,
    pub stable: bool,
}

pub const MOJANG: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
pub const NEOFORGE: &str = "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge";
pub const FORGE_META: &str = "https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml";

pub fn is_release(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_digit() || c == '.')
}

/// Numeric sort key for dotted versions ("26.1.2" > "1.21.11").
pub fn key(id: &str) -> Vec<u32> {
    id.split(|c: char| !c.is_ascii_digit()).filter_map(|p| p.parse().ok()).collect()
}

/// NeoForge "21.4.5" -> MC "1.21.4"; "21.0.1" -> "1.21"; "26.3.0.5" -> "26.3"; "26.1.2.7" -> "26.1.2".
pub fn neoforge_mc(version: &str) -> Option<String> {
    let base = version.split('-').next()?;
    let p: Vec<u32> = base.split('.').map(|x| x.parse().ok()).collect::<Option<_>>()?;
    match p.as_slice() {
        [major, minor, _] if *major >= 20 && *major < 26 => {
            Some(if *minor == 0 { format!("1.{major}") } else { format!("1.{major}.{minor}") })
        }
        [year, drop, patch, _] if *year >= 26 => {
            Some(if *patch == 0 { format!("{year}.{drop}") } else { format!("{year}.{drop}.{patch}") })
        }
        _ => None,
    }
}

pub async fn forge_builds() -> Result<Vec<String>, String> {
    let xml = net::text(FORGE_META).await?;
    Ok(xml.split("<version>").skip(1).filter_map(|s| s.split("</version>").next()).map(str::to_owned).collect())
}

fn strings(v: &Value) -> impl Iterator<Item = &str> {
    v.as_array().into_iter().flatten().filter_map(Value::as_str)
}

fn finish(ids: impl IntoIterator<Item = String>) -> Vec<McVersion> {
    let mut ids: Vec<String> = ids.into_iter().collect();
    ids.sort_by(|a, b| key(b).cmp(&key(a)).then_with(|| is_release(b).cmp(&is_release(a))).then_with(|| b.cmp(a)));
    ids.dedup();
    ids.into_iter().map(|id| McVersion { stable: is_release(&id), id }).collect()
}

#[tauri::command]
pub async fn list_versions(kind: String) -> Result<Vec<McVersion>, String> {
    let list = match kind.as_str() {
        "paper" => {
            let v = net::json("https://fill.papermc.io/v3/projects/paper").await?;
            let groups = v["versions"].as_object().ok_or("Unexpected Paper response")?;
            finish(groups.values().flat_map(|g| strings(g).map(str::to_owned)))
        }
        "purpur" => {
            let v = net::json("https://api.purpurmc.org/v2/purpur").await?;
            finish(strings(&v["versions"]).map(str::to_owned))
        }
        "fabric" => {
            let v = net::json("https://meta.fabricmc.net/v2/versions/game").await?;
            let all = v.as_array().ok_or("Unexpected Fabric response")?;
            // Fabric already lists newest first, including snapshots with their own naming.
            all.iter()
                .filter_map(|e| Some(McVersion { id: e["version"].as_str()?.into(), stable: e["stable"].as_bool().unwrap_or(false) }))
                .collect()
        }
        "forge" => {
            // 1.8+ only: older installers have no --installServer support.
            finish(
                forge_builds()
                    .await?
                    .iter()
                    .filter_map(|b| b.split_once('-').map(|(mc, _)| mc.to_owned()))
                    .filter(|mc| is_release(mc) && key(mc) >= vec![1, 8]),
            )
        }
        "neoforge" => {
            let v = net::json(NEOFORGE).await?;
            finish(strings(&v["versions"]).filter_map(neoforge_mc))
        }
        "spigot" | "bukkit" => {
            let html = net::text("https://hub.spigotmc.org/versions/").await?;
            finish(
                html.split("href=\"")
                    .filter_map(|s| s.split('"').next()?.strip_suffix(".json"))
                    .filter(|id| is_release(id) && id.contains('.') && key(id) >= vec![1, 8])
                    .map(str::to_owned),
            )
        }
        "sponge" => {
            let v = net::json("https://dl-api.spongepowered.org/v2/groups/org.spongepowered/artifacts/spongevanilla").await?;
            finish(strings(&v["tags"]["minecraft"]).map(str::to_owned))
        }
        other => return Err(format!("Unknown server type: {other}")),
    };
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn neoforge_mapping() {
        assert_eq!(neoforge_mc("21.4.150"), Some("1.21.4".into()));
        assert_eq!(neoforge_mc("21.0.1-beta"), Some("1.21".into()));
        assert_eq!(neoforge_mc("26.4.0.16-beta"), Some("26.4".into()));
        assert_eq!(neoforge_mc("26.1.2.7"), Some("26.1.2".into()));
        assert_eq!(neoforge_mc("0.25w14craftmine.3-beta"), None);
    }

    #[test]
    fn ordering() {
        let v = finish(["1.9", "1.21.11", "26.1", "1.21.11-rc1", "1.10"].map(String::from));
        let ids: Vec<_> = v.iter().map(|x| x.id.as_str()).collect();
        assert_eq!(ids, ["26.1", "1.21.11-rc1", "1.21.11", "1.10", "1.9"]);
        assert!(!v[1].stable && v[0].stable);
    }
}
