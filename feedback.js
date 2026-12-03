// Builds a row for public.feedback. The browser does not send email.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FeedbackForm = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function buildFeedbackRow(input) {
    const kind = input && (input.kind === 'bug' || input.kind === 'feature') ? input.kind : null;
    const body = String(input && input.body || '').trim().slice(0, 4000);
    if (!kind) throw new Error('Choose bug or feature request');
    if (!body) throw new Error('Write a few details before sending');
    const page = String(input.pageUrl || '').trim().slice(0, 500);
    return {
      kind,
      body,
      page_url: page || null,
      user_id: input.userId || null,
    };
  }

  return { buildFeedbackRow };
});
