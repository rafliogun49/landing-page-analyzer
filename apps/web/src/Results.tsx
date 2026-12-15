import { useEffect, useState } from "react";
import { costOutcome, type PageSummary, PinnedIssue, ScoreBand, ScoreEvent, ScreenshotEvent } from "@lpa/shared";

import { BOOK_CALL_URL } from "./config";
const CIRCLE = 2 * Math.PI * 58;

const BAND_STYLE: Record<ScoreBand, { bg: string; fg: string; ring: string }> = {
  "Losing visitors": { bg: "#fde4e1", fg: "#b4322a", ring: "#ff7a6e" },
  "Needs work": { bg: "#fff2bf", fg: "#7a5b00", ring: "#ffcc00" },
  Solid: { bg: "#ddf6ea", fg: "#0b3b27", ring: "#12a06b" },
  Strong: { bg: "#ddf6ea", fg: "#0b3b27", ring: "#12a06b" },
};

/** Eases 0 -> target over `ms`; jumps straight to target when the visitor prefers reduced motion. */
function useCountUp(target: number, ms = 1100) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setV(target); return; }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      setV(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

/** False on first paint, true on the next frame, so CSS transitions have something to run from. */
function useMounted() {
  const [m, setM] = useState(false);
  useEffect(() => { const id = requestAnimationFrame(() => requestAnimationFrame(() => setM(true))); return () => cancelAnimationFrame(id); }, []);
  return m;
}

const ratingColor = (r: number) => (r >= 4 ? "#12a06b" : r === 3 ? "#1a2ccb" : "#b4322a");

export function Results(props: { url: string; summary: PageSummary; score: ScoreEvent; issues: PinnedIssue[]; shot: ScreenshotEvent | null; note: string | null; onReset: () => void }) {
  const { summary, score, issues, shot } = props;
  const [selected, setSelected] = useState<number | null>(null);
  const band = BAND_STYLE[score.band];
  const shown = useCountUp(score.score);
  const mounted = useMounted();
  const host = props.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return (
    <div className="results">
      <div className="results-head">
        <div>
          <span className="analyzing-url">{host} · analyzed just now</span>
          <h1>Your page scores {score.score}. Here's what's costing you {costOutcome(summary.primaryAction)}.</h1>
        </div>
        <button type="button" className="btn-outline" onClick={props.onReset}>Analyze another page</button>
      </div>

      <div className="results-top">
        <section aria-label="Score" className="score-card">
          <div className="score-row">
            <div className="ring">
              <svg role="img" aria-label={`Score ${score.score} out of 100`} width="136" height="136" viewBox="0 0 136 136">
                <circle cx="68" cy="68" r="58" fill="none" stroke="#102544" strokeWidth="14" />
                <circle
                  cx="68" cy="68" r="58" fill="none" stroke={band.ring} strokeWidth="14" strokeLinecap="round"
                  strokeDasharray={`${(CIRCLE * shown) / 100} ${CIRCLE}`} transform="rotate(-90 68 68)"
                />
              </svg>
              <div className="ring-num" aria-hidden="true">{shown}</div>
            </div>
            <div className="score-meta">
              <span className="band-pill" style={{ background: band.bg, color: band.fg }}>{score.band}</span>
              <span className="score-note">Out of 100. Bands: 0–49 losing visitors · 50–69 needs work · 70–84 solid · 85+ strong</span>
            </div>
          </div>
          <div className="score-rule" />
          <div className="summary">
            <span className="eyebrow">Page summary</span>
            <span className="goal-pill">Main goal: {summary.primaryAction}</span>
            <p><b>Offer:</b> {summary.offer}</p>
            <p><b>For:</b> {summary.audience}</p>
          </div>
        </section>

        <section aria-label="Score breakdown" className="breakdown">
          <div className="breakdown-head">
            <h2>How we scored it</h2>
            <span>Each criterion rated 1–5, weighted</span>
          </div>
          {score.criteria.map((c, ci) => (
            <div key={c.key} className="criterion">
              <div className="criterion-row">
                <span className="criterion-name">{c.name} <span className="criterion-weight">· {c.weight}%</span></span>
                <b>{c.rating}/5</b>
              </div>
              <div className="bar"><div style={{ width: mounted ? `${c.rating * 20}%` : "0%", background: ratingColor(c.rating), transitionDelay: `${ci * 120}ms` }} /></div>
              <span className="criterion-reason">{c.reason}</span>
            </div>
          ))}
        </section>
      </div>

      <div className="results-main">
        <section aria-label="Issues and fixes" className="issues">
          <h2 className="issues-title">
            {issues.length} {issues.length === 1 ? "thing" : "things"} stopping visitors from taking action
          </h2>
          {props.note && <p className="issues-note" role="note">{props.note}</p>}
          {issues.map((it, i) => (
            <article
              key={i}
              className={`issue-card${selected === i ? " selected" : ""}`}
              style={{ animationDelay: `${600 + i * 350}ms` }}
              onClick={() => setSelected(i)}
            >
              {it.pin ? (
                <button type="button" className={`pin ${it.severity}`} aria-pressed={selected === i} aria-label={`Issue ${i + 1}: show it on your page`} onClick={() => setSelected(i)}>{i + 1}</button>
              ) : (
                <span className={`pin ${it.severity}`} role="img" aria-label={`Issue ${i + 1}`}>{i + 1}</span>
              )}
              <div className="issue-body">
                <div className="issue-tags">
                  <span className={`sev ${it.severity}`}>{it.severity[0].toUpperCase() + it.severity.slice(1)}</span>
                  <span className="tag">{it.section}</span>
                  {it.visual && <span className="tag visual">Visual</span>}
                </div>
                <h3>{it.title}</h3>
                <span className="evidence">On your page: <b>“{it.evidence}”</b></span>
                <span><b>Why it matters:</b> {it.why}</span>
                <span className="fix"><b>Fix:</b> {it.fix}</span>
              </div>
            </article>
          ))}
        </section>

        {shot && <PageShot shot={shot} issues={issues} selected={selected} onSelect={setSelected} />}
      </div>

      <section className="cta-band">
        <div>
          <h2>Want us to fix these for you?</h2>
          <p>KPI Media builds and runs landing pages and ads for SMEs, with your KPI agreed in writing.</p>
        </div>
        <a className="cta-white" href={BOOK_CALL_URL}>Book a strategy call</a>
      </section>
    </div>
  );
}

const FIRST_SCREEN = 900;
const TILE = 1800;

/** The page's screenshots stacked top to bottom, with a numbered pin on each Issue's matched block. */
function PageShot(props: { shot: ScreenshotEvent; issues: PinnedIssue[]; selected: number | null; onSelect: (i: number) => void }) {
  const { shot } = props;
  // Tiles stop after a few screens, so pins below the captured part are left off.
  const covered = Math.min(shot.page.height, FIRST_SCREEN + TILE * shot.tiles.length);
  return (
    <section aria-label="Your page with issues marked" className="page-shot">
      <div className="page-shot-head"><span>Your page, issues pinned</span><span>Click an issue</span></div>
      <div className="page-shot-frame">
        <img src={`data:image/jpeg;base64,${shot.first}`} alt="Your page, first screen" />
        {shot.tiles.map((t, i) => (
          <img key={i} src={`data:image/jpeg;base64,${t}`} alt="" />
        ))}
        {props.issues.map((it, i) => {
          if (!it.pin) return null;
          const top = (it.pin.y * shot.page.height) / covered;
          if (top > 1) return null;
          return (
            <button
              key={i}
              type="button"
              className={`shot-pin ${it.severity}${props.selected === i ? " on" : ""}`}
              style={{ top: `${top * 100}%`, left: `${it.pin.x * 100}%` }}
              aria-label={`Issue ${i + 1}: ${it.title}`}
              aria-pressed={props.selected === i}
              onClick={() => props.onSelect(i)}
            >
              <span aria-hidden="true">{i + 1}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
