import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query } from './db.js';
import { HttpError, bin, email, optional, password, string } from './validation.js';

const selectUser = 'id, email, role, full_name, phone, avatar_path';
const selectCompany = 'id, email, name, bin, contact_phone, status, logo_path';
const dummyHash = bcrypt.hashSync('invalid-account-password', 12);

export const authRoutes = Router();

function session(account, role) {
  return {
    token: jwt.sign({ role }, process.env.JWT_SECRET, {
      algorithm: 'HS256', subject: String(account.id), expiresIn: '2h', issuer: 'tasker'
    }),
    account: { ...account, role }
  };
}

async function assertEmailFree(address, table) {
  const { rowCount } = await query(`SELECT 1 FROM ${table} WHERE email = $1`, [address]);
  if (rowCount) throw new HttpError(409, 'Record already exists');
}

authRoutes.post('/register/user', async (req, res) => {
  const body = req.body ?? {};
  await assertEmailFree(email(body.email), 'companies');
  const values = [email(body.email), string(body.full_name, 'full_name', 150), optional(body.phone, 'phone', 20)];
  const hash = await bcrypt.hash(password(body.password), 12);
  const { rows: [account] } = await query(
    `INSERT INTO users (email, full_name, phone, password_hash)
     VALUES ($1, $2, $3, $4) RETURNING ${selectUser}`, [...values, hash]
  );
  res.status(201).json(session(account, 'user'));
});

authRoutes.post('/register/company', async (req, res) => {
  const body = req.body ?? {};
  await assertEmailFree(email(body.email), 'users');
  const values = [
    email(body.email), string(body.name, 'name', 200), bin(body.bin),
    optional(body.contact_phone, 'contact_phone', 20)
  ];
  const hash = await bcrypt.hash(password(body.password), 12);
  const { rows: [account] } = await query(
    `INSERT INTO companies (email, name, bin, contact_phone, password_hash)
     VALUES ($1, $2, $3, $4, $5) RETURNING ${selectCompany}`, [...values, hash]
  );
  res.status(201).json(session(account, 'company'));
});

authRoutes.post('/login', async (req, res) => {
  const body = req.body ?? {};
  const address = email(body.email);
  const secret = password(body.password);

  // Роль определяется по аккаунту: сначала users (user/admin), затем companies.
  const { rows: [userRecord] } = await query(
    `SELECT ${selectUser}, password_hash FROM users WHERE email = $1`, [address]
  );
  const { rows: [companyRecord] } = await query(
    `SELECT ${selectCompany}, password_hash FROM companies WHERE email = $1`, [address]
  );

  // Пароль сверяется с каждой найденной записью (или с фиктивным хешем, если записей нет),
  // чтобы время ответа не выдавало, где зарегистрирован email.
  const candidates = [
    userRecord && { record: userRecord, role: userRecord.role },
    companyRecord && { record: companyRecord, role: 'company' }
  ].filter(Boolean);
  let match = null;
  for (const candidate of candidates.length ? candidates : [{ record: null }]) {
    if (await bcrypt.compare(secret, candidate.record?.password_hash ?? dummyHash) && candidate.record) {
      match = candidate;
      break;
    }
  }
  if (!match) throw new HttpError(401, 'Invalid credentials');

  const { password_hash, ...account } = match.record;
  res.json(session(account, match.role));
});

function readClaims(req) {
  const header = req.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return null;
  try {
    return jwt.verify(header.slice(7), process.env.JWT_SECRET, { algorithms: ['HS256'], issuer: 'tasker' });
  } catch {
    return null;
  }
}

// Для публичных маршрутов: кто смотрит (роль и id) или null (гость, плохой токен).
export function viewer(req) {
  const claims = readClaims(req);
  return claims ? { role: claims.role, id: Number(claims.sub) } : null;
}

// Для публичных маршрутов: id вошедшего участника или null (гость, другая роль, плохой токен).
export function viewerUserId(req) {
  const claims = readClaims(req);
  return claims?.role === 'user' ? Number(claims.sub) : null;
}

export function requireRole(...roles) {
  return async (req, res, next) => {
    const claims = readClaims(req);
    if (!claims) throw new HttpError(401, 'Invalid or missing token');
    if (!roles.includes(claims.role)) throw new HttpError(403, 'Access denied');
    const { rows: [account] } = claims.role === 'company'
      ? await query(`SELECT ${selectCompany} FROM companies WHERE id = $1`, [claims.sub])
      : await query(`SELECT ${selectUser} FROM users WHERE id = $1 AND role = $2`, [claims.sub, claims.role]);
    if (!account) throw new HttpError(401, 'Account unavailable');
    req.account = { ...account, role: claims.role };
    next();
  };
}
