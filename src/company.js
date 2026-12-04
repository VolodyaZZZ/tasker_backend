import { Router } from 'express';
import { query, transaction } from './db.js';
import { imageUpload, replaceImage } from './images.js';
import { HttpError, first, id, optional, page, string } from './validation.js';

export const companyRoutes = Router();

function promotionBody(body = {}) {
  const address = typeof body.address === 'string' ? body.address.trim() : body.address;
  // Источник необязателен: пустой сохраняется как NULL, заполненный проверяется.
  const raw = typeof body.source_url === 'string' ? body.source_url.trim() : body.source_url;
  const source = optional(raw, 'source_url', 2048);
  const url = source === null ? null : URL.parse(source);
  if (source !== null && (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password)) {
    throw new HttpError(400, 'Source URL must use HTTP or HTTPS');
  }
  const dates = ['starts_at', 'ends_at'].map((field) => {
    const value = string(body[field], field, 50);
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) {
      throw new HttpError(400, `Invalid ${field}; use ISO 8601 with a timezone`);
    }
    return value;
  });
  return [
    string(body.title, 'title', 200), string(body.description, 'description', 10000),
    optional(body.conditions, 'conditions', 10000), optional(address, 'address', 500) ?? 'онлайн', url?.href ?? null, ...dates,
    optional(body.reward, 'reward', 200)
  ];
}

// Заблокированная компания видит свой кабинет, но ничего не может менять.
function assertNotBlocked(company) {
  if (company.status === 'blocked') throw new HttpError(403, 'Company blocked');
}

function changePromotion(req, work) {
  return transaction(async (client) => {
    const company = first(await client.query('SELECT status FROM companies WHERE id = $1 FOR NO KEY UPDATE', [req.account.id]));
    assertNotBlocked(company);
    return work(client, company.status);
  });
}

companyRoutes.get('/dashboard', async (req, res) => {
  const [stats, promotions, reviews] = await Promise.all([
    query('SELECT rating, review_count, approved_report_count FROM v_company_stats WHERE company_id = $1', [req.account.id]),
    query(
      `SELECT p.*,
         (SELECT count(*)::int FROM participations pa WHERE pa.promotion_id = p.id) AS participant_count,
         (SELECT count(*)::int FROM reviews r JOIN participations pa ON pa.id = r.participation_id
           WHERE pa.promotion_id = p.id) AS review_count
       FROM promotions p WHERE p.company_id = $1 ORDER BY p.id DESC LIMIT $2 OFFSET $3`,
      [req.account.id, ...page(req.query)]
    ),
    query('SELECT * FROM v_reviews WHERE company_id = $1 ORDER BY created_at DESC, id DESC LIMIT 10', [req.account.id])
  ]);
  res.json({ company: req.account, ...first(stats), report_block_threshold: 3, promotions: promotions.rows, recent_reviews: reviews.rows });
});

// Одобренные администратором жалобы на акции компании. is_public — открывается ли страница акции в каталоге.
companyRoutes.get('/reports', async (req, res) => {
  const { rows } = await query(
    `SELECT r.id, r.reason_type, r.description, r.admin_comment, r.created_at, u.full_name AS reporter_name,
       p.id AS promotion_id, p.title AS promotion_title, p.description AS promotion_description,
       (c.status = 'approved' AND p.status IN ('approved', 'finished')) AS is_public
     FROM reports r JOIN promotions p ON p.id = r.promotion_id JOIN companies c ON c.id = p.company_id
     JOIN users u ON u.id = r.reporter_id
     WHERE p.company_id = $1 AND r.status = 'approved'
     ORDER BY r.created_at DESC, r.id DESC LIMIT $2 OFFSET $3`, [req.account.id, ...page(req.query)]
  );
  res.json(rows);
});

companyRoutes.put('/logo', imageUpload.single('photo'), async (req, res) => {
  res.json({
    logo_path: await replaceImage(req.file, {
      table: 'companies', column: 'logo_path', ownerId: req.account.id, assertAllowed: assertNotBlocked
    })
  });
});

companyRoutes.post('/promotions', async (req, res) => {
  const values = promotionBody(req.body ?? {});
  const result = await changePromotion(req, (client) => client.query(
    `INSERT INTO promotions (company_id, title, description, conditions, address, source_url, starts_at, ends_at, reward)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`, [req.account.id, ...values]
  ));
  res.status(201).json(first(result));
});

companyRoutes.get('/promotions/:id', async (req, res) => {
  res.json(first(await query('SELECT * FROM promotions WHERE id = $1 AND company_id = $2', [
    id(req.params.id), req.account.id
  ])));
});

companyRoutes.put('/promotions/:id', async (req, res) => {
  const values = promotionBody(req.body ?? {});
  const result = await changePromotion(req, (client) => client.query(
    `UPDATE promotions SET title = $3, description = $4, conditions = $5, address = $6,
       source_url = $7, starts_at = $8, ends_at = $9, reward = $10, status = 'draft'
     WHERE id = $1 AND company_id = $2 AND status IN ('draft', 'pending', 'approved', 'rejected')
     RETURNING *`, [id(req.params.id), req.account.id, ...values]
  ));
  res.json(first(result));
});

companyRoutes.post('/promotions/:id/submit', async (req, res) => {
  const result = await changePromotion(req, (client, companyStatus) => {
    if (companyStatus !== 'approved') throw new HttpError(403, 'Company approval required');
    return client.query(
      `UPDATE promotions SET status = 'pending' WHERE id = $1 AND company_id = $2
       AND status IN ('draft', 'rejected') RETURNING *`, [id(req.params.id), req.account.id]
    );
  });
  res.json(first(result));
});

companyRoutes.post('/promotions/:id/finish', async (req, res) => {
  const result = await changePromotion(req, (client) => client.query(
    `UPDATE promotions SET status = 'finished' WHERE id = $1 AND company_id = $2
     AND status = 'approved' RETURNING *`, [id(req.params.id), req.account.id]
  ));
  res.json(first(result));
});

companyRoutes.delete('/promotions/:id', async (req, res) => {
  const result = await changePromotion(req, (client) => client.query(
    "UPDATE promotions SET status = 'hidden' WHERE id = $1 AND company_id = $2 RETURNING id",
    [id(req.params.id), req.account.id]
  ));
  first(result);
  res.sendStatus(204);
});
