const express = require("express");
const { Pool } = require("pg");

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const MAIN_DB_URL = process.env.DATABASE_URL;
const PORT = process.env.PORT || 3000;

const pool = new Pool({
  connectionString: MAIN_DB_URL,
  ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: false } : false,
});

function cleanDbName(text) {
  return "or_" + text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

app.get("/", async (req, res) => {
  const ghUser = (req.query.github || "").trim();
  let repos = [];
  let databases = [];
  let msg = req.query.msg || "";

  try {
    const dbRes = await pool.query(
      "SELECT datname FROM pg_database WHERE datistemplate = false AND datname LIKE 'or_%' ORDER BY datname;"
    );
    databases = dbRes.rows.map((r) => r.datname);
  } catch (e) {
    msg = "Baza xətası: " + e.message;
  }

  if (ghUser) {
    try {
      const ghRes = await fetch(`https://api.github.com/users/${encodeURIComponent(ghUser)}/repos?per_page=100`);
      const data = await ghRes.json();
      if (Array.isArray(data)) {
        repos = data.map((r) => r.name);
      } else {
        msg = "GitHub istifadəçisi tapılmadı.";
      }
    } catch (e) {
      msg = "GitHub bağlantı xətası: " + e.message;
    }
  }

  const repoListHtml = repos
    .map(
      (repo) => `
      <form action="/connect-repo" method="POST" class="repo-row">
        <span>📁 <b>${repo}</b></span>
        <input type="hidden" name="repoName" value="${repo}" />
        <input type="hidden" name="ghUser" value="${ghUser}" />
        <button type="submit">Yaddaş (Baza) Qoş</button>
      </form>`
    )
    .join("");

  const dbListHtml = databases
    .map((db) => {
      let link = "DATABASE_URL təyin edilməyib";
      try {
        if (MAIN_DB_URL) {
          const u = new URL(MAIN_DB_URL);
          u.pathname = "/" + db;
          link = u.toString();
        }
      } catch (_) {}
      return `
        <div class="card">
          <div><b>🗄️ ${db}</b></div>
          <div class="url"><code>${link}</code></div>
        </div>`;
    })
    .join("");

  res.send(`<!DOCTYPE html>
  <html lang="az">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>OR-DATA | Orbita Yaddaş Mərkəzi</title>
    <style>
      body { font-family: Arial, sans-serif; background: #110822; color: #f3e8ff; margin: 0; padding: 25px; }
      .box { max-width: 780px; margin: auto; background: #1c0f36; padding: 24px; border-radius: 14px; border: 1px solid #5b21b6; }
      h1 { margin: 0 0 8px; color: #38bdf8; }
      .gh-btn { background: #24292f; color: #fff; padding: 10px 16px; border-radius: 8px; font-weight: bold; border: 1px solid #444c56; cursor: pointer; }
      .row { display: flex; gap: 10px; margin: 15px 0; }
      input[type=text] { flex: 1; padding: 11px; border-radius: 8px; border: 1px solid #7c3aed; background: #0d061a; color: #fff; }
      button { padding: 10px 16px; border-radius: 8px; border: none; background: #7c3aed; color: #fff; font-weight: bold; cursor: pointer; }
      button:hover { background: #6d28d9; }
      .repo-row { display: flex; justify-content: space-between; align-items: center; background: #140a29; padding: 10px 14px; border-radius: 8px; margin-bottom: 8px; border: 1px solid #3b0764; }
      .card { background: #140a29; padding: 12px; border-radius: 8px; margin-bottom: 10px; border: 1px solid #3b0764; }
      .url { margin-top: 6px; font-size: 13px; color: #34d399; word-break: break-all; }
      .msg { background: #2e1065; padding: 10px; border-radius: 8px; margin-bottom: 12px; color: #e9d5ff; }
    </style>
  </head>
  <body>
    <div class="box">
      <h1>🌀 OR-DATA</h1>
      <p>Orbita Rəhbərliyi — Daimi və Limitsiz Verilənlər Bazası</p>
      ${msg ? `<div class="msg">${msg}</div>` : ""}
      <form action="/" method="GET" class="row">
        <input type="text" name="github" value="${ghUser}" placeholder="GitHub istifadəçi adı (məs: orbita410-coder)" required />
        <button type="submit" class="gh-btn">🐙 GitHub Tətbiqlərini Aç</button>
      </form>
      ${ghUser ? `<h3>GitHub Tətbiqlərin (${ghUser}):</h3>${repoListHtml || "<p>Açıq repozitoriya tapılmadı.</p>"}` : ""}
      <hr style="border-color:#3b0764; margin: 22px 0;" />
      <h3>Qoşulmuş Tətbiqlərin Daimi Yaddaş Linkləri:</h3>
      ${dbListHtml || "<p>Hələ qoşulmuş tətbiq yoxdur.</p>"}
    </div>
  </body>
  </html>`);
});

app.post("/connect-repo", async (req, res) => {
  const repoName = (req.body.repoName || "").trim();
  const ghUser = (req.body.ghUser || "").trim();
  const dbName = cleanDbName(repoName);

  try {
    await pool.query(`CREATE DATABASE "${dbName}";`);
    res.redirect(`/?github=${encodeURIComponent(ghUser)}&msg=${encodeURIComponent(repoName + " üçün daimi yaddaş yaradıldı!")}`);
  } catch (e) {
    res.redirect(`/?github=${encodeURIComponent(ghUser)}&msg=${encodeURIComponent("Qeyd: " + e.message)}`);
  }
});

app.listen(PORT, () => console.log("OR-DATA aktivdir: " + PORT));
