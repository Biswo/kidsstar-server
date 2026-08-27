// server/middleware/auth.js
'use strict';
const jwt = require('jsonwebtoken');
const db  = require('../db');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET environment variable is required');

async function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer '))
    return res.status(401).json({ error: 'Missing or invalid Authorization header' });

  const token = header.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const userId  = decoded.sub || decoded.id;
    if (!userId) return res.status(401).json({ error: 'Invalid token' });

    // Always fetch fresh user from DB so role changes take effect immediately
    const user = await db.get('SELECT * FROM users WHERE id=?', userId);
    if (!user) return res.status(401).json({ error: 'User not found' });

    req.user = {
      id:        user.id,
      email:     user.email,
      name:      user.name || user.display_name,
      family_id: user.family_id,
      familyId:  user.family_id,
      slot:      user.slot,
      role:      user.role || 'user',
    };
    next();
  } catch(err) {
    if (err.name === 'TokenExpiredError')
      return res.status(401).json({ error: 'Token expired', code: 'TOKEN_EXPIRED' });
    return res.status(401).json({ error: 'Invalid token' });
  }
}

const protect = requireAuth;
module.exports = { requireAuth, protect, JWT_SECRET };
