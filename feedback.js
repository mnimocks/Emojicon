// Builds a row for public.feedback. The browser does not send email: after
// the insert it posts the row id to /api/feedback-notify, which emails the
// site owner from the server when email notices are configured.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FeedbackForm = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function buildFeedbackRow(input) {
    const kind = input && (input.kind === 'bug' || input.kind === 'feature') ? input.kind : null;
    const body = String(input && input.body || '').trim().slice(0, 4000);
    if (!kind) throw new Error('Choose bug or feature request');
    if (!body) throw new Error('Write a few details before sending');
    const page = String(input.pageUrl || '').trim().slice(0, 500);
    const row = {
      kind,
      body,
      page_url: page || null,
      user_id: input.userId || null,
    };
    // The browser picks the id so it can name the row to /api/feedback-notify
    // (visitors cannot read feedback back after the insert).
    if (input.id && UUID.test(String(input.id))) row.id = String(input.id);
    return row;
  }

  return { buildFeedbackRow };
});
