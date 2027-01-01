import { annualTitles } from './annualTitles';
import type { YearReport } from './annualReport';
export function reportExtremes(r: YearReport) {
  const days = Object.keys(r.byDate).sort();
  const months = new Map<string, number>();
  for (const date of days) {
    const k = date.slice(0, 7);
    if (!r.complete && k === days[days.length - 1].slice(0, 7)) continue;
    months.set(k, (months.get(k) || 0) + r.byDate[date]);
  }
  const results: { label: string; high: string; low: string }[] = [];
  function compare(label: string, points: [string, number][]) {
    const sorted = points.filter(row => row[1] > 0).sort((a, b) => a[1] - b[1]);
    if (!sorted.length) return;
    const fmt = ([name, s]: [string, number]) =>
      name +
      ' · ' +
      (s < 60
        ? Math.max(1, Math.round(s)) + ' 秒'
        : s < 3600
        ? Math.round(s / 60) + ' 分'
        : (s / 3600).toFixed(1) + ' 小时');
    results.push({
      label,
      high: '最高 ' + fmt(sorted[sorted.length - 1]),
      low: sorted.length > 1 ? '最低 ' + fmt(sorted[0]) : '仅一项有记录',
    });
  }
  compare(
    '日期',
    days.map(date => [date.slice(5), r.byDate[date]])
  );
  compare(
    '月份',
    [...months].map(([date, sec]) => [date.slice(5) + ' 月', sec])
  );
  compare(
    '时段',
    r.hourly.map((s, h) => [h + ':00', s])
  );
  return results;
}

export function coverage(r: YearReport) {
  const days = Object.keys(r.byDate)
    .filter(k => r.byDate[k] > 0)
    .sort();
  const months = new Set(days.map(d => d.slice(5, 7)));
  const expected = new Set(Object.keys(r.byDate).map(k => k.slice(5, 7)));
  return {
    days: days.length,
    first: days[0],
    last: days[days.length - 1],
    months: months.size,
    expected: expected.size,
  };
}

export function comparisonNote(current: YearReport, previous: YearReport | null): string {
  if (current.kind) {
    if (!previous || current.kind !== previous.kind || !coverage(previous).days)
      return '上个周期没有可比较的活跃记录。';
    if (!coverage(current).days) return '本期没有活跃记录。';
    return '';
  }
  if (!previous || previous.year !== current.year - 1) return '暂无上年同期数据';
  const a = coverage(current),
    b = coverage(previous);
  if (!b.days) return '上年同期没有活跃记录';
  if (!a.days) return '本期没有活跃记录';
  if (a.expected !== a.months || b.expected !== b.months || a.expected !== b.expected) {
    return `有记录的月份为本期 ${a.months} 个月、上期 ${b.months} 个月。月份覆盖不全，暂不计算同比。`;
  }
  return '';
}

// Only send aggregates needed by the reader. No raw window titles, host IDs,
// settings, AI text or unused app names are embedded in a portable report.
export function storyData(r: YearReport, previous: YearReport | null, error = '') {
  const note = error || comparisonNote(r, previous);
  const prior = !note ? previous : null;
  const apps = r.apps.slice(0, 5);
  const dates = Object.keys(r.byDate).sort();
  const series = (pattern: RegExp) =>
    r.monthlyCategories.map(month =>
      month.reduce(
        (sum, [name, sec]) => (pattern.test(name.split(' > ').pop() || '') ? sum + sec : sum),
        0
      )
    );
  const tools = ['Gemini', 'ChatGPT', 'Claude', 'DeepSeek', '豆包', 'Kimi', '通义千问']
    .map(name => {
      const values = series(new RegExp('^' + name + '$', 'i'));
      return {
        name,
        first: values.slice(0, 6).reduce((a, b) => a + b, 0),
        second: values.slice(6).reduce((a, b) => a + b, 0),
      };
    })
    .filter(a => a.first + a.second > 0)
    .sort((a, b) => b.first + b.second - a.first - a.second)
    .slice(0, 2);
  const terminal = series(/^(终端|terminal|iterm2?)$/i);
  const reading = [
    ['Zotero', series(/^Zotero$/i)],
    ['Overleaf', series(/^Overleaf$/i)],
    ['PowerPoint', series(/^(Microsoft )?PowerPoint$/i)],
  ] as [string, number[]][];
  const books = !r.kind && reading.every(([, values]) => values.some(v => v > 0)) ? reading : null;

  const [firstTool, secondTool] = tools;
  const showTools =
    !r.kind &&
    r.complete &&
    secondTool &&
    firstTool.first !== secondTool.first &&
    firstTool.second !== secondTool.second;
  const displayCategories: [string, number][] = books
    ? books.map(([name, values]) => [name, values.reduce((a, b) => a + b, 0)])
    : r.categories.slice(0, 3);
  const prevApps = new Map(prior?.apps || []);
  const priorDates = r.kind && prior ? Object.keys(prior.byDate).sort() : [];
  const priorCoverage = prior ? coverage(prior) : null;
  return {
    year: r.year,
    kind: r.kind || 'year',
    cutoff: r.end,
    priorCutoff: prior?.end,
    priorDates,
    priorDays: priorDates.map(k => prior.byDate[k]),
    awards: annualTitles(r, prior),
    startOfDay: r.startOfDay,
    complete: r.complete,
    dates,
    tools: showTools ? tools : [],
    terminal: !r.kind && r.complete ? terminal : [],
    books: !!books,
    days: dates.map(k => r.byDate[k]),
    hours: r.hourly,
    apps,
    categories: displayCategories,
    appBefore: apps.map(([name]) => prevApps.get(name) ?? null),
    peakApps: r.busiest.day?.apps.slice(0, 2) || [],
    note,
    previous: prior
      ? {
          days: priorCoverage.days,
          sec: Object.values(prior.byDate).reduce((a, b) => a + b, 0),
          first: priorCoverage.first,
          last: priorCoverage.last,
          months: Array.from({ length: 12 }, (_, m) =>
            Object.entries(prior.byDate).reduce(
              (sum, [k, v]) => (Number(k.slice(5, 7)) === m + 1 ? sum + v : sum),
              0
            )
          ),
        }
      : null,
    categoryPeaks: r.kind
      ? []
      : displayCategories.map(([name], i) => {
          const values = books
            ? books[i][1]
            : r.monthlyCategories.map(month => month.find(c => c[0] === name)?.[1] || 0);
          return values.length ? values.indexOf(Math.max(...values)) + 1 : null;
        }),
  };
}
