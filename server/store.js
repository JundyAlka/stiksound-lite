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
}
