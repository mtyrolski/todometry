"use client";

import { memo, useEffect, useMemo, useState } from "react";
import { PLOT_HELP } from "../lib/dashboardCopy";
import type { MobileModel } from "../lib/mobile";
import { activityFigure, eventsFigure } from "../lib/mobilePlots";
import { MobilePlotCard } from "./MobilePlotCard";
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
  const common = {
    title: "Events Over Time",
    help: PLOT_HELP.eventsOverTime,
    actions: <ActivityControls days={days} log={log} onDays={setDays} onLog={setLog} />
  };
  return props.model && figure
    ? <MobilePlotCard {...common} figure={figure} height={310} hiddenByTitle={props.hiddenByTitle} />
    : <PlotCard key={props.scope} {...common} figure={figure} height={480} interactive persistViewport />;
});
