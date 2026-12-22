// Success and cancel URLs must not be built from an untrusted Host header.
// Prefer SITE_URL, then a request origin/host that matches the allowlist.

const DEFAULT_ORIGIN = 'https://www.getemojicon.com';

function stripHost(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
}

function parseOrigin(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url;
  } catch (_) {
    return null;
  }
}

function isLocalHost(host) {
  return host === 'localhost' || host === '127.0.0.1';
}

function allowedHosts(env) {
  const hosts = new Set([
    'getemojicon.com',
    'www.getemojicon.com',
    'project-ua5n5.vercel.app',
    'localhost',
    '127.0.0.1',
  ]);
  for (const key of ['SITE_URL', 'VERCEL_URL', 'VERCEL_PROJECT_PRODUCTION_URL', 'VERCEL_BRANCH_URL']) {
    const host = stripHost(env && env[key]);
    if (host) hosts.add(host);
  }
  return hosts;
}

function originAllowed(url, env) {
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  if (!allowedHosts(env).has(host)) return false;
  if (isLocalHost(host)) return url.protocol === 'http:' || url.protocol === 'https:';
  return url.protocol === 'https:';
}

function publicOrigin(req, env = process.env) {
  const site = parseOrigin(env.SITE_URL);
  if (site && originAllowed(site, env)) return site.origin;

  const headers = (req && req.headers) || {};
  const originHeader = headers.origin || headers.Origin;
  const fromOrigin = parseOrigin(originHeader);
  if (originAllowed(fromOrigin, env)) return fromOrigin.origin;

  const forwardedHost = String(headers['x-forwarded-host'] || headers.host || '').split(',')[0].trim();
  if (forwardedHost) {
    const host = stripHost(forwardedHost);
    const protoHeader = String(headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const proto = protoHeader === 'http' || protoHeader === 'https'
      ? protoHeader
      : (isLocalHost(host) ? 'http' : 'https');
    const fromHost = parseOrigin(`${proto}://${forwardedHost}`);
    if (originAllowed(fromHost, env)) return fromHost.origin;
  }

  const vercel = parseOrigin(env.VERCEL_URL ? `https://${stripHost(env.VERCEL_URL)}` : '');
  if (vercel && originAllowed(vercel, env)) return vercel.origin;

  return DEFAULT_ORIGIN;
}

module.exports = { DEFAULT_ORIGIN, publicOrigin, allowedHosts, originAllowed };
