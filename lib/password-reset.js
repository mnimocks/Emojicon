// Password-reset helpers for the browser auth modal. The redirect URL must
// stay on this site (or a local/preview host) so the recovery email cannot
// send the user to an unrelated origin.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PasswordReset = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DEFAULT_ORIGIN = 'https://www.getemojicon.com';
  const RECOVERY_EVENT = 'PASSWORD_RECOVERY';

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

  function allowedHost(host) {
    if (!host) return false;
    if (host === 'getemojicon.com' || host === 'www.getemojicon.com') return true;
    if (isLocalHost(host)) return true;
    if (host === 'project-ua5n5.vercel.app' || host.endsWith('.vercel.app')) return true;
    return false;
  }

  function originAllowed(url) {
    if (!url) return false;
    const host = url.hostname.toLowerCase();
    if (!allowedHost(host)) return false;
    if (isLocalHost(host)) return url.protocol === 'http:' || url.protocol === 'https:';
    return url.protocol === 'https:';
  }

  function passwordResetRedirect(locationLike) {
    const href = locationLike && (locationLike.origin || locationLike.href);
    const fromOrigin = parseOrigin(locationLike && locationLike.origin);
    if (originAllowed(fromOrigin)) return fromOrigin.origin + '/';
    const fromHref = parseOrigin(href);
    if (originAllowed(fromHref)) return fromHref.origin + '/';
    return DEFAULT_ORIGIN + '/';
  }

  function isPasswordRecoveryEvent(event) {
    return event === RECOVERY_EVENT;
  }

  function looksLikeRecoveryRedirect(locationLike) {
    const hash = String((locationLike && locationLike.hash) || '');
    const search = String((locationLike && locationLike.search) || '');
    return /(?:^|[?#&])type=recovery(?:&|$)/.test(hash) || /(?:^|[?#&])type=recovery(?:&|$)/.test(search);
  }

  function validateNewPassword(password, confirm) {
    const next = String(password || '');
    if (next.length < 6) return 'Password must be at least 6 characters';
    if (confirm != null && next !== String(confirm)) return 'Passwords do not match';
    return '';
  }

  return {
    DEFAULT_ORIGIN,
    RECOVERY_EVENT,
    passwordResetRedirect,
    isPasswordRecoveryEvent,
    looksLikeRecoveryRedirect,
    validateNewPassword,
    originAllowed,
  };
});
