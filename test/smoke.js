// Starts an in-memory MongoDB, boots the server, and checks the site and both forms.
import { MongoMemoryServer } from 'mongodb-memory-server';
import { spawn } from 'node:child_process';
import { MongoClient } from 'mongodb';
import assert from 'node:assert/strict';

const mongo = await MongoMemoryServer.create();
const uri = mongo.getUri();
const PORT = 3911, base = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['server.js'], { env: { ...process.env, MONGODB_URI: uri, MONGODB_DB: 'test', PORT: String(PORT), ADMIN_TOKEN: 'test-token-1234567890' }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((res, rej) => { srv.stdout.on('data', d => String(d).includes('running') && res()); srv.on('exit', c => rej(new Error('server exited ' + c))); });
const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
try {
  let r = await fetch(base + '/'); assert.equal(r.status, 200); assert.match(await r.text(), /Atraski Studios/);
  r = await fetch(base + '/vid/pour.mp4'); assert.equal(r.status, 200);
  // The site serves before MongoDB connects; wait for the database to come up.
  for (let i = 0; i < 50; i++) { r = await fetch(base + '/api/health'); if (r.status === 200) break; await new Promise(z => setTimeout(z, 200)); }
  assert.deepEqual(await r.json(), { ok: true, db: 'up' });
  r = await post('/api/bookings', { name: 'Test', phone: '12' }); assert.equal(r.status, 400);
  r = await post('/api/bookings', { name: 'Riya', brand: 'Test Co', phone: '+91 98100 00000', date: '2027-01-10', production: 'Catalogue Day', estimate: 41800, lines: [{ item: 'Cyclorama set · 8 hrs', amount: 20000 }, { item: 'Models × 1 (on actuals)', amount: 0 }] });
  assert.equal(r.status, 201); const { ref } = await r.json(); assert.match(ref, /^AS-\d{6}-[0-9A-F]{4}$/);
  // Outside Noida: saved as an enquiry, with no set and no price
  r = await post('/api/bookings', { name: 'Dev', phone: '9810000000', city: 'Mumbai', estimate: 30000, lines: [{ item: 'Bedroom set · 8 hrs', amount: 20000 }, { item: 'Photographer × 1', amount: 8000 }] });
  assert.equal(r.status, 201);
  r = await post('/api/partners', { studio: 'Blue Door', city: 'Pune', phone: '9810000000' }); assert.equal(r.status, 201);
  r = await fetch(base + '/api/admin/bookings'); assert.equal(r.status, 401);
  r = await fetch(base + '/api/admin/bookings', { headers: { authorization: 'Bearer test-token-1234567890' } });
  const list = await r.json(); assert.equal(list.items.length, 2);
  const noida = list.items.find(i => i.ref === ref), mumbai = list.items.find(i => i.city === 'Mumbai');
  assert.equal(noida.kind, 'set booking'); assert.equal(noida.estimate, 41800); assert.deepEqual(noida.lines[1], { item: 'Models × 1 (on actuals)', amount: 0 });
  assert.equal(mumbai.kind, 'enquiry'); assert.equal(mumbai.estimate, 0); assert.deepEqual(mumbai.lines, [{ item: 'Photographer × 1', amount: 0 }]);
  const c = new MongoClient(uri); await c.connect(); assert.equal(await c.db('test').collection('partners').countDocuments(), 1); await c.close();
  console.log('All checks passed. Booking ref:', ref);
} finally { srv.kill(); await mongo.stop(); }
