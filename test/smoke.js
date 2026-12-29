// Starts an in-memory MongoDB, boots the server, and checks the site and both forms.
import { MongoMemoryServer } from 'mongodb-memory-server';
import { spawn } from 'node:child_process';
import { MongoClient } from 'mongodb';
import assert from 'node:assert/strict';
import net from 'node:net';

const mongo = await MongoMemoryServer.create();
const uri = mongo.getUri();
const PORT = 3911, base = `http://127.0.0.1:${PORT}`;
// Minimal mail server that keeps what it receives. It refuses the first message to test the retry.
const mails = []; let refuse = 1;
const smtp = net.createServer(s => {
  let data = false, buf = ''; s.write('220 test\r\n'); s.on('error', () => {});
  s.on('data', d => {
    buf += d;
    if (data) { if (!buf.includes('\r\n.\r\n')) return; if (refuse > 0) { refuse--; s.write('451 try later\r\n'); } else { mails.push(buf); s.write('250 ok\r\n'); } data = false; buf = ''; return; }
    while (buf.includes('\r\n')) {
      const l = buf.slice(0, buf.indexOf('\r\n')); buf = buf.slice(l.length + 2);
      if (/^EHLO/i.test(l)) s.write('250-test\r\n250 AUTH PLAIN\r\n');
      else if (/^AUTH/i.test(l)) s.write('235 ok\r\n');
      else if (/^DATA/i.test(l)) { data = true; s.write('354 go\r\n'); }
      else if (/^QUIT/i.test(l)) s.end('221 bye\r\n');
      else s.write('250 ok\r\n');
    }
  });
});
await new Promise(z => smtp.listen(0, '127.0.0.1', z));
const until = async f => { for (let i = 0; i < 50; i++) { if (await f()) return; await new Promise(z => setTimeout(z, 100)); } throw new Error('timed out: ' + f); };
const srv = spawn(process.execPath, ['server.js'], { env: { ...process.env, MONGODB_URI: uri, MONGODB_DB: 'test', PORT: String(PORT), ADMIN_TOKEN: 'test-token-1234567890', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port), SMTP_PASS: 'test' }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((res, rej) => { srv.stdout.on('data', d => String(d).includes('running') && res()); srv.on('exit', c => rej(new Error('server exited ' + c))); });
const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
try {
  let r = await fetch(base + '/'); assert.equal(r.status, 200); assert.match(await r.text(), /Atraski Studios/);
  r = await fetch(base + '/vid/pour.mp4'); assert.equal(r.status, 200);
  // The site serves before MongoDB connects; wait for the database to come up.
  for (let i = 0; i < 50; i++) { r = await fetch(base + '/api/health'); if (r.status === 200 && (await r.clone().json()).alerts === 'on') break; await new Promise(z => setTimeout(z, 200)); }
  assert.deepEqual(await r.json(), { ok: true, db: 'up', alerts: 'on' });
  r = await post('/api/bookings', { name: 'Test', phone: '12' }); assert.equal(r.status, 400);
  r = await post('/api/bookings', { name: 'Riya', brand: 'Test Co', phone: '+91 98100 00000', date: '2027-01-10', production: 'Catalogue Day', estimate: 41800, lines: [{ item: 'Cyclorama set · 8 hrs', amount: 20000 }] });
  assert.equal(r.status, 201); const { ref } = await r.json(); assert.match(ref, /^AS-\d{6}-[0-9A-F]{4}$/);
  // The first alert is refused, so it must arrive with the next submission
  await until(async () => (await (await fetch(base + '/api/health')).json()).alerts === 'error'); assert.equal(mails.length, 0);
  // Outside Noida: saved as an enquiry, with no set and no price
  r = await post('/api/bookings', { name: 'Dev', phone: '9810000000', city: 'Mumbai', estimate: 30000, lines: [{ item: 'Bedroom set · 8 hrs', amount: 20000 }, { item: 'Photographer × 1', amount: 8000 }] });
  assert.equal(r.status, 201);
  r = await post('/api/partners', { studio: 'Blue Door', city: 'Pune', phone: '9810000000' }); assert.equal(r.status, 201);
  await until(() => mails.length >= 3); await new Promise(z => setTimeout(z, 300)); assert.equal(mails.length, 3);
  assert.ok(mails.some(m => m.includes(ref) && /To: anish\.dhar@atraski\.com/.test(m))); assert.ok(mails.some(m => /Blue Door/.test(m)));
  r = await fetch(base + '/no-such-page'); assert.equal(r.status, 404); assert.match(await r.text(), /Page not/);
  r = await fetch(base + '/bookings'); assert.equal(r.status, 200); assert.match(await r.text(), /noindex/);
  // Rate limit: one visitor is stopped at 10, another visitor behind the same proxy is not
  const hit = ip => fetch(base + '/api/bookings', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip + ', 10.0.0.1' }, body: '{}' }).then(x => x.status);
  for (let i = 0; i < 10; i++) assert.equal(await hit('1.1.1.1'), 400);
  assert.equal(await hit('1.1.1.1'), 429); assert.equal(await hit('2.2.2.2'), 400);
  r = await fetch(base + '/api/admin/bookings'); assert.equal(r.status, 401);
  r = await fetch(base + '/api/admin/bookings', { headers: { authorization: 'Bearer test-token-1234567890' } });
  const list = await r.json(); assert.equal(list.items.length, 2);
  const noida = list.items.find(i => i.ref === ref), mumbai = list.items.find(i => i.city === 'Mumbai');
  assert.equal(noida.kind, 'set booking'); assert.equal(noida.estimate, 41800);
  assert.equal(mumbai.kind, 'enquiry'); assert.equal(mumbai.estimate, 0); assert.deepEqual(mumbai.lines, [{ item: 'Photographer × 1', amount: 0 }]);
  const c = new MongoClient(uri); await c.connect(); assert.equal(await c.db('test').collection('partners').countDocuments(), 1); await c.close();
  console.log('All checks passed. Booking ref:', ref);
} finally { srv.kill(); smtp.close(); await mongo.stop(); }
