import { Router } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { query, transaction } from './db.js';
import { imageUpload, replaceImage, uploadsDir } from './images.js';
import { publicPromotion } from './public.js';
import { HttpError, choice, first, id, page, rating, string } from './validation.js';

export const userRoutes = Router();
export { uploadsDir };
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 2, fieldSize: 12000 }
});
const reportReasons = [
  'reward_not_given', 'impossible_requirements', 'personal_data_collection', 'suspected_fraud',
  'branch_closed_or_missing', 'wrong_reward_info', 'other'
];

userRoutes.get('/dashboard', async (req, res) => {
  const pagination = [req.account.id, ...page(req.query)];
  const [activity, reports, counts] = await Promise.all([
    query(`SELECT pt.id AS participation_id, pt.joined_at, pt.promotion_id, p.title AS promotion_title,
                  c.name AS company_name, r.id AS review_id, r.rating, r.comment, r.photo_path
           FROM participations pt JOIN promotions p ON p.id = pt.promotion_id
           JOIN companies c ON c.id = p.company_id
           LEFT JOIN reviews r ON r.participation_id = pt.id
           WHERE pt.user_id = $1 ORDER BY pt.joined_at DESC, pt.id DESC LIMIT $2 OFFSET $3`, pagination),
    query(`SELECT rp.id, rp.promotion_id, rp.reason_type, rp.description, rp.status, rp.admin_comment, rp.created_at,
                  p.title AS promotion_title, p.description AS promotion_description, c.name AS company_name
           FROM reports rp JOIN promotions p ON p.id = rp.promotion_id
           JOIN companies c ON c.id = p.company_id
           WHERE rp.reporter_id = $1 ORDER BY rp.id DESC LIMIT $2 OFFSET $3`, pagination),
    query(`SELECT count(*)::integer AS participation_count, count(r.id)::integer AS review_count,
                  (SELECT count(*)::integer FROM reports WHERE reporter_id = $1) AS report_count
           FROM participations pt LEFT JOIN reviews r ON r.participation_id = pt.id WHERE pt.user_id = $1`, [req.account.id])
  ]);
  res.json({ user: req.account, ...first(counts), activity: activity.rows, reports: reports.rows });
});

userRoutes.put('/avatar', imageUpload.single('photo'), async (req, res) => {
  res.json({ avatar_path: await replaceImage(req.file, { table: 'users', column: 'avatar_path', ownerId: req.account.id }) });
});

async function lockPublicPromotion(client, promotionId, startedOnly) {
  first(await client.query(
    `SELECT c.id FROM companies c
     WHERE c.status = 'approved' AND c.id = (SELECT company_id FROM promotions WHERE id = $1)
     FOR SHARE`, [promotionId]
  ));
  first(await client.query(
    `SELECT p.id FROM promotions p JOIN companies c ON c.id = p.company_id
     WHERE p.id = $1 AND ${publicPromotion}
       AND (NOT $2::boolean OR p.starts_at IS NULL OR p.starts_at <= now())
     FOR SHARE OF p`, [promotionId, startedOnly]
  ));
}

userRoutes.post('/promotions/:id/reviews', upload.single('photo'), async (req, res) => {
  const promotionId = id(req.params.id);
  const score = rating(req.body?.rating);
  const comment = string(req.body?.comment, 'comment', 3000);
  if (!req.file) throw new HttpError(400, 'Participation photo is required');

  const photo = sharp(req.file.buffer, { limitInputPixels: 20000000 });
  let image;
  try {
    const metadata = await photo.metadata();
    if (!['jpeg', 'png', 'webp'].includes(metadata.format)) throw new Error();
    image = await photo.rotate().resize(2000, 2000, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
  } catch {
    throw new HttpError(400, 'Photo must be a valid JPG, PNG or WebP image');
  }

  const filename = `${randomUUID()}.webp`;
  const path = join(uploadsDir, filename);
  let photoWritten = false;
  const result = await transaction(async (client) => {
    await lockPublicPromotion(client, promotionId, true);
    const values = [req.account.id, promotionId];
    await client.query(
      `INSERT INTO participations (user_id, promotion_id) VALUES ($1, $2)
       ON CONFLICT (user_id, promotion_id) DO NOTHING`, values
    );
    const review = first(await client.query(
      `INSERT INTO reviews (participation_id, rating, comment, photo_path)
       SELECT id, $3, $4, $5 FROM participations WHERE user_id = $1 AND promotion_id = $2 RETURNING *`,
      [...values, score, comment, `/uploads/${filename}`]
    ));
    await writeFile(path, image, { flag: 'wx' });
    photoWritten = true;
    return review;
  }).catch(async (error) => {
    if (photoWritten) await unlink(path).catch(() => {});
    throw error;
  });
  res.status(201).json(result);
});

// Участник может изменить свою жалобу, пока администратор её не рассмотрел.
userRoutes.put('/promotions/:id/reports', async (req, res) => {
  const promotionId = id(req.params.id);
  const body = req.body ?? {};
  const reason = choice(body.reason_type, 'reason_type', reportReasons);
  const description = string(body.description, 'description', 5000, 10);
  res.json(first(await query(
    `UPDATE reports SET reason_type = $3, description = $4
     WHERE promotion_id = $1 AND reporter_id = $2 AND status = 'open' RETURNING *`,
    [promotionId, req.account.id, reason, description]
  )));
});

userRoutes.post('/promotions/:id/reports', async (req, res) => {
  const promotionId = id(req.params.id);
  const body = req.body ?? {};
  const reason = choice(body.reason_type, 'reason_type', reportReasons);
  const description = string(body.description, 'description', 5000, 10);
  const report = await transaction(async (client) => {
    await lockPublicPromotion(client, promotionId, false);
    return first(await client.query(
      `INSERT INTO reports (promotion_id, reporter_id, reason_type, description)
       VALUES ($1, $2, $3, $4) RETURNING *`, [promotionId, req.account.id, reason, description]
    ));
  });
  res.status(201).json(report);
});
