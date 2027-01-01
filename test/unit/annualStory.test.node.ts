import moment from 'moment';
import { reportPeriod, reportDays, rankApps, shortPeriods } from '~/util/annualPeriod';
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
  const renderer =
    fs.readFileSync(path.resolve('static/static/annual/medals.js'), 'utf8') +
    '\n' +
    fs.readFileSync(path.resolve('static/static/annual/story.js'), 'utf8');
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

test('each title has a distinct pin, an explanation and a safe locked state', () => {
  const data = storyData(make(2024, [120]), null);
  const { awards } = data;
  expect(awards).toHaveLength(32);
  expect(new Set(awards.map(a => a.id)).size).toBe(32);
  expect(new Set(awards.map(a => a.name)).size).toBe(32);
  const pin = vm.runInNewContext(
    fs.readFileSync(path.resolve('static/static/annual/medals.js'), 'utf8') + ';medalArt'
  );
  expect(new Set(awards.map(a => pin(a.id, a.tier))).size).toBe(32);
  expect(awards.every(a => a.condition && a.evidence && a.line)).toBe(true);
  expect(awards.find(a => a.id === 'rocket').state).toBe('unknown');
  expect(awards.find(a => a.id === 'cloud').state).toBe('unknown');
  expect(awards.find(a => a.id === 'maker2').state).toBe('earned');
  const select = vm.runInNewContext(
    fs.readFileSync(path.resolve('static/static/annual/story.js'), 'utf8') + ';featuredTitle'
  );
  expect(select({ ...data, preferredAward: 'cloud' }).id).toBe('maker2');
  expect(select({ ...data, preferredAward: 'seed' }).id).toBe('seed');
  const sparse = make(2024, [1]);
  sparse.hourly.fill(0);
  sparse.apps = [];
  expect(
    storyData(sparse, null)
      .awards.filter(a => a.state === 'earned')
      .map(a => a.id)
  ).toEqual(['seed']);
});
test('cloud checks both inclusive thresholds, and gaps break a streak', () => {
  const values = Array(60).fill(10 * 3600);
  const r = make(2024, values);
  r.categories = [['editor > SSH', 500 * 3600]];
  expect(storyData(r, null).awards[0]).toMatchObject({ id: 'cloud', state: 'earned' });
  r.byDate['2024-01-31'] = 0;
  expect(storyData(r, null).awards[0].state).toBe('locked');
  r.byDate['2024-01-31'] = 36000;
  r.categories[0][1]--;
  expect(storyData(r, null).awards[0].state).toBe('locked');
});

test.each([
  ['Monday', '2026-12-21'],
  ['Sunday', '2026-12-20'],
  ['Saturday', '2026-12-19'],
])('week follows %s and respects a delayed day boundary', (setting, expected) => {
  const r = shortPeriods('week', '', '04:00', setting, moment('2027-01-01T10:00'));
  expect(r.here).toBe(expected);
  expect(reportDays(r.current)).toHaveLength(7);
  expect(r.previous.end.isSame(r.current.start)).toBe(true);
  const q = shortPeriods('week', '2027-01-02', '04:30', 'Monday', moment('2027-01-04T02:59'));
  expect(q.here).toBe('2026-12-28');
  expect(q.next).toBe('');
  expect(q.previous.end.format('YYYY-MM-DD HH:mm')).toBe('2026-12-28 02:59');
});
test('monthly comparison uses the right calendar lengths and never borrows days from March', () => {
  const cal = (now: string, date = '') =>
    shortPeriods('month', date, '04:00', 'Monday', moment(now));
  const leap = cal('2024-04-02T11:11');
  expect(reportDays(leap.current)).toHaveLength(31);
  expect(reportDays(leap.previous)).toHaveLength(29);
  expect(cal('2024-03-29T11:11', '2024-03-29').previous.end.format('YYYY-MM-DD HH:mm')).toBe(
    '2024-02-29 11:11'
  );
  expect(cal('2025-03-30T11:11', '2025-03-30').previous).toBeNull();
  expect(cal('2027-01-01T03:59').here).toBe('2026-11-01');
  expect(cal('2027-01-01T04:00').here).toBe('2026-12-01');
  expect(() => cal('2027-01-10', '2027-01-11')).toThrow();
});
test.each(['week', 'month'] as const)(
  'the %s story uses period-specific content and titles',
  kind => {
    const r = make(2026, [3600, 0, 7200]);
    r.kind = kind;
    const prior = make(2026, [3600, 0, 3600]);
    prior.kind = kind;
    const data = storyData(r, prior);
    const render = vm.runInNewContext(
      ['medals', 'story']
        .map(n => fs.readFileSync(path.resolve('static/static/annual/' + n + '.js'), 'utf8'))
        .join('\n') + ';makePages'
    );
    const pages = render(data);
    expect(data.awards).toHaveLength(15);
    expect(pages[2].svg).toContain('+50.0%');
    expect(pages[3].more).toBe('逐日查看');
    expect(pages.map(s => s.svg).join('')).not.toMatch(/NaN|undefined|年度|同比|上年|全年/);
    expect(pages.some(s => s.scene === 'city')).toBe(false);
    expect(storyData(r, null).previous).toBeNull();
  }
);
