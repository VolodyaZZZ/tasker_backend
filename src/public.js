import { Router } from 'express';
import { viewer, viewerUserId } from './auth.js';
import { query } from './db.js';
import { first, id, optional, page } from './validation.js';

export const publicRoutes = Router();

export const publicPromotion = `c.status = 'approved' AND p.status IN ('approved', 'finished')`;
const promotionDetails = `p.*, c.name AS company_name, s.rating, s.review_count,
  (c.status = 'blocked') AS company_blocked, (${publicPromotion}) AS is_public`;

// Компания видна всем, пока одобрена. Заблокированная — только участнику, который уже участвовал
// в какой-либо её акции или жаловался на неё. viewer — номер параметра с id участника (NULL у гостя).
const visibleCompany = (viewer) => `(c.status = 'approved' OR (c.status = 'blocked' AND EXISTS (
  SELECT 1 FROM promotions own WHERE own.company_id = c.id AND (
    EXISTS (SELECT 1 FROM participations pa WHERE pa.promotion_id = own.id AND pa.user_id = $${viewer}::int)
    OR EXISTS (SELECT 1 FROM reports rp WHERE rp.promotion_id = own.id AND rp.reporter_id = $${viewer}::int)
  ))))`;
const visiblePromotion = (viewer) => `${visibleCompany(viewer)} AND p.status IN ('approved', 'finished')`;

publicRoutes.get('/promotions', async (req, res) => {
  const search = optional(req.query.q, 'q', 200);
  const company = req.query.company_id === undefined ? null : id(req.query.company_id);
  const { rows } = await query(
    `SELECT ${promotionDetails} FROM promotions p JOIN companies c ON c.id = p.company_id
     JOIN v_company_stats s ON s.company_id = c.id
     WHERE c.status = 'approved' AND p.status = 'approved'
       AND (p.starts_at IS NULL OR p.starts_at <= now()) AND (p.ends_at IS NULL OR p.ends_at > now())
       AND ($1::text IS NULL OR strpos(lower(p.title), lower($1)) > 0)
       AND ($2::int IS NULL OR p.company_id = $2)
     ORDER BY p.id DESC LIMIT $3 OFFSET $4`, [search, company, ...page(req.query)]
  );
  res.json(rows);
});

// По прямой ссылке, помимо публичных, таск открывается администратору, компании-владельцу
// и участнику, который в нём участвовал или жаловался на него. В каталоге такие таски не видны.
publicRoutes.get('/promotions/:id', async (req, res) => {
  const who = viewer(req);
  res.json(first(await query(
    `SELECT ${promotionDetails} FROM promotions p JOIN companies c ON c.id = p.company_id
     JOIN v_company_stats s ON s.company_id = c.id
     WHERE p.id = $1 AND (
       (${visiblePromotion(2)})
       OR EXISTS (SELECT 1 FROM participations pa WHERE pa.promotion_id = p.id AND pa.user_id = $2::int)
       OR EXISTS (SELECT 1 FROM reports rp WHERE rp.promotion_id = p.id AND rp.reporter_id = $2::int)
       OR p.company_id = $3::int
       OR $4::boolean
     )`, [id(req.params.id), viewerUserId(req), who?.role === 'company' ? who.id : null, who?.role === 'admin']
  )));
});

publicRoutes.get('/companies/:id', async (req, res) => {
  res.json(first(await query(
    `SELECT c.id, c.name, c.bin, c.contact_phone, s.rating, s.review_count
     FROM companies c JOIN v_company_stats s ON s.company_id = c.id
     WHERE c.id = $1 AND ${visibleCompany(2)}`, [id(req.params.id), viewerUserId(req)]
  )));
});

for (const [resource, key] of [['promotions', 'promotion_id'], ['companies', 'company_id']]) {
  publicRoutes.get(`/${resource}/:id/reviews`, async (req, res) => {
    const { rows } = await query(
      `SELECT r.id, r.rating, r.comment, r.photo_path, r.created_at, r.author_name, r.promotion_id, r.promotion_title
       FROM v_reviews r JOIN promotions p ON p.id = r.promotion_id JOIN companies c ON c.id = r.company_id
       WHERE r.${key} = $1 AND ${visiblePromotion(4)}
       ORDER BY r.created_at DESC, r.id DESC LIMIT $2 OFFSET $3`, [id(req.params.id), ...page(req.query), viewerUserId(req)]
    );
    res.json(rows);
  });
}
