use futures_util::StreamExt;
use serde_json::Value;
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::{path::Path, sync::OnceLock, time::Duration};
use tokio::io::AsyncWriteExt;

pub fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(concat!("Kyrion/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(60))
            .build()
            .expect("http client")
    })
}

pub async fn text(url: &str) -> Result<String, String> {
    let res = client().get(url).timeout(Duration::from_secs(30)).send().await.map_err(|e| e.to_string())?;
    res.error_for_status().map_err(|e| e.to_string())?.text().await.map_err(|e| e.to_string())
}

pub async fn json(url: &str) -> Result<Value, String> {
    serde_json::from_str(&text(url).await?).map_err(|e| format!("Bad response from {url}: {e}"))
}

pub enum Checksum {
    None,
    Sha1(String),
    Sha256(String),
}

/// Streams `url` to `dest` through a .part file; `progress` gets 0.0..=1.0.
pub async fn download(url: &str, dest: &Path, sum: Checksum, mut progress: impl FnMut(f64)) -> Result<(), String> {
    let res = client().get(url).send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?;
    let total = res.content_length().unwrap_or(0);
    let part = dest.with_extension("part");
    let mut file = tokio::fs::File::create(&part).await.map_err(|e| e.to_string())?;
    let (mut h1, mut h256) = (Sha1::new(), Sha256::new());
    let mut done = 0u64;
    let mut last = 0u64;
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        h1.update(&chunk);
        h256.update(&chunk);
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        done += chunk.len() as u64;
        if total > 0 && (done - last > total / 100 || done == total) {
            last = done;
            progress(done as f64 / total as f64);
        }
    }
    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);
    let ok = match &sum {
        Checksum::None => true,
        Checksum::Sha1(want) => hex(&h1.finalize()).eq_ignore_ascii_case(want),
        Checksum::Sha256(want) => hex(&h256.finalize()).eq_ignore_ascii_case(want),
    };
    if !ok {
        let _ = tokio::fs::remove_file(&part).await;
        return Err("Download corrupted (checksum mismatch). Try again.".into());
    }
    tokio::fs::rename(&part, dest).await.map_err(|e| e.to_string())
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
