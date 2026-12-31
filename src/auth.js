'use strict';

const crypto = require('node:crypto');

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string' || !storedHash.includes(':')) {
    return false;
  }
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  try {
    const actualHex = crypto.scryptSync(password, salt, 64).toString('hex');
    const a = Buffer.from(actualHex, 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function normalizeQuestionHash(body, options) {
  const cleanBody = String(body || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const cleanOpts = (Array.isArray(options) ? options : [])
    .map(o => String(o || '').toLowerCase().replace(/\s+/g, ' ').trim())
    .sort()
    .join('|');
  return sha256(`${cleanBody}::${cleanOpts}`);
}

function seededShuffle(items, seedStr) {
  const arr = [...items];
  let seed = 0;
  const h = sha256(seedStr);
  for (let i = 0; i < 8; i++) {
    seed = (seed * 31 + h.charCodeAt(i)) >>> 0;
  }
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function parseCookie(cookieHeader, name) {
  if (!cookieHeader) return '';
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

module.exports = {
  hashPassword,
  verifyPassword,
  sha256,
  generateToken,
  normalizeQuestionHash,
  seededShuffle,
  parseCookie,
};
