import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { StickerStore } from './store.js';
import { AdminService } from './admin.js';
import {
  assertSafeMyinstantsUrl,
  createRateLimiter,
  detectMediaMagic,
  sanitizeCreator,
  validateDuration
} from './validate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

// Load uncommitted .env if present (so secrets are kept out of git)
try {
  const envPath = path.join(ROOT_DIR, '.env');
  if (fs.existsSync(envPath)) {
    const rawEnv = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of rawEnv.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx !== -1) {
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  }
} catch {}

const MAX_VIDEO_BYTES = 2.5 * 1024 * 1024;
const MAX_THUMB_BYTES = 150 * 1024;
const MAX_MULTIPART_BYTES = 3 * 1024 * 1024;
const MAX_MYINSTANTS_BYTES = 5 * 1024 * 1024;

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8'
};

const SAFE_UPLOAD_RE = /^([a-f0-9]{16}|sponsor-ad-[a-f0-9]{8})\.(mp4|webm|webp|png|jpg)$/;

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders
  });
  res.end(body);
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function readBodyLimited(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(err);
    };

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Ukuran payload melebihi batas maksimum.');
        err.statusCode = 413;
        fail(err);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });

    req.on('error', fail);
  });
}

async function readStreamLimited(readable, maxBytes) {
  const reader = readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      const err = new Error('File audio terlalu besar (maks. 5 MB).');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/**
 * Create the StikSound Lite HTTP server instance.
 * @param {{ dataDir?: string, uploadsDir?: string, publicDir?: string, rateLimitMax?: number, maxItems?: number }} [opts]
 */
export async function createAppServer(opts = {}) {
  const dataDir = opts.dataDir || path.join(ROOT_DIR, 'data');
  const uploadsDir = opts.uploadsDir || path.join(ROOT_DIR, 'uploads', 'public');
  const publicDir = opts.publicDir || path.join(ROOT_DIR, 'public');
  const rateLimitMax = opts.rateLimitMax ?? (Number(process.env.RATE_LIMIT_MAX) || 5);

  const admin = new AdminService({
    dataDir,
    uploadsDir,
    adminPassword: opts.adminPassword
  });
  await admin.init();

  const store = new StickerStore({
    dataDir,
    uploadsDir,
    maxItems: opts.maxItems || admin.config.galleryMaxItems || 50
  });
  await store.init();

  const getProtectedFiles = () => {
    const adUrl = admin.config.adImageUrl;
    if (typeof adUrl === 'string' && adUrl.startsWith('/uploads/public/')) {
      return [path.basename(adUrl)];
    }
    return [];
  };

  let lastPruneInfo = {
    ranAt: null,
    removedItems: 0,
    removedOrphans: 0,
    freedBytes: 0,
    reason: 'Belum berjalan'
  };

  const runPrune = async (minOrphanAgeMs = 5 * 60 * 1000, reason = 'otomatis') => {
    const result = await store.prune({
      maxItems: opts.maxItems || admin.config.galleryMaxItems || 50,
      maxAgeHours: opts.maxAgeHours ?? admin.config.galleryTtlHours ?? 72,
      maxStorageBytes: (opts.maxStorageMb ?? admin.config.galleryMaxStorageMb ?? 50) * 1024 * 1024,
      protectedFiles: getProtectedFiles(),
      minOrphanAgeMs
    });
    lastPruneInfo = {
      ranAt: new Date().toISOString(),
      ...result,
      reason
    };
    return result;
  };

  await runPrune(5 * 60 * 1000, 'startup').catch(() => {});

  const cleanupInterval = setInterval(() => {
    runPrune(5 * 60 * 1000, 'jadwal-15m').catch(() => {});
  }, 15 * 60 * 1000);
  cleanupInterval.unref?.();

  const checkRateLimit = createRateLimiter({
    max: rateLimitMax,
    windowMs: 10 * 60 * 1000
  });

  const checkDeleteLimit = createRateLimiter({
    max: Math.max(15, rateLimitMax * 3),
    windowMs: 10 * 60 * 1000
  });

  const checkLoginLimit = createRateLimiter({
    max: 10,
    windowMs: 10 * 60 * 1000
  });

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      const pathname = decodeURIComponent(reqUrl.pathname);

      // 1. Health check
      if (req.method === 'GET' && pathname === '/api/health') {
        const recent = await store.getRecent();
        return sendJson(res, 200, { ok: true, count: recent.length });
      }

      // 1b. Public live config (ad timer, alert text, gallery limits)
      if (req.method === 'GET' && pathname === '/api/config') {
        return sendJson(res, 200, admin.getPublicConfig(), { 'Cache-Control': 'no-cache' });
      }

      // 1c. Lightweight real-time telemetry endpoint
      if (req.method === 'POST' && pathname === '/api/track') {
        const ip = getClientIp(req);
        try {
          const buf = await readBodyLimited(req, 4096);
          const body = JSON.parse(buf.toString('utf8') || '{}');
          if (typeof body.type === 'string') {
            admin.trackEvent(body.type, body.detail || '', ip);
          }
        } catch {
          // ignore malformed telemetry
        }
        return sendJson(res, 200, { ok: true });
      }

      // 1d. Admin authentication & dashboard endpoints
      if (req.method === 'POST' && pathname === '/api/admin/login') {
        const ip = getClientIp(req);
        const limit = checkLoginLimit(ip);
        if (!limit.allowed) {
          return sendJson(res, 429, { error: `Terlalu banyak percobaan login. Tunggu ${limit.retryAfterSec} detik.` });
        }
        let body = {};
        try {
          const buf = await readBodyLimited(req, 4096);
          body = JSON.parse(buf.toString('utf8') || '{}');
        } catch {
          return sendJson(res, 400, { error: 'Payload JSON tidak valid.' });
        }
        if (!admin.verifyPassword(body.password)) {
          return sendJson(res, 401, { error: 'Password admin salah.' });
        }
        const token = admin.createSessionToken();
        return sendJson(
          res,
          200,
          { ok: true, token },
          {
            'Set-Cookie': `stiksound_admin=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=604800; SameSite=Lax`
          }
        );
      }

      if (req.method === 'POST' && pathname === '/api/admin/logout') {
        return sendJson(
          res,
          200,
          { ok: true },
          {
            'Set-Cookie': 'stiksound_admin=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax'
          }
        );
      }

      if (pathname.startsWith('/api/admin/')) {
        if (!admin.isAuthenticated(req)) {
          return sendJson(res, 401, { error: 'Akses ditolak. Silakan login di /admin.' });
        }

        if (req.method === 'GET' && pathname === '/api/admin/overview') {
          const [vps, gallery] = await Promise.all([admin.getVpsHealth(), store.getRecent()]);
          return sendJson(
            res,
            200,
            {
              vps,
              realtime: {
                onlineNow: admin.getOnlineCount(),
                counters: admin.counters,
                recentEvents: admin.recentEvents.slice(0, 60)
              },
              report: admin.getAnalyticsReport(gallery),
              config: admin.getPublicConfig(),
              lastPrune: lastPruneInfo,
              gallery
            },
            { 'Cache-Control': 'no-store' }
          );
        }

        if (req.method === 'PUT' && pathname === '/api/admin/config') {
          let patch = {};
          try {
            const buf = await readBodyLimited(req, 32 * 1024);
            patch = JSON.parse(buf.toString('utf8') || '{}');
          } catch {
            return sendJson(res, 400, { error: 'Format JSON tidak valid.' });
          }
          const updated = await admin.updateConfig(patch);
          store.maxItems = updated.galleryMaxItems;
          const pruneResult = await runPrune(5 * 60 * 1000, 'simpan-setelan').catch(() => ({ removedItems: 0, removedOrphans: 0, freedBytes: 0 }));
          return sendJson(res, 200, { ok: true, config: updated, pruneResult });
        }

        if (req.method === 'POST' && pathname === '/api/admin/cleanup') {
          const pruneResult = await runPrune(0, 'manual-admin');
          return sendJson(res, 200, { ok: true, ...pruneResult });
        }

        if (req.method === 'POST' && pathname === '/api/admin/reset-stats') {
          await admin.resetStats();
          return sendJson(res, 200, { ok: true });
        }

        if (req.method === 'POST' && pathname === '/api/admin/ad-image') {
          const ct = req.headers['content-type'] || '';
          if (!ct.includes('multipart/form-data')) {
            return sendJson(res, 400, { error: 'Content-Type harus multipart/form-data.' });
          }
          let bodyBuf;
          try {
            bodyBuf = await readBodyLimited(req, 2.2 * 1024 * 1024);
          } catch (err) {
            return sendJson(res, err.statusCode || 413, { error: 'Gambar iklan maksimal 2 MB.' });
          }
          let form;
          try {
            const webReq = new Request('http://localhost/api/admin/ad-image', {
              method: 'POST',
              headers: { 'content-type': ct },
              body: bodyBuf
            });
            form = await webReq.formData();
          } catch {
            return sendJson(res, 400, { error: 'Form multipart tidak valid.' });
          }
          const imgFile = form.get('image');
          if (!imgFile || typeof imgFile === 'string') {
            return sendJson(res, 400, { error: 'File gambar iklan wajib dipilih.' });
          }
          const imgBuf = Buffer.from(await imgFile.arrayBuffer());
          if (imgBuf.length === 0 || imgBuf.length > 2 * 1024 * 1024) {
            return sendJson(res, 413, { error: 'Ukuran gambar iklan maksimal 2 MB.' });
          }
          const kind = detectMediaMagic(imgBuf);
          if (kind !== 'png' && kind !== 'jpg' && kind !== 'webp') {
            return sendJson(res, 400, { error: 'Gambar iklan harus berformat PNG, JPG, atau WebP.' });
          }
          const prevAdUrl = admin.config.adImageUrl;
          const tag = crypto.randomBytes(4).toString('hex');
          const fname = `sponsor-ad-${tag}.${kind}`;
          await fsp.writeFile(path.join(uploadsDir, fname), imgBuf);
          const url = `/uploads/public/${fname}`;
          const updated = await admin.updateConfig({ adImageUrl: url });
          if (typeof prevAdUrl === 'string' && prevAdUrl.startsWith('/uploads/public/') && prevAdUrl !== url) {
            const prevBase = path.basename(prevAdUrl);
            if (/^sponsor-ad-[a-f0-9]{8}\.(png|jpg|webp)$/.test(prevBase)) {
              fsp.unlink(path.join(uploadsDir, prevBase)).catch(() => {});
            }
          }
          return sendJson(res, 200, { ok: true, adImageUrl: url, config: updated });
        }

        return sendJson(res, 404, { error: 'Endpoint admin tidak ditemukan.' });
      }

      // 2. Public recent gallery (max 50)
      if (req.method === 'GET' && pathname === '/api/recent') {
        const recent = await store.getRecent();
        return sendJson(res, 200, recent, { 'Cache-Control': 'no-cache' });
      }

      // 2b. Community moderation delete endpoint
      if (req.method === 'DELETE' && pathname.startsWith('/api/recent/')) {
        const isAdmin = admin.isAuthenticated(req);
        if (!isAdmin && !admin.config.allowPublicDelete) {
          return sendJson(res, 403, { error: 'Fitur hapus publik sedang dinonaktifkan oleh Admin.' });
        }
        const ip = getClientIp(req);
        if (!isAdmin) {
          const delLimit = checkDeleteLimit(ip);
          if (!delLimit.allowed) {
            return sendJson(
              res,
              429,
              { error: `Terlalu banyak permintaan hapus. Coba lagi dalam ${delLimit.retryAfterSec} detik.` },
              { 'Retry-After': String(delLimit.retryAfterSec) }
            );
          }
        }
        const id = pathname.slice('/api/recent/'.length);
        if (!/^[a-f0-9]{16}$/.test(id)) {
          return sendJson(res, 400, { error: 'ID stiker tidak valid.' });
        }
        const deleted = await store.deleteItem(id);
        if (!deleted) {
          return sendJson(res, 404, { error: 'Stiker tidak ditemukan.' });
        }
        admin.trackEvent('delete_gallery', id, ip);
        return sendJson(res, 200, { ok: true, id });
      }

      // 3. Opt-in publish endpoint
      if (req.method === 'POST' && pathname === '/api/publish') {
        const ip = getClientIp(req);
        const limit = checkRateLimit(ip);
        if (!limit.allowed) {
          return sendJson(
            res,
            429,
            { error: `Terlalu banyak unggahan. Coba lagi dalam ${limit.retryAfterSec} detik.` },
            { 'Retry-After': String(limit.retryAfterSec) }
          );
        }

        const contentType = req.headers['content-type'] || '';
        if (!contentType.includes('multipart/form-data')) {
          return sendJson(res, 400, { error: 'Content-Type harus multipart/form-data.' });
        }

        const declaredLength = Number(req.headers['content-length'] || 0);
        if (declaredLength > MAX_MULTIPART_BYTES) {
          return sendJson(res, 413, { error: 'Ukuran unggahan melebihi batas 3 MB.' });
        }

        let bodyBuf;
        try {
          bodyBuf = await readBodyLimited(req, MAX_MULTIPART_BYTES);
        } catch (err) {
          return sendJson(res, err.statusCode || 400, { error: err.message });
        }

        let form;
        try {
          const webReq = new Request('http://localhost/api/publish', {
            method: 'POST',
            headers: { 'content-type': contentType },
            body: bodyBuf
          });
          form = await webReq.formData();
        } catch {
          return sendJson(res, 400, { error: 'Format multipart tidak valid.' });
        }

        const videoFile = form.get('video');
        const thumbFile = form.get('thumb');
        const creatorRaw = form.get('creator');
        const durationRaw = form.get('durationSec');
        const isAnimatedRaw = form.get('isAnimated');

        if (!videoFile || typeof videoFile === 'string' || !thumbFile || typeof thumbFile === 'string') {
          return sendJson(res, 400, { error: 'File video stiker dan thumbnail WebP wajib disertakan.' });
        }

        const videoBuf = Buffer.from(await videoFile.arrayBuffer());
        const thumbBuf = Buffer.from(await thumbFile.arrayBuffer());

        if (videoBuf.length === 0 || videoBuf.length > MAX_VIDEO_BYTES) {
          return sendJson(res, 413, { error: 'Ukuran video stiker maksimal 2.5 MB.' });
        }
        if (thumbBuf.length === 0 || thumbBuf.length > MAX_THUMB_BYTES) {
          return sendJson(res, 413, { error: 'Ukuran thumbnail WebP maksimal 150 KB.' });
        }

        const videoKind = detectMediaMagic(videoBuf);
        if (videoKind !== 'mp4' && videoKind !== 'webm') {
          return sendJson(res, 400, { error: 'Format video tidak valid (hanya MP4 atau WebM asli).' });
        }

        const thumbKind = detectMediaMagic(thumbBuf);
        if (thumbKind !== 'webp') {
          return sendJson(res, 400, { error: 'Thumbnail harus berupa file WebP yang valid.' });
        }

        const durationSec = validateDuration(durationRaw);
        if (durationSec === null) {
          return sendJson(res, 400, { error: 'Durasi harus di antara 0.2 sampai 10 detik.' });
        }

        const creator = sanitizeCreator(typeof creatorRaw === 'string' ? creatorRaw : '');
        const isAnimated = isAnimatedRaw === 'true' || isAnimatedRaw === '1';

        const id = crypto.randomBytes(8).toString('hex');
        const videoFilename = `${id}.${videoKind}`;
        const thumbFilename = `${id}.webp`;

        await Promise.all([
          fsp.writeFile(path.join(uploadsDir, videoFilename), videoBuf),
          fsp.writeFile(path.join(uploadsDir, thumbFilename), thumbBuf)
        ]);

        const item = {
          id,
          creator,
          durationSec,
          isAnimated,
          mimeType: videoKind === 'mp4' ? 'video/mp4' : 'video/webm',
          videoUrl: `/uploads/public/${videoFilename}`,
          thumbUrl: `/uploads/public/${thumbFilename}`,
          createdAt: new Date().toISOString()
        };

        await store.addItem(item);
        runPrune(5 * 60 * 1000).catch(() => {});
        admin.trackEvent('publish', `${creator} (${durationSec}d)`, ip);
        return sendJson(res, 201, item);
      }

      // 4. Serve public uploads with strict allowlist + Range support
      if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/uploads/public/')) {
        const filename = pathname.slice('/uploads/public/'.length);
        if (!SAFE_UPLOAD_RE.test(filename)) {
          return sendJson(res, 400, { error: 'Nama file tidak valid.' });
        }

        const filePath = path.join(uploadsDir, filename);
        let stat;
        try {
          stat = await fsp.stat(filePath);
        } catch {
          return sendJson(res, 404, { error: 'Stiker tidak ditemukan.' });
        }

        const ext = path.extname(filename);
        const contentType = MIME_MAP[ext] || 'application/octet-stream';
        const baseHeaders = {
          'Content-Type': contentType,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public, max-age=86400',
          'Accept-Ranges': 'bytes'
        };

        const rangeHeader = req.headers.range;
        if (rangeHeader && rangeHeader.startsWith('bytes=')) {
          const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
          const start = startStr ? Number.parseInt(startStr, 10) : 0;
          const end = endStr ? Number.parseInt(endStr, 10) : stat.size - 1;

          if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
            res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
            return res.end();
          }

          const clampedEnd = Math.min(end, stat.size - 1);
          res.writeHead(206, {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${clampedEnd}/${stat.size}`,
            'Content-Length': clampedEnd - start + 1
          });
          if (req.method === 'HEAD') return res.end();
          return fs.createReadStream(filePath, { start, end: clampedEnd }).pipe(res);
        }

        res.writeHead(200, {
          ...baseHeaders,
          'Content-Length': stat.size
        });
        if (req.method === 'HEAD') return res.end();
        return fs.createReadStream(filePath).pipe(res);
      }

      // 5. Optional MyInstants audio proxy (strict SSRF protection)
      if (req.method === 'GET' && pathname === '/api/myinstants') {
        const target = reqUrl.searchParams.get('url');
        if (!target) {
          return sendJson(res, 400, { error: 'Parameter url wajib diisi.' });
        }

        let targetUrl;
        try {
          targetUrl = await assertSafeMyinstantsUrl(target);
        } catch (err) {
          return sendJson(res, 403, { error: err.message });
        }

        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 10000);
        try {
          const resp = await fetch(targetUrl, {
            signal: ac.signal,
            redirect: 'manual',
            headers: { 'User-Agent': 'StikSoundLite/1.0' }
          });

          if (resp.status >= 300 && resp.status < 400) {
            return sendJson(res, 403, { error: 'Redirect eksternal tidak diizinkan.' });
          }
          if (!resp.ok) {
            return sendJson(res, 502, { error: 'Gagal mengambil sumber audio MyInstants.' });
          }

          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          let audioBuf;

          if (ct.includes('text/html')) {
            const htmlBuf = await readStreamLimited(resp.body, 512 * 1024);
            const html = htmlBuf.toString('utf8');
            const match = html.match(/\/media\/sounds\/[^"'\s<>]+\.(mp3|wav|ogg|m4a)/i);
            if (!match) {
              return sendJson(res, 404, { error: 'Tautan audio tidak ditemukan di halaman tersebut.' });
            }
            const audioUrl = await assertSafeMyinstantsUrl(`https://www.myinstants.com${match[0]}`);
            const audioResp = await fetch(audioUrl, {
              signal: ac.signal,
              redirect: 'manual',
              headers: { 'User-Agent': 'StikSoundLite/1.0' }
            });
            if (!audioResp.ok) {
              return sendJson(res, 502, { error: 'Gagal mengunduh file audio.' });
            }
            audioBuf = await readStreamLimited(audioResp.body, MAX_MYINSTANTS_BYTES);
          } else {
            audioBuf = await readStreamLimited(resp.body, MAX_MYINSTANTS_BYTES);
          }

          const kind = detectMediaMagic(audioBuf);
          if (!kind || (kind !== 'mp3' && kind !== 'wav' && kind !== 'ogg' && kind !== 'm4a')) {
            return sendJson(res, 400, { error: 'Respons bukan file audio yang valid.' });
          }

          const outMime = kind === 'wav' ? 'audio/wav' : kind === 'ogg' ? 'audio/ogg' : 'audio/mpeg';
          res.writeHead(200, {
            'Content-Type': outMime,
            'Content-Length': audioBuf.length,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store'
          });
          return res.end(audioBuf);
        } catch (err) {
          const status = err.name === 'AbortError' ? 504 : err.statusCode || 502;
          return sendJson(res, status, { error: err.message || 'Gagal mengambil audio.' });
        } finally {
          clearTimeout(timer);
        }
      }

      // 6. Static frontend files (+ /admin route)
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (pathname.startsWith('/api/') || pathname.startsWith('/uploads/')) {
          return sendJson(res, 404, { error: 'Endpoint atau file tidak ditemukan.' });
        }
        const isAdminRoute = pathname === '/admin' || pathname === '/admin/';
        const safeRel = isAdminRoute
          ? 'admin.html'
          : pathname === '/'
            ? 'index.html'
            : pathname.replace(/^\/+/, '');
        const resolved = path.resolve(publicDir, safeRel);
        if (!resolved.startsWith(path.resolve(publicDir))) {
          return sendJson(res, 403, { error: 'Akses ditolak.' });
        }

        let filePath = resolved;
        let stat;
        try {
          stat = await fsp.stat(filePath);
          if (stat.isDirectory()) {
            filePath = path.join(filePath, 'index.html');
            stat = await fsp.stat(filePath);
          }
        } catch {
          // SPA / root fallback
          filePath = path.join(publicDir, 'index.html');
          try {
            stat = await fsp.stat(filePath);
          } catch {
            return sendJson(res, 404, { error: 'Halaman belum dibangun. Jalankan npm run build.' });
          }
        }

        const ext = path.extname(filePath).toLowerCase();
        const isImmutable = pathname.startsWith('/assets/');
        const cacheControl = isImmutable
          ? 'public, max-age=31536000, immutable'
          : ext === '.html' || path.basename(filePath) === 'sw.js'
            ? 'no-cache'
            : 'public, max-age=3600';

        const headers = {
          'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
          'Content-Length': stat.size,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': cacheControl
        };
        if (isAdminRoute) {
          headers['X-Robots-Tag'] = 'noindex, nofollow';
        }
        res.writeHead(200, headers);
        if (req.method === 'HEAD') return res.end();
        return fs.createReadStream(filePath).pipe(res);
      }

      return sendJson(res, 405, { error: 'Method tidak diizinkan.' });
    } catch (err) {
      console.error('[server error]', err);
      if (!res.headersSent) {
        return sendJson(res, 500, { error: 'Terjadi kesalahan internal server.' });
      }
      res.end();
    }
  });

  server.on('close', () => clearInterval(cleanupInterval));
  return { server, store, runPrune };
}

// Auto-start when invoked directly (`node server/index.js` or under PM2), skipped during node:test
const isTestRun =
  process.env.NODE_TEST_CONTEXT !== undefined ||
  process.execArgv.includes('--test') ||
  (process.argv[1] && process.argv[1].endsWith('.test.js'));

if (!isTestRun) {
  const port = Number(process.env.PORT) || 3000;
  const { server } = await createAppServer();
  server.listen(port, '0.0.0.0', () => {
    console.log(`StikSound Lite berjalan di http://localhost:${port}`);
  });
}
