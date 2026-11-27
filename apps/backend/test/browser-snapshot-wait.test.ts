import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserSession } from '../src/browser/browser-session';

const LATE_RENDER_PAGE = `data:text/html,<body><script>setTimeout(() => {
  document.body.innerHTML = '<button>Sign In</button>';
}, 800);</script></body>`;

const session = new BrowserSession({ headless: true, slowMoMs: 0, ignoreHttpsErrors: false });
before(() => session.start());
after(() => session.close());

test('snapshot lists the open dialog even when the page has more elements than the limit', async () => {
  const links = Array.from({ length: 200 }, (_, i) => `<a href="#p${i}">Link ${i}</a>`).join('');
  const html = `<body>${links}<div role="dialog" aria-modal="true"><button>Confirm Action</button></div></body>`;
  await session.goto(`data:text/html,${encodeURIComponent(html)}`);

  const snapshot = await session.snapshot();

  assert.ok(
    snapshot.elements.some((element) => element.name === 'Confirm Action'),
    'expected the dialog button to be listed',
  );
});

test('refs of page elements stay the same when a dialog opens', async () => {
  const html = '<body><a href="#m">Reports</a><button>Other</button></body>';
  await session.goto(`data:text/html,${encodeURIComponent(html)}`);
  const before = (await session.snapshot()).elements.find((element) => element.name === 'Reports')?.ref;

  await session.goto(`data:text/html,${encodeURIComponent(
    '<body><a href="#m">Reports</a><button>Other</button><div role="dialog" aria-modal="true"><button>Dismiss</button></div></body>',
  )}`);
  const after = (await session.snapshot()).elements.find((element) => element.name === 'Reports')?.ref;

  assert.equal(after, before);
});

test('revealByHover opens a CSS hover menu and the target can then be clicked', async () => {
  const html = `<body><style>
      .sub { display: none; } .item:hover .sub { display: block; }
    </style>
    <nav>
      <div class="item"><span>Segment</span></div>
      <div class="item"><div class="trigger">Products</div>
        <ul class="sub"><li><a href="#detail" onclick="window.clicked = true; return false;">Product Details</a></li></ul>
      </div>
    </nav></body>`;
  await session.goto(`data:text/html,${encodeURIComponent(html)}`);
  await session.snapshot();
  const link = session['requirePage']().locator('a[href="#detail"]');
  await link.evaluate((el) => el.setAttribute('data-ai-ref', 'e99'));

  const revealed = await session.revealByHover('e99');
  await session.refLocator('e99').click({ timeout: 2000 });
  const clicked = await session['requirePage']().evaluate(() => (window as unknown as { clicked?: boolean }).clicked);

  assert.equal(revealed, true);
  assert.equal(clicked, true);
});

test('snapshot waits for a single-page app to render its content', async () => {
  await session.goto(LATE_RENDER_PAGE);

  const snapshot = await session.snapshot();

  assert.ok(
    snapshot.elements.some((element) => element.name === 'Sign In'),
    `expected the rendered button, got ${snapshot.elements.length} elements`,
  );
});
