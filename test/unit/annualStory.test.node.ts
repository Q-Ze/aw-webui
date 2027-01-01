import moment from 'moment';
import { reportPeriod, reportDays, rankApps } from '~/util/annualPeriod';
import { comparisonNote, reportExtremes, storyData } from '~/util/annualStory';
import type { YearReport } from '~/util/annualReport';
import fs from 'fs';
import vm from 'vm';
import path from 'path';

const make = (year: number, values: number[]): YearReport => ({
  v: 6,
  year,
  startOfDay: '04:00',
  end: year + '-02-01T04:00:00',
  complete: false,
  byDate: Object.fromEntries(
    values.map((s, i) => [moment([year, 0, 1]).add(i, 'days').format('YYYY-MM-DD'), s])
  ),
  apps: [['Code', 500]],
  categories: [],
  monthlyCategories: [],
  hourly: Array.from({ length: 24 }, (_, i) => (i === 16 ? 91 : i === 12 ? 4 : 0)),
  weekdayHour: [],
  busiest: { day: null, week: null, month: null },
  boot: { firstBoot: null, lastShutdown: null, lateNightPct: 0, totalDays: 0 },
  computedAt: 0,
});

test('leap days, minute offsets, partial days and prior calendar cutoffs', () => {
  const full = reportDays(reportPeriod(2024, '04:30', moment('2025-04-01')));
  expect(full).toHaveLength(366);
  expect(full[59].key).toBe('2024-02-29');
  expect(full[365].end.format('YYYY-MM-DD HH:mm')).toBe('2025-01-01 04:30');
  const now = moment('2024-03-02 02:30');
  const current = reportPeriod(2024, '04:00', now);
  const last = reportPeriod(2023, '04:00', current.end.clone().subtract(1, 'year'));
  expect(reportDays(current)).toHaveLength(61);
  expect(reportDays(last)).toHaveLength(60);
  expect(last.end.format('YYYY-MM-DD HH:mm')).toBe('2023-03-02 02:30');
  expect(reportDays(reportPeriod(2025, '04:00', moment('2025-01-01 03:00')))).toHaveLength(0);
});
test('app aliases merge before ranking without merging ZCode and Code', () => {
  expect(
    rankApps([
      ['ZCode', 5],
      ['Code', 1],
      ['Code.exe', 2],
      ['Visual Studio Code', 3],
    ])
  ).toEqual([
    ['VS Code', 6],
    ['ZCode', 5],
  ]);
});
test('extremes ignore gaps and incomplete months, comparison suppresses missing periods', () => {
  const r = make(2024, [0, 25, 4700, ...Array(32).fill(0)]);
  const prev = make(2023, [0, 33, 3600, ...Array(32).fill(200)]);
  expect(reportExtremes(r)[0].low).toContain('01-02');
  expect(reportExtremes(r)[1].low).toContain('仅一项');
  expect(comparisonNote(r, prev)).toContain('覆盖不全');
  expect(storyData(r, prev).previous).toBeNull();
  expect(storyData(make(2024, [60]), make(2023, [0])).previous).toBeNull();
});
test('reader renders a data-driven story and safely escapes names', () => {
  const renderer = fs.readFileSync(path.resolve('static/annual/story.js'), 'utf8');
  const render = vm.runInNewContext(renderer + '; makePages');
  const r = make(2024, [3600, 0, 1800]);
  r.apps = [['<script>alert()</script>', 60]];
  r.categories = [['A > B', 4]];
  const data = storyData(r, make(2023, [3600, 0, 0]));
  const pages = render(data);
  expect(pages[0].heading).toContain('下午四点');
  expect(pages.map(p => p.svg).join('')).toContain('+50.0%');
  expect(pages.map(p => p.svg).join('')).not.toContain('<script>');
  expect(pages.map(p => p.svg).join('')).not.toMatch(/NaN|Infinity|undefined/);
  expect(render(storyData(make(2024, [1]), null)).map(p => p.scene)).not.toContain('terminal');
});
