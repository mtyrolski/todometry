import { expect, test } from "@playwright/test";

const idleSync = { state: "idle", startedAt: null, newEvents: null, error: null };
const runningSync = { ...idleSync, state: "running", startedAt: "2026-11-01T12:00:00Z" };
const finishedSync = { ...runningSync, state: "succeeded", newEvents: 1 };

const progress = {
  active: true, stage: "Checking projects", step: 1, totalSteps: 3, detail: "Looking for changes",
  subCurrent: 4, subTotal: 12, unit: "projects", sync: runningSync
};
const done = { active: false, sync: finishedSync };

const home = {
  sync: idleSync,
  range: { beg: "2026-10-26", end: "2026-11-01", mode: "rolling", granularity: "W", weeks: 12 },
  metrics: {
    items: [{ name: "Completed Tasks", value: 349, deltaPercent: null, inverseDelta: false }],
    currentPeriod: "This week", previousPeriod: "Last week"
  },
  badges: { p1: 0, p2: 0, p3: 0, p4: 0 },
  figures: {}, insights: { items: [] }, refreshedAt: "2026-11-01T12:00:00Z"
};

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ json: {
    configured: true, valid: true, status: "ok", services: [],
    apiCache: { lastRefresh: null }, activityCache: null
  } }));
  await page.route("**/api/dashboard/progress", (route) => route.fulfill({ json: done }));
});

test("desktop activity controls change scale and smoothing", async ({ page }) => {
  await page.route("**/api/dashboard/home?**", (route) => route.fulfill({ json: {
    ...home, figures: { eventsOverTime: { data: [{ name: "Added", type: "scatter", mode: "lines", x: ["2026-10-30", "2026-10-31", "2026-11-01"], y: [2, 1, 2], customdata: [2, 0, 4] }], layout: {} } }
  } }));
  await page.goto("/");
  const card = page.getByRole("region", { name: "Events Over Time" });
  const chart = card.locator(".js-plotly-plot");
  await expect(chart).toBeVisible();
  await expect(card.getByLabel("Log scale")).toBeChecked();
  await expect.poll(() => chart.evaluate((node) => (node as any).layout.yaxis.type)).toBe("log");
  await card.getByLabel("Activity smoothing").fill("1");
  await expect.poll(() => chart.evaluate((node) => (node as any).data[0].text)).toEqual(["2", "0", "4"]);
  await expect(chart.locator(".scatterlayer .js-line")).toHaveCount(1);
  await expect(chart.locator(".scatterlayer .point")).toHaveCount(0);
  await card.getByLabel("Log scale").uncheck();
  await card.getByLabel("Activity smoothing").fill("1");
  await expect.poll(() => chart.evaluate((node) => (node as any).data[0].y)).toEqual([2, 0, 4]);
});

test("dragging across a long activity history redraws only the final selection", async ({ page }) => {
  const x = Array.from({ length: 1826 }, (_, index) =>
    new Date(Date.UTC(2021, 0, index + 1)).toISOString().slice(0, 10));
  const counts = x.map((_, index) => index % 20);
  const trace = { type: "scatter", name: "Added", mode: "lines", x, y: counts, customdata: counts };
  await page.route("**/api/dashboard/home?**", (route) => route.fulfill({ json: {
    ...home, figures: {
      eventsOverTime: { data: [trace], layout: { xaxis: { type: "date", range: x.slice(-2), rangeslider: { visible: true } } } },
      taskCountTrend: { data: [trace] }
    }
  } }));
  await page.goto("/");
  const card = page.getByRole("region", { name: "Events Over Time" });
  await card.scrollIntoViewIfNeeded();
  await expect(page.locator(".js-plotly-plot .main-svg .scatterlayer").first()).toBeAttached();
  const charts = page.locator(".js-plotly-plot");
  await expect(charts).toHaveCount(2);
  await expect.poll(() => charts.evaluateAll((nodes) => nodes.every((node) => "on" in node && "data" in node))).toBe(true);
  await charts.evaluateAll((nodes) => {
    for (const node of nodes) {
      const plot = node as HTMLElement & { on: (name: string, handler: () => void) => void };
      plot.dataset.redraws = "0";
      plot.on("plotly_afterplot", () => { plot.dataset.redraws = String(Number(plot.dataset.redraws) + 1); });
    }
  });
  await card.getByLabel("Activity smoothing").evaluate((input) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    for (let days = 1; days <= 20; days++) {
      set.call(input, String(days));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  const activity = card.locator(".js-plotly-plot");
  await expect.poll(() => activity.evaluate((node) => (node as any).data[0].text.at(-1))).toBe("7.72");
  await expect(activity).toHaveAttribute("data-redraws", "1");
  await expect(charts.last()).toHaveAttribute("data-redraws", "0");
  await expect(activity.locator(".point")).toHaveCount(0);
});

test("background reloads recover from temporary errors and keep the last loaded counts", async ({ page }) => {
  await page.clock.install();
  let cachedReads = 0;
  let completed = false;
  await page.route("**/api/dashboard/progress", (route) => route.fulfill({ json: completed ? done : progress }));
  await page.route("**/api/dashboard/home?**", (route) => {
    if (new URL(route.request().url()).searchParams.get("cached_only") === "true") {
      cachedReads++;
      if (cachedReads === 1) {
        return route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" });
      }
      if (cachedReads === 2) {
        return route.fulfill({ status: 503, json: { detail: "Dashboard temporarily unavailable" } });
      }
      return route.fulfill({ json: {
        ...home, sync: finishedSync,
        metrics: { ...home.metrics, items: [{ ...home.metrics.items[0], value: 350 }] }
      } });
    }
    return route.fulfill({ json: {
      ...home, sync: { ...runningSync, dashboardError: "Activity history is from saved data." }
    } });
  });
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /multiplication/i })).toHaveCount(0);
  await expect(page.getByText("349", { exact: true })).toBeVisible();
  await expect(page.getByText("Activity history is from saved data. Showing saved data.", { exact: true })).toBeVisible();
  await expect(page.getByText("Checking projects", { exact: true })).toBeVisible();
  completed = true;
  await page.clock.fastForward(2_000);
  await expect(page.getByText("Could not load dashboard data. Showing the last loaded view.", { exact: true })).toBeVisible();
  await expect(page.getByText("Syncing in the background…", { exact: true })).toHaveCount(0);
  await expect(page.getByText("349", { exact: true })).toBeVisible();

  await page.clock.fastForward(2_500);
  await expect(page.getByText("Dashboard temporarily unavailable. Showing the last loaded view.", { exact: true })).toBeVisible();
  await expect(page.getByText("349", { exact: true })).toBeVisible();

  await page.clock.fastForward(2_500);
  await expect(page.getByText("350", { exact: true })).toBeVisible();
  await expect(page.getByText("Showing the last loaded view.")).toHaveCount(0);
  await expect(page.getByText("Syncing in the background…", { exact: true })).toHaveCount(0);
  await page.clock.fastForward(10_000);
  expect(cachedReads).toBe(3);
});

test("Overview shows a startup error without repeatedly launching a refresh", async ({ page }) => {
  await page.clock.install();
  let reads = 0;
  const detail = "Could not load the dashboard. Check your Todoist token and try again from Activity History.";
  await page.route("**/api/dashboard/home?**", (route) => {
    reads++;
    return route.fulfill({ status: 503, json: { detail } });
  });
  await page.goto("/");
  await expect(page.getByText(detail, { exact: true })).toBeVisible();
  await page.clock.fastForward(10_000);
  expect(reads).toBe(1);
});

test("Overview starts sync in place and History joins and retries with saved data visible", async ({ page }) => {
  let dashboardRefreshes = 0;
  let syncRequests = 0;
  let fullStatusReads = 0;
  let progressReads = 0;
  let chartReads = 0;
  let complete = false;
  const lastSavedSync = "2026-11-21T10:20:00Z";
  const newSync = "2026-11-22T14:10:00Z";
  const sync = () => ({
    state: syncRequests === 0 ? "idle" : !complete ? "running" : syncRequests === 1 ? "failed" : "succeeded",
    startedAt: syncRequests === 1 ? "2026-11-22T14:00:00Z" : syncRequests > 1 ? newSync : null,
    newEvents: complete && syncRequests > 1 ? 3 : null,
    error: complete && syncRequests === 1 ? "Todoist is temporarily unavailable. Saved activity is available." : null
  });
  await page.route("**/api/dashboard/home?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("refresh") === "true") dashboardRefreshes++;
    expect(params.has("beg")).toBe(false);
    return route.fulfill({ json: { ...home, sync: sync() } });
  });
  await page.route("**/api/dashboard/progress", (route) => route.fulfill({ json: { ...progress, active: sync().state === "running", sync: sync() } }));
  await page.route("**/api/dashboard/history?**", (route) => {
    chartReads++;
    const params = new URL(route.request().url()).searchParams;
    expect([...params.keys()].sort()).toEqual(["beg", "end"]);
    const fresh = complete && syncRequests > 1;
    return route.fulfill({ json: {
      range: { beg: params.get("beg"), end: params.get("end"), mode: "custom" },
      rangeHasActivity: fresh,
      eventCount: fresh ? 3 : 0,
      figures: {}, refreshedAt: fresh ? newSync : lastSavedSync, timeZone: "Europe/Warsaw"
    } });
  });
  await page.route(/\/api\/activity\/status(?:\?|$)/, (route) => {
    const progress = { sync: sync(), demoMode: false };
    if (new URL(route.request().url()).searchParams.has("sync_only")) {
      progressReads++;
      return route.fulfill({ json: progress });
    }
    fullStatusReads++;
    const fresh = complete && syncRequests > 1;
    return route.fulfill({ json: {
      ...progress,
      today: "2026-11-22",
      timeZone: "Europe/Warsaw",
      firstEventDate: "2026-11-21",
      latestEventDate: fresh ? "2026-11-22" : "2026-11-21",
      coverageStartDate: "2026-11-01",
      lastSyncedAt: fresh ? newSync : lastSavedSync,
      years: { "2026": { coverage: "partial", eventCount: fresh ? 4 : 1 } },
      months: { "2026-11": { coverage: "partial", eventCount: fresh ? 4 : 1 } },
      days: {
        "2026-11-21": { coverage: "covered", eventCount: 1 },
        "2026-11-22": { coverage: "partial", eventCount: fresh ? 3 : 0 }
      },
      weeks: {},
      summary: {
        days: { covered: 18, partial: 1, unverified: 3 },
        weeks: { covered: 2, partial: 2, unverified: 0 }
      }
    } });
  });
  await page.route("**/api/activity/sync?dashboard=true", (route) => {
    expect(route.request().method()).toBe("POST");
    syncRequests++;
    complete = false;
    return route.fulfill({ status: 202, json: { sync: sync() } });
  });

  await page.goto("/");
  await expect(page.getByText("349", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByRole("button", { name: "Syncing…" })).toBeDisabled();
  await expect(page.getByText("4 of 12 projects", { exact: false })).toBeVisible();
  await expect(page.getByText("349", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Browse activity history", exact: true }).click();
  await expect(page).toHaveURL(/\/history$/);
  await expect(page.getByRole("heading", { name: "Activity History" })).toBeVisible();
  await expect(page.getByText("Fetching the latest Todoist activity…")).toBeVisible();
  const summary = page.getByRole("region", { name: "Saved activity" });
  await expect(summary.locator("time")).toHaveAttribute("datetime", lastSavedSync);
  await expect.poll(() => progressReads).toBeGreaterThan(0);
  expect(fullStatusReads).toBe(1);

  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /Overview/ }).click();
  await expect(page.getByText("349", { exact: true })).toBeVisible();
  const pollsBeforeReturn = progressReads;
  await page.getByRole("link", { name: "Browse activity history", exact: true }).click();
  await expect(page).toHaveURL(/\/history$/);
  await expect(summary.getByRole("button", { name: "Syncing…" })).toBeDisabled();
  await expect.poll(() => progressReads).toBeGreaterThan(pollsBeforeReturn);
  expect(fullStatusReads).toBe(2);
  expect(syncRequests).toBe(1);

  complete = true;
  await expect(summary.getByRole("alert")).toHaveText("Todoist is temporarily unavailable. Saved activity is available.");
  await expect(summary.locator("time")).toHaveAttribute("datetime", lastSavedSync);
  await expect(page.getByRole("button", { name: /^2026, 1 saved event/ })).toBeVisible();
  await page.getByText("Custom date range", { exact: true }).click();
  await page.getByLabel("From date").fill("2026-11-22");
  await page.getByLabel("To date").fill("2026-11-22");
  await page.getByRole("button", { name: "Load charts" }).click();
  await expect(page.getByText(/No recorded activity in this period/)).toBeVisible();
  expect(chartReads).toBe(1);
  const calendarReadsBeforeRetry = fullStatusReads;
  expect(calendarReadsBeforeRetry).toBe(2);
  await summary.getByRole("button", { name: "Retry sync" }).click();
  await expect.poll(() => syncRequests).toBe(2);
  complete = true;
  await expect(summary.getByText("Sync complete. 3 new events.")).toBeVisible();
  await expect(summary.locator("time")).toHaveAttribute("datetime", newSync);
  await expect(page.getByRole("button", { name: /^2026, 4 saved events/ })).toBeVisible();
  await expect(page.getByText(/No recorded activity in this period/)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "2026-11-22 → 2026-11-22" })).toBeVisible();
  expect(chartReads).toBe(2);
  expect(fullStatusReads).toBe(calendarReadsBeforeRetry + 1);
  await page.reload();
  await expect(summary.locator("time")).toHaveAttribute("datetime", newSync);
  expect(syncRequests).toBe(2);
  expect(dashboardRefreshes).toBe(0);
});

test("starting sync while the first status read is pending consumes the refresh intent", async ({ page }) => {
  let calendarReads = 0;
  let syncRequests = 0;
  let releaseInitialRead!: () => void;
  const pending = new Promise<void>((resolve) => { releaseInitialRead = resolve; });
  const startedAt = "2026-11-22T14:00:00Z";
  const finishedAt = "2026-11-22T14:00:01Z";
  const running = { state: "running", error: null, startedAt, newEvents: null };
  const completed = { ...running, state: "succeeded", newEvents: 0 };
  await page.route("**/api/activity/status**", async (route) => {
    if (new URL(route.request().url()).searchParams.has("sync_only")) {
      return route.fulfill({ json: { sync: completed, demoMode: false } });
    }
    if (++calendarReads === 1) {
      await pending;
      return route.abort().catch(() => {});
    }
    return route.fulfill({ json: {
      sync: completed, demoMode: false, today: "2026-11-22", timeZone: "Europe/Warsaw",
      firstEventDate: null, latestEventDate: null, coverageStartDate: null, lastSyncedAt: finishedAt,
      years: {}, months: {}, days: {}, weeks: {},
      summary: {
        days: { covered: 0, partial: 0, unverified: 0 },
        weeks: { covered: 0, partial: 0, unverified: 0 }
      }
    } });
  });
  await page.route("**/api/activity/sync?dashboard=true", (route) => {
    syncRequests++;
    return route.fulfill({ status: 202, json: { sync: running } });
  });

  try {
    await page.goto("/history?sync=1&source=overview#history-browse-title");
    await expect.poll(() => calendarReads).toBe(1);
    await expect(page.getByText("Custom date range", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Sync now", exact: true }).click();
    await expect(page).toHaveURL(/\/history\?source=overview#history-browse-title$/);
    await expect(page.getByText("Sync complete. 0 new events.")).toBeVisible();
    expect(calendarReads).toBe(2);
    expect(syncRequests).toBe(1);
  } finally {
    releaseInitialRead();
  }
});

test("Overview links to the dedicated timeline from the sidebar", async ({ page }) => {
  await page.route("**/api/dashboard/home?**", (route) => route.fulfill({ json: home }));
  await page.route("**/api/dashboard/project-timeline?**", (route) => route.fulfill({ json: {
    range: { beg: "2026-11-01", end: "2026-11-22" }, parents: []
  } }));
  await page.goto("/");
  await expect(page.getByText("349", { exact: true })).toBeVisible();
  const jumps = page.getByRole("navigation", { name: "Jump to sections" });
  await expect(jumps.getByRole("link", { name: "Projects", exact: true })).toHaveCount(1);
  await expect(jumps.getByRole("link", { name: "Projects", exact: true })).toHaveAttribute("href", "#projects");
  await expect(page.getByRole("link", { name: /Open timeline/ })).toHaveCount(0);
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /Project Timeline/ }).click();
  await expect(page.getByRole("heading", { name: "Project Timeline", exact: true })).toBeVisible();
});

test("a background sync updates the visible counts when it finishes", async ({ page }) => {
  let reads = 0;
  let followupMode: string | null = null;
  let phase = 1;
  await page.route("**/api/dashboard/progress", (route) => {
    if (!reads) return route.fulfill({ json: done });
    if (phase === 1) return route.fulfill({ status: 503, json: {} });
    if (phase === 2) return route.fulfill({ json: progress });
    if (phase === 3) return route.fulfill({ json: { ...progress, step: 2, stage: "Resolving project hierarchy", subTotal: null } });
    return route.fulfill({ json: done });
  });
  await page.route("**/api/dashboard/home?**", (route) => {
    reads++;
    const updated = reads > 1;
    if (updated) followupMode = new URL(route.request().url()).searchParams.get("cached_only");
    return route.fulfill({ json: {
      ...home, sync: updated ? finishedSync : runningSync,
      metrics: { ...home.metrics, items: [{ ...home.metrics.items[0], value: updated ? 350 : 349 }] }
    } });
  });
  await page.goto("/");
  await expect(page.getByText("349", { exact: true })).toBeVisible();
  await expect(page.getByText("Progress unavailable. Retrying…")).toBeVisible();
  phase = 2;
  const bar = page.getByRole("progressbar", { name: "Checking projects" });
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute("aria-valuenow", "4");
  await expect(bar).toHaveAttribute("aria-valuemax", "12");
  const buttonBottom = await page.getByRole("button", { name: "Syncing…" }).evaluate(el => el.getBoundingClientRect().bottom);
  const panelTop = await page.locator(".syncProgress").evaluate(el => el.getBoundingClientRect().top);
  expect(panelTop - buttonBottom).toBeGreaterThanOrEqual(16);
  phase = 3;
  const resolving = page.getByRole("progressbar", { name: "Resolving project hierarchy" });
  await expect(resolving).toBeVisible();
  await expect(resolving).not.toHaveAttribute("aria-valuenow");
  expect(reads).toBe(1);
  phase = 4;
  await expect(page.getByText("350", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Syncing in the background…", { exact: true })).toHaveCount(0);
  expect(followupMode).toBe("true");
  expect(reads).toBe(2);
  await expect(page.getByText("1 new event in last sync")).toBeVisible();
});

test("Autoscale survives a background sync and a new period resets the chart", async ({ page }) => {
  const initialRange = ["2026-10-01", "2026-11-01"];
  const syncedRange = ["2026-10-02", "2026-11-02"];
  const selectedRange = ["2026-05-04", "2026-11-02"];
  let finishSync!: () => void;
  const sync = new Promise<void>((resolve) => { finishSync = resolve; });

  await page.route("**/api/dashboard/home?**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const selected = params.get("weeks") === "26";
    const refreshed = params.get("cached_only") === "true";
    if (refreshed) await sync;
    const range = selected ? selectedRange : refreshed ? syncedRange : initialRange;
    return route.fulfill({ json: {
      ...home,
      sync: refreshed ? finishedSync : runningSync,
      range: { ...home.range, weeks: selected ? 26 : 12, beg: range[0], end: range[1] },
      figures: {
        completedTasksPeriodically: {
          data: [{
            type: "scatter",
            mode: "lines",
            x: ["2024-06-01", "2026-06-01", "2026-10-26"],
            y: [1, 2, refreshed ? 4 : 3]
          }],
          layout: { xaxis: { type: "date", range } }
        }
      }
    } });
  });
  const chart = page.getByRole("region", { name: "Periodically Completed Tasks Per Project", exact: true });
  const plot = chart.locator(".js-plotly-plot");
  const chartState = () => plot.evaluateAll(([node]) => {
    const graph = node as (HTMLElement & {
      data?: { y: number[] }[];
      _fullLayout?: { xaxis: { autorange: boolean; range: string[] } };
    }) | undefined;
    const axis = graph?._fullLayout?.xaxis;
    if (!axis) return null;
    return {
      auto: axis.autorange,
      range: axis.range.map((date) => date.slice(0, 10)),
      lastCount: graph?.data?.[0]?.y.at(-1)
    };
  });

  try {
    const backgroundRead = page.waitForRequest((request) =>
      request.url().includes("/api/dashboard/home?") &&
      new URL(request.url()).searchParams.get("cached_only") === "true"
    );
    await page.goto("/");
    await backgroundRead;
    const autoscale = chart.locator('[data-title="Autoscale"]');
    await expect(autoscale).toBeAttached();
    await plot.hover();
    await expect.poll(chartState).toMatchObject({ auto: false, range: initialRange, lastCount: 3 });
    await autoscale.click();
    await expect.poll(chartState).toMatchObject({ auto: true, lastCount: 3 });
    const expandedRange = (await chartState())!.range;
    expect(Date.parse(expandedRange[0])).toBeLessThanOrEqual(Date.UTC(2024, 5, 1));

    finishSync();
    await expect.poll(chartState).toMatchObject({ auto: true, range: expandedRange, lastCount: 4 });

    await page.getByLabel("Range", { exact: true }).selectOption("26");
    await expect.poll(chartState).toMatchObject({ auto: false, range: selectedRange, lastCount: 4 });
  } finally {
    finishSync();
  }
});

test("idle Overview keeps its snapshot when time passes and the window regains focus", async ({ page }) => {
  await page.clock.install();
  let reads = 0;
  await page.route("**/api/dashboard/home?**", (route) => {
    reads++;
    return route.fulfill({ json: home });
  });
  await page.goto("/");
  await expect(page.getByText("349", { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.clock.fastForward(65_000);
  await expect(page.getByText("349", { exact: true })).toBeVisible();
  expect(reads).toBe(1);
});

test("hierarchy playback requests the range used by the displayed dashboard", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-22T12:00:00Z"));
  const figure = { data: [], layout: {} };
  const playbackRequests: URLSearchParams[] = [];
  const historyRequests: URLSearchParams[] = [];
  await page.route("**/api/dashboard/home?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.has("beg")).toBe(false);
    return route.fulfill({ json: {
      ...home,
      figures: { activeProjectHierarchy: figure }
    } });
  });
  await page.route("**/api/dashboard/history?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    historyRequests.push(params);
    return route.fulfill({ json: {
      range: { beg: params.get("beg"), end: params.get("end"), mode: "custom" },
      figures: { activeProjectHierarchy: figure },
      rangeHasActivity: true, eventCount: 1, refreshedAt: home.refreshedAt, timeZone: "UTC"
    } });
  });
  await page.route("**/api/dashboard/hierarchy-playback?**", (route) => {
    playbackRequests.push(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: { frames: [{ date: "2026-11-01", figure }] } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Play history" }).click();
  await expect.poll(() => playbackRequests.length).toBe(1);
  expect(playbackRequests[0].get("weeks")).toBe("12");
  expect(playbackRequests[0].has("beg")).toBe(false);

  await page.getByRole("link", { name: /Activity History/ }).first().click();
  await page.getByText("Custom date range", { exact: true }).click();
  await page.getByLabel("From date").fill("2026-10-01");
  await page.getByLabel("To date").fill("2026-10-15");
  expect(historyRequests).toHaveLength(0);
  await page.getByRole("button", { name: "Load charts" }).click();
  await expect(page.getByRole("heading", { name: "2026-10-01 → 2026-10-15" })).toBeVisible();
  expect(historyRequests).toHaveLength(1);
  expect(Object.fromEntries(historyRequests[0])).toEqual({ beg: "2026-10-01", end: "2026-10-15" });
  expect(playbackRequests).toHaveLength(1);
  await page.getByRole("button", { name: "Play history" }).click();
  await expect.poll(() => playbackRequests.length).toBe(2);
  expect(playbackRequests[1].get("beg")).toBe("2026-10-01");
  expect(playbackRequests[1].get("end")).toBe("2026-10-15");
  expect(playbackRequests[1].has("weeks")).toBe(false);
  expect(playbackRequests[1].get("cached_only")).toBe("true");
});
