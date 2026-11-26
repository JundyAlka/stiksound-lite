export const MAX_VISUAL_BYTES = 25 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

/**
 * Inspect first bytes of a File/Blob to detect true media container.
 * @param {File | Blob} file
 * @returns {Promise<'png' | 'jpeg' | 'webp' | 'gif' | 'mp4' | 'mov' | 'webm' | 'mp3' | 'wav' | 'ogg' | 'm4a' | 'flac' | null>}
 */
export async function detectFileMagic(file) {
  const slice = file.slice(0, 32);
  const buf = new Uint8Array(await slice.arrayBuffer());
  if (buf.length < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return 'png';
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpeg';
  }

  // GIF: GIF87a or GIF89a
  if (
    buf.length >= 6 &&
    buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) && buf[5] === 0x61
  ) {
    return 'gif';
  }

  // RIFF: WebP or WAV
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46
  ) {
    const sub = String.fromCharCode(buf[8], buf[9], buf[10], buf[11]);
    if (sub === 'WEBP') return 'webp';
    if (sub === 'WAVE') return 'wav';
  }

  // WebM / Matroska: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'webm';
  }

  // ISO BMFF (MP4 / MOV / M4A): ....ftyp
  if (buf.length >= 12 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    const brand = String.fromCharCode(buf[8], buf[9], buf[10], buf[11]);
    if (brand === 'qt  ') return 'mov';
    if (brand === 'M4A ' || brand === 'M4B ') return 'm4a';
    return 'mp4';
  }

  // OGG: OggS
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
    return 'ogg';
  }

  // FLAC: fLaC
  if (buf[0] === 0x66 && buf[1] === 0x4c && buf[2] === 0x61 && buf[3] === 0x43) {
    return 'flac';
  }

  // MP3 / AAC ADTS
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return 'mp3';
  if (buf[0] === 0xff && (buf[1] & 0xf0) === 0xf0) {
    // Distinguish ADTS AAC (FF F1 / FF F9) vs MP3 frame sync
    const layer = (buf[1] >> 1) & 0x03;
    return layer === 0 ? 'm4a' : 'mp3';
  }

  return null;
}

export function isVisualKind(kind) {
  return ['png', 'jpeg', 'webp', 'gif', 'mp4', 'mov', 'webm'].includes(kind);
}

export function isAudioOrVideoKind(kind) {
  return ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'mp4', 'mov', 'webm'].includes(kind);
}
