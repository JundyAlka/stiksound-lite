import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const DEFAULT_CONFIG = {
  galleryMaxItems: 50,
  galleryTtlHours: 72,
  galleryMaxStorageMb: 50,
  allowPublicDelete: true,
  defaultPublishOn: true,
  showDonateButton: true,
  galleryAlertText:
    '⚠️ Bantu hapus jika menemukan stiker jomok atau tidak pantas. ☠️💨 Sebarkan doksli kalian, Salam Pemburu Meme!! 🗿🤙',
  adEnabled: false,
  adDurationSec: 7,
  adTitle: 'Sponsor StikSound Lite',
  adText: 'Tunggu sebentar, stiker bersuaramu sedang disiapkan untuk diunduh...',
  adImageUrl: '',
  adLinkUrl: '',
  adCtaText: 'Mau, Klaim Gratis Sekarang ✨'
};

const EVENT_LABELS = {
  visit: 'Membuka Web StikSound',
  upload_visual: 'Upload Gambar / GIF / Video',
  upload_audio: 'Upload / Rekam Suara',
  export_mp4: 'Ekspor Stiker Video MP4',
  export_webp: 'Ekspor Stiker WebP',
  publish: 'Bagikan Stiker ke Galeri',
  play_gallery: 'Putar Stiker di Galeri',
  delete_gallery: 'Hapus Stiker dari Galeri',
  ad_view: 'Melihat Pop-up Iklan Timer',
  ad_click: 'Klik Tautan Iklan Sponsor'
};

function maskIp(ip) {
  if (!ip || ip === 'unknown') return 'anon';
  const clean = ip.replace('::ffff:', '');
  const parts = clean.split('.');
  if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`;
  return clean.slice(0, 8) + '…';
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 32).toString('hex');
}

export class AdminService {
  /**
   * @param {{ dataDir: string, uploadsDir: string, adminPassword?: string }} opts
   */
  constructor({ dataDir, uploadsDir, adminPassword }) {
    this.dataDir = dataDir;
    this.uploadsDir = uploadsDir;
    this.configPath = path.join(dataDir, 'config.json');
    this.statsPath = path.join(dataDir, 'stats.json');
    this.defaultPassword = adminPassword || process.env.ADMIN_PASSWORD || '';
    this.secret = crypto.randomBytes(32).toString('hex');

    this.config = { ...DEFAULT_CONFIG };
    this.authRecord = null; // { salt, hash }

    this.counters = {
      visits: 0,
      visualUploads: 0,
      audioUploads: 0,
      mp4Exports: 0,
      webpExports: 0,
      publishes: 0,
      galleryPlays: 0,
      galleryDeletes: 0,
      adViews: 0,
      adClicks: 0
    };
    this.startedAt = new Date().toISOString();
    this.hourlyBuckets = {}; // 'YYYY-MM-DD HH:00' -> { visits, uploads, exports, ads }
    this.recentEvents = [];
    this.activeVisitors = new Map(); // ip -> lastSeenMs
    this._saveTimer = null;
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.mkdir(this.uploadsDir, { recursive: true });

    try {
      const rawCfg = await fs.readFile(this.configPath, 'utf8');
      const parsed = JSON.parse(rawCfg);
      const { _auth, ...publicCfg } = parsed;
      this.config = { ...DEFAULT_CONFIG, ...publicCfg };
      if (_auth && _auth.salt && _auth.hash) {
        this.authRecord = _auth;
      }
    } catch {
      // config.json not yet created; will be initialized below
      this.config = { ...DEFAULT_CONFIG };
    }

    if (!this.authRecord) {
      const initialPass = this.defaultPassword || (process.env.NODE_ENV === 'test' ? 'test-admin-secret-pass' : crypto.randomBytes(8).toString('hex'));
      const salt = crypto.randomBytes(16).toString('hex');
      this.authRecord = { salt, hash: hashPassword(initialPass, salt) };
      await this._saveConfig();
      if (!this.defaultPassword && process.env.NODE_ENV !== 'test') {
        console.warn(`[StikSound] ⚠️ ADMIN_PASSWORD belum diatur. Password awal dibuat acak: ${initialPass} (Atur ADMIN_PASSWORD di .env atau ubah di menu admin)`);
      }
    }

    try {
      const rawStats = await fs.readFile(this.statsPath, 'utf8');
      const parsed = JSON.parse(rawStats);
      if (parsed.counters) {
        this.counters = { ...this.counters, ...parsed.counters };
      }
      if (parsed.startedAt) {
        this.startedAt = parsed.startedAt;
      }
      if (parsed.hourlyBuckets && typeof parsed.hourlyBuckets === 'object') {
        this.hourlyBuckets = parsed.hourlyBuckets;
      }
      if (Array.isArray(parsed.recentEvents)) {
        this.recentEvents = parsed.recentEvents.slice(0, 80);
      }
    } catch {
      await this._saveStats();
    }
  }

  async _saveConfig() {
    const tmp = `${this.configPath}.tmp`;
    const payload = { ...this.config, _auth: this.authRecord };
    await fs.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
    await fs.rename(tmp, this.configPath);
  }

  async _saveStats() {
    const tmp = `${this.statsPath}.tmp`;
    const payload = {
      startedAt: this.startedAt,
      counters: this.counters,
      hourlyBuckets: this.hourlyBuckets,
      recentEvents: this.recentEvents.slice(0, 80)
    };
    await fs.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
    await fs.rename(tmp, this.statsPath);
  }

  _scheduleSaveStats() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this._saveStats().catch(() => {});
    }, 3500);
    this._saveTimer.unref?.();
  }

  verifyPassword(inputPassword) {
    if (typeof inputPassword !== 'string' || !this.authRecord) return false;
    const candidateHex = hashPassword(inputPassword, this.authRecord.salt);
    const a = Buffer.from(candidateHex, 'hex');
    const b = Buffer.from(this.authRecord.hash, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  createSessionToken() {
    const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const payload = `${exp}.${crypto.randomBytes(8).toString('hex')}`;
    const sig = crypto.createHmac('sha256', this.secret).update(payload).digest('hex');
    return `${payload}.${sig}`;
  }

  verifySessionToken(token) {
    if (typeof token !== 'string') return false;
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const [expStr, nonce, sig] = parts;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Date.now() > exp) return false;
    const expected = crypto.createHmac('sha256', this.secret).update(`${expStr}.${nonce}`).digest('hex');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  isAuthenticated(req) {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      if (this.verifySessionToken(authHeader.slice(7).trim())) return true;
    }
    const cookieHeader = req.headers.cookie || '';
    const match = cookieHeader.match(/(?:^|;\s*)stiksound_admin=([^;]+)/);
    if (match && this.verifySessionToken(decodeURIComponent(match[1]))) {
      return true;
    }
    return false;
  }

  getPublicConfig() {
    return { ...this.config };
  }

  async updateConfig(patch = {}) {
    if (patch.galleryMaxItems !== undefined) {
      const n = Number(patch.galleryMaxItems);
      if (Number.isFinite(n)) this.config.galleryMaxItems = Math.max(5, Math.min(100, Math.round(n)));
    }
    if (patch.galleryTtlHours !== undefined) {
      const h = Number(patch.galleryTtlHours);
      if (Number.isFinite(h)) {
        const clamped = Math.max(0, Math.min(168, Math.round(h)));
        this.config.galleryTtlHours = clamped > 0 && clamped < 6 ? 6 : clamped;
      }
    }
    if (patch.galleryMaxStorageMb !== undefined) {
      const mb = Number(patch.galleryMaxStorageMb);
      if (Number.isFinite(mb)) this.config.galleryMaxStorageMb = Math.max(10, Math.min(200, Math.round(mb)));
    }
    if (typeof patch.allowPublicDelete === 'boolean') this.config.allowPublicDelete = patch.allowPublicDelete;
    if (typeof patch.defaultPublishOn === 'boolean') this.config.defaultPublishOn = patch.defaultPublishOn;
    if (typeof patch.showDonateButton === 'boolean') this.config.showDonateButton = patch.showDonateButton;
    if (typeof patch.galleryAlertText === 'string') {
      this.config.galleryAlertText = patch.galleryAlertText.replace(/<[^>]*>/g, '').trim().slice(0, 240);
    }
    if (typeof patch.adEnabled === 'boolean') this.config.adEnabled = patch.adEnabled;
    if (patch.adDurationSec !== undefined) {
      const d = Number(patch.adDurationSec);
      if (Number.isFinite(d)) this.config.adDurationSec = Math.max(5, Math.min(15, Math.round(d)));
    }
    if (typeof patch.adTitle === 'string') {
      this.config.adTitle = patch.adTitle.replace(/<[^>]*>/g, '').trim().slice(0, 60) || 'Sponsor StikSound';
    }
    if (typeof patch.adText === 'string') {
      this.config.adText = patch.adText.replace(/<[^>]*>/g, '').trim().slice(0, 220);
    }
    if (typeof patch.adImageUrl === 'string') {
      this.config.adImageUrl = patch.adImageUrl.trim().slice(0, 300);
    }
    if (typeof patch.adLinkUrl === 'string') {
      const link = patch.adLinkUrl.trim().slice(0, 300);
      this.config.adLinkUrl = /^https?:\/\//i.test(link) ? link : '';
    }
    if (typeof patch.adCtaText === 'string') {
      this.config.adCtaText = patch.adCtaText.replace(/<[^>]*>/g, '').trim().slice(0, 60) || 'Mau, Klaim Gratis Sekarang ✨';
    }
    if (typeof patch.newPassword === 'string' && patch.newPassword.trim().length >= 6) {
      const salt = crypto.randomBytes(16).toString('hex');
      this.authRecord = { salt, hash: hashPassword(patch.newPassword.trim(), salt) };
    }

    await this._saveConfig();
    return this.getPublicConfig();
  }

  trackEvent(type, detail = '', ip = 'unknown') {
    const now = Date.now();
    this.activeVisitors.set(ip || 'unknown', now);

    switch (type) {
      case 'visit': this.counters.visits++; break;
      case 'upload_visual': this.counters.visualUploads++; break;
      case 'upload_audio': this.counters.audioUploads++; break;
      case 'export_mp4': this.counters.mp4Exports++; break;
      case 'export_webp': this.counters.webpExports++; break;
      case 'publish': this.counters.publishes++; break;
      case 'play_gallery': this.counters.galleryPlays++; break;
      case 'delete_gallery': this.counters.galleryDeletes++; break;
      case 'ad_view': this.counters.adViews++; break;
      case 'ad_click': this.counters.adClicks++; break;
      default: return;
    }

    const nowIso = new Date(now).toISOString();
    const hourKey = `${nowIso.slice(0, 10)} ${nowIso.slice(11, 13)}:00`;
    if (!this.hourlyBuckets[hourKey]) {
      this.hourlyBuckets[hourKey] = { visits: 0, uploads: 0, exports: 0, ads: 0 };
    }
    const bucket = this.hourlyBuckets[hourKey];
    if (type === 'visit') bucket.visits++;
    else if (type === 'upload_visual' || type === 'upload_audio') bucket.uploads++;
    else if (type === 'export_mp4' || type === 'export_webp') bucket.exports++;
    else if (type === 'ad_view' || type === 'ad_click') bucket.ads++;

    // Keep only newest 24 hourly buckets
    const keys = Object.keys(this.hourlyBuckets).sort();
    while (keys.length > 24) {
      const old = keys.shift();
      delete this.hourlyBuckets[old];
    }

    const safeDetail = typeof detail === 'string'
      ? detail.replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 64)
      : '';

    this.recentEvents.unshift({
      id: crypto.randomBytes(4).toString('hex'),
      time: nowIso,
      type,
      label: EVENT_LABELS[type] || type,
      detail: safeDetail,
      ipMask: maskIp(ip)
    });
    if (this.recentEvents.length > 80) {
      this.recentEvents.length = 80;
    }
    this._scheduleSaveStats();
  }

  async resetStats() {
    for (const k of Object.keys(this.counters)) {
      this.counters[k] = 0;
    }
    this.startedAt = new Date().toISOString();
    this.hourlyBuckets = {};
    this.recentEvents = [];
    await this._saveStats();
  }

  getAnalyticsReport(gallery = []) {
    const c = this.counters;
    const totalUploads = c.visualUploads + c.audioUploads;
    const totalExports = c.mp4Exports + c.webpExports;
    const uploadRatePct = c.visits > 0 ? Math.min(100, Math.round((c.visualUploads / c.visits) * 100)) : 0;
    const exportConvPct = c.visualUploads > 0 ? Math.min(100, Math.round((totalExports / c.visualUploads) * 100)) : 0;
    const shareRatePct = c.mp4Exports > 0 ? Math.min(100, Math.round((c.publishes / c.mp4Exports) * 100)) : 0;
    const adCtrPct = c.adViews > 0 ? Math.min(100, Math.round((c.adClicks / c.adViews) * 1000) / 10) : 0;
    const mp4SharePct = totalExports > 0 ? Math.round((c.mp4Exports / totalExports) * 100) : 100;

    // Top creators in active gallery
    const creatorMap = {};
    let animatedCount = 0;
    let totalDur = 0;
    for (const item of gallery) {
      const name = item.creator || 'Anonim';
      creatorMap[name] = (creatorMap[name] || 0) + 1;
      if (item.isAnimated) animatedCount++;
      totalDur += Number(item.durationSec) || 0;
    }
    const topCreators = Object.entries(creatorMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({ name, count }));

    const avgDurationSec = gallery.length > 0 ? Math.round((totalDur / gallery.length) * 10) / 10 : 0;

    const hourly = Object.entries(this.hourlyBuckets)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-12)
      .map(([hour, data]) => ({ hour: hour.slice(11), fullHour: hour, ...data }));

    return {
      startedAt: this.startedAt,
      totalUploads,
      totalExports,
      uploadRatePct,
      exportConvPct,
      shareRatePct,
      adCtrPct,
      mp4SharePct,
      avgDurationSec,
      animatedCount,
      staticCount: Math.max(0, gallery.length - animatedCount),
      topCreators,
      hourly
    };
  }

  getOnlineCount() {
    const now = Date.now();
    const windowMs = 2 * 60 * 1000;
    let count = 0;
    for (const [ip, seenAt] of this.activeVisitors.entries()) {
      if (now - seenAt <= windowMs) count++;
      else this.activeVisitors.delete(ip);
    }
    return count;
  }

  async getVpsHealth() {
    const mem = process.memoryUsage();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;

    let uploadsCount = 0;
    let uploadsBytes = 0;
    try {
      const files = await fs.readdir(this.uploadsDir);
      for (const f of files) {
        if (f === '.gitkeep') continue;
        try {
          const st = await fs.stat(path.join(this.uploadsDir, f));
          if (st.isFile()) {
            uploadsCount++;
            uploadsBytes += st.size;
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }

    return {
      hostname: os.hostname(),
      platform: `${os.type()} ${os.release()} (${os.arch()})`,
      nodeVersion: process.version,
      appUptimeSec: Math.floor(process.uptime()),
      osUptimeSec: Math.floor(os.uptime()),
      processRamMb: Math.round((mem.rss / 1048576) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / 1048576) * 10) / 10,
      sysTotalRamMb: Math.round(totalMem / 1048576),
      sysUsedRamMb: Math.round(usedMem / 1048576),
      sysRamPct: Math.round((usedMem / Math.max(1, totalMem)) * 100),
      cpuCores: os.cpus()?.length || 1,
      cpuModel: os.cpus()?.[0]?.model || 'Virtual CPU',
      loadAvg: os.loadavg().map((n) => Math.round(n * 100) / 100),
      uploadsCount,
      uploadsSizeKb: Math.round(uploadsBytes / 1024)
    };
  }
}
