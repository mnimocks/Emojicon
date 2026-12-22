// Cleanup and polish: favorites merge, password reset wiring, vercel.json
// blocking and headers, Tailwind build, and the Account / Escape / SEO bits.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Favorites = require('../lib/favorites');
const PasswordReset = require('../lib/password-reset');

const ROOT = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');

test('mergeFavoriteKeys unions local and cloud favorites without duplicates', () => {
  assert.deepEqual(
    Favorites.mergeFavoriteKeys(['fa-solid fa-heart', '😀'], ['😀', '©']),
    ['😀', '©', 'fa-solid fa-heart']
  );
  assert.deepEqual(Favorites.mergeFavoriteKeys([], ['a']), ['a']);
  assert.deepEqual(Favorites.mergeFavoriteKeys(['a'], []), ['a']);
  assert.deepEqual(Favorites.mergeFavoriteKeys(null, undefined), []);
});

test('iconlyFavorites stays readable, including damaged JSON', () => {
  assert.equal(Favorites.STORAGE_KEY, 'iconlyFavorites');
  assert.deepEqual(Favorites.parseStoredFavorites('["😀","fa-solid fa-star"]'), ['😀', 'fa-solid fa-star']);
  assert.deepEqual(Favorites.parseStoredFavorites('not-json'), []);
  assert.deepEqual(Favorites.parseStoredFavorites('{"nope":true}'), []);
  const store = {
    data: { iconlyFavorites: '["©"]' },
    getItem(key) { return this.data[key] || null; },
    setItem(key, value) { this.data[key] = value; },
  };
  assert.deepEqual(Favorites.readLocalFavorites(store), ['©']);
  Favorites.writeLocalFavorites(store, ['©', '😀', '©']);
  assert.equal(store.data.iconlyFavorites, '["©","😀"]');
});

test('keysMissingFromCloud lists only local items the account does not already have', () => {
  assert.deepEqual(
    Favorites.keysMissingFromCloud(['a', 'b', 'c'], ['b']),
    ['a', 'c']
  );
});

test('login merges local favorites instead of replacing them', () => {
  const html = read('index.html');
  assert.match(html, /Favorites\.mergeFavoriteKeys/);
  assert.match(html, /Favorites\.keysMissingFromCloud/);
  assert.match(html, /Favorites\.readLocalFavorites\(localStorage\)/);
  assert.match(read('lib/favorites.js'), /iconlyFavorites/);
  assert.equal(html.includes("favorites = new Set(data.map(r => r.item_key));"), false);
});

test('password reset redirect stays on this site', () => {
  assert.equal(
    PasswordReset.passwordResetRedirect({ origin: 'https://www.getemojicon.com' }),
    'https://www.getemojicon.com/'
  );
  assert.equal(
    PasswordReset.passwordResetRedirect({ origin: 'https://getemojicon.com' }),
    'https://getemojicon.com/'
  );
  assert.equal(
    PasswordReset.passwordResetRedirect({ origin: 'http://localhost:3000' }),
    'http://localhost:3000/'
  );
  assert.equal(
    PasswordReset.passwordResetRedirect({ origin: 'https://evil.example' }),
    'https://www.getemojicon.com/'
  );
  assert.equal(
    PasswordReset.passwordResetRedirect({ origin: 'javascript:alert(1)' }),
    'https://www.getemojicon.com/'
  );
});

test('PASSWORD_RECOVERY is recognized and new passwords are checked', () => {
  assert.equal(PasswordReset.isPasswordRecoveryEvent('PASSWORD_RECOVERY'), true);
  assert.equal(PasswordReset.isPasswordRecoveryEvent('SIGNED_IN'), false);
  assert.equal(PasswordReset.looksLikeRecoveryRedirect({ hash: '#access_token=x&type=recovery' }), true);
  assert.equal(PasswordReset.looksLikeRecoveryRedirect({ search: '?type=recovery' }), true);
  assert.equal(PasswordReset.validateNewPassword('123', '123'), 'Password must be at least 6 characters');
  assert.equal(PasswordReset.validateNewPassword('abcdef', 'abcdeg'), 'Passwords do not match');
  assert.equal(PasswordReset.validateNewPassword('abcdef', 'abcdef'), '');
});

test('the auth modal wires Forgot password and PASSWORD_RECOVERY', () => {
  const html = read('index.html');
  assert.match(html, /Forgot password\?/);
  assert.match(html, /resetPasswordForEmail/);
  assert.match(html, /PasswordReset\.passwordResetRedirect\(window\.location\)/);
  assert.match(html, /PASSWORD_RECOVERY|isPasswordRecoveryEvent/);
  assert.match(html, /updateUser\(\{ password \}\)/);
  assert.match(html, /showPasswordRecoveryForm/);
  assert.match(html, /id="forgot-form"/);
  assert.match(html, /id="recovery-form"/);
});

test('vercel.json returns 404 for internal paths and sets security headers', () => {
  const config = JSON.parse(read('vercel.json'));
  assert.equal(config.buildCommand, 'npm run build');
  assert.equal(config.outputDirectory, '.');
  const sources = (config.routes || []).map((route) => route.src);
  for (const src of ['/supabase', '/supabase/(.*)', '/test', '/test/(.*)', '/scripts', '/scripts/(.*)', '/\\.claude', '/\\.claude/(.*)']) {
    assert.ok(sources.includes(src), 'missing route ' + src);
  }
  for (const route of config.routes) {
    assert.equal(route.status, 404);
  }
  const headerBlock = (config.headers || []).find((entry) => entry.source === '/(.*)');
  assert.ok(headerBlock, 'missing catch-all headers');
  const headers = Object.fromEntries(headerBlock.headers.map((item) => [item.key, item.value]));
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.match(headers['Permissions-Policy'], /camera=\(\)/);
  const csp = headers['Content-Security-Policy'];
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /https:\/\/cdn\.jsdelivr\.net/);
  assert.match(csp, /https:\/\/cdnjs\.cloudflare\.com/);
  assert.match(csp, /https:\/\/fonts\.googleapis\.com/);
  assert.match(csp, /https:\/\/fonts\.gstatic\.com/);
  assert.match(csp, /https:\/\/unpkg\.com/);
  assert.match(csp, /https:\/\/xljsrkreacyfdhdnsfix\.supabase\.co/);
  assert.match(csp, /wss:\/\/xljsrkreacyfdhdnsfix\.supabase\.co/);
  assert.equal(csp.includes('cdn.tailwindcss.com'), false);
  assert.equal(csp.includes("'unsafe-eval'"), false);
});

test('public pages use compiled Tailwind CSS and the homepage has SEO files', () => {
  const pages = [
    'index.html',
    'privacy.html',
    'terms.html',
    'emojicon-pro.html',
    'blog-emojicon-vs-emojipedia.html',
    'blog-emojicon-vs-heroicons.html',
    'figma-plugin-emojicon.html',
  ];
  for (const page of pages) {
    const html = read(page);
    assert.equal(html.includes('cdn.tailwindcss.com'), false, page);
    assert.match(html, /\/css\/tailwind\.css/);
  }
  const home = read('index.html');
  assert.match(home, /<meta name="description" content="[^"]+"/);
  assert.match(home, /textContent = isLoggedIn \? 'Account' : 'Login \/ Sign Up'/);
  assert.match(home, /e\.key === 'Escape'/);
  assert.match(read('robots.txt'), /Sitemap: https:\/\/www\.getemojicon\.com\/sitemap\.xml/);
  assert.match(read('sitemap.xml'), /https:\/\/www\.getemojicon\.com\//);
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts.build, /tailwindcss/);
  assert.ok(fs.existsSync(path.join(ROOT, 'css/tailwind.css')));
});

test('api stays within the Hobby serverless function budget', () => {
  const files = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(path.join(ROOT, 'api'));
  assert.ok(files.length <= 12, 'api has ' + files.length + ' files');
});
