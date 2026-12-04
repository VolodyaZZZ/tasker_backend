import multer from 'multer';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { transaction } from './db.js';
import { HttpError, first } from './validation.js';

export const uploadsDir = resolve(process.env.UPLOADS_DIR || 'uploads');

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 }
});

async function squareWebp(buffer) {
  const source = sharp(buffer, { limitInputPixels: 20000000 });
  try {
    const { format } = await source.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format)) throw new Error();
    return await source.rotate().resize(512, 512, { fit: 'cover' }).webp().toBuffer();
  } catch {
    throw new HttpError(400, 'Photo must be a valid JPG, PNG or WebP image');
  }
}

// Файл лежит на диске, в БД только путь. table и column задаются кодом, не пользователем.
export async function replaceImage(file, { table, column, ownerId, assertAllowed = () => {} }) {
  if (!file) throw new HttpError(400, 'Photo is required');
  const image = await squareWebp(file.buffer);
  const filename = `${randomUUID()}.webp`;
  const path = `/uploads/${filename}`;
  await writeFile(join(uploadsDir, filename), image, { flag: 'wx' });

  const previous = await transaction(async (client) => {
    const row = first(await client.query(`SELECT * FROM ${table} WHERE id = $1 FOR NO KEY UPDATE`, [ownerId]));
    assertAllowed(row);
    await client.query(`UPDATE ${table} SET ${column} = $2 WHERE id = $1`, [ownerId, path]);
    return row[column];
  }).catch(async (error) => {
    await unlink(join(uploadsDir, filename)).catch(() => {});
    throw error;
  });
  if (previous) await unlink(join(uploadsDir, basename(previous))).catch(() => {});
  return path;
}
