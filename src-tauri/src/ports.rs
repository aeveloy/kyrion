use crate::net;
use serde::Serialize;
use std::{net::Ipv4Addr, time::Duration};
use tokio::net::TcpListener;

#[derive(Serialize)]
pub struct PortResult {
    /// "open" | "closed" | "unknown" (the checking service itself failed)
    pub status: &'static str,
    pub detail: String,
}

fn result(status: &'static str, detail: impl Into<String>) -> PortResult {
    PortResult { status, detail: detail.into() }
}

#[tauri::command]
pub async fn check_port(port: u16) -> PortResult {
    if port == 0 {
        return result("closed", "Port must be between 1 and 65535.");
    }
    // If something already listens there (e.g. a running server), just probe it from outside.
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).await;
    let busy = listener.is_err();
    let accept = listener.ok().map(|l| tokio::spawn(async move { while l.accept().await.is_ok() {} }));

    // Bound to IPv4 so the service tests the IPv4 address friends will connect to.
    let client = reqwest::Client::builder()
        .local_address(std::net::IpAddr::V4(Ipv4Addr::UNSPECIFIED))
        .user_agent(concat!("Kyrion/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(20))
        .build();
    let reply = match client {
        Ok(c) => c.get(format!("https://ifconfig.co/port/{port}")).header("Accept", "application/json").send().await,
        Err(e) => Err(e),
    };
    let out = match reply.and_then(|r| r.error_for_status()) {
        Ok(r) => match r.json::<serde_json::Value>().await {
            Ok(v) => match v["reachable"].as_bool() {
                Some(true) => result("open", "Port is reachable from the internet."),
                Some(false) => result("closed", "The internet could not reach this port."),
                None => result("unknown", "The port-check service sent an unexpected reply."),
            },
            Err(e) => result("unknown", format!("The port-check service sent an unreadable reply: {e}")),
        },
        Err(e) => {
            // Without internet at all nothing is verifiable, which is also "unknown".
            let online = net::text("https://api.ipify.org").await.is_ok();
            result("unknown", if online { format!("The port-check service is unavailable: {e}") } else { "No internet connection.".into() })
        }
    };
    if let Some(task) = accept {
        task.abort();
        let _ = task.await;
    }
    if busy && out.status == "closed" {
        return result("closed", "The internet could not reach this port. Another program is already using it on this PC.");
    }
    out
}
