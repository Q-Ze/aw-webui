import Vue from 'vue';
import { mount } from '@vue/test-utils';
import PeriodicReport from '~/views/PeriodicReport.vue';
import { getShortReport } from '~/util/annualReport';

jest.mock('~/stores/settings', () => ({
  useSettingsStore: () => ({
    startOfDay: '04:00',
    startOfWeek: 'Monday',
    ensureLoaded: () => Promise.resolve(),
  }),
}));
jest.mock('~/util/annualReport', () => ({
  getShortReport: jest.fn(),
  computeStats: (report: { byDate: Record<string, number> }) => {
    const dates = Object.keys(report.byDate);
    const totalSec = Object.values(report.byDate).reduce((a, b) => a + b, 0);
    return {
      activeDays: dates.length,
      totalSec,
      avgHoursPerActiveDay: totalSec / 3600 / dates.length,
      busiestDay: { date: dates[0] },
    };
  },
}));

test('period view displays comparison, selectable day and report selector', async () => {
  const load = getShortReport as jest.Mock;
  load.mockImplementation(async (kind, range, lite) => ({
    kind,
    year: 2024,
    byDate: { [range.start.format('YYYY-MM-DD')]: lite ? 3600 : 7200 },
    complete: true,
    startOfDay: '04:00',
    apps: [['Browser', 3600]],
    hourly: Array(24).fill(60),
  }));
  const push = jest.fn().mockResolvedValue(undefined);
  const view = mount(PeriodicReport, {
    propsData: { kind: 'week', date: '2024-04-02' },
    mocks: { $route: { fullPath: '/reports/week/2024-04-02' }, $router: { push } },
    stubs: { 'router-link': true },
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  await Vue.nextTick();
  expect(load).toHaveBeenCalledTimes(2);
  expect(view.text()).toContain('打开插画周报');
  expect(view.text()).toContain('+100.0%');
  expect((view.find('input').element as HTMLInputElement).value).toBe('2024-04-01');
  expect(view.find('.chart button').attributes('aria-pressed')).toBe('true');
  await view.find('.controls button').trigger('click');
  expect(push).toHaveBeenCalledWith('/reports/week/2024-03-25');
  view.destroy();
});
