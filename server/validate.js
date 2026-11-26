import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Inspect real magic bytes of an uploaded media Buffer.
 * @param {Buffer} buf
 * @returns {'mp4' | 'webm' | 'webp' | 'mp3' | 'wav' | 'ogg' | 'm4a' | null}
 */
export function detectMediaMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return 'png';
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }

  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return 'webp';
  }

  // WAV: RIFF....WAVE
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x41 && buf[10] === 0x56 && buf[11] === 0x45
  ) {
    return 'wav';
  }

  // WebM / Matroska: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'webm';
  }

  // ISO BMFF (MP4 / M4A): ....ftyp
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (brand === 'M4A ' || brand === 'M4B ') return 'm4a';
    return 'mp4';
  }

  // OGG: OggS
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
    return 'ogg';
  }

  // MP3: ID3 or MPEG frame sync (FF FB / FF F3 / FF F2 / FF E3)
  if (
    (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) ||
    (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
  ) {
    return 'mp3';
  }

  return null;
}

/**
 * Strip HTML tags/control characters, collapse spaces, clamp to 24 chars.
 * @param {unknown} input
 * @returns {string}
 */
export function sanitizeCreator(input) {
  if (typeof input !== 'string') return 'Anonim';
  const cleaned = input
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001f\u007f<>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  return cleaned || 'Anonim';
}

/**
 * Validate sticker duration in seconds (0.2s - 10.0s).
 * @param {unknown} val
 * @returns {number | null}
 */
export function validateDuration(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0.2 || num > 10.0) return null;
  return Math.round(num * 100) / 100;
}

/**
 * Sliding-window IP rate limiter with periodic cleanup.
 * @param {{ max?: number, windowMs?: number }} [opts]
 */
export function createRateLimiter({ max = 5, windowMs = 10 * 60 * 1000 } = {}) {
  const hits = new Map();
  let lastPrune = Date.now();

  return function checkLimit(ip) {
    const now = Date.now();
    if (now - lastPrune > windowMs) {
      for (const [key, timestamps] of hits.entries()) {
        const fresh = timestamps.filter((t) => now - t < windowMs);
        if (fresh.length === 0) hits.delete(key);
        else hits.set(key, fresh);
      }
      lastPrune = now;
    }

    const key = ip || 'unknown';
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    recent.push(now);
    hits.set(key, recent);
    return { allowed: true, retryAfterSec: 0 };
  };
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    const norm = ip.toLowerCase();
    if (norm === '::1' || norm === '::') return true;
    if (norm.startsWith('fe80:') || norm.startsWith('fc') || norm.startsWith('fd')) return true;
    return false;
  }
  return true;
}

const ALLOWED_MYINSTANTS_HOSTS = new Set(['www.myinstants.com', 'myinstants.com']);

/**
 * Strictly validate MyInstants HTTPS URLs and guard against SSRF.
 * @param {string} rawUrl
 * @returns {Promise<URL>}
 */
export async function assertSafeMyinstantsUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL tidak valid.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Hanya URL HTTPS yang diizinkan.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!ALLOWED_MYINSTANTS_HOSTS.has(hostname)) {
    throw new Error('Hanya domain myinstants.com yang diizinkan.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Kredensial pada URL tidak diizinkan.');
  }

  const records = await dns.lookup(hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Host tidak ditemukan.');
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new Error('Akses ke alamat jaringan privat ditolak.');
    }
  }

  return parsed;
}
