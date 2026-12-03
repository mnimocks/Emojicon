// Emails the site owner when a bug report or feature request is stored.
//
// The browser stores the row in public.feedback (as before) and then posts
// its id here. This route reads the stored row with the service role, so the
// email only ever contains what is in the table, and it claims the row by
// setting notified_at, so each row is emailed at most once. Nothing is sent
// to the person who wrote the feedback.
//
// Off until these Vercel environment variables are set (never in the repo):
//   RESEND_API_KEY        API key from resend.com
//   FEEDBACK_EMAIL_FROM   a sender on a domain verified in Resend,
//                         e.g. "GetEmojicon <feedback@getemojicon.com>"
//   FEEDBACK_EMAIL_TO     where notices go (comma-separated for several)
// It also needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (already used by
// /api/library) and supabase/feedback_email.sql applied.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_AGE_MS = 15 * 60 * 1000;
const RESEND_URL = 'https://api.resend.com/emails';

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
  const id = String((req.body && req.body.id) || '');
  if (!UUID.test(id)) {
    res.status(400).json({ error: 'Missing feedback id' });
    return;
  }
  const env = deps.env || process.env;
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
