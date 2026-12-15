"use client";

import { useEffect, useState } from "react";
import type { ActivitySync } from "../lib/dashboardData";
import { requestJson } from "../lib/adminApi";

type ProgressStep = {
  label: string;
  hint: string;
};

type DashboardProgressLane = {
  id: string;
  label: string;
  detail: string;
  current: number;
  total: number;
  unit: string | null;
  status: "queued" | "active" | "done";
  updatedAt: string;
};

export type DashboardProgress = {
  sync?: ActivitySync;
  active: boolean;
  stage: string | null;
  step: number;
  totalSteps: number;
  startedAt: string | null;
  updatedAt: string | null;
  detail: string | null;
  unit?: string | null;
  subCurrent?: number | null;
  subTotal?: number | null;
  lanes?: DashboardProgressLane[];
  error: string | null;
};

const STEPS: ProgressStep[] = [
  {
    label: "Checking Todoist updates",
    hint: "Refreshing projects, tasks, and activity when needed"
  },
  {
    label: "Resolving project hierarchy",
    hint: "Resolving roots across active and archived projects"
  },
  {
    label: "Preparing dashboard data",
    hint: "Loading metadata and caches"
  }
];

const FALLBACK_TITLE = "Refreshing dashboard data";

export function Elapsed({ startedAt }: { startedAt?: string | null }) {
  const [mounted] = useState(Date.now);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - (startedAt ? Date.parse(startedAt) : mounted)) / 1000));
  return <span aria-live="off">{Math.floor(seconds / 60)}m {seconds % 60}s</span>;
}

// Progress changes must not invalidate any charts or re-fetch their data.
export function LiveProgress({ onFinished }: { onFinished?: (sync: ActivitySync) => void }) {
  const [progress, setProgress] = useState<DashboardProgress | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (signal.aborted) return;
      try {
        const next = await requestJson<DashboardProgress>("/api/dashboard/progress", { signal, cache: "no-store" });
        if (signal.aborted) return;
        if (typeof next.active !== "boolean") throw new Error("Missing progress");
        if (!next.active && onFinished) {
          if (!next.sync) throw new Error("Missing sync result");
          onFinished(next.sync);
          return;
        }
        setProgress(next);
        setUnavailable(false);
        timer = setTimeout(poll, document.hidden ? 5000 : 1000);
      } catch {
        if (signal.aborted) return;
        setUnavailable(true);
        timer = setTimeout(poll, 2500);
      }
    }
    if (onFinished) queueMicrotask(poll);
    else timer = setTimeout(poll, 450);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [onFinished]);

  return <>
    {unavailable && <p role="status">Progress unavailable. Retrying…</p>}
    {progress?.active
      ? <ProgressSteps progress={progress} compact={Boolean(onFinished)} />
      : !unavailable && <p className="muted" role="status">{onFinished ? "Checking sync progress…" : "Preparing dashboard…"}</p>}
  </>;
}

export function ProgressSteps({ progress, compact = false }: { progress: DashboardProgress | null; compact?: boolean }) {
  if (!progress?.active) return null;

  const totalSteps = progress.totalSteps || STEPS.length;
  const stepIndex = progress.step > 0 ? Math.min(progress.step - 1, totalSteps - 1) : 0;
  const ratio = stepIndex / totalSteps;
  const activeStep = STEPS[stepIndex];
  const stageLabel = progress.stage ?? activeStep?.label ?? "Working";
  const detail = progress.detail?.startsWith(stageLabel + ": ")
    ? progress.detail.slice(stageLabel.length + 2)
    : progress.detail || activeStep?.hint;
  const subTotal = progress.subTotal ?? 0;
  const subCurrent = progress.subCurrent ?? 0;
  const subRatio = subTotal > 0 && progress.unit !== "window" && progress.unit !== "page" ? Math.min(1, subCurrent / subTotal) : null;
  const subPercent = subRatio !== null ? Math.round(subRatio * 100) : null;
  const lanes = progress.lanes ?? [];
  if (compact) {
    const active = lanes.filter((lane) => lane.status === "active");
    const title = stageLabel === "Querying changed project data" ? "Syncing project changes" : stageLabel;
    const count = subRatio === null ? "" : `${subCurrent} of ${subTotal} ${progress.unit === "project" && subTotal !== 1 ? "projects" : progress.unit ?? ""}`;
    const summary = progress.unit === "project" && count ? count
      : [count, detail?.split("; workers=")[0]].filter(Boolean).join(" · ");
    return (
      <section className="syncProgress" role="status">
        <div className="syncProgressRow">
          <div className="syncProgressTask">
            <strong>{title}</strong>
            {summary && <span>{summary}</span>}
          </div>
          <div className="syncProgressMeta">
            Step {stepIndex + 1} of {totalSteps}
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
              <circle cx="8" cy="8" r="6.5" />
              <path d="M8 4v4l2.5 1.5" strokeLinecap="round" />
            </svg>
            <Elapsed startedAt={progress.startedAt} />
          </div>
        </div>
        {active.length > 0 && <div>{active.slice(0, 2).map((lane) => lane.label).join(" · ")}</div>}
        <div
          className="syncProgressTrack"
          role="progressbar"
          aria-label={title}
          aria-valuenow={subRatio === null ? undefined : Math.min(subCurrent, subTotal)}
          aria-valuemax={subRatio === null ? undefined : subTotal}
        >
          <span style={subRatio === null ? undefined : { width: `${subRatio * 100}%` }} />
        </div>
      </section>
    );
  }

  return (
    <section className="progressCard" role="status" aria-live="polite">
      <div className="progressHeader">
        <div>
          <p className="progressTitle">{FALLBACK_TITLE}</p>
          <p className="progressStage">{stageLabel}</p>
          {detail ? <p className="progressDetail">{detail}</p> : null}
          {subRatio !== null ? (
            <div className="progressSub">
              <div className="progressSubMeta">
                {subPercent}% • {subCurrent}/{subTotal}
              </div>
              <div className="progressSubTrack" aria-hidden>
                <div className="progressSubFill" style={{ width: `${subPercent}%` }} />
              </div>
            </div>
          ) : null}
          {progress.error ? <p className="progressError">{progress.error}</p> : null}
        </div>
        <p className="progressMeta">
          Step {stepIndex + 1} of {totalSteps} · <Elapsed startedAt={progress.startedAt} />
        </p>
      </div>

      {lanes.length > 0 ? (
        <div className="progressLanes">
          {lanes.map((lane) => {
            const laneRatio = lane.total > 0 ? Math.min(1, lane.current / lane.total) : 0;
            const lanePercent = Math.round(laneRatio * 100);
            const laneUnit = lane.unit ? ` ${lane.unit}` : "";
            const laneMeta = lane.status === "queued"
              ? "Queued"
              : `${lanePercent}% • ${lane.current}/${lane.total}${laneUnit}`;
            return (
              <div
                key={lane.id}
                className={`progressLane progressLane-${lane.status}`}
                role="progressbar"
                aria-label={lane.label}
                aria-valuemin={0}
                aria-valuemax={lane.total}
                aria-valuenow={lane.current}
              >
                <div className="progressLaneHeader">
                  <span className="progressLaneLabel">{lane.label}</span>
                  <span className="progressLaneMeta">{laneMeta}</span>
                </div>
                <p className="progressLaneDetail">{lane.detail}</p>
                <div className="progressLaneTrack" aria-hidden>
                  <div
                    className="progressLaneFill"
                    style={{ width: `${lanePercent}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="progressTrack" aria-hidden>
        <div className="progressFill" style={{ width: `${Math.round(ratio * 100)}%` }} />
        <div className="progressSweep" />
      </div>

      <div className="progressSteps" aria-hidden>
        {STEPS.map((step, idx) => {
          const state = idx < stepIndex ? "done" : idx === stepIndex ? "active" : "pending";
          return (
            <div key={step.label} className={`progressStep progressStep-${state}`}>
              <span className="progressDot" />
              <div>
                <p className="progressLabel">{step.label}</p>
                <p className="progressHint">{step.hint}</p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
