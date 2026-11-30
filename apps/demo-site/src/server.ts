/**
 * A small, self-contained demo website used to exercise the AI agent locally.
 * Layout: a top bar with an account icon. Clicking it opens a login dialog
 * (email + password + "Sign in"). Successful login shows a welcome banner.
 * Credentials: DEMO_USERNAME / DEMO_PASSWORD (defaults: elomari.alaoui.youssef@gmail.com / password).
 */
import { createServer, type IncomingMessage } from 'node:http';

const PORT = Number(process.env.DEMO_SITE_PORT ?? 4000);
const USERNAME = process.env.DEMO_USERNAME ?? 'elomari.alaoui.youssef@gmail.com';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'password';

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const renderPage = (loggedInUser: string | null, loginOpen: boolean, loginError: string | null): string => {
  const header = loggedInUser
    ? `<span>Signed in as ${escapeHtml(loggedInUser)}</span>
       <form method="post" action="/logout"><button class="icon-btn" aria-label="Log out" type="submit">⎋</button></form>`
    : `<a href="/login" aria-label="User account" title="Account" class="icon-btn account">👤</a>`;

  const banner = loggedInUser
    ? `<div class="banner" role="status">Welcome back, ${escapeHtml(loggedInUser)}! You are logged in.</div>`
    : '';

  const modal =
    !loggedInUser && loginOpen
      ? `<div class="modal-backdrop">
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="login-title">
            <h2 id="login-title">Sign in</h2>
            <form method="post" action="/login">
              <label for="email">Email address</label>
              <input id="email" name="email" type="email" placeholder="you@example.com" />
              <label for="password">Password</label>
              <input id="password" name="password" type="password" />
              ${loginError ? `<div class="error" role="alert">${escapeHtml(loginError)}</div>` : ''}
              <button class="primary" type="submit">Sign in</button>
            </form>
            <a class="close" href="/">Close</a>
          </div>
        </div>`
      : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Demo Shop</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; background: #f5f6f8; color: #1d1d1f; }
    header { display: flex; justify-content: space-between; align-items: center; padding: 12px 24px; background: #fff; border-bottom: 1px solid #ddd; }
    .icon-btn { width: 40px; height: 40px; border-radius: 50%; border: 1px solid #ccc; background: #fff; cursor: pointer; font-size: 18px; display: inline-flex; align-items: center; justify-content: center; text-decoration: none; color: #111; }
    main { padding: 40px 24px; }
    .banner { background: #e7f7ec; border: 1px solid #9ad6aa; padding: 12px 16px; border-radius: 6px; margin-bottom: 20px; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.4); display: flex; align-items: center; justify-content: center; }
    .modal { background: #fff; padding: 24px; border-radius: 10px; width: 320px; }
    .modal label { display: block; margin: 12px 0 4px; font-size: 14px; }
    .modal input { width: 100%; box-sizing: border-box; padding: 8px; border: 1px solid #bbb; border-radius: 4px; }
    .primary { margin-top: 16px; width: 100%; padding: 10px; background: #2456d6; color: #fff; border: 0; border-radius: 4px; cursor: pointer; }
    .error { color: #b00020; font-size: 14px; margin-top: 8px; }
    .close { display: inline-block; margin-top: 8px; color: #555; }
  </style>
</head>
<body>
  <header>
    <strong>Demo Shop</strong>
    ${header}
  </header>
  <main>
    ${banner}
    <h1>Featured products</h1>
    <p>Browse our catalogue. Log in from the account icon to see your orders.</p>
  </main>
  ${modal}
</body>
</html>`;
};

const readForm = (req: IncomingMessage): Promise<URLSearchParams> =>
  new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => resolve(new URLSearchParams(data)));
    req.on('error', reject);
  });

// Single in-memory session: enough for local demos and automated checks.
let loggedInUser: string | null = null;

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const html = (body: string, status = 200): void => {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  };
  const redirect = (location: string): void => {
    res.writeHead(303, { location });
    res.end();
  };

  if (req.method === 'GET' && url.pathname === '/') {
    return html(renderPage(loggedInUser, false, null));
  }
  if (req.method === 'GET' && url.pathname === '/login') {
    return html(renderPage(loggedInUser, true, null));
  }
  if (req.method === 'POST' && url.pathname === '/login') {
    const form = await readForm(req);
    if (form.get('email') === USERNAME && form.get('password') === PASSWORD) {
      loggedInUser = USERNAME;
      return redirect('/');
    }
    return html(renderPage(null, true, 'Invalid email or password.'), 401);
  }
  if (req.method === 'POST' && url.pathname === '/logout') {
    loggedInUser = null;
    return redirect('/');
  }
  html(renderPage(loggedInUser, false, null), 404);
});

server.listen(PORT, () => {
  console.log(`Demo site running at http://localhost:${PORT}`);
});
