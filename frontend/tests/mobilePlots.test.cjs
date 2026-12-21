const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.TZ = 'Europe/Warsaw';
const { weekDate, mobileHistoryEnd, completionFigure } = require('../.test-build/lib/mobile.js');
const { activityFigure, calendarCompletionFigure, eventsFigure, heatmapFigure, hierarchyFigure, lifespanFigure, taskCountsFigure, paceWindowAvailable, weeklyPaceFigure } = require('../.test-build/lib/mobilePlots.js');

function model(overrides = {}) {
  return {
    syncedAt: '2020-11-04T12:00:00Z', weekStart: '2020-11-02',
    weeks: [1, 1, 1, 1, 1, 1, 1, 1, 0], priorities: [0, 0, 0, 0],
    forecast: 0, forecastAvailable: true, historyAvailable: true, historyWarning: '',
    weeklyProjects: Array.from({ length: 9 }, () => ({ Work: 1 })),
    projectForecasts: {}, projectColors: {}, tasks: [], projects: [], activity: [],
    plotData: { historyComplete: true, historyStart: '2020-09-01', historyAsOf: '2020-11-04', dailyActivity: [], lifespans: [], hierarchy: [], taskCounts: [] },
    ...overrides,
  };
}

function day(date, effectiveCompletions, projects, counts = {}) {
  return { date, effectiveCompletions, ...(projects === undefined ? {} : { projects }), counts, hours: Array(24).fill(0) };
}

test('date-only week arithmetic survives daylight-saving and skipped local dates', () => {
  assert.equal(weekDate('2020-03-23', 1), '2020-03-30');
  assert.equal(weekDate('2020-10-19', 1), '2020-10-26');
  process.env.TZ = 'Pacific/Apia';
  try { assert.equal(weekDate('2011-12-26', 0, 4), '2011-12-30'); }
  finally { process.env.TZ = 'Europe/Warsaw'; }
});

test('weekly charts distinguish years and label each point with its full week-ending date', () => {
  const shortHistory = model();
  assert.equal(completionFigure(shortHistory, 8, []).layout.xaxis.tickformat, '%b %-d');
  const longHistory = model({
    weekStart: '2021-01-04',
    syncedAt: '2021-01-05T12:00:00Z',
    weeks: Array(60).fill(1),
    weeklyProjects: Array.from({ length: 60 }, () => ({ Work: 1 })),
    plotData: { ...shortHistory.plotData, historyStart: '2019-11-01', historyAsOf: '2021-01-05' },
  });
  assert.equal(completionFigure(longHistory, 4, []).layout.xaxis.tickformat, '%d %b\n%Y');
  for (const cumulative of [false, true]) {
    const figure = completionFigure(longHistory, 0, [], cumulative);
    assert.equal(figure.layout.xaxis.tickformat, '%b %Y');
    assert.ok(figure.data.length > 0);
    assert.ok(figure.data.every((trace) => trace.hovertemplate.includes('Week ending %{x|%d %b %Y}')));
    assert.equal(figure.data[0].x[0], '2019-11-24');
    assert.equal(figure.data[0].x.at(-1), '2021-01-03');
  }
});

test('history end respects exclusive local midnights and excludes past partial days across DST', () => {
  assert.equal(mobileHistoryEnd(model({ activitySyncedAt: '2020-03-29T22:00:00Z' })), '2020-03-29');
  assert.equal(mobileHistoryEnd(model({ activitySyncedAt: '2020-03-29T10:00:00Z' })), '2020-03-28');
  assert.equal(mobileHistoryEnd(model({ activitySyncedAt: '2020-10-25T23:00:00Z' })), '2020-10-25');
  assert.equal(mobileHistoryEnd(model({ activitySyncedAt: '2020-10-25T10:00:00Z' })), '2020-10-24');
  assert.equal(mobileHistoryEnd(model()), '2020-11-04'); // Legacy snapshots have a date-only inclusive bound.
});

test('incomplete history without a start never displays fabricated zeroes or a forecast', () => {
  for (const start of ['', '0000', '2020-02-30']) {
    const value = model(); value.plotData.historyComplete = false; value.plotData.historyStart = start;
    const traces = completionFigure(value, 8, []).data;
    assert.ok(traces.length > 0);
    assert.ok(traces.every((trace) => trace.y.length > 0));
    assert.ok(traces.every((trace) => trace.y.every((number) => number === null)));
    assert.equal(paceWindowAvailable(value, 3), false);
  }
});

test('a partially refreshed past week is not represented as a completed week', () => {
  const value = model({ activitySyncedAt: '2020-10-28T10:00:00Z' });
  const traces = completionFigure(value, 8, []).data;
  const total = traces.find((trace) => trace.name === 'All projects');
  assert.equal(total.y.at(-1), null);
  assert.equal(total.y.at(-2), 1);
  assert.equal(traces.some((trace) => trace.line?.dash === 'dash'), false);
});

test('an invalid history end does not expose values or forecasts', () => {
  const value = model(); value.plotData.historyAsOf = 'invalid';
  const traces = completionFigure(value, 8, []).data;
  assert.ok(traces.length > 0);
  assert.ok(traces.every((trace) => trace.y.length > 0));
  assert.ok(traces.every((trace) => trace.y.every((number) => number === null)));
  assert.equal(traces.some((trace) => trace.line?.dash === 'dash'), false);
});

test('calendar totals use completion counts and distinguish missing project attribution', () => {
  const value = model();
  value.plotData.historyAsOf = '2020-11-30';
  value.plotData.dailyActivity = [day('2020-11-02', 4, { Work: 2 }), day('2020-10-15', 3)];
  const traces = calendarCompletionFigure(value, 0, 'month', false).data;
  assert.deepEqual(traces.find((trace) => trace.name === 'All projects').y, [3, 4]);
  assert.deepEqual(traces.find((trace) => trace.name === 'Work').y, [0, 2]);
  assert.deepEqual(traces.find((trace) => trace.name === 'Unattributed').y, [3, 2]);
});

test('invalid project breakdown cannot exceed actual completion totals', () => {
  const value = model(); value.plotData.historyAsOf = '2020-11-30'; value.plotData.dailyActivity = [day('2020-11-02', 2, { Work: 20 })];
  const traces = calendarCompletionFigure(value, 0, 'month', false).data;
  assert.deepEqual(traces.find((trace) => trace.name === 'All projects').y, [2]);
  assert.deepEqual(traces.find((trace) => trace.name === 'Unattributed').y, [2]);
  assert.equal(traces.some((trace) => trace.name === 'Work'), false);
});

test('calendar charts leave partial historical periods blank instead of implying complete totals', () => {
  const value = model();
  value.plotData.historyComplete = false; value.plotData.historyStart = '2020-10-15'; value.plotData.historyAsOf = '2020-12-05';
  value.plotData.dailyActivity = [day('2020-10-15', 3, { Work: 3 }), day('2020-11-02', 4, { Work: 4 }), day('2020-12-02', 5, { Work: 5 })];
  const total = calendarCompletionFigure(value, 0, 'month', false).data.find((trace) => trace.name === 'All projects');
  assert.deepEqual(total.y, [null, 4, null]);
});

test('project hierarchy excludes a historical week that is only partially refreshed', () => {
  const value = model({ activitySyncedAt: '2020-10-28T10:00:00Z' });
  value.plotData.hierarchy = [{ id: 'work', name: 'Work', parentId: '', rootName: 'Work', archived: false, createdAt: '2020-01-01', archivedAt: '', weeklyCounts: { 6: 2, 7: 5 } }];
  const figure = hierarchyFigure(value, 0);
  assert.deepEqual(figure.data[0].values, [2]);
});

test('deep project hierarchy keeps all completions while initially limiting visible depth', () => {
  const value = model();
  value.plotData.hierarchy = [
    { id: 'root', name: 'Work', parentId: '', rootName: 'Work', weeklyCounts: { 8: 3 } },
    { id: 'child', name: 'Child', parentId: 'root', rootName: 'Work', weeklyCounts: { 8: 2 } },
    { id: 'grandchild', name: 'Grandchild', parentId: 'child', rootName: 'Work', weeklyCounts: { 8: 1 } },
  ];
  const figure = hierarchyFigure(value, 0), trace = figure.data[0];
  assert.equal(trace.maxdepth, 2);
  assert.equal(trace.branchvalues, 'total');
  assert.equal(trace.values[trace.ids.indexOf('root:Work')], 6);
  assert.equal(trace.values[trace.ids.indexOf('project:child')], 3);
  assert.equal(trace.values[trace.ids.indexOf('project:grandchild')], 1);
  assert.ok(trace.ids.includes('project:grandchild'));
  assert.equal(trace.parents[trace.ids.indexOf('project:grandchild')], 'project:child');
  assert.equal(figure.layout.uniformtext.mode, 'hide');
});

test('lifespan duration buckets include each valid completion exactly once at boundaries', () => {
  const value = model();
  const durations = [0.5, 59, 60, 3599, 3600, 86399, 86400, 7 * 86400, 28 * 86400, 365 * 86400];
  value.plotData.lifespans = durations.map((seconds) => ({ completedAt: '2020-11-03', seconds }));
  value.plotData.lifespans.push(...[0, -1, NaN, Infinity].map((seconds) => ({ completedAt: '2020-11-03', seconds })));
  const trace = lifespanFigure(value, 0, true).data[0];
  assert.equal(trace.orientation, 'h');
  assert.deepEqual(trace.x, [2, 2, 2, 1, 1, 1, 1]);
  assert.equal(trace.x.reduce((sum, count) => sum + count, 0), durations.length);
  assert.deepEqual(trace.y, ['Under 1 min', '1–59 min', '1–23 hours', '1–6 days', '1–<4 weeks', '4 weeks–<1 year', '1+ year']);
});

test('lifespan range uses completion dates and never includes future or invalid durations', () => {
  const value = model();
  value.plotData.lifespans = [
    { completedAt: '2020-08-01', seconds: 5 },
    { completedAt: '2020-10-31', seconds: 3600 },
    { completedAt: '2020-11-03', seconds: 86400 },
    { completedAt: '2020-11-05', seconds: 60 },
  ];
  assert.deepEqual(lifespanFigure(value, 1, false).data[0].x, [0, 0, 0, 1, 0, 0, 0]);
  assert.deepEqual(lifespanFigure(value, 1, true).data[0].x, [1, 0, 1, 1, 0, 0, 0]);
});

test('lifespan count axis uses whole-number ticks for small samples', () => {
  const value = model();
  value.plotData.lifespans = [{ completedAt: '2020-11-03', seconds: 60 }];
  assert.equal(lifespanFigure(value, 0, true).layout.xaxis.dtick, 1);
  value.plotData.lifespans = Array.from({ length: 100 }, () => ({ completedAt: '2020-11-03', seconds: 60 }));
  assert.equal(lifespanFigure(value, 0, true).layout.xaxis.dtick, undefined);
});

test('weekly pace renders the percentile band without duplicate markers', () => {
  const value = model();
  value.plotData.dailyActivity = [day('2020-10-20', 3, { Work: 3 }), day('2020-11-02', 1, { Work: 1 })];
  const traces = weeklyPaceFigure(value, 3).data;
  assert.equal(traces[0].mode, 'lines');
  assert.equal(traces[1].mode, 'lines');
  assert.equal(traces[2].mode, 'lines+markers');
  assert.equal(traces.at(-1).customdata[0], 1);
  assert.equal(traces.at(-1).customdata[3], null);
});

test('event smoothing orders data by local date, filling missing days with zero', () => {
  const value = model();
  value.plotData.dailyActivity = [day('2020-11-03', 0, {}, { added: 3 }), day('2020-11-01', 0, {}, { added: 1 })];
  const added = eventsFigure(value, 0, 1, false).data.find((trace) => trace.name === 'Added');
  assert.deepEqual(added.x, ['2020-11-01', '2020-11-02', '2020-11-03', '2020-11-04']);
  assert.deepEqual(added.y, [1, 0, 3, 0]);
});

test('smoothing keeps a spike centered, fades symmetrically and preserves a flat baseline', () => {
  const values = Array(41).fill(0);
  values[20] = 100;
  const { data } = activityFigure({ data: [{ customdata: values }, { customdata: Array(41).fill(8) }] }, 7, false);
  const y = data[0].y;
  assert.equal(y.indexOf(Math.max(...y)), 20);
  assert.deepEqual(y, [...y].reverse());
  assert.ok(y[20] > y[21] && y[21] > y[22] && y[22] > 0);
  assert.ok(Math.abs(y.reduce((a, b) => a + b) - 100) < 1e-8);
  assert.deepEqual(data[1].y, Array(41).fill(8));
});

test('activity smoothing uses raw daily values and log mode keeps zeroes and labels in event units', () => {
  const raw = { data: [{ name: 'Added', customdata: [2, 0, 4], y: [99, 99, 99], fill: 'tonexty' }], layout: { yaxis: { title: 'Events' } } };
  const linear = activityFigure(raw, 2, false);
  assert.deepEqual(linear.data[0].text, ['1.53', '1.18', '3.01']);
  assert.equal(linear.layout.yaxis.type, 'linear');
  const log = activityFigure(raw, 1, true);
  assert.deepEqual(log.data[0].y, [3, 1, 5]);
  assert.deepEqual(log.data[0].text, ['2', '0', '4']);
  assert.deepEqual(log.layout.yaxis.tickvals.map(n => String(n - 1)), log.layout.yaxis.ticktext);
  assert.equal(log.layout.yaxis.autorangeoptions.minallowed, 0);
  assert.equal(log.layout.yaxis.type, 'log');
  assert.equal(log.data[0].fill, 'none');
  assert.deepEqual(raw.data[0].y, [99, 99, 99]);
});

test('mobile activity smoothing includes days before the selected range', () => {
  const value = model({ weekStart: '2020-11-02' });
  value.plotData.dailyActivity = [
    day('2020-10-24', 0, {}, { added: 10 }),
    day('2020-10-25', 0, {}, { added: 4 }),
    day('2020-10-26', 0, {}, { added: 2 })
  ];
  const trace = eventsFigure(value, 2, 2, false).data.find((item) => item.name === 'Added');
  assert.equal(trace.x[0], '2020-10-26');
  assert.equal(trace.text[0], '2.04');
  const full = eventsFigure(value, 0, 2, false).data.find((item) => item.name === 'Added');
  assert.deepEqual(trace.y, full.y.slice(2));
});

test('pace options require covered weeks with a usable baseline', () => {
  const value = model();
  value.plotData.historyComplete = false; value.plotData.historyStart = '2020-10-26';
  value.plotData.dailyActivity = [day('2020-10-27', 2, { Work: 2 })];
  assert.equal(paceWindowAvailable(value, 3), true);
  assert.equal(paceWindowAvailable(value, 6), false);
});

test('an empty account shows an empty chart instead of invented activity', () => {
  const value = model();
  const figure = calendarCompletionFigure(value, 0, 'month', false);
  assert.deepEqual(figure.data, []);
  assert.match(figure.layout.annotations[0].text, /No completed tasks/);
});

test('a large account retains every recorded completion across complete months', () => {
  const value = model();
  const start = Date.parse('2000-01-01T00:00:00Z'), end = Date.parse('2009-12-31T00:00:00Z');
  for (let timestamp = start; timestamp <= end; timestamp += 86400000)
    value.plotData.dailyActivity.push(day(new Date(timestamp).toISOString().slice(0, 10), 1, { Work: 1 }));
  value.plotData.historyAsOf = '2009-12-31';
  const total = calendarCompletionFigure(value, 0, 'month', false).data.find((trace) => trace.name === 'All projects');
  assert.equal(total.y.reduce((sum, count) => sum + count, 0), value.plotData.dailyActivity.length);
});

test('heatmap uses the desktop nonzero 95th percentile and reports shares of all events', () => {
  const value = model();
  const monday = day('2020-11-02', 0, {});
  monday.hours[7] = 2;
  monday.hours[8] = 22;
  value.plotData.dailyActivity = [monday];
  const heat = heatmapFigure(value, 12).data[0];
  assert.equal(heat.zmax, 21);
  assert.equal(heat.customdata[0][7], 2 / 24);
  assert.equal(heat.z[0][8], 22);
});

test('one priority snapshot is visible even before the first history sync', () => {
  const value = model();
  value.plotData.taskCounts = [{ date: '2020-11-04', total: 3, p1: 2, p2: 1, p3: 0, p4: 0 }];
  const { data } = taskCountsFigure(value, 12);
  assert.deepEqual(data.map(trace => trace.customdata[0]), [3, 2, 1, 0, 0]);
  assert.ok(data.every(trace => trace.mode === 'markers'));
});
