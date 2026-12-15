import { normalizeUrl, type PinnedIssue, type PageSummary, type ScoreEvent, UNREADABLE_MESSAGES, type ScreenshotEvent, type StepEvent, type StepName, type UnreadableReason } from "@lpa/shared";
import { useRef, useState, type FormEvent } from "react";
import { BOOK_CALL_URL } from "./config";
import { Logo } from "./Logo";
import { Results } from "./Results";
import { streamAnalyze } from "./stream";


const STEP_LABELS: Record<StepName, string> = {
  load: "Loading page",
  read: "Reading content",
  look: "Looking at the design",
  analyze: "Analyzing",
  check: "Checking evidence",
};

type StepState = { status: "active" | "done"; detail?: string };
type Phase = "home" | "analyzing" | "finished";

export function App() {
  const [phase, setPhase] = useState<Phase>("home");
  const [url, setUrl] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [steps, setSteps] = useState<Partial<Record<StepName, StepState>>>({});
  const [streamError, setStreamError] = useState<string | null>(null);
  const [shot, setShot] = useState<ScreenshotEvent | null>(null);
  const [unreadable, setUnreadable] = useState<{ reason: UnreadableReason; message: string } | null>(null);
  const [summary, setSummary] = useState<PageSummary | null>(null);
  const [score, setScore] = useState<ScoreEvent | null>(null);
  const [issues, setIssues] = useState<PinnedIssue[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const normalized = normalizeUrl(url);
    if (!normalized) {
      setFieldError("Enter a full page address, like https://yourbusiness.com/offer");
      return;
    }
    setFieldError(null);
    setStreamError(null);
    setSteps({});
    setShot(null);
    setUnreadable(null);
    setSummary(null);
    setScore(null);
    setIssues([]);
    setNote(null);
    setUrl(normalized);
    setPhase("analyzing");
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let finished = false;
    try {
      for await (const msg of streamAnalyze(normalized, ctrl.signal)) {
        if (msg.event === "step") {
          const s: StepEvent = msg.data;
          setSteps((prev) => ({ ...prev, [s.name]: { status: s.status, detail: s.detail ?? prev[s.name]?.detail } }));
        } else if (msg.event === "screenshot") {
          setShot(msg.data);
        } else if (msg.event === "summary") {
          setSummary(msg.data);
        } else if (msg.event === "score") {
          setScore(msg.data);
        } else if (msg.event === "issue") {
          const issue = msg.data;
          setIssues((prev) => [...prev, issue]);
        } else if (msg.event === "note") {
          setNote(msg.data.message);
        } else if (msg.event === "unreadable") {
          setUnreadable(msg.data);
          finished = true;
        } else if (msg.event === "done") {
          finished = true;
        } else {
          setStreamError(msg.data.message);
          finished = true;
        }
      }
      if (!finished) setStreamError("The connection dropped before the analysis finished.");
    } catch (err) {
      if (!ctrl.signal.aborted) setStreamError(err instanceof Error ? err.message : "Something went wrong.");
    }
    setPhase("finished");
  }

  function reset() {
    abortRef.current?.abort();
    setPhase("home");
    setUrl("");
    setSteps({});
    setShot(null);
    setUnreadable(null);
    setStreamError(null);
    setSummary(null);
    setScore(null);
    setIssues([]);
    setNote(null);
  }

  return (
    <div className="page">
      <header className="site-header">
        <div className="site-header-inner">
          <a className="brand" href="/" aria-label="KPI Media home" onClick={(e) => { e.preventDefault(); reset(); }}>
            <Logo />
            <span className="brand-divider" />
            <span className="brand-name">Landing Page Analyzer</span>
          </a>
          <a className="btn-dark" href={BOOK_CALL_URL}>Book a strategy call</a>
        </div>
      </header>

      <main className="main">
        {phase === "home" ? (
          <Home url={url} setUrl={setUrl} error={fieldError} onSubmit={onSubmit} />
        ) : unreadable ? (
          <Unreadable url={url} reason={unreadable.reason} message={unreadable.message} onReset={reset} />
        ) : score && summary && phase === "finished" ? (
          <Results url={url} summary={summary} score={score} issues={issues} shot={shot} note={note} onReset={reset} />
        ) : (
          <Timeline url={url} steps={steps} shot={shot} summary={summary} error={streamError} done={phase === "finished"} onReset={reset} />
        )}
      </main>
    </div>
  );
}

function Home(props: { url: string; setUrl: (v: string) => void; error: string | null; onSubmit: (e: FormEvent) => void }) {
  return (
    <>
      <div className="hero">
        <span className="pill">Free landing page audit · by KPI Media</span>
        <h1>Your ads bring the clicks.<br />Is your page losing them?</h1>
        <p className="lede">
          Paste your landing page URL. In about 30 seconds you get a score, a plain summary, and the 3–5 things most
          likely stopping visitors from taking action, with how to fix each one.
        </p>
        <form className="url-form" onSubmit={props.onSubmit} noValidate>
          <label htmlFor="url" className="sr-only">Landing page URL</label>
          <div className="url-field">
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5e6d88" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></svg>
            <input
              id="url"
              type="text"
              inputMode="url"
              autoComplete="url"
              placeholder="https://yourbusiness.com/offer"
              value={props.url}
              onChange={(e) => props.setUrl(e.target.value)}
              aria-invalid={props.error ? true : undefined}
              aria-describedby={props.error ? "url-error" : undefined}
            />
          </div>
          <button type="submit" className="btn-blue">Analyze my page</button>
        </form>
        {props.error && <p id="url-error" className="field-error" role="alert">{props.error}</p>}
        <p className="fine">No sign-up · Works on homepages, campaign pages and product pages</p>
      </div>

      <section aria-label="What you get" className="cards">
        <div className="card"><span className="stat">0–100</span><h2>A score you can explain</h2><p>Five criteria, each rated with a reason: offer clarity, call to action, trust, visual hierarchy and friction.</p></div>
        <div className="card"><span className="stat">1 action</span><h2>Judged against your goal</h2><p>We find the one thing your page wants visitors to do, then check if everything on it helps them do it.</p></div>
        <div className="card"><span className="stat">3–5 fixes</span><h2>Pinned to your actual page</h2><p>Every issue quotes the exact words on your page and marks the spot on a screenshot. No generic advice.</p></div>
      </section>
    </>
  );
}

const PENDING_HINT: Record<StepName, string> = {
  load: "Opening your page in a real browser",
  read: "Headlines, buttons and copy",
  look: "First screen plus scroll tiles",
  analyze: "Rating 5 criteria against your main goal",
  check: "Every quote matched to your page",
};

function Timeline(props: {
  url: string;
  steps: Partial<Record<StepName, StepState>>;
  shot: ScreenshotEvent | null;
  summary: PageSummary | null;
  error: string | null;
  done: boolean;
  onReset: () => void;
}) {
  const host = props.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return (
    <div className="analyzing">
      <div className="analyzing-head">
        <div>
          <span className="analyzing-kicker">{props.error ? "Stopped" : "Analyzing"}</span>
          <h1 className="analyzing-title">{host}</h1>
        </div>
        <span className="analyzing-hint">About 30 seconds · keep this tab open</span>
      </div>
      <div className="analyzing-body">
        <ol className="timeline" aria-label="Progress" aria-live="polite">
          {(Object.keys(STEP_LABELS) as StepName[]).map((name) => {
            const s = props.steps[name];
            const status = s?.status ?? "pending";
            return (
              <li key={name} className={`tl-item ${status}`}>
                <span className="tl-dot" aria-hidden="true">
                  {status === "done" && (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0f7a4e" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5L20 7" /></svg>
                  )}
                </span>
                <div>
                  <div className="tl-label">{STEP_LABELS[name]}</div>
                  <div className="tl-detail">{s?.detail ?? PENDING_HINT[name]}</div>
                </div>
              </li>
            );
          })}
        </ol>
        <div className="analyzing-right">
          {props.summary ? (
            <section className="panel" aria-label="Page summary">
              <div className="panel-tags">
                <span className="eyebrow dark">Page summary</span>
                <span className="goal-pill soft">Main goal: {props.summary.primaryAction}</span>
              </div>
              <p className="panel-text">{props.summary.offer}</p>
            </section>
          ) : (
            <section className="panel" aria-hidden="true">
              <div className="sk" style={{ height: 14, width: "40%" }} />
              <div className="sk" style={{ height: 14, width: "92%" }} />
              <div className="sk" style={{ height: 14, width: "70%" }} />
            </section>
          )}
          <section className="panel panel-row" aria-hidden="true">
            <div className="sk sk-ring" />
            <div className="sk-lines">
              {[70, 90, 55, 80, 65].map((w, i) => <div key={i} className="sk" style={{ height: 14, width: `${w}%` }} />)}
            </div>
          </section>
          {props.shot ? (
            <section className="panel" aria-label="Page screenshot">
              <div className="panel-cap"><span>Your page as visitors see it</span><span>{props.shot.page.width} px wide</span></div>
              <div className="shot-window">
                <img src={`data:image/jpeg;base64,${props.shot.first}`} alt="First screen of your page" />
              </div>
            </section>
          ) : (
            <section className="panel" aria-hidden="true">
              <div className="sk" style={{ height: 320 }} />
            </section>
          )}
        </div>
      </div>
      {props.error && <p className="field-error" role="alert">{props.error}</p>}
      {props.done && <button type="button" className="btn-blue" onClick={props.onReset}>Analyze another page</button>}
    </div>
  );
}

const OTHER_REASONS =
  "The page blocked our visit (bot protection or a login wall) · The link is broken or returns an error · It took longer than 30 seconds to load · It isn't a web page (a PDF or an image) · It has too little text to judge";

function Unreadable(props: { url: string; reason: UnreadableReason; message: string; onReset: () => void }) {
  const { label } = UNREADABLE_MESSAGES[props.reason];
  const message = props.message;
  return (
    <div className="unreadable">
      <div className="unreadable-icon">
        <svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#b4322a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /><path d="M8 11h6" /></svg>
      </div>
      <div className="unreadable-head">
        <span className="analyzing-url">{props.url}</span>
        <h1>We couldn't read enough of this page to judge it.</h1>
        <p className="lede">Rather than guess, we're not giving it a score. Here's what we found:</p>
      </div>
      <section className="unreadable-card">
        <div className="unreadable-reason">
          <span className="reason-pill">{label}</span>
          <p>{message}</p>
        </div>
        <div className="unreadable-rule" />
        <div className="unreadable-others">
          <b>Other reasons you might see here</b>
          <span>{OTHER_REASONS}</span>
        </div>
      </section>
      <div className="unreadable-actions">
        <button type="button" className="btn-blue" onClick={props.onReset}>Try another URL</button>
        <a className="btn-outline" href={BOOK_CALL_URL}>Talk to KPI Media about this page</a>
      </div>
    </div>
  );
}
