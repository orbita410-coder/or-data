const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
app.set("trust proxy", 1);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Hücum cəhdlərinə qarşı sorğu limiti
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(limiter);

const MAIN_DB_URL = process.env.DATABASE_URL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const PORT = process.env.PORT || 3000;

const pool = new Pool({
  connectionString: MAIN_DB_URL,
  ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: false } : false,
});

function signToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes(".")) return null;
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(data).digest("base64url");
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const map = {};
  header.split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx > -1) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  });
  return map;
}

function isAuthenticated(req) {
  if (!ADMIN_PASSWORD) return true;
  const cookies = parseCookies(req);
  return Boolean(verifyToken(cookies.or_session));
}

function cleanDbName(text) {
  return "or_" + text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 45);
}

app.post("/login", (req, res) => {
  const pass = (req.body.password || "").trim();
  if (!ADMIN_PASSWORD || pass === ADMIN_PASSWORD) {
    const token = signToken({ role: "admin", exp: Date.now() + 1000 * 60 * 60 * 24 });
    res.setHeader(
      "Set-Cookie",
      `or_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`
    );
    return res.redirect("/");
  }
  return res.redirect("/?msg=" + encodeURIComponent("Şifrə yanlışdır!"));
});

app.post("/logout", (req, res) => {
  res.setHeader("Set-Cookie", "or_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
  res.redirect("/");
});

app.get("/", async (req, res) => {
  if (!isAuthenticated(req)) {
    const msg = req.query.msg || "";
    return res.send(`<!DOCTYPE html>
    <html lang="az">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>OR-DATA | Rəhbərlik Girişi</title>
      <style>
        body { font-family: Arial, sans-serif; background: #110822; color: #f3e8ff; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; }
        .login-box { width: 100%; max-width: 380px; background: #1c0f36; padding: 28px; border-radius: 14px; border: 1px solid #5b21b6; }
        h2 { margin-top: 0; color: #38bdf8; }
        input { width: 100%; box-sizing: border-box; padding: 12px; border-radius: 8px; border: 1px solid #7c3aed; background: #0d061a; color: #fff; margin: 12px 0; }
        button { width: 100%; padding: 12px; border-radius: 8px; border: none; background: #7c3aed; color: #fff; font-weight: bold; cursor: pointer; }
        .msg { background: #450a0a; color: #fecaca; padding: 10px; border-radius: 8px; margin-bottom: 10px; }
      </style>
    </head>
    <body>
      <div class="login-box">
        <h2>🔒 OR-DATA Giriş</h2>
        <p style="color:#cbd5e1;font-size:14px;">Yalnız sayt rəhbərliyi daxil ola bilər.</p>
        ${msg ? `<div class="msg">${msg}</div>` : ""}
        <form action="/login" method="POST">
          <input type="password" name="password" placeholder="Rəhbərlik şifrəsini daxil edin" required />
          <button type="submit">Daxil Ol</button>
        </form>
      </div>
    </body>
    </html>`);
  }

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
      .top { display: flex; justify-content: space-between; align-items: center; }
      h1 { margin: 0 0 8px; color: #38bdf8; }
      .gh-btn { background: #24292f; color: #fff; padding: 10px 16px; border-radius: 8px; font-weight: bold; border: 1px solid #444c56; cursor: pointer; }
      .logout-btn { background: #7f1d1d; color: #fff; padding: 8px 14px; border-radius: 8px; border: none; cursor: pointer; font-weight: bold; }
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
      <div class="top">
        <div>
          <h1>🌀 OR-DATA</h1>
          <p style="margin:0;">Orbita Rəhbərliyi — Qorunan Daimi Yaddaş Mərkəzi</p>
        </div>
        <form action="/logout" method="POST"><button type="submit" class="logout-btn">Çıxış</button></form>
      </div>
      <br />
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
  if (!isAuthenticated(req)) return res.status(401).send("İcazə yoxdur.");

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

app.listen(PORT, () => console.log("OR-DATA təhlükəsiz rejimdə aktivdir: " + PORT));
