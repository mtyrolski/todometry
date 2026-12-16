"use client";

import { memo, useEffect, useMemo, useState } from "react";
import { PLOT_HELP } from "../lib/dashboardCopy";
import type { MobileModel } from "../lib/mobile";
import { activityFigure, eventsFigure } from "../lib/mobilePlots";
import { PlotCard, type PlotlyFigure } from "./PlotCard";

type Props = { scope: string; figure?: PlotlyFigure; model?: never } | {
  model: MobileModel;
  scope?: never;
  range: number;
  hiddenByTitle: Map<string, Set<string>>;
};

function ActivityControls({ days, onDays, log, onLog }: {
  days: number;
  onDays: (value: number) => void;
  log: boolean;
  onLog: (value: boolean) => void;
}) {
  const [preview, setPreview] = useState(days);
  // Keep the thumb responsive. Plotly serializes redraws, including obsolete ones.
  useEffect(() => {
    if (preview === days) return;
    const timer = setTimeout(() => onDays(preview), 140);
    return () => clearTimeout(timer);
  }, [preview, days, onDays]);

  return (
    <div className="activityControls">
      <label>
        Smoothing
        <input aria-label="Activity smoothing" type="range" min="1" max="30" value={preview}
          aria-valuetext={`${preview} ${preview === 1 ? "day" : "days"}`}
          onChange={(event) => setPreview(Number(event.target.value))}
          onPointerUp={() => onDays(preview)} />
        <span>{preview}d</span>
      </label>
      <label><input type="checkbox" checked={log} onChange={(event) => onLog(event.target.checked)} /> Log scale</label>
    </div>
  );
}

export const ActivityPlot = memo(function ActivityPlot(props: Props) {
  const [days, setDays] = useState(7);
  const [log, setLog] = useState(true);
  const { model } = props;
  const range = props.model ? props.range : 0;
  const source = props.model ? undefined : props.figure;
  const figure = useMemo(() => model
    ? eventsFigure(model, range, days, log)
    : source && activityFigure(source, days, log), [model, range, source, days, log]);
  const title = "Events Over Time";
  const saved = props.model ? props.hiddenByTitle : undefined;
  const [hidden, setHidden] = useState<Set<string> | undefined>(() => saved?.get(title));
  const traces = (figure?.data ?? []) as { name: string; line?: { color?: string }; customdata?: number[] }[];
  const lines = traces.filter(trace => Array.isArray(trace.customdata));
  const selected = lines.filter(trace => hidden ? !hidden.has(trace.name)
    : trace.name === "Added" || trace.name === "Completion actions");
  const visible = selected.length && (hidden || selected.some(trace => trace.customdata?.some(Boolean)))
    ? selected : lines;
  const legend = lines.length > 1 && (
    <div className="activityLines" role="group" aria-label="Visible event types">
      {lines.map(trace => {
        const active = visible.includes(trace);
        return <button type="button" key={trace.name} aria-pressed={active}
          disabled={active && visible.length === 1}
          onClick={() => {
            const next = new Set(lines.filter(line => !visible.includes(line)).map(line => line.name));
            if (active) next.add(trace.name);
            else next.delete(trace.name);
            saved?.set(title, next);
            setHidden(next);
          }}>
          <i aria-hidden="true" style={{ backgroundColor: trace.line?.color }} />
          {trace.name}
        </button>;
      })}
    </div>
  );
  const displayed = figure && lines.length
    ? { ...figure, data: traces.filter(trace => !lines.includes(trace) || visible.includes(trace)) }
    : figure;
  const common = {
    title, legendContent: legend,
    help: PLOT_HELP.eventsOverTime,
    actions: <ActivityControls days={days} log={log} onDays={setDays} onLog={setLog} />
  };
  return <PlotCard key={props.scope} {...common} figure={displayed} height={model ? 310 : 410}
    compact={Boolean(model)} interactive={!model} persistViewport />;
});
