'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { api, type PublicSettings, type RunRecord, type ScenarioSummary } from '../lib/api';

interface EditingScenario {
  id: string;
  fileName: string;
  content: string;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function DashboardPage() {
  const [settings, setSettings] = useState<PublicSettings>({ websiteUrl: '', username: '', hasPassword: false });
  const [password, setPassword] = useState('');
  const [scenarios, setScenarios] = useState<ScenarioSummary[]>([]);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [draft, setDraft] = useState({ title: '', fileName: '', content: '' });
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<EditingScenario | null>(null);

  const refresh = useCallback(async () => {
    const [s, sc, r] = await Promise.all([api.getSettings(), api.listScenarios(), api.listRuns()]);
    setSettings(s);
    setScenarios(sc);
    setRuns(r);
  }, []);

  useEffect(() => {
    refresh().catch((error) => setMessage({ kind: 'error', text: `Cannot reach backend: ${errorText(error)}` }));
  }, [refresh]);

  async function run<T>(action: () => Promise<T>, success: string): Promise<T | undefined> {
    setBusy(true);
    setMessage(null);
    try {
      const result = await action();
      setMessage({ kind: 'ok', text: success });
      await refresh();
      return result;
    } catch (error) {
      setMessage({ kind: 'error', text: errorText(error) });
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(
      () =>
        api.saveSettings({
          websiteUrl: String(form.get('websiteUrl') ?? ''),
          username: String(form.get('username') ?? ''),
          password,
        }),
      'Settings saved.',
    ).then((saved) => {
      if (saved) setPassword('');
    });
  }

  function importScenario(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(
      () =>
        api.importScenario({
          title: draft.title.trim() || undefined,
          fileName: draft.fileName.trim() || 'scenario.md',
          content: draft.content,
        }),
      'Scenario imported.',
    ).then((imported) => {
      if (imported) setDraft({ title: '', fileName: '', content: '' });
    });
  }

  function loadScenarioFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    file
      .text()
      .then((content) => setDraft((current) => ({ ...current, fileName: file.name, content })))
      .catch((error) => setMessage({ kind: 'error', text: `Cannot read file: ${errorText(error)}` }));
  }

  function importFolder() {
    run(() => api.importFolder(), 'Scenarios folder checked.').then((result) => {
      if (result) {
        setMessage({ kind: 'ok', text: `Imported ${result.imported.length} scenario(s); ${result.skipped.length} already imported.` });
      }
    });
  }

  async function startRun(scenarioId: string) {
    const started = await run(() => api.startRun(scenarioId), 'Run started.');
    if (started) window.location.href = `/runs/${encodeURIComponent(started.id)}`;
  }

  async function openEditor(scenario: ScenarioSummary) {
    setMessage(null);
    try {
      const detail = await api.getScenario(scenario.id);
      setEditing({ id: detail.id, fileName: detail.fileName, content: detail.content });
    } catch (error) {
      setMessage({ kind: 'error', text: errorText(error) });
    }
  }

  function reimportScenario(scenario: ScenarioSummary) {
    run(() => api.reimportScenario(scenario.id), 'Scenario re-imported from its source file.').then((updated) => {
      if (updated && editing?.id === scenario.id) setEditing(null);
    });
  }

  function deleteScenario(scenario: ScenarioSummary) {
    if (!window.confirm(`Delete scenario "${scenario.title}"?`)) return;
    run(() => api.deleteScenario(scenario.id), 'Scenario deleted.').then((deleted) => {
      if (deleted !== undefined && editing?.id === scenario.id) setEditing(null);
    });
  }

  function cleanRuns() {
    if (!window.confirm('Delete all finished runs and their screenshots?')) return;
    run(() => api.cleanRuns(), 'Runs cleaned.');
  }

  function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const target = editing;
    run(() => api.updateScenarioContent(target.id, target.content), 'Scenario updated.').then((updated) => {
      if (updated) setEditing(null);
    });
  }

  return (
    <div className="grid">
      <section className="card">
        <h2>Target and credentials</h2>
        <form onSubmit={saveSettings}>
          <label htmlFor="websiteUrl">Website URL</label>
          <input id="websiteUrl" name="websiteUrl" defaultValue={settings.websiteUrl} key={`u-${settings.websiteUrl}`} placeholder="http://localhost:4000" required />
          <label htmlFor="username">Username / email</label>
          <input id="username" name="username" defaultValue={settings.username} key={`n-${settings.username}`} required />
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={settings.hasPassword ? '•••••• (saved; enter to replace)' : 'Enter password'}
            autoComplete="new-password"
          />
          <p style={{ fontSize: 12, color: 'var(--muted)' }}>
            The password is stored locally in the backend data directory and is never sent to the AI model or shown in logs.
          </p>
          <div className="row">
            <button type="submit" disabled={busy}>Save settings</button>
          </div>
        </form>
      </section>

      <section className="card">
        <h2>Import Markdown scenario</h2>
        <form onSubmit={importScenario}>
          <label htmlFor="scenario-file">Choose a .md file (its content is read in the browser)</label>
          <input id="scenario-file" type="file" accept=".md,text/markdown" onChange={loadScenarioFile} disabled={busy} />
          <label htmlFor="scenario-title">Scenario title</label>
          <input
            id="scenario-title"
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            placeholder="Defaults to the first heading of the content"
          />
          <label htmlFor="scenario-content">Scenario content</label>
          <textarea
            id="scenario-content"
            value={draft.content}
            onChange={(event) => setDraft({ ...draft, content: event.target.value })}
            placeholder="# Login&#10;&#10;1. Open the home page."
            style={{ minHeight: 160 }}
          />
          <p style={{ fontSize: 12, color: 'var(--muted)' }}>
            The Markdown content is sent to the backend and stored in the app. It is not linked to a file on disk, so it cannot be re-imported.
          </p>
          <div className="row">
            <button type="submit" disabled={busy || draft.content.trim().length === 0}>Import scenario</button>
          </div>
        </form>
        <h3>Scenarios folder</h3>
        <p style={{ fontSize: 12, color: 'var(--muted)' }}>
          Imports the .md files of the backend scenarios folder that are not imported yet. These scenarios can be re-imported from their file.
        </p>
        <div className="row">
          <button onClick={importFolder} disabled={busy}>Import from scenarios folder</button>
        </div>
      </section>

      <section className="card full">
        <h2>Scenarios</h2>
        {scenarios.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>No scenarios yet. Import a Markdown file above.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Title</th><th>Source file</th><th>Imported</th><th /></tr>
            </thead>
            <tbody>
              {scenarios.map((scenario) => (
                <tr key={scenario.id}>
                  <td>{scenario.title}</td>
                  <td>{scenario.sourcePath ?? scenario.fileName}</td>
                  <td>{new Date(scenario.importedAt).toLocaleString()}</td>
                  <td>
                    <div className="row">
                      <button onClick={() => startRun(scenario.id)} disabled={busy || !settings.hasPassword || !settings.websiteUrl}>
                        Run with AI
                      </button>
                      {scenario.sourcePath && (
                        <button onClick={() => reimportScenario(scenario)} disabled={busy}>Re-import</button>
                      )}
                      <button onClick={() => openEditor(scenario)} disabled={busy}>Edit</button>
                      <button onClick={() => deleteScenario(scenario)} disabled={busy}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {editing && (
          <form onSubmit={saveEdit} style={{ marginTop: 16 }}>
            <h3>Edit scenario ({editing.fileName})</h3>
            <label htmlFor="edit-content">Scenario content</label>
            <textarea id="edit-content" value={editing.content} onChange={(event) => setEditing({ ...editing, content: event.target.value })} style={{ minHeight: 320 }} />
            <p style={{ fontSize: 12, color: 'var(--muted)' }}>Changes are saved in the app only. Re-import (folder scenarios only) reloads the file and overwrites these changes.</p>
            <div className="row">
              <button type="submit" disabled={busy || editing.content.trim().length === 0}>Save changes</button>
              <button type="button" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
            </div>
          </form>
        )}
        {!settings.hasPassword && <p style={{ fontSize: 13, color: 'var(--warn)' }}>Save the credentials before starting a run.</p>}
      </section>

      <section className="card full">
        <h2>Runs</h2>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span />
          <button onClick={cleanRuns} disabled={busy || runs.length === 0}>Clean runs</button>
        </div>
        {runs.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>No runs yet.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Started</th><th>Scenario</th><th>Status</th><th>Summary</th></tr>
            </thead>
            <tbody>
              {runs.map((item) => (
                <tr key={item.id}>
                  <td><Link href={`/runs/${encodeURIComponent(item.id)}`}>{new Date(item.startedAt).toLocaleString()}</Link></td>
                  <td>{item.scenarioTitle}</td>
                  <td><span className={`badge ${item.status}`}>{item.status}</span></td>
                  <td>{item.error ?? item.summary ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {message && <div className={`notice full ${message.kind}`}>{message.text}</div>}
    </div>
  );
}
