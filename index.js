const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const { customAlphabet } = require('nanoid');

const app = express();
const PORT = process.env.PORT || 3000;
const nanoid = customAlphabet('1234567890abcdefghijklmnopqrstuvwxyz', 8);

// SQLite Database Setup
const db = new Database('xdemic_paste.db');
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS pastes (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    password_hash TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
  secret: process.env.SESSION_SECRET || 'xdemic_secure_key_2026',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 } // 7 days
}));

// Track failed password attempts for raw/viewer access (IP + PasteID)
const attemptTracker = new Map();

function getAttemptInfo(ip, pasteId) {
  const key = `${ip}_${pasteId}`;
  const info = attemptTracker.get(key) || { count: 0, lockUntil: 0 };
  
  // If lockout timer expired, reset attempt count
  if (info.lockUntil > 0 && Date.now() > info.lockUntil) {
    info.count = 0;
    info.lockUntil = 0;
    attemptTracker.set(key, info);
  }
  return { key, ...info };
}

function registerFailedAttempt(ip, pasteId) {
  const key = `${ip}_${pasteId}`;
  const info = getAttemptInfo(ip, pasteId);
  info.count += 1;
  
  if (info.count >= 5) {
    info.lockUntil = Date.now() + 5 * 60 * 1000; // 5-minute lockout trigger
  }
  attemptTracker.set(key, info);
  return info;
}

function clearAttempts(ip, pasteId) {
  attemptTracker.delete(`${ip}_${pasteId}`);
}

// Master UI Layout Engine
const layout = (title, content, user = null, msg = null, err = null) => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} | Xdemic Paste</title>
  <style>
    :root {
      --bg: #090a0f;
      --card-bg: #12151e;
      --card-border: #1f2536;
      --accent: #00f0ff;
      --accent-glow: rgba(0, 240, 255, 0.25);
      --accent-purple: #7000ff;
      --text: #e6edf3;
      --muted: #8b949e;
      --danger: #ff4757;
      --danger-glow: rgba(255, 71, 87, 0.2);
      --success: #2ed573;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: var(--bg);
      background-image: 
        radial-gradient(circle at 15% 15%, rgba(112, 0, 255, 0.08) 0%, transparent 40%),
        radial-gradient(circle at 85% 85%, rgba(0, 240, 255, 0.06) 0%, transparent 40%);
      color: var(--text);
      padding: 20px;
      min-height: 100vh;
    }

    .container { max-width: 850px; margin: 0 auto; }

    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 20px;
      margin-bottom: 28px;
      border-bottom: 1px solid var(--card-border);
      flex-wrap: wrap;
      gap: 12px;
    }

    .brand {
      font-size: 1.6rem;
      font-weight: 800;
      color: #fff;
      text-decoration: none;
      letter-spacing: -0.5px;
      background: linear-gradient(135deg, var(--accent), var(--accent-purple));
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .nav { display: flex; align-items: center; gap: 12px; }
    .nav a {
      color: var(--muted);
      text-decoration: none;
      font-size: 0.9rem;
      font-weight: 600;
      transition: color 0.2s;
    }
    .nav a:hover { color: var(--accent); }
    .user-tag {
      background: rgba(0, 240, 255, 0.1);
      border: 1px solid rgba(0, 240, 255, 0.3);
      color: var(--accent);
      padding: 4px 10px;
      border-radius: 20px;
      font-size: 0.8rem;
      font-weight: 600;
    }

    .card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 14px;
      padding: 24px;
      margin-bottom: 24px;
      box-shadow: 0 12px 32px rgba(0,0,0,0.4);
      backdrop-filter: blur(10px);
    }

    h2 { font-size: 1.3rem; font-weight: 700; margin-bottom: 16px; color: #fff; }

    .form-group { margin-bottom: 18px; }
    label {
      display: block;
      font-size: 0.8rem;
      font-weight: 700;
      color: var(--muted);
      margin-bottom: 6px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    input[type="text"], input[type="email"], input[type="password"], textarea {
      width: 100%;
      background: #0b0d14;
      border: 1px solid var(--card-border);
      border-radius: 10px;
      padding: 12px 14px;
      color: var(--text);
      font-size: 0.95rem;
      font-family: inherit;
      transition: border-color 0.2s, box-shadow 0.2s;
    }

    textarea {
      font-family: "JetBrains Mono", Consolas, monospace;
      min-height: 200px;
      resize: vertical;
    }

    input:focus, textarea:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-glow);
    }

    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: var(--accent);
      color: #000;
      font-weight: 700;
      border: none;
      padding: 11px 20px;
      border-radius: 10px;
      cursor: pointer;
      text-decoration: none;
      font-size: 0.9rem;
      transition: all 0.2s;
      box-shadow: 0 4px 14px var(--accent-glow);
    }

    .btn:hover { background: #00d6e5; transform: translateY(-1px); }
    .btn:active { transform: translateY(0); }

    .btn-secondary {
      background: #1a202c;
      color: var(--text);
      box-shadow: none;
      border: 1px solid var(--card-border);
    }
    .btn-secondary:hover { background: #232a3a; color: #fff; }

    .btn-danger {
      background: var(--danger);
      color: #fff;
      box-shadow: 0 4px 14px var(--danger-glow);
    }
    .btn-danger:hover { background: #e03e4d; }

    .alert {
      padding: 12px 16px;
      border-radius: 10px;
      margin-bottom: 20px;
      font-size: 0.9rem;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .alert-error {
      background: rgba(255, 71, 87, 0.12);
      border: 1px solid var(--danger);
      color: #ff6b81;
    }
    .alert-success {
      background: rgba(46, 213, 115, 0.12);
      border: 1px solid var(--success);
      color: #7bed9f;
    }

    .code-box {
      background: #07080c;
      border: 1px solid var(--card-border);
      border-radius: 10px;
      padding: 16px;
      font-family: "JetBrains Mono", Consolas, monospace;
      font-size: 0.85rem;
      color: #00ffaa;
      white-space: pre-wrap;
      word-break: break-all;
      max-height: 400px;
      overflow-y: auto;
    }

    .copy-row { display: flex; gap: 8px; margin-bottom: 16px; }
    .copy-row input { flex: 1; }

    .paste-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 14px 0;
      border-bottom: 1px solid var(--card-border);
      gap: 12px;
    }
    .paste-item:last-child { border-bottom: none; }

    .badge-lock {
      background: rgba(255, 71, 87, 0.15);
      color: var(--danger);
      border: 1px solid rgba(255, 71, 87, 0.3);
      font-size: 0.75rem;
      padding: 2px 8px;
      border-radius: 12px;
      margin-left: 8px;
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <a href="/" class="brand">⚡ Xdemic Paste</a>
      <div class="nav">
        ${user ? `
          <span class="user-tag">👤 ${user.email}</span>
          <a href="/dashboard">Dashboard</a>
          <a href="/logout">Logout</a>
        ` : `
          <a href="/login">Login</a>
          <a href="/register">Register</a>
        `}
      </div>
    </header>
    ${msg ? `<div class="alert alert-success">✅ ${msg}</div>` : ''}
    ${err ? `<div class="alert alert-error">⚠️ ${err}</div>` : ''}
    ${content}
  </div>
</body>
</html>
`;

// Authentication Middleware
function requireAuth(req, res, next) {
  if (!req.session.user) {
    req.session.error = 'Please log in first.';
    return res.redirect('/login');
  }
  next();
}

// Home Route
app.get('/', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  res.redirect('/login');
});

// LOGIN
app.get('/login', (req, res) => {
  const body = `
    <div class="card" style="max-width: 420px; margin: 40px auto;">
      <h2>Sign In to Xdemic</h2>
      <form action="/login" method="POST">
        <div class="form-group">
          <label>Email Address</label>
          <input type="email" name="email" required placeholder="yourname@gmail.com">
        </div>
        <div class="form-group">
          <label>Password</label>
          <input type="password" name="password" required placeholder="••••••••">
        </div>
        <button type="submit" class="btn" style="width: 100%;">Sign In</button>
      </form>
      <p style="margin-top: 18px; font-size: 0.85rem; color: var(--muted); text-align: center;">
        Don't have an account? <a href="/register" style="color: var(--accent); font-weight: 600;">Create Account</a>
      </p>
    </div>
  `;
  res.send(layout('Login', body, null, req.session.success, req.session.error));
  delete req.session.error;
  delete req.session.success;
});

app.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim());
  if (user && await bcrypt.compare(password, user.password)) {
    req.session.user = { id: user.id, email: user.email };
    return res.redirect('/dashboard');
  }
  req.session.error = 'Invalid email or password.';
  res.redirect('/login');
});

// REGISTER
app.get('/register', (req, res) => {
  const body = `
    <div class="card" style="max-width: 420px; margin: 40px auto;">
      <h2>Create New Account</h2>
      <form action="/register" method="POST">
        <div class="form-group">
          <label>Email Address</label>
          <input type="email" name="email" required placeholder="yourname@gmail.com">
        </div>
        <div class="form-group">
          <label>Password</label>
          <input type="password" name="password" required placeholder="••••••••">
        </div>
        <button type="submit" class="btn" style="width: 100%;">Register</button>
      </form>
      <p style="margin-top: 18px; font-size: 0.85rem; color: var(--muted); text-align: center;">
        Already registered? <a href="/login" style="color: var(--accent); font-weight: 600;">Sign In</a>
      </p>
    </div>
  `;
  res.send(layout('Register', body, null, null, req.session.error));
  delete req.session.error;
});

app.post('/register', async (req, res) => {
  const { email, password } = req.body;
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase().trim());
  if (existing) {
    req.session.error = 'Email is already registered.';
    return res.redirect('/register');
  }
  const hash = await bcrypt.hash(password, 10);
  const result = db.prepare('INSERT INTO users (email, password) VALUES (?, ?)').run(email.toLowerCase().trim(), hash);
  req.session.user = { id: result.lastInsertRowid, email: email.toLowerCase().trim() };
  req.session.success = 'Account created successfully!';
  res.redirect('/dashboard');
});

app.get('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/login'));
});

// DASHBOARD
app.get('/dashboard', requireAuth, (req, res) => {
  const pastes = db.prepare('SELECT * FROM pastes WHERE user_id = ? ORDER BY updated_at DESC').all(req.session.user.id);

  let listHtml = pastes.length ? '' : '<p style="color: var(--muted);">No scripts created yet.</p>';
  pastes.forEach(p => {
    listHtml += `
      <div class="paste-item">
        <div>
          <a href="/v/${p.id}" style="color: #fff; font-weight: 700; text-decoration: none;">${p.title}</a>
          ${p.password_hash ? '<span class="badge-lock">🔒 Protected</span>' : ''}
          <div style="font-size:0.75rem; color:var(--muted); margin-top:2px;">${new Date(p.updated_at).toLocaleString()}</div>
        </div>
        <div style="display: flex; gap: 8px;">
          <a href="/v/${p.id}" class="btn btn-secondary" style="padding: 6px 12px; font-size: 0.8rem;">View Page</a>
          <a href="/raw/${p.id}" target="_blank" class="btn btn-secondary" style="padding: 6px 12px; font-size: 0.8rem;">Raw URL</a>
          <form action="/delete/${p.id}" method="POST" style="display:inline;" onsubmit="return confirm('Delete this script?');">
            <button type="submit" class="btn btn-danger" style="padding: 6px 12px; font-size: 0.8rem;">Delete</button>
          </form>
        </div>
      </div>
    `;
  });

  const body = `
    <div class="card">
      <h2>⚡ Create New Script Paste</h2>
      <form action="/create" method="POST">
        <div class="form-group">
          <label>Script Title</label>
          <input type="text" name="title" placeholder="e.g. Xdemic Hub V9" required>
        </div>
        <div class="form-group">
          <label>Lua Code / Script Content</label>
          <textarea name="content" placeholder="Paste your code here..." required></textarea>
        </div>
        <div class="form-group">
          <label>Access Password (Optional - Protects viewer & raw endpoint)</label>
          <input type="password" name="password" placeholder="Set password to lock this script">
        </div>
        <button type="submit" class="btn">Save Script & Get Loadstring</button>
      </form>
    </div>

    <div class="card">
      <h2>📂 Your Saved Scripts</h2>
      <div style="margin-top: 12px;">${listHtml}</div>
    </div>
  `;
  res.send(layout('Dashboard', body, req.session.user, req.session.success, req.session.error));
  delete req.session.success;
  delete req.session.error;
});

// CREATE PASTE
app.post('/create', requireAuth, async (req, res) => {
  const { title, content, password } = req.body;
  const id = nanoid();
  let hash = password && password.trim() ? await bcrypt.hash(password, 10) : null;

  db.prepare('INSERT INTO pastes (id, user_id, title, content, password_hash) VALUES (?, ?, ?, ?, ?)').run(id, req.session.user.id, title.trim(), content, hash);
  req.session.success = 'Script created successfully!';
  res.redirect('/v/' + id);
});

// DELETE PASTE
app.post('/delete/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM pastes WHERE id = ? AND user_id = ?').run(req.params.id, req.session.user.id);
  req.session.success = 'Script deleted.';
  res.redirect('/dashboard');
});

// VIEW PASTE PAGE
app.get('/v/:id', async (req, res) => {
  const paste = db.prepare('SELECT * FROM pastes WHERE id = ?').get(req.params.id);
  if (!paste) return res.status(404).send(layout('404 Not Found', '<div class="card"><h2>404 - Script Not Found</h2></div>', req.session.user));

  const isOwner = req.session.user && req.session.user.id === paste.user_id;
  const isUnlocked = req.session[`unlocked_${paste.id}`] === true;

  if (paste.password_hash && !isOwner && !isUnlocked) {
    const attempt = getAttemptInfo(req.ip, paste.id);
    if (attempt.lockUntil > Date.now()) {
      const minutes = Math.ceil((attempt.lockUntil - Date.now()) / 60000);
      return res.send(layout('Locked Out', `
        <div class="card" style="max-width:440px; margin:40px auto; text-align:center;">
          <h2 style="color:var(--danger);">⛔ Locked Out (5 Mins)</h2>
          <p style="color:var(--muted); margin:12px 0;">Too many wrong password attempts! Please try again in <strong>${minutes} minute(s)</strong>.</p>
          <a href="/dashboard" class="btn btn-secondary">Back to Dashboard</a>
        </div>
      `, req.session.user));
    }

    const body = `
      <div class="card" style="max-width:420px; margin:40px auto;">
        <h2>🔒 Password Protected Script</h2>
        <p style="font-size:0.85rem; color:var(--muted); margin-bottom:16px;">
          Attempts remaining before 5-min lockout: <strong>${5 - attempt.count}/5</strong>
        </p>
        <form action="/unlock/${paste.id}" method="POST">
          <div class="form-group">
            <input type="password" name="password" placeholder="Enter Password" required autofocus>
          </div>
          <button type="submit" class="btn" style="width:100%;">Unlock Script</button>
        </form>
      </div>
    `;
    return res.send(layout('Locked Paste', body, req.session.user, null, req.session.unlockError));
  }
  delete req.session.unlockError;

  const domain = `${req.protocol}://${req.get('host')}`;
  const rawUrl = `${domain}/raw/${paste.id}`;
  const loadstringStr = `loadstring(game:HttpGet("${rawUrl}"))()`;
  const cleanCode = paste.content.replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const body = `
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
        <h2>${paste.title}</h2>
        ${isOwner ? '<span style="color:var(--accent); font-size:0.8rem; font-weight:600;">(Owner View)</span>' : ''}
      </div>

      <div class="form-group">
        <label>Roblox Auto Loadstring Snippet</label>
        <div class="copy-row">
          <input type="text" id="lsInput" value='${loadstringStr}' readonly>
          <button class="btn" onclick="copyVal('lsInput', this)">Copy Loadstring</button>
        </div>
      </div>

      <div class="form-group">
        <label>Direct Raw Code URL</label>
        <div class="copy-row">
          <input type="text" id="rawInput" value='${rawUrl}' readonly>
          <button class="btn btn-secondary" onclick="copyVal('rawInput', this)">Copy Raw URL</button>
        </div>
      </div>

      <div class="form-group">
        <label>Lua Code</label>
        <pre class="code-box"><code>${cleanCode}</code></pre>
      </div>
    </div>

    <script>
      function copyVal(id, btn) {
        const input = document.getElementById(id);
        input.select();
        navigator.clipboard.writeText(input.value);
        const orig = btn.innerText;
        btn.innerText = 'Copied!';
        setTimeout(() => btn.innerText = orig, 1500);
      }
    </script>
  `;
  res.send(layout(paste.title, body, req.session.user, req.session.success));
  delete req.session.success;
});

// UNLOCK ATTEMPT
app.post('/unlock/:id', async (req, res) => {
  const pasteId = req.params.id;
  const paste = db.prepare('SELECT * FROM pastes WHERE id = ?').get(pasteId);
  if (!paste) return res.redirect('/dashboard');

  const attempt = getAttemptInfo(req.ip, pasteId);
  if (attempt.lockUntil > Date.now()) {
    return res.redirect('/v/' + pasteId);
  }

  if (paste.password_hash && await bcrypt.compare(req.body.password, paste.password_hash)) {
    clearAttempts(req.ip, pasteId);
    req.session[`unlocked_${pasteId}`] = true;
    return res.redirect('/v/' + pasteId);
  }

  const updated = registerFailedAttempt(req.ip, pasteId);
  if (updated.count >= 5) {
    req.session.unlockError = 'Wrong password 5 times! You are locked out for 5 minutes.';
  } else {
    req.session.unlockError = `Wrong Password! Attempts remaining: ${5 - updated.count}/5`;
  }
  res.redirect('/v/' + pasteId);
});

// RAW ENDPOINT (FOR ROBLOX game:HttpGet & DIRECT BROWSER ACCESS)
app.all('/raw/:id', async (req, res) => {
  const pasteId = req.params.id;
  const paste = db.prepare('SELECT * FROM pastes WHERE id = ?').get(pasteId);

  if (!paste) return res.status(404).send('Paste not found');

  const attempt = getAttemptInfo(req.ip, pasteId);

  // Check 5-minute lockout timer
  if (attempt.lockUntil > Date.now()) {
    const minutes = Math.ceil((attempt.lockUntil - Date.now()) / 60000);
    if (req.accepts('html') && req.method === 'GET') {
      return res.status(429).send(layout('Locked Out', `
        <div class="card" style="max-width:440px; margin:40px auto; text-align:center;">
          <h2 style="color:var(--danger);">⛔ Locked Out (5 Mins)</h2>
          <p style="color:var(--muted); margin:12px 0;">You entered the wrong password 5 times. Locked out for <strong>${minutes} minute(s)</strong>.</p>
        </div>
      `, req.session.user));
    }
    res.setHeader('Content-Type', 'text/plain');
    return res.status(429).send(`-- Error: Locked out due to 5 wrong password attempts. Try again in ${minutes} minutes.`);
  }

  const isOwner = req.session.user && req.session.user.id === paste.user_id;
  const isUnlocked = req.session[`unlocked_${pasteId}`] === true;

  // Check Password Protection
  if (paste.password_hash && !isOwner && !isUnlocked) {
    let passwordProvided = req.query.pass || req.body.password;

    // Correct password provided
    if (passwordProvided && await bcrypt.compare(passwordProvided, paste.password_hash)) {
      clearAttempts(req.ip, pasteId);
      req.session[`unlocked_${pasteId}`] = true;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.send(paste.content);
    }

    // Incorrect password provided
    if (passwordProvided) {
      const updated = registerFailedAttempt(req.ip, pasteId);
      if (req.accepts('html')) {
        const remaining = 5 - updated.count;
        const errMsg = updated.count >= 5 
          ? 'Wrong password 5 times! Locked out for 5 minutes.' 
          : `Wrong Password! Attempts left: ${remaining}/5`;

        return res.status(401).send(layout('Raw Access Protection', `
          <div class="card" style="max-width:420px; margin:40px auto;">
            <h2>🔒 Raw URL Password Required</h2>
            <form action="/raw/${pasteId}" method="POST" style="margin-top:16px;">
              <div class="form-group">
                <input type="password" name="password" placeholder="Enter Password" required autofocus>
              </div>
              <button type="submit" class="btn" style="width:100%;">Access Raw Script</button>
            </form>
          </div>
        `, req.session.user, null, errMsg));
      }

      res.setHeader('Content-Type', 'text/plain');
      return res.status(401).send(`-- Error: Incorrect Password. Attempts left: ${5 - updated.count}/5`);
    }

    // Direct browser visit without pass query/body: show password form
    if (req.accepts('html') && req.method === 'GET') {
      return res.send(layout('Raw Access Protection', `
        <div class="card" style="max-width:420px; margin:40px auto;">
          <h2>🔒 Raw URL Password Required</h2>
          <p style="font-size:0.85rem; color:var(--muted); margin-bottom:16px;">
            Attempts remaining: <strong>${5 - attempt.count}/5</strong>
          </p>
          <form action="/raw/${pasteId}" method="POST">
            <div class="form-group">
              <input type="password" name="password" placeholder="Enter Password" required autofocus>
            </div>
            <button type="submit" class="btn" style="width:100%;">Access Raw Script</button>
          </form>
        </div>
      `, req.session.user));
    }

    res.setHeader('Content-Type', 'text/plain');
    return res.status(403).send('-- Error: This script is password protected. Append ?pass=YOUR_PASSWORD or unlock via website.');
  }

  // Authorized / Public Paste
  clearAttempts(req.ip, pasteId);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(paste.content);
});

app.listen(PORT, () => console.log(`Xdemic Paste running on port ${PORT}`));

