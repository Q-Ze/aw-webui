// Annual reports share the same local day boundary and comparison cut-off
// across daily activity, hourly profiles and foreground window aggregates.
import moment from 'moment';
import _ from 'lodash';

import {
  reportPeriod,
  reportDays,
  interval,
  rankApps,
  ReportPeriod,
  ShortKind,
} from './annualPeriod';
import { getClient } from '~/util/awclient';
import { useBucketsStore } from '~/stores/buckets';
import { useSettingsStore } from '~/stores/settings';
import { useCategoryStore } from '~/stores/categories';
import { buildMultideviceHostParams } from '~/util/multidevice';

export interface NameSec {
  name: string;
  sec: number;
}

export interface BusiestPeriod {
  /** display key: date / week start / month label */
  key: string;
  sec: number;
  cats: NameSec[];
  apps: NameSec[];
}

export interface BootShutdown {
  /** earliest report day start, real clock hour + minute */
  firstBoot: { date: string; hour: number; minute: number } | null;
  /** latest report day end; real clock hour + minute; pastMidnight = after 00:00 */
  lastShutdown: { date: string; hour: number; minute: number; pastMidnight: boolean } | null;
  /** share of active days (report day) that ran past real midnight */
  lateNightPct: number;
  totalDays: number;
}

export interface YearReport {
  v: 6;
  kind?: ShortKind;
  startOfDay: string;
  end: string;
  complete: boolean;
  /** Category totals by month for a year, or one aggregate for a short range. */
  monthlyCategories: [string, number][][];
  /** lite = daily totals + top categories/apps only (skips the expensive
   *  monthly hourly batches); used for cross-year comparison. */
  lite?: boolean;
  year: number;
  /** seconds of not-afk time per day, keyed YYYY-MM-DD */
  byDate: Record<string, number>;
  /** top [category name, seconds] for the year */
  categories: [string, number][];
  /** top [app name, seconds] for the year */
  apps: [string, number][];
  /** seconds of activity per hour-of-day, all days (index 0-23) */
  hourly: number[];
  /** weekday(Mon-first 0-6) × real hour(0-23) active seconds, all days */
  weekdayHour: number[][];
  busiest: { day: BusiestPeriod | null; week: BusiestPeriod | null; month: BusiestPeriod | null };
  boot: BootShutdown;
  computedAt: number;
}

export interface YearReportStats {
  totalSec: number;
  activeDays: number;
  avgHoursPerActiveDay: number;
  busiestDay: { date: string; sec: number } | null;
  monthly: { month: number; label: string; sec: number }[];
  weekdayAvgSec: number; // Mon–Fri average per active day
  weekendAvgSec: number; // Sat–Sun average per active day
  busiestWeek: { start: string; end: string; sec: number } | null;
  longestStreak: { start: string; days: number } | null;
  halfYear: { first: number; second: number }; // seconds
  chronotype: {
    label: string;
    peakHour: number;
    dayparts: { night: number; morning: number; afternoon: number; evening: number };
  };
}

const REPORT_VERSION = 6 as const;
const LS_KEY = 'aw-annual-report';
const CURRENT_YEAR_TTL_MS = 6 * 3600 * 1000;

function readCache(): Record<string, YearReport> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}');
  } catch {
    return {};
  }
}

export function getCachedYearReport(year: number): YearReport | null {
  const entry = readCache()[String(year)];
  if (!entry || (entry as any).v !== REPORT_VERSION) return null;
  if (entry.startOfDay !== useSettingsStore().startOfDay) return null;
  if (
    !entry.complete &&
    (reportPeriod(year, entry.startOfDay).complete ||
      moment(entry.end).format('YYYY-MM-DD') !== moment().format('YYYY-MM-DD') ||
      Date.now() - entry.computedAt > CURRENT_YEAR_TTL_MS)
  ) {
    return null;
  }
  return entry;
}

function afkBucketsForQuery(): string[] {
  // Find ALL afk bucket IDs directly — hostname-based lookup misses buckets
  // where the new aw-sync sets a sanitized hostname (e.g. `workstation_local`
  // instead of `Workstation.local`).
  const bucketsStore = useBucketsStore();
  return (bucketsStore.buckets || [])
    .filter(b => b.id.startsWith('aw-watcher-afk_') && !b.id.includes('fakedata'))
    .map(b => b.id);
}

async function fetchYearDaily(range: ReportPeriod): Promise<Record<string, number>> {
  const bucketsStore = useBucketsStore();
  await bucketsStore.ensureLoaded();
  const settingsStore = useSettingsStore();
  await settingsStore.ensureLoaded();

  const afk = afkBucketsForQuery();
  if (afk.length === 0) return {};

  // Filter each bucket to not-afk BEFORE unioning: unioning mixed-status
  // events first loses not-afk time when afk events from other devices
  // overlap (observed as 251h vs the correct 1686h across all buckets).
  const q: string[] = [];
  afk.forEach((bid, i) => {
    q.push(`afk_${i} = flood(query_bucket("${bid}"));`);
    q.push(`afk_${i} = filter_keyvals(afk_${i}, "status", ["not-afk"]);`);
  });
  q.push('events = [];');
  afk.forEach((_entry, i) => {
    q.push(`events = union_no_overlap(events, afk_${i});`);
  });
  q.push('duration = sum_durations(events);');
  q.push('RETURN = {"duration": duration};');

  const days = reportDays(range);
  if (!days.length) return {};
  const periods = days.map(d => interval(d.start, d.end));
  const dayKeys = days.map(d => d.key);
  const data = await getClient().query(periods, q, { name: 'annualDailyQuery' });
  const byDate: Record<string, number> = {};
  _.each(periods, (_p, i) => {
    const res = data && data[i];
    const dur = (res && (res.duration ?? (res[0] && res[0].duration) ?? 0)) || 0;
    byDate[dayKeys[i]] = dur as number;
  });
  return byDate;
}

// Get app and category totals together. Monthly periods avoid building a
// single unbounded year of raw windows in the query engine.
async function fetchWindows(range: ReportPeriod) {
  const { start, end } = range;
  const periods: string[] = [];
  for (let m = start.clone(); m.isBefore(end); m.add(1, 'month')) {
    periods.push(interval(m, moment.min(end, m.clone().add(1, 'month'))));
  }
  const rows = await windowTotals(periods);
  const monthlyCategories = rows.map(row =>
    row.cats.map(({ name, sec }) => [name, sec] as [string, number])
  );
  const categories = new Map<string, number>();
  for (const [name, sec] of monthlyCategories.flat())
    categories.set(name, (categories.get(name) || 0) + sec);
  return {
    categories: [...categories].sort((a, b) => b[1] - a[1]),
    apps: rankApps(rows.flatMap(row => row.apps.map(a => [a.name, a.sec] as [string, number]))),
    monthlyCategories,
  };
}

/** Full-year hour detail: hour-of-day profile, weekday×hour grid, and per
 *  report day first/last active hours (boot/shutdown + late-night share).
 *  Queried in sequential half-month batches (≈360 hour-periods each, the
 *  proven heatmap size) so no single request can exceed the client timeout. */
async function fetchYearSamples(
  range: ReportPeriod,
  onProgress?: (done: number, total: number) => void
): Promise<{
  hourly: number[];
  weekdayHour: number[][];
  boot: BootShutdown;
}> {
  const bucketsStore = useBucketsStore();
  const settingsStore = useSettingsStore();
  await bucketsStore.ensureLoaded();
  await settingsStore.ensureLoaded();
  const afk = afkBucketsForQuery();
  const empty = {
    hourly: new Array(24).fill(0),
    weekdayHour: _.range(7).map(() => new Array(24).fill(0)),
    boot: { firstBoot: null, lastShutdown: null, lateNightPct: 0, totalDays: 0 } as BootShutdown,
  };
  if (afk.length === 0) return empty;

  // Filter each bucket to not-afk BEFORE unioning: unioning mixed-status
  // events first loses not-afk time when afk events from other devices
  // overlap (observed as 251h vs the correct 1686h across all buckets).
  const q: string[] = [];
  afk.forEach((bid, i) => {
    q.push(`afk_${i} = flood(query_bucket("${bid}"));`);
    q.push(`afk_${i} = filter_keyvals(afk_${i}, "status", ["not-afk"]);`);
  });
  q.push('events = [];');
  afk.forEach((_entry, i) => {
    q.push(`events = union_no_overlap(events, afk_${i});`);
  });
  q.push('duration = sum_durations(events);');
  q.push('RETURN = {"duration": duration};');

  const days = reportDays(range);
  const hourly = new Array(24).fill(0);
  const weekdayHour = _.range(7).map(() => new Array(24).fill(0));
  const dayFirst: Record<string, number> = {};
  const dayLast: Record<string, number> = {};
  const CHUNK_DAYS = 15;
  const totalChunks = Math.ceil(days.length / CHUNK_DAYS);

  const queryChunkWithRetry = async (periods: string[]): Promise<any> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await getClient().query(periods, q, { name: 'annualHourlyQuery' });
      } catch (e) {
        if (attempt >= 1) throw e;
        await new Promise(res => setTimeout(res, 1500));
      }
    }
  };

  for (let i = 0; i < days.length; i += CHUNK_DAYS) {
    const periods: string[] = [];
    const meta: { key: string; start: moment.Moment; end: moment.Moment }[] = [];
    for (const day of days.slice(i, i + CHUNK_DAYS)) {
      for (let start = day.start; start.isBefore(day.end); ) {
        const end = moment.min(start.clone().startOf('hour').add(1, 'hour'), day.end);
        periods.push(interval(start, end));
        meta.push({ key: day.key, start, end });
        start = end;
      }
    }
    onProgress?.(i / CHUNK_DAYS + 1, totalChunks);
    const data = await queryChunkWithRetry(periods);
    meta.forEach(({ key, start, end }, j) => {
      const row = data[j];
      const sec = Number(row?.duration ?? row?.[0]?.duration ?? 0);
      const h = start.hour();
      hourly[h] += sec;
      weekdayHour[(start.day() + 6) % 7][h] += sec;
      if (sec >= 60) {
        if (dayFirst[key] === undefined) dayFirst[key] = start.valueOf();
        dayLast[key] = end.valueOf();
      }
    });
  }
  const dayKeys = Object.keys(dayFirst);
  if (dayKeys.length === 0) {
    return {
      hourly,
      weekdayHour,
      boot: {
        firstBoot: null,
        lastShutdown: null,
        lateNightPct: 0,
        totalDays: 0,
      } as BootShutdown,
    };
  }

  const relative = (date: string, ms: number) =>
    moment(ms).diff(moment(date + ' ' + range.startOfDay, 'YYYY-MM-DD HH:mm'), 'minutes');
  const first = _.minBy(dayKeys, date => relative(date, dayFirst[date]));
  const last = _.maxBy(dayKeys, date => relative(date, dayLast[date]));
  const late = dayKeys.filter(date =>
    moment(dayLast[date] - 1).isAfter(moment(date), 'day')
  ).length;
  const refine = async (date: string, firstBlock: boolean) => {
    const edge = moment(firstBlock ? dayFirst[date] : dayLast[date] - 1);
    const day = days.find(d => d.key === date);
    const start = moment.max(day.start, edge.clone().startOf('hour'));
    const end = moment.min(day.end, edge.clone().startOf('hour').add(1, 'hour'));
    const periods: string[] = [];
    for (let t = start.clone(); t.isBefore(end); t.add(5, 'minutes')) {
      periods.push(interval(t, moment.min(t.clone().add(5, 'minutes'), end)));
    }
    let time = firstBlock ? start : end;
    try {
      const rows = await getClient().query(periods, q, { name: 'annualMinuteQuery' });
      const active = periods
        .map((_entry, i) => i)
        .filter(i => (rows[i]?.duration ?? rows[i]?.[0]?.duration ?? 0) > 0);
      if (active.length) {
        const idx = firstBlock ? active[0] : active[active.length - 1] + 1;
        time = moment.min(end, start.clone().add(idx * 5, 'minutes'));
      }
    } catch {
      // Retain the hour estimate if the optional drill-down failed.
    }
    return {
      date,
      hour: time.hour(),
      minute: time.minute(),
      pastMidnight: time.isAfter(moment(date), 'day'),
    };
  };
  const firstBoot = await refine(first, true);
  const lastShutdown = await refine(last, false);

  const boot: BootShutdown = {
    firstBoot,
    lastShutdown,
    lateNightPct: dayKeys.length ? Math.round((late / dayKeys.length) * 100) : 0,
    totalDays: dayKeys.length,
  };
  return { hourly, weekdayHour, boot };
}

async function windowTotals(periods: string[]): Promise<{ cats: NameSec[]; apps: NameSec[] }[]> {
  if (!periods.length) return [];
  const bucketsStore = useBucketsStore();
  const categoryStore = useCategoryStore();
  const settingsStore = useSettingsStore();
  await bucketsStore.ensureLoaded();
  await settingsStore.ensureLoaded();
  categoryStore.load();
  const { host_params, hosts_with_buckets } = buildMultideviceHostParams(
    bucketsStore.hosts.filter(h => h && !h.startsWith('fakedata')),
    h => bucketsStore.bucketsWindow(h),
    h => bucketsStore.bucketsAFK(h)
  );
  if (hosts_with_buckets.length === 0) {
    return [];
  }

  const rules = JSON.stringify(categoryStore.classes_for_query).replace(/\\\\/g, '\\');
  const q: string[] = [];
  hosts_with_buckets.forEach((host, i) => {
    const p = host_params[host];
    if (!('bid_window' in p)) return;
    const suffix = String(i);
    q.push(`events_${suffix} = flood(query_bucket("${p.bid_window}"));`);
    q.push(`not_afk_${suffix} = flood(query_bucket("${p.bid_afk}"));`);
    q.push(`not_afk_${suffix} = filter_keyvals(not_afk_${suffix}, "status", ["not-afk"]);`);
    q.push(`events_${suffix} = filter_period_intersect(events_${suffix}, not_afk_${suffix});`);
  });
  q.push('events = [];');
  hosts_with_buckets.forEach((host, i) => {
    const suffix = String(i);
    q.push(`events = union_no_overlap(events, events_${suffix});`);
  });
  q.push(`events = categorize(events, ${rules});`);
  q.push('cat_events = sort_by_duration(merge_events_by_keys(events, ["$category"]));');
  q.push('app_events = sort_by_duration(merge_events_by_keys(events, ["app"]));');
  q.push('RETURN = {"cat_events": cat_events, "app_events": app_events};');

  const data: any[] = [];
  for (let i = 0; i < periods.length; i += 2) {
    const batch = await getClient().query(periods.slice(i, i + 2), q, {
      name: 'annualWindowQuery',
    });
    data.push(...batch);
  }
  const parse = (i: number): { cats: NameSec[]; apps: NameSec[] } => {
    const r = data && data[i];
    const catEvents = (r && (r.cat_events || (r[0] && r[0].cat_events))) || [];
    const appEvents = (r && (r.app_events || (r[0] && r[0].app_events))) || [];
    const cats = _.orderBy(
      (catEvents as any[])
        .filter(e => e.data && e.data['$category'])
        .map(e => ({
          name: (e.data['$category'] as string[]).join(' > '),
          sec: e.duration || 0,
        })),
      c => -c.sec
    );
    const apps = _.orderBy(
      (appEvents as any[])
        .filter(e => e.data && e.data.app)
        .map(e => ({ name: e.data.app as string, sec: e.duration || 0 })),
      a => -a.sec
    );
    return { cats, apps };
  };

  return data.map((_entry, i) => parse(i));
}

async function fetchBusiestWhat(
  range: ReportPeriod,
  targets: { day?: string; weekStart?: string; month?: number }
) {
  const out: YearReport['busiest'] = { day: null, week: null, month: null };
  const items: { kind: keyof YearReport['busiest']; key: string; period: string }[] = [];
  function add(
    kind: keyof YearReport['busiest'],
    key: string,
    start: moment.Moment,
    end: moment.Moment
  ) {
    items.push({
      kind,
      key,
      period: interval(moment.max(start, range.start), moment.min(end, range.end)),
    });
  }
  const at = (day: string) => moment(day + ' ' + range.startOfDay, 'YYYY-MM-DD HH:mm');
  if (targets.day) {
    const d = at(targets.day);
    add('day', targets.day, d, d.clone().add(1, 'day'));
  }
  if (targets.weekStart) {
    const w = at(targets.weekStart);
    add('week', targets.weekStart, w, w.clone().add(7, 'days'));
  }
  if (targets.month !== undefined) {
    const m = range.start.clone().add(targets.month, 'months');
    add('month', m.format('YYYY年M月'), m, m.clone().add(1, 'month'));
  }
  const rows = await windowTotals(items.map(item => item.period));
  rows.forEach(({ cats, apps }, i) => {
    const { kind, key } = items[i];
    out[kind] = {
      key,
      sec: 0,
      cats: cats.slice(0, 3),
      apps: rankApps(apps.map(a => [a.name, a.sec]))
        .slice(0, 3)
        .map(([name, sec]) => ({ name, sec })),
    };
  });
  return out;
}

export async function getYearReport(
  year: number,
  force = false,
  onProgress?: (done: number, total: number) => void
): Promise<YearReport> {
  const settings = useSettingsStore();
  await settings.ensureLoaded();
  const range = reportPeriod(year, settings.startOfDay);
  const cached = !force && getCachedYearReport(year);
  if (cached && !cached.lite) return cached;
  const byDate = await fetchYearDaily(range);
  const { apps, categories, monthlyCategories } = await fetchWindows(range);
  const samples = await fetchYearSamples(range, onProgress);

  // Busiest candidates from the daily totals, then one query for "what".
  const entries = _.toPairs(byDate).filter(([, sec]) => sec > 0);
  const dayTop = entries.length ? _.maxBy(entries, ([, sec]) => sec) : null;
  const byWeek: Record<string, number> = {};
  const byMonth: Record<number, number> = {};
  for (const [date, sec] of entries) {
    const k = moment(date).startOf('isoWeek').format('YYYY-MM-DD');
    byWeek[k] = (byWeek[k] || 0) + sec;
    const m = moment(date).month();
    byMonth[m] = (byMonth[m] || 0) + sec;
  }
  const weekTop = _.maxBy(_.toPairs(byWeek), ([, sec]) => sec);
  const monthTop = _.maxBy(_.toPairs(byMonth), ([, sec]) => sec);
  const busiest = await fetchBusiestWhat(range, {
    day: dayTop ? dayTop[0] : undefined,
    weekStart: weekTop ? weekTop[0] : undefined,
    month: monthTop ? parseInt(monthTop[0], 10) : undefined,
  });
  if (busiest.day && dayTop) busiest.day.sec = dayTop[1];
  if (busiest.week && weekTop) busiest.week.sec = weekTop[1];
  if (busiest.month && monthTop) busiest.month.sec = monthTop[1];

  const report: YearReport = {
    v: REPORT_VERSION,
    end: range.end.toISOString(),
    complete: range.complete,
    startOfDay: range.startOfDay,
    monthlyCategories,
    year,
    byDate,
    categories,
    apps,
    hourly: samples.hourly,
    weekdayHour: samples.weekdayHour,
    busiest,
    boot: samples.boot,
    computedAt: Date.now(),
  };
  try {
    const cache = readCache();
    cache[String(year)] = report;
    localStorage.setItem(LS_KEY, JSON.stringify(cache));
  } catch {
    /* storage full/disabled — in-memory only */
  }
  return report;
}

/** Lightweight year report for cross-year comparison: daily totals + top
 *  categories/apps, skipping the expensive monthly hourly batches. Past
 *  years cache permanently, so the comparison loads instantly after the
 *  first visit. */
export async function getYearReportLite(
  year: number,
  force = false,
  until = moment()
): Promise<YearReport> {
  const settings = useSettingsStore();
  await settings.ensureLoaded();
  const range = reportPeriod(year, settings.startOfDay, until);
  const cached = !force && range.complete && getCachedYearReport(year);
  if (cached?.complete) return cached;
  const byDate = await fetchYearDaily(range);
  const { apps, categories, monthlyCategories } = await fetchWindows(range);
  const report: YearReport = {
    v: REPORT_VERSION,
    end: range.end.toISOString(),
    complete: range.complete,
    startOfDay: range.startOfDay,
    monthlyCategories,
    lite: true,
    year,
    byDate,
    categories,
    apps,
    hourly: new Array(24).fill(0),
    weekdayHour: _.range(7).map(() => new Array(24).fill(0)),
    busiest: { day: null, week: null, month: null },
    boot: { firstBoot: null, lastShutdown: null, lateNightPct: 0, totalDays: 0 },
    computedAt: Date.now(),
  };
  try {
    const cache = readCache();
    // A partial prior year is only valid for the matching comparison.
    if (report.lite && (!range.complete || (cache[String(year)] && !cache[String(year)].lite)))
      return report;
    cache[String(year)] = report;
    localStorage.setItem(LS_KEY, JSON.stringify(cache));
  } catch {
    /* ignore */
  }
  return report;
}

export function computeStats(report: YearReport): YearReportStats {
  const entries = _.toPairs(report.byDate).filter(([, sec]) => sec > 0);
  const totalSec = _.sumBy(entries, ([, sec]) => sec);
  const activeDays = entries.length;
  const busiest = entries.length ? _.maxBy(entries, ([, sec]) => sec) : null;

  const monthSec = new Array(12).fill(0);
  const weekdaySec = [0, 0, 0, 0, 0, 0, 0]; // Sun..Sat
  const weekdayDays = [0, 0, 0, 0, 0, 0, 0];
  for (const [date, sec] of entries) {
    const m = moment(date).month();
    const d = moment(date).day();
    monthSec[m] += sec;
    weekdaySec[d] += sec;
    weekdayDays[d] += 1;
  }
  // Mon..Fri
  const weekdayTotal = _.sum([1, 2, 3, 4, 5].map(i => weekdaySec[i]));
  const weekdayCount = _.sum([1, 2, 3, 4, 5].map(i => weekdayDays[i]));
  const weekendTotal = weekdaySec[0] + weekdaySec[6];
  const weekendCount = weekdayDays[0] + weekdayDays[6];

  // Busiest 7-day window (calendar weeks starting Monday).
  let busiestWeek: YearReportStats['busiestWeek'] = null;
  if (entries.length > 0) {
    const byWeek: Record<string, number> = {};
    for (const [date, sec] of entries) {
      const k = moment(date).startOf('isoWeek').format('YYYY-MM-DD');
      byWeek[k] = (byWeek[k] || 0) + sec;
    }
    const topWeek = _.maxBy(_.toPairs(byWeek), ([, sec]) => sec);
    if (topWeek) {
      busiestWeek = {
        start: topWeek[0],
        end: moment(topWeek[0]).add(6, 'days').format('MM-DD'),
        sec: topWeek[1],
      };
    }
  }

  // Longest run of consecutive active days.
  let longestStreak: YearReportStats['longestStreak'] = null;
  if (entries.length > 0) {
    const sorted = entries.map(([d]) => d).sort();
    let bestStart = sorted[0];
    let bestLen = 1;
    let curStart = sorted[0];
    let curLen = 1;
    for (let i = 1; i < sorted.length; i++) {
      const gap = moment(sorted[i]).diff(moment(sorted[i - 1]), 'days');
      if (gap === 1) {
        curLen += 1;
      } else {
        curStart = sorted[i];
        curLen = 1;
      }
      if (curLen > bestLen) {
        bestLen = curLen;
        bestStart = curStart;
      }
    }
    longestStreak = { start: bestStart, days: bestLen };
  }

  // Calendar halves (H1 = Jan–Jun, H2 = Jul–Dec).
  const halfYear = {
    first: _.sumBy(entries, ([d, sec]) => (moment(d).month() < 6 ? sec : 0)),
    second: _.sumBy(entries, ([d, sec]) => (moment(d).month() >= 6 ? sec : 0)),
  };

  // Chronotype from the sampled hour-of-day profile.
  const hourly = report.hourly || new Array(24).fill(0);
  const dayparts = {
    night: _.sum(hourly.slice(0, 5)), // 00:00–05:00
    morning: _.sum(hourly.slice(5, 12)), // 05:00–12:00
    afternoon: _.sum(hourly.slice(12, 18)), // 12:00–18:00
    evening: _.sum(hourly.slice(18, 24)), // 18:00–24:00
  };
  const peakHour = hourly.indexOf(_.max(hourly) as number);
  const parts: [keyof typeof dayparts, number][] = [
    ['night', dayparts.night],
    ['morning', dayparts.morning],
    ['afternoon', dayparts.afternoon],
    ['evening', dayparts.evening],
  ];
  const topPart = _.maxBy(parts, ([, v]) => v)?.[0] || 'afternoon';
  const chronotypeLabel: Record<string, string> = {
    night: '夜猫子型',
    morning: '早起鸟型',
    afternoon: '午后发力型',
    evening: '晚间高产型',
  };

  return {
    totalSec,
    activeDays,
    avgHoursPerActiveDay: activeDays ? totalSec / activeDays / 3600 : 0,
    busiestDay: busiest ? { date: busiest[0], sec: busiest[1] } : null,
    monthly: monthSec.map((sec, month) => ({
      month,
      label: moment({ month }).format('MMM'),
      sec,
    })),
    weekdayAvgSec: weekdayCount ? weekdayTotal / weekdayCount : 0,
    weekendAvgSec: weekendCount ? weekendTotal / weekendCount : 0,
    busiestWeek,
    longestStreak,
    halfYear,
    chronotype: {
      label: chronotypeLabel[topPart],
      peakHour: peakHour >= 0 ? peakHour : 12,
      dayparts,
    },
  };
}

// Reuse the annual query path for weeks and months. These small bounded
// ranges must never read or write entries in the year-keyed cache.
export async function getShortReport(
  kind: ShortKind,
  range: ReportPeriod,
  lite = false
): Promise<YearReport> {
  const byDate = await fetchYearDaily(range);
  const active = Object.entries(byDate).filter(([, s]) => s > 0);
  const topDay = _.maxBy(active, e => e[1]);
  const windows = topDay
    ? await fetchWindows(range)
    : { apps: [], categories: [], monthlyCategories: [] };
  const detail =
    topDay && !lite
      ? await fetchYearSamples(range)
      : {
          hourly: Array(24).fill(0),
          weekdayHour: [],
          boot: { firstBoot: null, lastShutdown: null, lateNightPct: 0, totalDays: 0 },
        };
  const busiest =
    topDay && !lite
      ? await fetchBusiestWhat(range, { day: topDay[0] })
      : { day: null, week: null, month: null };
  if (busiest.day) busiest.day.sec = topDay[1];
  return {
    v: REPORT_VERSION,
    kind,
    year: range.year,
    startOfDay: range.startOfDay,
    end: range.end.toISOString(),
    complete: range.complete,
    lite,
    byDate,
    ...windows,
    ...detail,
    busiest,
    computedAt: Date.now(),
  };
}
