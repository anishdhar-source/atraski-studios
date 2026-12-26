// Atraski Studios: serves the site and stores bookings and studio applications in MongoDB.
import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'atraski';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';

if (!MONGODB_URI) {
  console.error('MONGODB_URI is not set. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
let db;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '20kb' }));

// Basic security headers
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'SAMEORIGIN',
  });
  next();
});

// Simple in-memory rate limit for form posts: 10 per 10 minutes per IP
const hits = new Map();
function rateLimit(req, res, next) {
  const now = Date.now(), win = 10 * 60 * 1000, max = 10;
  const list = (hits.get(req.ip) || []).filter(t => now - t < win);
  if (list.length >= max) return res.status(429).json({ ok: false, error: 'Too many requests. Try again in a few minutes.' });
  list.push(now); hits.set(req.ip, list); next();
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some(t => now - t < 600000)) hits.delete(k); }, 600000).unref();

// Field helpers
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const phoneOk = p => /^[+\d][\d\s-]{6,18}$/.test(p);
const ref = prefix => `${prefix}-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

app.get('/api/health', async (req, res) => {
  if (!db) return res.status(503).json({ ok: false, db: 'connecting', error: lastDbError ? lastDbError.slice(0, 160) : undefined });
  try { await db.command({ ping: 1 }); res.json({ ok: true, db: 'up' }); }
  catch { res.status(503).json({ ok: false, db: 'down' }); }
});

// Sets exist in Noida only. Any other city is a production enquiry: no set, no price.
const SET_CITY = 'Noida';

app.post('/api/bookings', rateLimit, async (req, res) => {
  const b = req.body || {};
  if (str(b.website)) return res.json({ ok: true, ref: ref('AS') }); // honeypot: bots fill hidden field
  const doc = {
    name: str(b.name, 100),
    brand: str(b.brand, 120),
    phone: str(b.phone, 20),
    date: /^\d{4}-\d{2}-\d{2}$/.test(str(b.date)) ? str(b.date) : null,
    brief: str(b.brief, 2000),
    city: str(b.city, 60),
    production: str(b.production, 80),
    duration: str(b.duration, 40),
    lines: Array.isArray(b.lines) ? b.lines.slice(0, 20).map(l => ({ item: str(l?.item, 120), amount: Number(l?.amount) || 0 })) : [],
    estimate: Number(b.estimate) || 0,
    summary: str(b.summary, 3000),
  };
  doc.kind = doc.city && doc.city !== SET_CITY ? 'enquiry' : 'set booking';
  if (doc.kind === 'enquiry') {
    doc.lines = doc.lines.filter(l => !/ set · /.test(l.item)).map(l => ({ ...l, amount: 0 }));
    doc.estimate = 0;
  }
  if (!doc.name || !phoneOk(doc.phone)) return res.status(400).json({ ok: false, error: 'Add your name and a valid phone number.' });
  doc.ref = ref('AS');
  doc.status = 'new';
  doc.createdAt = new Date();
  doc.source = { ip: req.ip, ua: str(req.get('user-agent'), 300) };
  if (!db) return res.status(503).json({ ok: false, error: 'Could not save right now. Please send it on WhatsApp.' });
  try { await db.collection('bookings').insertOne(doc); res.status(201).json({ ok: true, ref: doc.ref }); }
  catch (e) { console.error('booking insert failed', e); res.status(500).json({ ok: false, error: 'Could not save right now. Please send it on WhatsApp.' }); }
});

app.post('/api/partners', rateLimit, async (req, res) => {
  const b = req.body || {};
  if (str(b.website)) return res.json({ ok: true, ref: ref('SP') });
  const doc = {
    studio: str(b.studio, 120), city: str(b.city, 60), sets: str(b.sets, 10),
    area: str(b.area, 12), phone: str(b.phone, 20), link: str(b.link, 200),
  };
  if (!doc.studio || !phoneOk(doc.phone)) return res.status(400).json({ ok: false, error: 'Add the studio name and a valid phone number.' });
  doc.ref = ref('SP'); doc.status = 'new'; doc.createdAt = new Date();
  if (!db) return res.status(503).json({ ok: false, error: 'Could not save right now. Please send it on WhatsApp.' });
  try { await db.collection('partners').insertOne(doc); res.status(201).json({ ok: true, ref: doc.ref }); }
  catch (e) { console.error('partner insert failed', e); res.status(500).json({ ok: false, error: 'Could not save right now. Please apply on WhatsApp.' }); }
});

// Admin: list latest submissions. Send header  Authorization: Bearer <ADMIN_TOKEN>
function admin(req, res, next) {
  const tok = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const ok = ADMIN_TOKEN.length >= 16 && tok.length === ADMIN_TOKEN.length && crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(ADMIN_TOKEN));
  if (!ok) return res.status(401).json({ ok: false });
  next();
}
for (const c of ['bookings', 'partners']) {
  app.get(`/api/admin/${c}`, admin, async (req, res) => {
    if (!db) return res.status(503).json({ ok: false, error: 'database not connected' });
    const items = await db.collection(c).find({}, { projection: { source: 0 } }).sort({ createdAt: -1 }).limit(200).toArray();
    res.json({ ok: true, items });
  });
}

app.use('/api', (req, res) => res.status(404).json({ ok: false }));

// Static site
app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html'],
  setHeaders(res, p) {
    if (/\.(mp4|jpg|png|webp)$/i.test(p)) res.set('Cache-Control', 'public, max-age=604800');
    else res.set('Cache-Control', 'no-cache');
  },
}));
app.use((req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// Serve the site at once; connect to MongoDB in the background and keep retrying,
// so a database outage never takes the whole site down.
let lastDbError = '';
async function connectDb(attempt = 1) {
  try {
    await client.connect();
    const d = client.db(DB_NAME);
    await Promise.all([
      d.collection('bookings').createIndex({ createdAt: -1 }),
      d.collection('bookings').createIndex({ ref: 1 }, { unique: true }),
      d.collection('partners').createIndex({ createdAt: -1 }),
    ]);
    db = d;
    lastDbError = '';
    console.log('MongoDB connected');
  } catch (e) {
    lastDbError = e.message;
    const wait = Math.min(60, 5 * attempt);
    console.error(`MongoDB connect failed (attempt ${attempt}): ${e.message}. Retrying in ${wait}s`);
    setTimeout(() => connectDb(attempt + 1), wait * 1000);
  }
}
app.listen(PORT, () => console.log(`Atraski Studios running on port ${PORT}`));
connectDb();
