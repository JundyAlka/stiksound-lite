import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Rolling FIFO gallery metadata store (max N items, auto-prunes old media files).
 */
export class StickerStore {
  /**
   * @param {{ dataDir: string, uploadsDir: string, maxItems?: number }} opts
   */
  constructor({ dataDir, uploadsDir, maxItems = 50 }) {
    this.dataDir = dataDir;
    this.uploadsDir = uploadsDir;
    this.maxItems = maxItems;
    this.jsonPath = path.join(dataDir, 'recent.json');
    this._lock = Promise.resolve();
    this._items = null;
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.mkdir(this.uploadsDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.jsonPath, 'utf8');
      const parsed = JSON.parse(raw);
      this._items = Array.isArray(parsed) ? parsed.slice(0, this.maxItems) : [];
    } catch {
      this._items = [];
      await this._persist(this._items);
    }
  }

  _withLock(fn) {
    const run = this._lock.then(fn, fn);
    this._lock = run.catch(() => {});
    return run;
  }

  async _persist(items) {
    const tmpPath = `${this.jsonPath}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(items, null, 2), 'utf8');
    await fs.rename(tmpPath, this.jsonPath);
  }

  async getRecent() {
    if (this._items === null) {
      await this.init();
    }
    return this._items.slice(0, this.maxItems);
  }

  /**
   * Prepend a new item, keep at most maxItems, and unlink evicted media files.
   * @param {object} item
   */
  async addItem(item) {
    return this._withLock(async () => {
      if (this._items === null) {
        await this.init();
      }
      const next = [item, ...this._items];
      const kept = next.slice(0, this.maxItems);
      const evicted = next.slice(this.maxItems);

      this._items = kept;
      await this._persist(kept);

      // Asynchronously delete physical files for evicted items
      if (evicted.length > 0) {
        this._cleanupFiles(evicted).catch(() => {});
      }

      return item;
    });
  }

  /**
   * Delete a specific sticker item by id and unlink its physical files.
   * @param {string} id
   * @returns {Promise<boolean>}
   */
  async deleteItem(id) {
    return this._withLock(async () => {
      if (this._items === null) {
        await this.init();
      }
      const idx = this._items.findIndex((x) => x.id === id);
      if (idx === -1) return false;
      const [removed] = this._items.splice(idx, 1);
      await this._persist(this._items);
      this._cleanupFiles([removed]).catch(() => {});
      return true;
    });
  }

  async _cleanupFiles(evictedItems) {
    const tasks = [];
    for (const old of evictedItems) {
      for (const urlField of [old.videoUrl, old.thumbUrl]) {
        if (typeof urlField === 'string' && urlField.startsWith('/uploads/public/')) {
          const base = path.basename(urlField);
          if (/^[a-f0-9]{16}\.(mp4|webm|webp)$/.test(base)) {
            tasks.push(fs.unlink(path.join(this.uploadsDir, base)).catch(() => {}));
          }
        }
      }
    }
    await Promise.all(tasks);
  }

  /**
   * Enforce rolling maxItems, TTL age limit, storage cap, and clean orphaned upload files.
   * @param {{ maxItems?: number, maxAgeHours?: number, maxStorageBytes?: number, protectedFiles?: string[], minOrphanAgeMs?: number }} [opts]
   */
  async prune(opts = {}) {
    return this._withLock(async () => {
      if (this._items === null) {
        await this.init();
      }

      const maxItems = opts.maxItems ?? this.maxItems;
      const maxAgeHours = Number(opts.maxAgeHours) || 0;
      const maxStorageBytes = Number(opts.maxStorageBytes) || 0;
      const minOrphanAgeMs = opts.minOrphanAgeMs ?? 5 * 60 * 1000;
      const protectedSet = new Set(opts.protectedFiles || []);

      const now = Date.now();
      const evicted = [];
      let kept = [...this._items];

      // 1. Age-based TTL expiry
      if (maxAgeHours > 0) {
        const maxAgeMs = maxAgeHours * 3600 * 1000;
        const fresh = [];
        for (const item of kept) {
          const createdMs = Date.parse(item.createdAt);
          if (Number.isFinite(createdMs) && now - createdMs > maxAgeMs) {
            evicted.push(item);
          } else {
            fresh.push(item);
          }
        }
        kept = fresh;
      }

      // 2. Count limit (FIFO keep newest)
      if (maxItems > 0 && kept.length > maxItems) {
        evicted.push(...kept.slice(maxItems));
        kept = kept.slice(0, maxItems);
      }

      // 3. Storage cap (evict oldest first if total media size exceeds budget)
      if (maxStorageBytes > 0 && kept.length > 0) {
        const itemBytesList = await Promise.all(
          kept.map(async (item) => {
            let bytes = 0;
            for (const urlField of [item.videoUrl, item.thumbUrl]) {
              if (typeof urlField === 'string' && urlField.startsWith('/uploads/public/')) {
                try {
                  const st = await fs.stat(path.join(this.uploadsDir, path.basename(urlField)));
                  bytes += st.size;
                } catch {
                  // ignore missing file
                }
              }
            }
            return bytes;
          })
        );

        let totalBytes = itemBytesList.reduce((acc, b) => acc + b, 0);
        while (kept.length > 1 && totalBytes > maxStorageBytes) {
          const oldestItem = kept.pop();
          const oldestBytes = itemBytesList.pop() || 0;
          totalBytes -= oldestBytes;
          evicted.push(oldestItem);
        }
      }

      const changed = evicted.length > 0 || kept.length !== this._items.length;
      if (changed) {
        this._items = kept;
        await this._persist(kept);
      }

      let freedBytes = 0;
      for (const old of evicted) {
        for (const urlField of [old.videoUrl, old.thumbUrl]) {
          if (typeof urlField === 'string' && urlField.startsWith('/uploads/public/')) {
            const base = path.basename(urlField);
            if (/^[a-f0-9]{16}\.(mp4|webm|webp)$/.test(base)) {
              const p = path.join(this.uploadsDir, base);
              try {
                const st = await fs.stat(p);
                freedBytes += st.size;
              } catch {
                // ignore
              }
              await fs.unlink(p).catch(() => {});
            }
          }
        }
      }

      // 4. Clean up orphan media files & stale sponsor banners
      const referenced = new Set(protectedSet);
      for (const item of kept) {
        for (const urlField of [item.videoUrl, item.thumbUrl]) {
          if (typeof urlField === 'string' && urlField.startsWith('/uploads/public/')) {
            referenced.add(path.basename(urlField));
          }
        }
      }

      let removedOrphans = 0;
      try {
        const files = await fs.readdir(this.uploadsDir);
        for (const f of files) {
          if (f === '.gitkeep' || referenced.has(f)) continue;
          if (!/^([a-f0-9]{16}|sponsor-ad-[a-f0-9]{8})\.(mp4|webm|webp|png|jpg)$/.test(f)) continue;
          const fp = path.join(this.uploadsDir, f);
          try {
            const st = await fs.stat(fp);
            if (st.isFile() && now - st.mtimeMs >= minOrphanAgeMs) {
              await fs.unlink(fp);
              freedBytes += st.size;
              removedOrphans++;
            }
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore readdir failure
      }

      return {
        removedItems: evicted.length,
        removedOrphans,
        freedBytes
      };
    });
  }
}
