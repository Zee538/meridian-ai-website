const pages = {
  signin: ['Sign in', 'Sign in with your approved email address.', 'Sign in'],
  activate: ['Set your password', 'Paste the one-time code from your email. It expires after 24 hours.', 'Save password'],
  request: ['Request access', 'A Meridian administrator will review your request and choose which company you can open.', 'Send request'],
  requested: ['Request received', 'If approved, you’ll receive an email with a code to set your password.', ''],
};
const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
const field = (name, label, type, complete, max, min = 1) =>
  `<label>${label}<input name="${name}" autocomplete="${complete}" type="${type}" maxlength="${max}" minlength="${min}" required${type === 'email' || name === 'code' ? ' autocorrect="off" autocapitalize="none" spellcheck="false"' : ''}></label>`;
const link = (path, title) => `<a href="/deck/${path}">${title}</a>`;

export function screen(kind, notice = '', status = 200, fypView = '') {
  const [heading, description, submit] = pages[kind];
  const fields = kind === 'requested' ? '' :
    (kind === 'request' ? field('name', 'Your name', 'text', 'name', 80) +
      field('company', 'Company or school', 'text', 'organization', 90) : '') +
    field('email', 'Email address', 'email', 'username', 190) +
    (kind === 'activate' ? field('code', 'One-time code', 'text', 'one-time-code', 48) +
      field('password', 'New password · 15 characters or more', 'password', 'new-password', 128, 15) +
      field('confirm', 'Confirm password', 'password', 'new-password', 128, 15) :
      kind === 'signin' ? field('password', 'Password', 'password', 'current-password', 128) : '');
  const action = '/deck/' + kind + (fypView ? '?fyp=' + encodeURIComponent(fypView) : '');
  const html = `<!doctype html>
<html lang="en-BS">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <meta name="theme-color" content="#f5f9f7">
  <title>${heading} · Meridian Deck | Meridian AI Solutions</title>
  <link rel="icon" href="/assets/favicon.svg">
  <link rel="stylesheet" href="/css/deck-access.css">
</head>
<body>
  <header class="topbar"><div class="shell">
    <a class="brand" href="/" aria-label="Meridian AI Solutions home">
      <img src="/assets/logo-compass.png" alt="" width="44" height="46">
      <span class="brand-wordmark">MERIDIAN<small>AI SOLUTIONS</small></span>
    </a>
    <a class="back" href="/">Main website</a>
  </div></header>
  <main class="shell access-layout">
    <section class="entry" aria-labelledby="title">
      <p class="section-label">Meridian Deck</p>
      <h1 id="title">${heading}</h1>
      <p>${description}</p>
      ${notice ? `<p class="notice" role="alert">${escape(notice)}</p>` : ''}
      ${fields ? `<form action="${action}" method="post">${fields}<input type="text" name="fax" autocomplete="off" hidden tabindex="-1"><button class="primary" type="submit">${submit}</button></form>` : ''}
      <div class="help">${kind === 'signin' ? link('activate', 'Set password') + link('request', 'Request access') + '<a href="/admin/">Analytics admin</a>' : link('signin', 'Back to sign in')}</div>
      ${kind === 'activate' ? '<p class="support">Need a new code? <a href="/contact/">Contact Meridian</a></p>' : ''}
    </section>
    <div class="brand-panel" aria-hidden="true"><img src="/assets/logo-compass.png" alt="" width="230" height="230"></div>
  </main>
  <footer class="shell"><span>Meridian AI Solutions</span><a href="/privacy/">Privacy policy</a></footer>
</body>
</html>`;
  return new Response(html, {status,headers:{
    'content-type':'text/html; charset=utf-8',
    'cache-control':'private, no-store',
    'netlify-cdn-cache-control':'no-store',
    'x-robots-tag':'noindex, nofollow',
    'content-security-policy':"default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    'x-content-type-options':'nosniff',
    'referrer-policy':'same-origin',
  }});
}
