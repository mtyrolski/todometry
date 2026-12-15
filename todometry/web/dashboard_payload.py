import json
from datetime import date, datetime, timedelta
from collections.abc import Mapping, Sequence
from typing import Any, cast

from fastapi import HTTPException
from loguru import logger
import pandas as pd

from todometry.core.completions import effective_completion_mask
import plotly.graph_objects as go
import plotly.io as pio

from todometry.features.habit_tracker import summarize_tracked_habits
from todometry.core.types import Project
from todometry.features.stats import extract_task_due_date

FIRE_TASK_LABEL = "fire \U0001f9ef\U0001f692"
DEFAULT_URGENCY_SETTINGS = {
    "enabled": True,
    "fire_label": FIRE_TASK_LABEL,
    "fire_labels": (FIRE_TASK_LABEL,),
    "warn_priority_thresholds": (4, 3),
    "warn_priority_min_count": 1,
    "warn_due_within_days": 0,
    "warn_due_min_count": 1,
    "warn_deadline_within_days": 0,
    "warn_deadline_min_count": 1,
    "danger_on_fire_label": True,
    "warn_on_priority": True,
    "warn_on_due": True,
    "warn_on_deadline": True,
    "warn_summary_label": "Attention needed",
    "danger_summary_label": "Urgent attention needed",
    "badge_labels": {
        "good": "OK",
        "warn": "Watch",
        "danger": "Urgent",
    },
}
DEFAULT_PLOT_EVENT_COLOR = "#ff6b7a"
MAX_PLOT_HISTORY_WEEKS = 260
URGENCY_COUNT_KEYS = (
    "fireTasks",
    "p1Tasks",
    "p2Tasks",
    "p3Tasks",
    "p4Tasks",
    "priorityTasks",
    "dueTasks",
    "deadlineTasks",
)
URGENCY_PRIORITY_CHIPS = (
    (4, "p1Tasks"),
    (3, "p2Tasks"),
    (2, "p3Tasks"),
    (1, "p4Tasks"),
)
URGENCY_PRIORITY_CHIP_BY_VALUE = dict(URGENCY_PRIORITY_CHIPS)
URGENCY_MATCH_KEYS = ("fire", "priority", "due", "deadline")


def _normalize_label_name(value: str) -> str:
    return value.strip().casefold()


def _task_matches_any_label(task: Any, label_names: Sequence[str]) -> bool:
    normalized_labels = {
        _normalize_label_name(str(label)) for label in label_names if str(label).strip()
    }
    if not normalized_labels:
        return False
    task_labels = {
        _normalize_label_name(str(label)) for label in (task.task_entry.labels or [])
    }
    return bool(task_labels & normalized_labels)


def _task_due_within_days(
    task_value: Any,
    reference_day: date,
    within_days: int,
) -> bool:
    task_date = extract_task_due_date(task_value)
    if task_date is None:
        return False
    if within_days <= 0:
        return task_date.date() <= reference_day
    upper_bound = reference_day + timedelta(days=within_days)
    return task_date.date() <= upper_bound


def _normalize_urgency_settings(
    settings: Mapping[str, Any] | None,
) -> dict[str, Any]:
    normalized = dict(DEFAULT_URGENCY_SETTINGS)
    if not isinstance(settings, Mapping):
        return normalized
    normalized.update(settings)
    badge_labels = settings.get("badge_labels")
    if isinstance(badge_labels, Mapping):
        normalized["badge_labels"] = {
            key: str(
                badge_labels.get(key) or DEFAULT_URGENCY_SETTINGS["badge_labels"][key]
            )
            for key in ("good", "warn", "danger")
        }
    thresholds = settings.get("warn_priority_thresholds")
    if isinstance(thresholds, Sequence) and not isinstance(thresholds, str):
        normalized["warn_priority_thresholds"] = tuple(
            int(value) for value in thresholds if str(value).strip()
        )
    fire_labels = settings.get("fire_labels")
    if isinstance(fire_labels, Sequence) and not isinstance(fire_labels, str):
        normalized["fire_labels"] = tuple(
            str(value).strip() for value in fire_labels if str(value).strip()
        )
    elif isinstance(settings.get("fire_label"), str):
        label = str(settings["fire_label"]).strip()
        normalized["fire_labels"] = (label,) if label else tuple()
    else:
        normalized["fire_labels"] = tuple(DEFAULT_URGENCY_SETTINGS["fire_labels"])
    for field_name in (
        "warn_priority_min_count",
        "warn_due_min_count",
        "warn_deadline_min_count",
    ):
        try:
            normalized[field_name] = max(
                1, int(settings.get(field_name, normalized[field_name]))
            )
        except (TypeError, ValueError):
            normalized[field_name] = DEFAULT_URGENCY_SETTINGS[field_name]
    return normalized


def _join_condition_labels(labels: Sequence[str]) -> str:
    visible = [label for label in labels if label]
    if not visible:
        return ""
    if len(visible) == 1:
        return visible[0]
    if len(visible) == 2:
        return f"{visible[0]} and {visible[1]}"
    return f"{', '.join(visible[:-1])}, and {visible[-1]}"


def _empty_urgency_counts() -> dict[str, int]:
    return dict.fromkeys(URGENCY_COUNT_KEYS, 0)


def _urgency_payload(
    state: str,
    title: str,
    summary: str,
    reference_day: date,
    total: int,
    counts: dict[str, int],
    urgency_settings: dict[str, Any],
    visible_chips: list[str],
    *,
    use_configured_good: bool = False,
) -> dict[str, Any]:
    badge_labels = urgency_settings["badge_labels"]
    return {
        "state": state,
        "title": title,
        "summary": summary,
        "todayLabel": reference_day.isoformat(),
        "total": total,
        "counts": counts,
        "badgeLabel": str(badge_labels["good"] if use_configured_good else "OK")
        if state == "good"
        else str(badge_labels[state]),
        "helpKey": "Urgency Status",
        "configurable": True,
        "visibleChips": visible_chips,
    }


def _dominant_counts(series: pd.Series, limit: int | None = None) -> pd.Series:
    counts = series.fillna("").replace("", "(unknown)").value_counts()
    return counts.head(limit) if limit is not None else counts


def _first_count(counts: pd.Series) -> tuple[str, int] | None:
    return None if counts.empty else (str(counts.index[0]), int(counts.iloc[0]))


def _top_count(series: pd.Series) -> tuple[str, int] | None:
    return _first_count(series.value_counts())


def evaluate_urgency_status(
    active_projects: Sequence[Project] | None,
    *,
    today: date | None = None,
    settings: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    reference_day = today or datetime.now().date()
    urgency_settings = _normalize_urgency_settings(settings)
    visible_chips: list[str] = []
    active_condition_labels: list[str] = []
    if not bool(urgency_settings["enabled"]):
        return _urgency_payload(
            "good",
            "Monitoring disabled",
            "Urgency monitoring is disabled in dashboard settings.",
            reference_day,
            0,
            _empty_urgency_counts(),
            urgency_settings,
            [],
            use_configured_good=True,
        )
    counts = _empty_urgency_counts()
    warn_priority_thresholds = set(
        int(value) for value in urgency_settings["warn_priority_thresholds"]
    )
    warn_due_within_days = int(urgency_settings["warn_due_within_days"])
    warn_deadline_within_days = int(urgency_settings["warn_deadline_within_days"])
    fire_labels = tuple(
        str(value) for value in urgency_settings["fire_labels"] if str(value).strip()
    )
    enabled_flags = {
        "fire": bool(urgency_settings["danger_on_fire_label"]) and bool(fire_labels),
        "priority": bool(urgency_settings["warn_on_priority"]),
        "due": bool(urgency_settings["warn_on_due"]),
        "deadline": bool(urgency_settings["warn_on_deadline"]),
    }
    task_matches: list[dict[str, bool | str | None]] = []

    if enabled_flags["fire"]:
        visible_chips.append("fireTasks")
    if enabled_flags["priority"]:
        priority_chips = [
            chip_key
            for threshold, chip_key in URGENCY_PRIORITY_CHIPS
            if threshold in warn_priority_thresholds
        ]
        visible_chips.extend(priority_chips)
        if priority_chips:
            active_condition_labels.append("priority")
    if enabled_flags["due"]:
        visible_chips.append("dueTasks")
        active_condition_labels.append("due date")
    if enabled_flags["deadline"]:
        visible_chips.append("deadlineTasks")
        active_condition_labels.append("deadline")

    for project in active_projects or []:
        for task in project.tasks or []:
            task_entry = task.task_entry
            fire = bool(enabled_flags["fire"]) and _task_matches_any_label(
                task, fire_labels
            )
            priority_chip = URGENCY_PRIORITY_CHIP_BY_VALUE.get(task_entry.priority)
            if (
                task_entry.priority not in warn_priority_thresholds
                or not enabled_flags["priority"]
            ):
                priority_chip = None
            priority = priority_chip is not None
            due = bool(enabled_flags["due"]) and _task_due_within_days(
                task_entry.due,
                reference_day,
                warn_due_within_days,
            )
            deadline = bool(enabled_flags["deadline"]) and _task_due_within_days(
                task_entry.deadline,
                reference_day,
                warn_deadline_within_days,
            )

            task_matches.append(
                matches := {
                    "fire": fire,
                    "priority": priority,
                    "due": due,
                    "deadline": deadline,
                    "priority_chip": priority_chip,
                }
            )
            count_keys = (
                ("fireTasks", "fire"),
                (priority_chip, "priority"),
                ("priorityTasks", "priority"),
                ("dueTasks", "due"),
                ("deadlineTasks", "deadline"),
            )
            for count_key, match_key in count_keys:
                if count_key and matches[match_key]:
                    counts[count_key] += 1

    trigger_specs = {
        "fire": counts["fireTasks"] > 0,
        "priority": counts["priorityTasks"]
        >= int(urgency_settings["warn_priority_min_count"]),
        "due": counts["dueTasks"] >= int(urgency_settings["warn_due_min_count"]),
        "deadline": counts["deadlineTasks"]
        >= int(urgency_settings["warn_deadline_min_count"]),
    }
    active_match_count = sum(
        1
        for item in task_matches
        if any(trigger_specs[key] and item[key] for key in URGENCY_MATCH_KEYS)
    )

    if trigger_specs["fire"]:
        state = "danger"
        title = str(urgency_settings["danger_summary_label"])
        fire_count = counts["fireTasks"]
        summary = (
            f"{fire_count} fire task{'s' if fire_count != 1 else ''} are active."
            f" {active_match_count} task{'s' if active_match_count != 1 else ''} total"
            " need attention."
        )
    elif any(trigger_specs[key] for key in ("priority", "due", "deadline")):
        state = "warn"
        title = str(urgency_settings["warn_summary_label"])
        condition_labels = _join_condition_labels(active_condition_labels)
        condition_phrase = (
            f" the configured {condition_labels} thresholds"
            if condition_labels
            else " the configured urgency thresholds"
        )
        summary = (
            f"{active_match_count} active task{'s' if active_match_count != 1 else ''}"
            f" match{condition_phrase}."
        )
    else:
        state = "good"
        title = "All clear"
        summary = "No configured urgency thresholds are currently met."

    return _urgency_payload(
        state,
        title,
        summary,
        reference_day,
        active_match_count,
        counts,
        urgency_settings,
        visible_chips,
    )


def _utc_activity_index(values: pd.Index | pd.Series) -> pd.DatetimeIndex:
    # Old snapshots can mix naive UTC values with offset-aware timestamps.
    parsed = pd.to_datetime(values, errors="coerce", format="mixed", utc=True)
    return pd.DatetimeIndex(parsed, name=values.name).tz_localize(None)


def normalize_activity_df(df_activity) -> pd.DataFrame:
    if not isinstance(df_activity, pd.DataFrame):
        return empty_activity_df()

    # Published snapshots and the derived chart inputs are read-only. Check
    # for legacy date columns before reusing a sorted UTC-naive index.
    index = df_activity.index
    dates = df_activity.get("date")
    if (
        isinstance(index, pd.DatetimeIndex)
        and index.tz is None
        and not index.hasnans
        and index.is_monotonic_increasing
        and (
            dates is None
            or (
                isinstance(dates, pd.Series)
                and dates.dtype == index.dtype
                and index.equals(pd.DatetimeIndex(dates))
            )
        )
    ):
        return df_activity

    normalized = df_activity.copy()
    date_index = None
    date_column = normalized.get("date")
    if isinstance(date_column, pd.Series):
        date_values = _utc_activity_index(date_column)
        if (
            normalized.empty
            or not isinstance(normalized.index, pd.DatetimeIndex)
            or date_values.notna().any()
        ):
            normalized["date"] = date_values
            date_index = date_values

    if date_index is None:
        date_index = _utc_activity_index(normalized.index)
    normalized.index = date_index
    return cast(pd.DataFrame, normalized.loc[date_index.notna()].sort_index())


def period_bounds(df_activity, granularity: str) -> dict[str, Any]:
    df_activity = normalize_activity_df(df_activity)
    granularity_to_timedelta = {
        "W": timedelta(weeks=1),
        "ME": timedelta(weeks=4),
        "3ME": timedelta(weeks=12),
    }
    timespan = granularity_to_timedelta[granularity]

    end_range = safe_activity_anchor(df_activity) + timedelta(microseconds=1)
    beg_range = end_range - timespan
    previous_beg_range = beg_range - timespan
    previous_end_range = end_range - timespan

    current_period_str = (
        f"{beg_range.strftime('%Y-%m-%d')} to {end_range.strftime('%Y-%m-%d')}"
    )
    previous_period_str = (
        f"{previous_beg_range.strftime('%Y-%m-%d')} "
        f"to {previous_end_range.strftime('%Y-%m-%d')}"
    )

    return {
        "beg": beg_range,
        "end": end_range,
        "prevBeg": previous_beg_range,
        "prevEnd": previous_end_range,
        "currentLabel": current_period_str,
        "previousLabel": previous_period_str,
    }


def extract_metrics_dict(
    df_activity,
    periods: dict[str, Any],
) -> list[dict[str, Any]]:
    df_activity = normalize_activity_df(df_activity)

    def counts_in_window(beg: datetime, end: datetime) -> tuple[int, dict[str, int]]:
        frame = cast(
            pd.DataFrame,
            df_activity[(df_activity.index >= beg) & (df_activity.index < end)],
        )
        counts = cast(pd.Series, frame["type"]).value_counts().to_dict()
        counts["completed"] = int(effective_completion_mask(frame).sum())
        return len(frame), counts

    current_events, current = counts_in_window(periods["beg"], periods["end"])
    previous_events, previous = counts_in_window(periods["prevBeg"], periods["prevEnd"])
    specs = (
        ("Events", None, False),
        ("Completed Tasks", "completed", False),
        ("Added Tasks", "added", False),
        ("Rescheduled Tasks", "rescheduled", True),
    )
    metrics: list[dict[str, Any]] = []
    for name, kind, inverse in specs:
        value = current_events if kind is None else int(current.get(kind, 0))
        old_value = previous_events if kind is None else int(previous.get(kind, 0))
        metrics.append(
            {
                "name": name,
                "value": value,
                "deltaPercent": round((value - old_value) / old_value * 100, 2)
                if old_value
                else None,
                "inverseDelta": inverse,
            }
        )
    return metrics


def fig_to_dict(fig) -> dict[str, Any]:
    payload = pio.to_json(fig, validate=False, pretty=False)
    figure = json.loads(payload or "{}")
    # Both web plot renderers supply the theme. A Plotly template repeated
    # across every figure and playback frame adds no chart information.
    figure.get("layout", {}).pop("template", None)
    return figure


def _datetime_or_none(value: Any) -> datetime | None:
    if value is None or bool(pd.isna(cast(Any, value))):
        return None
    if isinstance(value, pd.Timestamp):
        return value.to_pydatetime(warn=False)
    if isinstance(value, datetime):
        return value
    try:
        return datetime.fromisoformat(str(value))
    except ValueError:
        return None


def compute_plot_history_beg(
    df_activity,
    *,
    end: datetime,
    max_weeks: int = MAX_PLOT_HISTORY_WEEKS,
) -> datetime:
    """Return the bounded history start used for scrollable time-series figures."""

    df_activity = normalize_activity_df(df_activity)
    fallback = end - timedelta(weeks=max_weeks)
    if df_activity.empty:
        return fallback
    try:
        first_value = pd.to_datetime(df_activity.index).min()
    except Exception as exc:  # pragma: no cover - defensive
        logger.debug(f"Failed to resolve activity history start; using fallback: {exc}")
        return fallback
    first_dt = _datetime_or_none(first_value)
    if first_dt is None:
        return fallback
    return max(first_dt, fallback)


def normalize_plot_events(config: Mapping[str, Any] | None) -> list[dict[str, str]]:
    if not isinstance(config, Mapping):
        return []
    raw_events = config.get("plot_events", [])
    if not isinstance(raw_events, Sequence) or isinstance(raw_events, str):
        return []

    events: list[dict[str, str]] = []
    for item in raw_events:
        if not isinstance(item, Mapping):
            continue
        raw_date = str(item.get("date") or "").strip()
        raw_label = str(item.get("label") or "").strip()
        if not raw_date or not raw_label:
            continue
        try:
            event_date = parse_yyyy_mm_dd(raw_date).strftime("%Y-%m-%d")
        except HTTPException:
            logger.warning("Skipping invalid dashboard plot event date: {}", raw_date)
            continue
        color = str(item.get("color") or DEFAULT_PLOT_EVENT_COLOR).strip()
        events.append({"date": event_date, "label": raw_label, "color": color})
    return events


def add_plot_event_markers(
    fig: go.Figure,
    events: Sequence[Mapping[str, str]],
    *,
    beg: datetime,
    end: datetime,
) -> go.Figure:
    """Add annotated vertical event lines to date-axis completion plots."""

    for event in events[:100]:
        raw_date = str(event.get("date") or "").strip()
        label = str(event.get("label") or "").strip()
        if not raw_date or not label:
            continue
        try:
            event_dt = parse_yyyy_mm_dd(raw_date)
        except HTTPException:
            continue
        if event_dt < beg or event_dt > end:
            continue
        color = str(event.get("color") or DEFAULT_PLOT_EVENT_COLOR).strip()
        x_value = event_dt.isoformat()
        fig.add_shape(
            type="line",
            xref="x",
            yref="paper",
            x0=x_value,
            x1=x_value,
            y0=0,
            y1=1,
            line=dict(color=color, width=4),
            opacity=0.92,
        )
        fig.add_annotation(
            x=x_value,
            y=1,
            xref="x",
            yref="paper",
            text=label,
            showarrow=False,
            yanchor="bottom",
            font=dict(size=12, color=color),
            bgcolor="rgba(17,19,24,0.78)",
            bordercolor=color,
            borderwidth=1,
            borderpad=3,
        )
    return fig


def parse_yyyy_mm_dd(value: str) -> datetime:
    try:
        return datetime.strptime(value, "%Y-%m-%d")
    except ValueError as exc:
        raise HTTPException(
            status_code=400, detail="Dates must use YYYY-MM-DD format"
        ) from exc


def safe_activity_anchor(df_activity) -> datetime:
    df_activity = normalize_activity_df(df_activity)
    anchor = datetime.now()
    if df_activity is not None and not df_activity.empty:
        try:
            max_value = pd.to_datetime(df_activity.index).max()
        except Exception as exc:  # pragma: no cover - defensive
            logger.debug(f"Failed to resolve activity anchor; defaulting to now: {exc}")
            max_value = None

        anchor = _datetime_or_none(max_value) or anchor
    return anchor


def empty_activity_df() -> pd.DataFrame:
    df = pd.DataFrame(
        columns=pd.Index(
            [
                "id",
                "title",
                "type",
                "parent_project_id",
                "parent_project_name",
                "root_project_id",
                "root_project_name",
                "parent_item_id",
                "task_id",
                "date",
            ]
        )
    )
    df["date"] = pd.to_datetime(df["date"])
    return df.set_index("date")


def compute_custom_plot_range(beg: str, end: str) -> tuple[datetime, datetime]:
    beg_dt = parse_yyyy_mm_dd(beg)
    try:
        end_dt = parse_yyyy_mm_dd(end) + timedelta(days=1)
    except OverflowError as exc:
        raise HTTPException(
            status_code=400, detail="Date range end is too late"
        ) from exc
    if end_dt <= beg_dt:
        raise HTTPException(status_code=400, detail="end must be after beg")
    if end_dt - beg_dt > timedelta(weeks=MAX_PLOT_HISTORY_WEEKS):
        raise HTTPException(
            status_code=400,
            detail=f"Date range must be <= {MAX_PLOT_HISTORY_WEEKS} weeks",
        )
    return beg_dt, end_dt


def compute_plot_range(
    df_activity,
    *,
    weeks: int,
    beg: str | None,
    end: str | None,
) -> tuple[datetime, datetime]:
    if (beg is None) ^ (end is None):
        raise HTTPException(
            status_code=400, detail="Provide both beg and end, or neither"
        )

    if beg is not None and end is not None:
        return compute_custom_plot_range(beg, end)

    if weeks < 1 or weeks > 260:
        raise HTTPException(status_code=400, detail="weeks must be between 1 and 260")

    # Plot filters use an exclusive upper bound; include the newest cached event.
    end_range = safe_activity_anchor(df_activity) + timedelta(microseconds=1)
    beg_range = end_range - timedelta(weeks=weeks)
    return beg_range, end_range


def last_completed_week_bounds(anchor: datetime) -> tuple[datetime, datetime, str]:
    week_start = datetime.combine(
        anchor.date() - timedelta(days=anchor.weekday()), datetime.min.time()
    )
    last_week_end = week_start
    last_week_start = last_week_end - timedelta(days=7)
    label = (
        f"{last_week_start.strftime('%Y-%m-%d')} "
        f"to {(last_week_end - timedelta(days=1)).strftime('%Y-%m-%d')}"
    )
    return last_week_start, last_week_end, label


def completed_share_leaderboard(
    df_activity,
    *,
    beg: datetime,
    end: datetime,
    column: str,
    project_colors: dict[str, str],
    limit: int = 10,
) -> dict[str, Any]:
    df_activity = normalize_activity_df(df_activity)
    df_period = cast(
        pd.DataFrame,
        df_activity[(df_activity.index >= beg) & (df_activity.index < end)],
    )
    df_completed = cast(pd.DataFrame, df_period[effective_completion_mask(df_period)])
    total_completed = int(len(df_completed))

    items = [
        {
            "name": name,
            "completed": completed_i,
            "percentOfCompleted": round(completed_i / total_completed * 100, 2)
            if total_completed
            else 0.0,
            "color": project_colors.get(str(name), "#808080"),
        }
        for name, completed in _dominant_counts(
            cast(pd.Series, df_completed[column]), limit
        ).items()
        for completed_i in [int(completed)]
    ]

    fig = go.Figure(
        data=[
            go.Bar(
                x=[item["percentOfCompleted"] for item in items][::-1],
                y=[item["name"] for item in items][::-1],
                orientation="h",
                marker=dict(color=[item["color"] for item in items][::-1]),
                hovertemplate="%{y}<br>%{x:.2f}% of completed tasks<extra></extra>",
            )
        ]
    )
    fig.update_layout(
        template="plotly_dark",
        title=None,
        xaxis_title="% of completed tasks",
        yaxis_title="Project",
        height=360,
        margin=dict(l=140, r=18, t=10, b=46),
        plot_bgcolor="#111318",
        paper_bgcolor="#111318",
    )

    return {
        "items": items,
        "totalCompleted": total_completed,
        "figure": fig_to_dict(fig),
    }


def build_habit_tracker_payload(
    df_activity,
    tracked_tasks,
    *,
    anchor: datetime,
    history_weeks: int = 8,
    project_colors: dict[str, str] | None = None,
) -> dict[str, Any]:
    df_activity = normalize_activity_df(df_activity)
    summary = summarize_tracked_habits(
        df_activity,
        tracked_tasks,
        anchor=anchor,
        history_weeks=history_weeks,
    )
    if project_colors is not None:
        for item in summary["items"]:
            item["color"] = project_colors.get(
                str(item["projectName"]), str(item["color"])
            )
    history = summary["history"]

    fig = go.Figure(
        data=[
            go.Bar(
                x=[item["label"] for item in history],
                y=[item[key] for item in history],
                name=name,
                marker=dict(color=color),
            )
            for key, name, color in (
                ("completed", "Completed", "#61f4b3"),
                ("rescheduled", "Rescheduled", "#ffb86c"),
            )
        ]
    )
    fig.update_layout(
        template="plotly_dark",
        barmode="group",
        title=None,
        xaxis_title="Week",
        yaxis_title="Tracked habit events",
        height=360,
        margin=dict(l=56, r=18, t=18, b=70),
        plot_bgcolor="#111318",
        paper_bgcolor="#111318",
        legend=dict(orientation="h", yanchor="bottom", y=1.02, x=0),
    )

    return {
        **summary,
        "figure": fig_to_dict(fig),
    }


def compute_insights(
    df_activity,
    *,
    beg: datetime,
    end: datetime,
    project_colors: dict[str, str],
) -> list[dict[str, Any]]:
    df_activity = normalize_activity_df(df_activity)
    insights: list[dict[str, Any]] = []
    df_period = cast(
        pd.DataFrame,
        df_activity[(df_activity.index >= beg) & (df_activity.index < end)],
    )

    project_col = (
        "parent_project_name"
        if "parent_project_name" in df_period.columns
        else "root_project_name"
    )
    for task_type, title, noun in (
        ("completed", "Most active project", "completed tasks"),
        ("rescheduled", "Most rescheduled project", "reschedules"),
    ):
        df_type = cast(
            pd.DataFrame,
            df_period[
                effective_completion_mask(df_period)
                if task_type == "completed"
                else df_period["type"].eq(task_type)
            ],
        )
        if df_type.empty or project_col not in df_type.columns:
            continue
        top_project = _first_count(
            _dominant_counts(cast(pd.Series, df_type[project_col]))
        )
        if top_project is None:
            continue
        name, count = top_project
        insights.append(
            {
                "title": title,
                "value": name,
                "detail": f"{count} {noun} (last week)",
                "color": project_colors.get(name),
            }
        )

    try:
        if not df_period.empty:
            day_names = pd.Series(
                pd.to_datetime(df_period.index), index=df_period.index
            ).dt.day_name()
            top_day = _top_count(day_names)
            if top_day is not None:
                day, cnt = top_day
                insights.append(
                    {
                        "title": "Busiest day",
                        "value": day,
                        "detail": f"{cnt} events (last week)",
                    }
                )
    except Exception as exc:
        logger.debug(f"Skipping busiest day insight: {exc}")

    try:
        added_i = int((df_period["type"] == "added").sum())
        completed_i = int(effective_completion_mask(df_period).sum())
        ratio = round((completed_i / added_i), 2) if added_i else None
        insights.append(
            {
                "title": "Added vs completed",
                "value": f"{added_i} / {completed_i}",
                "detail": f"Completion/added ratio: {ratio}"
                if ratio is not None
                else "No added tasks (last week)",
            }
        )
    except Exception as exc:
        logger.debug(f"Skipping added vs completed insight: {exc}")

    try:
        if not df_period.empty:
            hours = (
                pd.to_datetime(df_period.index).to_series(index=df_period.index).dt.hour
            )
            top_hour = _top_count(hours)
            if top_hour is not None:
                peak_hour = int(top_hour[0])
                insights.append(
                    {
                        "title": "Peak hour",
                        "value": f"{peak_hour:02d}:00",
                        "detail": "Most events (selected range)",
                    }
                )
    except Exception as exc:
        logger.debug(f"Skipping peak hour insight: {exc}")

    return insights[:4]
