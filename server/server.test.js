import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from './index.js';
import { StickerStore } from './store.js';

function makeValidMp4Buffer(size = 64) {
  const buf = Buffer.alloc(size, 0);
  buf.writeUInt32BE(24, 0);
  buf.write('ftypisom', 4, 'ascii');
  return buf;
}

function makeValidWebpBuffer(size = 64) {
  const buf = Buffer.alloc(size, 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(size - 8, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8 ', 12, 'ascii');
  return buf;
}

async function startTestServer(opts = {}) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stiksound-test-'));
  const dataDir = path.join(tmpDir, 'data');
  const uploadsDir = path.join(tmpDir, 'uploads');
  const { server } = await createAppServer({
    dataDir,
    uploadsDir,
    adminPassword: opts.adminPassword || 'test-admin-secret-pass',
    rateLimitMax: opts.rateLimitMax ?? 50,
    maxItems: 10
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    dataDir,
    uploadsDir,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  };
}

async function publishSticker(baseUrl, { creator = 'Budi', videoBuf, thumbBuf, durationSec = '3.5', isAnimated = 'true' } = {}) {
  const form = new FormData();
  form.append('video', new Blob([videoBuf || makeValidMp4Buffer()], { type: 'video/mp4' }), 'stiker.mp4');
  form.append('thumb', new Blob([thumbBuf || makeValidWebpBuffer()], { type: 'image/webp' }), 'thumb.webp');
  form.append('creator', creator);
  form.append('durationSec', durationSec);
  form.append('isAnimated', isAnimated);

  return fetch(`${baseUrl}/api/publish`, { method: 'POST', body: form });
}

test('GET /api/recent starts empty and /api/health returns ok (default maxItems is 50)', async () => {
  const defaultStore = new StickerStore({ dataDir: os.tmpdir(), uploadsDir: os.tmpdir() });
  assert.equal(defaultStore.maxItems, 50);
  const ctx = await startTestServer();
  try {
    const h = await fetch(`${ctx.baseUrl}/api/health`).then((r) => r.json());
    assert.equal(h.ok, true);
    assert.equal(h.count, 0);

    const recent = await fetch(`${ctx.baseUrl}/api/recent`).then((r) => r.json());
    assert.deepEqual(recent, []);
  } finally {
    await ctx.close();
  }
});

test('POST /api/publish rejects invalid magic bytes and sanitizes XSS creator names', async () => {
  const ctx = await startTestServer();
  try {
    const badRes = await publishSticker(ctx.baseUrl, {
      videoBuf: Buffer.from('not-a-real-mp4-payload-at-all'),
      thumbBuf: makeValidWebpBuffer()
    });
    assert.equal(badRes.status, 400);

    const xssRes = await publishSticker(ctx.baseUrl, {
      creator: '<script>alert(1)</script>  Siti   Keren_1234567890'
    });
    assert.equal(xssRes.status, 201);
    const created = await xssRes.json();
    assert.equal(created.creator.includes('<'), false);
    assert.ok(created.creator.length <= 24);
    assert.equal(created.creator, 'alert(1) Siti Keren_1234');
  } finally {
    await ctx.close();
  }
});

test('Rolling FIFO 10-item limit keeps newest 10 and deletes physical files of item #1', async () => {
  const ctx = await startTestServer({ rateLimitMax: 50 });
  try {
    const published = [];
    for (let i = 1; i <= 11; i++) {
      const res = await publishSticker(ctx.baseUrl, { creator: `Pembuat_${i}` });
      assert.equal(res.status, 201);
      published.push(await res.json());
    }

    const recent = await fetch(`${ctx.baseUrl}/api/recent`).then((r) => r.json());
    assert.equal(recent.length, 10);
    assert.equal(recent[0].creator, 'Pembuat_11');
    assert.equal(recent[9].creator, 'Pembuat_2');

    // Allow async unlink to settle
    await new Promise((r) => setTimeout(r, 100));

    const first = published[0];
    const files = await fs.readdir(ctx.uploadsDir);
    assert.equal(files.includes(path.basename(first.videoUrl)), false);
    assert.equal(files.includes(path.basename(first.thumbUrl)), false);
    assert.equal(files.length, 20); // 10 video + 10 webp
  } finally {
    await ctx.close();
  }
});

test('GET /uploads/public serves Range requests, security headers, and blocks traversal', async () => {
  const ctx = await startTestServer();
  try {
    const res = await publishSticker(ctx.baseUrl, { videoBuf: makeValidMp4Buffer(128) });
    const item = await res.json();

    const fullRes = await fetch(`${ctx.baseUrl}${item.videoUrl}`);
    assert.equal(fullRes.status, 200);
    assert.equal(fullRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(fullRes.headers.get('cache-control'), /max-age=86400/);

    const rangeRes = await fetch(`${ctx.baseUrl}${item.videoUrl}`, {
      headers: { Range: 'bytes=0-15' }
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), 'bytes 0-15/128');
    const chunk = Buffer.from(await rangeRes.arrayBuffer());
    assert.equal(chunk.length, 16);

    const badPath1 = await fetch(`${ctx.baseUrl}/uploads/public/..%2F..%2Fetc%2Fpasswd`);
    assert.equal(badPath1.status, 400);
    const badPath2 = await fetch(`${ctx.baseUrl}/uploads/public/invalid.mp4`);
    assert.equal(badPath2.status, 400);
  } finally {
    await ctx.close();
  }
});

test('Rate limiter returns 429 after 5 uploads on default limit', async () => {
  const ctx = await startTestServer({ rateLimitMax: 5 });
  try {
    for (let i = 0; i < 5; i++) {
      const r = await publishSticker(ctx.baseUrl, { creator: `U${i}` });
      assert.equal(r.status, 201);
    }
    const blocked = await publishSticker(ctx.baseUrl, { creator: 'U6' });
    assert.equal(blocked.status, 429);
  } finally {
    await ctx.close();
  }
});

test('GET /api/myinstants blocks non-myinstants hosts and private IPs', async () => {
  const ctx = await startTestServer();
  try {
    const r1 = await fetch(`${ctx.baseUrl}/api/myinstants?url=${encodeURIComponent('http://127.0.0.1:3000/api/recent')}`);
    assert.equal(r1.status, 403);

    const r2 = await fetch(`${ctx.baseUrl}/api/myinstants?url=${encodeURIComponent('https://example.com/sound.mp3')}`);
    assert.equal(r2.status, 403);
  } finally {
    await ctx.close();
  }
});

test('DELETE /api/recent/:id removes sticker and deletes physical files', async () => {
  const ctx = await startTestServer();
  try {
    const res = await publishSticker(ctx.baseUrl, { creator: 'HapusIni' });
    assert.equal(res.status, 201);
    const created = await res.json();

    const delRes = await fetch(`${ctx.baseUrl}/api/recent/${created.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(delJson.ok, true);

    const recent = await fetch(`${ctx.baseUrl}/api/recent`).then((r) => r.json());
    assert.equal(recent.length, 0);

    await new Promise((r) => setTimeout(r, 80));
    const files = await fs.readdir(ctx.uploadsDir);
    assert.equal(files.length, 0);

    const missing = await fetch(`${ctx.baseUrl}/api/recent/${created.id}`, { method: 'DELETE' });
    assert.equal(missing.status, 404);
  } finally {
    await ctx.close();
  }
});

test('Admin auth, live config, telemetry tracking, and VPS health overview work end-to-end', async () => {
  const ctx = await startTestServer();
  try {
    // Public config works without auth
    const pubCfg = await fetch(`${ctx.baseUrl}/api/config`).then((r) => r.json());
    assert.equal(pubCfg.adEnabled, false);
    assert.equal(pubCfg.galleryMaxItems, 50);

    // Track event
    const tr = await fetch(`${ctx.baseUrl}/api/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'export_mp4', detail: '3.5d' })
    });
    assert.equal(tr.status, 200);

    // Unauthenticated overview rejected
    const unauth = await fetch(`${ctx.baseUrl}/api/admin/overview`);
    assert.equal(unauth.status, 401);

    // Wrong password rejected
    const badLogin = await fetch(`${ctx.baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' })
    });
    assert.equal(badLogin.status, 401);

    // Valid login returns token
    const goodLogin = await fetch(`${ctx.baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-admin-secret-pass' })
    });
    assert.equal(goodLogin.status, 200);
    const { token } = await goodLogin.json();
    assert.ok(token);

    // Authenticated overview returns VPS metrics and tracked counters
    const ov = await fetch(`${ctx.baseUrl}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${token}` }
    }).then((r) => r.json());
    assert.ok(ov.vps.processRamMb > 0);
    assert.equal(ov.realtime.counters.mp4Exports, 1);

    // Update ad timer config (5-15s clamp)
    const upd = await fetch(`${ctx.baseUrl}/api/admin/config`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ adEnabled: true, adDurationSec: 12, adTitle: 'Promo Besok' })
    }).then((r) => r.json());
    assert.equal(upd.config.adEnabled, true);
    assert.equal(upd.config.adDurationSec, 12);
    assert.equal(upd.config.adTitle, 'Promo Besok');
  } finally {
    await ctx.close();
  }
});

test('StickerStore.prune enforces TTL, storage cap, and removes orphan files', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stiksound-prune-'));
  const dataDir = path.join(tmpDir, 'data');
  const uploadsDir = path.join(tmpDir, 'uploads');
  try {
    const store = new StickerStore({ dataDir, uploadsDir, maxItems: 50 });
    await store.init();

    const oldId = 'aaaaaaaaaaaaaaaa';
    const newId = 'bbbbbbbbbbbbbbbb';
    const orphanName = 'cccccccccccccccc.mp4';

    await fs.writeFile(path.join(uploadsDir, `${oldId}.mp4`), Buffer.alloc(1024));
    await fs.writeFile(path.join(uploadsDir, `${oldId}.webp`), Buffer.alloc(256));
    await fs.writeFile(path.join(uploadsDir, `${newId}.mp4`), Buffer.alloc(1024));
    await fs.writeFile(path.join(uploadsDir, `${newId}.webp`), Buffer.alloc(256));
    await fs.writeFile(path.join(uploadsDir, orphanName), Buffer.alloc(512));

    const oldIso = new Date(Date.now() - 80 * 3600 * 1000).toISOString();
    const newIso = new Date().toISOString();

    await store.addItem({
      id: oldId,
      creator: 'Lama',
      durationSec: 3,
      isAnimated: true,
      mimeType: 'video/mp4',
      videoUrl: `/uploads/public/${oldId}.mp4`,
      thumbUrl: `/uploads/public/${oldId}.webp`,
      createdAt: oldIso
    });
    await store.addItem({
      id: newId,
      creator: 'Baru',
      durationSec: 3,
      isAnimated: true,
      mimeType: 'video/mp4',
      videoUrl: `/uploads/public/${newId}.mp4`,
      thumbUrl: `/uploads/public/${newId}.webp`,
      createdAt: newIso
    });

    const res = await store.prune({
      maxItems: 50,
      maxAgeHours: 72,
      maxStorageBytes: 50 * 1024 * 1024,
      minOrphanAgeMs: 0
    });

    assert.equal(res.removedItems, 1);
    assert.equal(res.removedOrphans, 1);
    assert.ok(res.freedBytes >= 1024 + 256 + 512);

    const recent = await store.getRecent();
    assert.equal(recent.length, 1);
    assert.equal(recent[0].id, newId);

    const remainingFiles = await fs.readdir(uploadsDir);
    assert.equal(remainingFiles.includes(`${oldId}.mp4`), false);
    assert.equal(remainingFiles.includes(orphanName), false);
    assert.equal(remainingFiles.includes(`${newId}.mp4`), true);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
