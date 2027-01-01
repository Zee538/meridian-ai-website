const allowed = new Set(['overview','conversations','calls','catalogue','deliveries','notifications','assistant','settings','connections','guide','requests','callback']);
const url = new URL(location.href);
const section = url.searchParams.get('view');
const view = allowed.has(section) ? section : 'overview';
const source = 'https://fyp-builders-mall-demo.rinaristcyr3.chatgpt.site';
const portal = new URL(view === 'callback' ? '/website-demo' : '/portal', source);
const share = new URL('/demo/fyp/', location.origin);
const retry = document.getElementById('retry');
const setAddress = next => {
  share.search = '';
  if (next !== 'overview') share.searchParams.set('view', next);
  const current = new URL(share);
  if (next === 'calls' && view === 'calls' && url.searchParams.get('mode') === 'ai') current.searchParams.set('mode','ai');
  history.replaceState(null, '', current.href);
  retry.href = current.href;
};
setAddress(view);
// Accept only a validated notification ID in the transient fragment.
// Never put it or a handoff in the shared link.
const note = new URLSearchParams(url.hash.slice(1));
if (view === 'conversations' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(note.get('event') || '')) {
  portal.searchParams.set('event', note.get('event'));
  if (note.get('latest') === '1') portal.searchParams.set('latest','1');
}
if (view === 'calls' && url.searchParams.get('mode') === 'ai') portal.searchParams.set('mode','ai');
if (view !== 'overview' && view !== 'callback') portal.searchParams.set('view',view);
portal.searchParams.set('embed','meridian');
const slow = setTimeout(() => { retry.hidden = false; }, 12000);
const frame = document.createElement('iframe');
frame.title = 'FYP Builder’s Mall interactive portal';
frame.name = 'fyp-portal';
frame.referrerPolicy = 'strict-origin';
let closed = false, checking = false, timer;
const ready = () => {
  if (closed) return;
  clearTimeout(slow);
  document.getElementById('pending').hidden = true;
};
window.addEventListener('message', e => {
  if (e.origin !== source || e.source !== frame.contentWindow || e.data?.type !== 'fyp.section' || !allowed.has(e.data.view)) return;
  if (closed) return;
  // Preserve a notification or the call subview only after the newly
  // authenticated portal reports ready. A link cannot select a role.
  if (detail && e.data.view === view) {
    detail = false;
    frame.src = portal.href;
    return;
  }
  setAddress(e.data.view);
  ready();
});
const main = document.querySelector('main');
let detail = portal.searchParams.has('event') || portal.searchParams.has('mode');
const controller = new AbortController();
const opening = document.querySelector('#pending strong');
function stop(status) {
  if (closed) return;
  closed = true;
  controller.abort();
  clearInterval(timer);
  clearTimeout(slow);
  frame.remove();
  document.getElementById('pending').hidden = false;
  if (status === 401) {
    opening.textContent = 'Sign in to Meridian Deck to open FYP.';
    retry.href = '/deck/signin?fyp=' + view;
    retry.textContent = 'Sign in to Meridian Deck';
  } else if (status === 403) {
    opening.textContent = 'This account does not have access to FYP.';
    retry.href = '/deck/';
    retry.textContent = 'Return to Meridian Deck';
  } else {
    opening.textContent = 'We could not verify your access. Please try again.';
    retry.textContent = 'Retry';
  }
  retry.hidden = false;
}
async function verify() {
  if (closed || checking || !frame.isConnected || document.hidden) return;
  checking = true;
  try {
    const result = await fetch('/deck/api/access?path=%2Flaunch%2Ffyp', {
      cache:'no-store', credentials:'same-origin', redirect:'error',
      signal:AbortSignal.timeout(12000)
    });
    if (!result.ok || (await result.json()).ok !== true) stop(result.status);
  } catch { stop(503); } finally { checking = false; }
}
async function launch() {
  try {
    const response = await fetch('/deck/launch/fyp', {
      method:'POST', credentials:'same-origin', redirect:'error', cache:'no-store',
      headers:{'X-Meridian-Frame':'1'}, body:new URLSearchParams({view}),
      signal:controller.signal
    });
    if (!response.ok) return stop(response.status);
    const payload = await response.json();
    if (closed || !/^[0-9a-f]{64}$/.test(payload?.portal_code || '')) return stop(503);
    const form = document.createElement('form');
    form.method = 'post';
    form.target = frame.name;
    form.action = source + '/api/deck';
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = 'portal_code';
    input.value = payload.portal_code;
    form.append(input);
    main.append(frame,form);
    frame.addEventListener('load', ready, {once:true});
    try { form.submit(); } finally { form.remove(); }
  } catch { stop(503); }
}
window.addEventListener('pagehide', () => {
  closed = true;
  controller.abort();
  clearInterval(timer);
  frame.remove();
  main.hidden = true;
});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
document.addEventListener('visibilitychange', verify);
window.addEventListener('focus', verify);
// The standalone website callback preview has no workboard polling.
if (view === 'callback') timer = setInterval(verify, 30000);
launch();
const copy = document.getElementById('copy');
const label = copy.querySelector('span');
const fallback = document.querySelector('dialog');
const address = document.getElementById('address');
document.getElementById('done').onclick = () => fallback.close();
copy.hidden = false;
let reset;
copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText(share.href);
    label.textContent = 'Copied';
    clearTimeout(reset);
    reset = setTimeout(() => { label.textContent = 'Copy link'; }, 2000);
  } catch {
    address.value = share.href;
    fallback.showModal();
    address.select();
  }
};
