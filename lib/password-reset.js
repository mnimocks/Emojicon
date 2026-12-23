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

  function paramSource(locationLike) {
    const hash = String((locationLike && locationLike.hash) || '').replace(/^#/, '');
    const search = String((locationLike && locationLike.search) || '').replace(/^\?/, '');
    return { hash, search };
  }

  function decodeParam(value) {
    try {
      return decodeURIComponent(String(value || '').replace(/\+/g, ' '));
    } catch (_) {
      return String(value || '').replace(/\+/g, ' ');
    }
  }

  function readParam(source, name) {
    const pattern = new RegExp('(?:^|&)' + name + '=([^&]*)');
    const fromHash = source.hash.match(pattern);
    if (fromHash) return decodeParam(fromHash[1]);
    const fromSearch = source.search.match(pattern);
    if (fromSearch) return decodeParam(fromSearch[1]);
    return '';
  }

  function looksLikeRecoveryRedirect(locationLike) {
    if (readAuthRedirectError(locationLike)) return false;
    const hash = String((locationLike && locationLike.hash) || '');
    const search = String((locationLike && locationLike.search) || '');
    return /(?:^|[?#&])type=recovery(?:&|$)/.test(hash) || /(?:^|[?#&])type=recovery(?:&|$)/.test(search);
  }

  function readAuthRedirectError(locationLike) {
    const source = paramSource(locationLike);
    const error = readParam(source, 'error');
    const errorCode = readParam(source, 'error_code');
    const description = readParam(source, 'error_description');
    if (!error && !errorCode && !description) return null;
    return { error, errorCode, description };
  }

  function authRedirectErrorMessage(info) {
    if (!info) return '';
    const code = String(info.errorCode || '').toLowerCase();
    const error = String(info.error || '').toLowerCase();
    if (code === 'otp_expired' || error === 'access_denied') {
      return 'This reset link has expired or was already used. Request a new one.';
    }
    if (info.description) return String(info.description);
    return 'This sign-in link is invalid. Request a new reset email.';
  }

  function cleanAuthRedirectPath(locationLike) {
    const path = (locationLike && locationLike.pathname) || '/';
    return path || '/';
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
    readAuthRedirectError,
    authRedirectErrorMessage,
    cleanAuthRedirectPath,
    validateNewPassword,
    originAllowed,
  };
});
