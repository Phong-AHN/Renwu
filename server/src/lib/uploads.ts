import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

/** Where attachments live: UPLOAD_DIR, else the Railway volume, else server/uploads (dev). */
export const UPLOAD_DIR = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : process.env.RAILWAY_VOLUME_MOUNT_PATH
    ? path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'uploads')
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/** A collision-safe stored filename that keeps a short original extension. */
export function storedName(originalName: string) {
  const ext = path.extname(originalName).slice(0, 12).replace(/[^.\w-]/g, '');
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
}
