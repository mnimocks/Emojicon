// Emails the site owner when a bug report or feature request is stored.
//
// Two callers, either or both:
//   1. A Supabase Database Webhook on INSERT into public.feedback posts
//      { type: "INSERT", table: "feedback", schema: "public", record: {...} }
//      with the header x-feedback-webhook-secret. This does not depend on the
//      visitor's browser. Requests without the right secret are refused.
//   2. The browser stores the row and then posts { id } (as before).
// Either way this route reads the stored row with the service role, so the
// email only ever contains what is in the table (never what the caller sent),
// and it claims the row by setting notified_at, so each row is emailed at
// most once even when both callers arrive. Nothing is sent to the person who
// wrote the feedback.
//
// Off until these Vercel environment variables are set (never in the repo):
//   RESEND_API_KEY        API key from resend.com
//   FEEDBACK_EMAIL_FROM   a sender on a domain verified in Resend,
//                         e.g. "GetEmojicon <feedback@getemojicon.com>"
//   FEEDBACK_EMAIL_TO     where notices go (comma-separated for several)
//   FEEDBACK_WEBHOOK_SECRET  a long random string, also pasted into the
//                         Supabase webhook as the x-feedback-webhook-secret
//                         header (only the webhook caller needs it)
// It also needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (already used by
// /api/library) and supabase/feedback_email.sql applied.

const crypto = require('crypto');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_AGE_MS = 15 * 60 * 1000;
const RESEND_URL = 'https://api.resend.com/emails';
const SECRET_HEADER = 'x-feedback-webhook-secret';

// Constant-time compare (hashing first gives equal lengths).
function secretMatches(given, expected) {
  if (!given || !expected) return false;
  const a = crypto.createHash('sha256').update(String(given), 'utf8').digest();
  const b = crypto.createHash('sha256').update(String(expected), 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function isWebhookBody(body) {
  return Boolean(body && typeof body === 'object' && ('type' in body || 'record' in body));
}

// The row id to notify about, or an error { status, error }.
function feedbackId(req, env) {
  const body = req.body || {};
  if (!isWebhookBody(body)) return { id: String(body.id || '') };
  const headers = req.headers || {};
  if (!secretMatches(headers[SECRET_HEADER], String(env.FEEDBACK_WEBHOOK_SECRET || '').trim())) {
    return { status: 401, error: 'Wrong or missing webhook secret' };
  }
  if (body.type !== 'INSERT' || (body.table && body.table !== 'feedback') || (body.schema && body.schema !== 'public')) {
    return { status: 400, error: 'Only inserts into public.feedback are handled' };
  }
  return { id: String((body.record && body.record.id) || '') };
}

function mailConfig(env) {
  const key = String(env.RESEND_API_KEY || '').trim();
  const from = String(env.FEEDBACK_EMAIL_FROM || '').trim();
  const to = String(env.FEEDBACK_EMAIL_TO || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!key || !from || !to.length) return null;
  return { key, from, to };
}

function buildFeedbackEmail(row) {
  const label = row.kind === 'feature' ? 'feature request' : 'bug report';
  const lines = [
    `New ${label} on GetEmojicon`,
    '',
    String(row.body || ''),
    '',
    `Type: ${label}`,
    `Page: ${row.page_url || '(none)'}`,
    `Signed-in user id: ${row.user_id || '(not signed in)'}`,
    `Sent: ${row.created_at || ''}`,
    `Row id: ${row.id}`,
  ];
  return { subject: `GetEmojicon ${label}`, text: lines.join('\n') };
}

async function sendWithResend(config, email, fetchImpl) {
  const res = await fetchImpl(RESEND_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: config.from, to: config.to, subject: email.subject, text: email.text }),
  });
  if (!res.ok) {
    let detail = '';
    try { detail = await res.text(); } catch (err) { detail = ''; }
    throw new Error(`Resend ${res.status} ${detail}`.trim().slice(0, 300));
  }
}

function defaultClient(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const { createClient } = require('@supabase/supabase-js');
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
}

async function handleFeedbackNotify(req, res, deps = {}) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const env = deps.env || process.env;
  const found = feedbackId(req, env);
  if (found.error) {
    res.status(found.status).json({ error: found.error });
    return;
  }
  const id = found.id;
  if (!UUID.test(id)) {
    res.status(400).json({ error: 'Missing feedback id' });
    return;
  }
  const config = mailConfig(env);
  if (!config) {
    res.status(202).json({ sent: false, reason: 'Email notices are off' });
    return;
  }
  const client = deps.client || defaultClient(env);
  if (!client) {
    res.status(202).json({ sent: false, reason: 'Email notices are off' });
    return;
  }
  const now = deps.now ? deps.now() : new Date();
  const cutoff = new Date(now.getTime() - MAX_AGE_MS).toISOString();
  try {
    // Claim: only a recent row that was never emailed.
    const { data: row, error } = await client
      .from('feedback')
      .update({ notified_at: now.toISOString() })
      .eq('id', id)
      .is('notified_at', null)
      .gte('created_at', cutoff)
      .select('id, kind, body, page_url, user_id, created_at')
      .maybeSingle();
    if (error) throw error;
    if (!row) {
      res.status(202).json({ sent: false, reason: 'Nothing to send' });
      return;
    }
    try {
      await sendWithResend(config, buildFeedbackEmail(row), deps.fetch || fetch);
    } catch (err) {
      await client.from('feedback').update({ notified_at: null }).eq('id', id);
      throw err;
    }
    res.status(200).json({ sent: true });
  } catch (err) {
    console.error('Feedback notice failed:', err.message || err);
    res.status(502).json({ error: 'Could not send the notice' });
  }
}

module.exports = handleFeedbackNotify;
module.exports.handleFeedbackNotify = handleFeedbackNotify;
module.exports.mailConfig = mailConfig;
module.exports.buildFeedbackEmail = buildFeedbackEmail;
module.exports.MAX_AGE_MS = MAX_AGE_MS;
module.exports.secretMatches = secretMatches;
module.exports.SECRET_HEADER = SECRET_HEADER;
