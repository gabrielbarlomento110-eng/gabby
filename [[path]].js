// Cloudflare Pages Function: /api/*  (uses D1 binding named DB)
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json' } });

async function pbkdf2(pw, salt) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, k, 256));
}
const sha = async (t) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));

let ready = false;
async function init(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL)'),
    db.prepare("CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, sku TEXT DEFAULT '', category TEXT DEFAULT '', qty INTEGER NOT NULL DEFAULT 0, price REAL NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)"),
  ]);
  ready = true;
}

async function newSession(db, userId) {
  const raw = hex(crypto.getRandomValues(new Uint8Array(32)));
  const exp = Date.now() + 30 * 864e5;
  await db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)').bind(await sha(raw), userId, exp).run();
  return raw;
}

function cleanItem(b) {
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) return null;
  return {
    name,
    sku: String(b.sku || '').trim().slice(0, 40),
    category: String(b.category || '').trim().slice(0, 40),
    qty: Math.max(0, Math.floor(Number(b.qty) || 0)),
    price: Math.max(0, Number(b.price) || 0),
  };
}

export async function onRequest({ request, env }) {
  const db = env.DB;
  if (!db) return json({ error: 'Database not connected. Add the D1 binding named DB in Cloudflare Pages settings.' }, 500);
  try {
    await init(db);
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
    const parts = path.split('/');
    const m = request.method;
    const body = ['POST', 'PUT'].includes(m) ? await request.json().catch(() => ({})) : {};

    if (path === 'register' && m === 'POST') {
      const username = String(body.username || '').trim().toLowerCase();
      const pw = String(body.password || '');
      if (!/^[a-z0-9_.]{3,24}$/.test(username)) return json({ error: 'Username: 3-24 letters, numbers, _ or .' }, 400);
      if (pw.length < 6) return json({ error: 'Password must be at least 6 characters.' }, 400);
      const salt = crypto.getRandomValues(new Uint8Array(16));
      try {
        const r = await db.prepare('INSERT INTO users (username, salt, hash, created_at) VALUES (?,?,?,?)').bind(username, hex(salt), await pbkdf2(pw, salt), Date.now()).run();
        const id = r.meta.last_row_id;
        return json({ token: await newSession(db, id), username });
      } catch (e) {
        return json({ error: 'That username is already taken.' }, 409);
      }
    }

    if (path === 'login' && m === 'POST') {
      const username = String(body.username || '').trim().toLowerCase();
      const u = await db.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
      if (!u || (await pbkdf2(String(body.password || ''), unhex(u.salt))) !== u.hash) return json({ error: 'Wrong username or password.' }, 401);
      return json({ token: await newSession(db, u.id), username: u.username });
    }

    // ---- everything below needs a valid session ----
    const auth = (request.headers.get('authorization') || '').replace('Bearer ', '');
    const th = await sha(auth);
    const s = await db.prepare('SELECT s.user_id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?').bind(th, Date.now()).first();
    if (!s) return json({ error: 'Session expired. Please log in again.' }, 401);
    const uid = s.user_id;

    if (path === 'me') return json({ username: s.username });
    if (path === 'logout' && m === 'POST') {
      await db.prepare('DELETE FROM sessions WHERE token = ?').bind(th).run();
      return json({ ok: true });
    }

    if (parts[0] === 'items') {
      if (!parts[1] && m === 'GET') {
        const r = await db.prepare('SELECT * FROM items WHERE user_id = ? ORDER BY updated_at DESC').bind(uid).all();
        return json({ items: r.results });
      }
      if (!parts[1] && m === 'POST') {
        const it = cleanItem(body);
        if (!it) return json({ error: 'Item name is required.' }, 400);
        const r = await db.prepare('INSERT INTO items (user_id, name, sku, category, qty, price, updated_at) VALUES (?,?,?,?,?,?,?)').bind(uid, it.name, it.sku, it.category, it.qty, it.price, Date.now()).run();
        return json({ id: r.meta.last_row_id });
      }
      const id = Number(parts[1]);
      if (id && m === 'PUT') {
        const it = cleanItem(body);
        if (!it) return json({ error: 'Item name is required.' }, 400);
        await db.prepare('UPDATE items SET name=?, sku=?, category=?, qty=?, price=?, updated_at=? WHERE id=? AND user_id=?').bind(it.name, it.sku, it.category, it.qty, it.price, Date.now(), id, uid).run();
        return json({ ok: true });
      }
      if (id && m === 'DELETE') {
        await db.prepare('DELETE FROM items WHERE id=? AND user_id=?').bind(id, uid).run();
        return json({ ok: true });
      }
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return json({ error: 'Server error: ' + e.message }, 500);
  }
}
