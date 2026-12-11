// Points the download buttons at the newest release. Without JavaScript they link to the releases page.
(async () => {
  const label = document.getElementById("download-label");
  const meta = document.getElementById("download-meta");
  const buttons = [document.getElementById("download"), document.getElementById("download-bottom")];
  try {
    const res = await fetch("https://api.github.com/repos/aeveloy/kyrion/releases/latest", { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) return;
    const release = await res.json();
    const exe = release.assets.find((a) => /setup\.exe$/i.test(a.name));
    const msi = release.assets.find((a) => /\.msi$/i.test(a.name));
    if (!exe) return;
    const mb = (a) => `${(a.size / 1048576).toFixed(1)} MB`;
    for (const b of buttons) b.href = exe.browser_download_url;
    label.textContent = `Download ${release.tag_name} for Windows`;
    const date = new Date(release.published_at).toLocaleDateString("en", { year: "numeric", month: "long", day: "numeric" });
    meta.innerHTML = `Windows 10 or 11, 64-bit. ${mb(exe)}, released ${date}.` + (msi ? ` Prefer an MSI? <a href="${msi.browser_download_url}">Download the .msi</a> (${mb(msi)}).` : "");
  } catch {
    // Keep the releases page link.
  }
})();
