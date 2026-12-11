// Points the download buttons at the newest release. Without JavaScript they link to the releases page.
(async () => {
  try {
    const res = await fetch("https://api.github.com/repos/aeveloy/kyrion/releases/latest", { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) return;
    const release = await res.json();
    const exe = release.assets.find((a) => /setup\.exe$/i.test(a.name));
    const msi = release.assets.find((a) => /\.msi$/i.test(a.name));
    if (!exe) return;
    const mb = (a) => `${(a.size / 1048576).toFixed(1)} MB`;
    const label = `Download Kyrion ${release.tag_name}`;
    document.getElementById("download").href = exe.browser_download_url;
    document.getElementById("download-label").textContent = label;
    document.getElementById("download-bottom").href = exe.browser_download_url;
    document.getElementById("download-bottom").textContent = label;
    const date = new Date(release.published_at).toLocaleDateString("en", { year: "numeric", month: "long", day: "numeric" });
    document.getElementById("latest-line").textContent = `Kyrion ${release.tag_name} for Windows, ${mb(exe)}. Released ${date}.`;
    if (msi) {
      const link = document.createElement("a");
      link.href = msi.browser_download_url;
      link.textContent = "Get the .msi instead";
      document.getElementById("download-meta").append(` The installer is ${mb(exe)}. `, link, ` (${mb(msi)}).`);
    }
  } catch {
    // Keep the releases page link.
  }
})();
