'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api, type RunRecord } from '../../../lib/api';

const TERMINAL = new Set(['passed', 'failed', 'cancelled', 'error']);

export default function RunPage() {
  const params = useParams<{ id: string }>();
  const runId = params.id;
  const [run, setRun] = useState<RunRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [frameTick, setFrameTick] = useState(0);
  const [frameMissing, setFrameMissing] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      try {
        const current = await api.getRun(runId);
        if (cancelled) return;
        setRun(current);
        setError(null);
        if (!TERMINAL.has(current.status)) timer = setTimeout(poll, 1000);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          timer = setTimeout(poll, 2000);
        }
      }
    };
    poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [runId]);

  const running = run?.status === 'running';

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setFrameTick((tick) => tick + 1), 1000);
    return () => clearInterval(id);
  }, [running]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [run?.events.length]);

  async function cancel() {
    try {
      await api.cancelRun(runId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  if (!run) {
    return <p>{error ? <span className="notice error">{error}</span> : 'Loading run…'}</p>;
  }

  return (
    <div className="grid">
      <section className="card full">
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 0 }}>
          <div>
            <h2 style={{ margin: 0 }}>{run.scenarioTitle}</h2>
            <div style={{ color: 'var(--muted)', fontSize: 13 }}>
              {run.websiteUrl} · {run.username} · model {run.model} · started {new Date(run.startedAt).toLocaleString()}
            </div>
          </div>
          <div className="row" style={{ marginTop: 0 }}>
            <span className={`badge ${run.status}`}>{run.status}</span>
            {running && <button className="danger" onClick={cancel}>Cancel run</button>}
            <Link href="/">Back to dashboard</Link>
          </div>
        </div>
        {error && <div className="notice error">{error}</div>}
      </section>

      <section className="card">
        <h2>Live browser</h2>
        {running && !frameMissing ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="live"
            alt="Live browser view"
            src={`${api.liveFrameUrl(runId)}?t=${frameTick}`}
            onError={() => setFrameMissing(true)}
            onLoad={() => setFrameMissing(false)}
          />
        ) : (
          <p style={{ color: 'var(--muted)' }}>
            {running ? 'Waiting for the browser to start…' : 'The browser session has ended. See the screenshots below.'}
          </p>
        )}
      </section>

      <section className="card">
        <h2>AI execution log</h2>
        <div className="log" ref={logRef}>
          {run.events.length === 0 && <div>No events yet.</div>}
          {run.events.map((event) => (
            <div key={`${event.seq}-${event.kind}`}>
              <span className="kind">[{event.kind}]</span> {event.message}
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <h2>Steps</h2>
        {run.steps.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>No steps recorded yet.</p>
        ) : (
          <ol>
            {run.steps.map((step, index) => (
              <li key={index} style={{ marginBottom: 8 }}>
                <span className={`badge ${step.result === 'passed' ? 'passed' : 'failed'}`}>{step.result}</span>{' '}
                {step.instruction}
                <div style={{ fontSize: 13, color: 'var(--muted)' }}>{step.evidence}</div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="card full">
        <h2>Final report</h2>
        {TERMINAL.has(run.status) ? (
          <>
            <p>
              <span className={`badge ${run.status}`}>{run.status}</span> after {run.iterations} agent iteration(s).
            </p>
            <p>{run.summary ?? run.error ?? 'No summary provided.'}</p>
          </>
        ) : (
          <p style={{ color: 'var(--muted)' }}>The report appears when the run finishes.</p>
        )}
      </section>

      <section className="card full">
        <h2>Screenshots</h2>
        {run.screenshots.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>No screenshots yet.</p>
        ) : (
          <div className="shots">
            {run.screenshots.map((shot) => (
              <figure key={shot.file} style={{ margin: 0 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={api.screenshotUrl(runId, shot.file)} alt={shot.label} />
                <figcaption>{shot.label}</figcaption>
              </figure>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
