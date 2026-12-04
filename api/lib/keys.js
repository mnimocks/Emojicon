const crypto = require('crypto');

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

function makeToken() {
  return 'gk_' + crypto.randomBytes(24).toString('hex');
}

function bearerToken(header) {
  const value = String(header || '');
  const match = value.match(/^Bearer\s+(\S+)\s*$/i);
  return match ? match[1] : '';
}

module.exports = { hashToken, makeToken, bearerToken };
