import { shortPeriods } from '~/util/annualPeriod';
import moment from 'moment';
import {
  getYearReport,
  getYearReportLite,
  getShortReport,
  computeStats,
} from '~/util/annualReport';
import { getClient } from '~/util/awclient';
import { useSettingsStore } from '~/stores/settings';
jest.mock('~/util/awclient', () => ({ getClient: jest.fn() }));
jest.mock('~/stores/settings', () => ({ useSettingsStore: jest.fn() }));
jest.mock('~/stores/categories', () => ({
  useCategoryStore: () => ({ load: jest.fn(), classes_for_query: [] }),
}));
jest.mock('~/stores/buckets', () => ({
  useBucketsStore: () => ({
    ensureLoaded: jest.fn().mockResolvedValue(undefined),
    hosts: ['a', 'b'],
    buckets: [{ id: 'aw-watcher-afk_a' }, { id: 'aw-watcher-afk_b' }],
    bucketsWindow: (h: string) => ['aw-watcher-window_' + h],
    bucketsAFK: (h: string) => ['aw-watcher-afk_' + h],
  }),
}));
const query = jest.fn(async (periods: string[], _q: string[], opts: { name: string }) => {
  if (opts.name === 'annualWindowQuery')
    return periods.map(() => ({
      cat_events: [{ data: { $category: ['Work', 'Editor'] }, duration: 80 }],
      app_events: [
        { data: { app: 'Code' }, duration: 50 },
        { data: { app: 'Code.exe' }, duration: 30 },
      ],
    }));
  return periods.map((p, i) => ({ duration: i === 0 ? 80 : 0 }));
});
beforeEach(() => {
  localStorage.clear();
  query.mockClear();
  (getClient as jest.Mock).mockReturnValue({ query });
  (useSettingsStore as unknown as jest.Mock).mockReturnValue({
    startOfDay: '04:30',
    ensureLoaded: jest.fn().mockResolvedValue(undefined),
  });
});
test('lite cache never replaces a full year, local offset and sub-hour boundaries are honored', async () => {
  const lite = await getYearReportLite(2020);
  expect(lite.lite).toBe(true);
  expect(lite.apps[0]).toEqual(['VS Code', 960]);
  const full = await getYearReport(2020);
  expect(full.lite).toBeUndefined();
  expect(full.hourly.some(v => v > 0)).toBe(true);
  expect(computeStats(full).activeDays).toBe(1);
  const hourly = query.mock.calls.filter(c => c[2].name === 'annualHourlyQuery').flatMap(c => c[0]);
  const daily = query.mock.calls[0][0];
  expect(daily.length).toBe(366);
  expect(daily[0].split('/')[0]).toEqual(moment('2020-01-01T04:30').toISOString());
  expect(hourly[0].split('/')[0]).toEqual(daily[0].split('/')[0]);
  expect(hourly[hourly.length - 1].split('/')[1]).toEqual(moment('2021-01-01T04:30').toISOString());
  expect(full.monthlyCategories).toHaveLength(12);
  query.mockClear();
  expect((await getYearReportLite(2020)).lite).toBeUndefined();
  expect(query).not.toHaveBeenCalled();
});
test('same-period query clips windows and daily totals and never caches a partial prior year', async () => {
  const cutoff = moment('2020-03-12T19:00');
  const part = await getYearReportLite(2020, false, cutoff);
  expect(part.complete).toBe(false);
  expect(Object.keys(part.byDate)).toHaveLength(72);
  for (const name of ['annualWindowQuery', 'annualDailyQuery']) {
    const periods = query.mock.calls.filter(c => c[2].name === name).flatMap(c => c[0]);
    expect(periods[periods.length - 1].split('/')[1]).toEqual(cutoff.toISOString());
  }
  expect(localStorage.getItem('aw-annual-report')).toBeNull();
});
test('a short review queries only the requested period and preserves the annual cache', async () => {
  const { current, previous } = shortPeriods(
    'week',
    '',
    '04:30',
    'Monday',
    moment('2027-01-01T10:00')
  );
  const full = await getShortReport('week', current);
  const prior = await getShortReport('week', previous, true);
  expect(Object.keys(full.byDate)).toHaveLength(7);
  expect(prior.lite).toBe(true);
  expect(full.year).toBe(2026);
  expect(full.apps).toEqual([['VS Code', 80]]);
  expect(
    query.mock.calls.filter(c => c[2].name === 'annualDailyQuery').map(c => c[0].length)
  ).toEqual([7, 7]);
  expect(query.mock.calls.filter(c => c[2].name === 'annualHourlyQuery')).toHaveLength(1);
  expect(localStorage.getItem('aw-annual-report')).toBeNull();
});
