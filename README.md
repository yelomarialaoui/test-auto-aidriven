# AI Browser Test Runner

An AI-driven browser test application written entirely in TypeScript and Node.js.
An AI agent (OpenAI, tool calling) reads a human-readable Markdown scenario, observes the page
through Playwright, and decides which controlled browser tool to call next. Nothing in the login
flow or its selectors is hardcoded.

## Stack

- **Frontend:** Next.js (App Router) + TypeScript (`apps/frontend`)
- **Backend:** NestJS + TypeScript (`apps/backend`)
- **Browser automation:** Playwright driving Chromium
- **AI:** OpenAI API, behind a provider-neutral `LlmProvider` interface (`apps/backend/src/agent/llm`)
- **Demo target:** a small shop with a login modal (`apps/demo-site`)
- **Database:** none (run records are JSON files under `DATA_DIR`), as the MVP allows

## Setup

```bash
npm install
npx playwright install chromium
cp .env.example .env        # then set OPENAI_API_KEY
```

Run the three services, each in its own terminal:

```bash
npm run dev:demo-site       # demo target on http://localhost:4000
npm run dev:backend         # API on http://localhost:3001/api
npm run dev:frontend        # UI on http://localhost:3000
```

Then open http://localhost:3000:

1. Save the **website URL** (e.g. `http://localhost:4000`), **username** and **password**.
2. Import a scenario: paste its Markdown or choose a `.md` file (content is stored in the app, no re-import). Or click **Import from scenarios folder** to import the files in `scenarios/` that are not imported yet.
3. Click **Run with AI**. The run page shows the live browser, the agent log, steps,
   screenshots, and the final report. You can cancel a run from that page.
4. **Re-import** appears only for scenarios imported from the scenarios folder; it reloads the file. **Edit** changes the stored copy only. **Delete** removes a scenario.

## Agent loop

Each iteration: the agent gets the scenario and the current observation (an accessible-role
page snapshot, the URL, and optionally a screenshot). It chooses one tool call. The tool runs
through Playwright, and the result (including the new snapshot) is fed back. The agent stops with
`finishRun({status, summary})` or fails after `AGENT_MAX_ITERATIONS`.

Browser tools (all controlled; the LLM never runs its own JavaScript):

`navigate(url)`, `getPageSnapshot()`, `click(elementDescription)`, `hover(elementDescription)`, `fill(elementDescription, value)`,
`selectOption(elementDescription, value)`, `waitForElement(elementDescription)`,
`takeScreenshot()`, `verifyElement(elementDescription)`, `getCurrentUrl()`.

Elements are resolved from accessible names, labels, and roles in the snapshot. Each snapshot
element also has a `ref` (`eN`) that the agent can use instead. CSS selectors and coordinates are
not used. Navigation is limited to the configured website's origin.

## Credentials

- The LLM writes placeholders such as `{{username}}` and `{{password}}`. The backend substitutes the
  real values inside `fill`. Credentials are never included in prompts.
- The password is redacted in observations, logs, and tool results. Password fields are masked in snapshots.
- **Trade-off:** the password is stored in plaintext in `<DATA_DIR>/settings.json` (file mode 0600,
  gitignored). This is acceptable for a local MVP test tool, but it should move to a secret store
  before any shared use.

## Configuration

See [.env.example](./.env.example). Main variables: `OPENAI_API_KEY`, `OPENAI_MODEL` (default `gpt-4o`),
`BROWSER_HEADLESS`, `BROWSER_SLOW_MO_MS`, `BROWSER_IGNORE_HTTPS_ERRORS` (set `true` only for test sites with
self-signed or private-CA certificates), `AGENT_MAX_ITERATIONS`, `DATA_DIR`, `PORT`, `CORS_ORIGIN`,
`NEXT_PUBLIC_API_URL`.

## Verification

```bash
npm run typecheck                                  # all workspaces
npm test -w @app/backend                           # includes an end-to-end run against real Chromium
npm run build -w @app/frontend
```

The end-to-end test (`apps/backend/test/login-run.e2e.test.ts`) starts a local login site, runs the
real agent loop against real Chromium with a **scripted** LLM standing in for OpenAI, and asserts that
the run passes and the real password never reaches the persisted run log.

**Not verified:** the live OpenAI path. No `OPENAI_API_KEY` was available, so real model behavior has
not been exercised. The OpenAI adapter is type-checked against the SDK, but it has not made a real call.
Run the MVP scenario with a key to confirm it.
