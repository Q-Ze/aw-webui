import moment, { Moment } from 'moment';

export interface ReportPeriod {
  year: number;
  start: Moment;
  end: Moment;
  complete: boolean;
  startOfDay: string;
}

// Work with local wall-clock dates. An ActivityWatch day can have 23 or 25 hours.
export function reportPeriod(year: number, startOfDay: string, until = moment()): ReportPeriod {
  const start = moment(`${year}-01-01 ${startOfDay}`, 'YYYY-MM-DD HH:mm');
  if (!start.isValid()) throw new Error('无法解析每日开始时间');
  const limit = start.clone().add(1, 'year');
  return {
    year,
    start,
    startOfDay,
    complete: until.isSameOrAfter(limit),
    end: moment.max(start, moment.min(limit, until)).clone(),
  };
}

export function reportDays(period: ReportPeriod) {
  const days: { key: string; start: Moment; end: Moment }[] = [];
  const midnight = period.start.clone().startOf('day');
  for (let i = 0; i < 366; i++) {
    const start = period.start.clone().add(i, 'days');
    if (!start.isBefore(period.end)) break;
    const end = moment.min(period.start.clone().add(i + 1, 'days'), period.end);
    days.push({ key: midnight.clone().add(i, 'days').format('YYYY-MM-DD'), start, end });
  }
  return days;
}

export function interval(start: Moment, end: Moment) {
  return `${start.toISOString()}/${end.toISOString()}`;
}

export function normalizeApp(name: string): string {
  switch (name.toLowerCase()) {
    case 'code':
    case 'code.exe':
    case 'visual studio code':
    case 'vs code':
      return 'VS Code';
    case 'msedge.exe':
    case 'microsoft edge':
      return 'Microsoft Edge';
    case 'wechat':
    case 'wechat.exe':
      return '微信';
    case 'powerpnt.exe':
    case 'microsoft powerpoint':
      return 'PowerPoint';
    case 'z code':
    case 'zcode':
      return 'ZCode';
    default:
      return name;
  }
}

export function rankApps(apps: [string, number][]): [string, number][] {
  const merged = new Map<string, number>();
  for (const [raw, sec] of apps) {
    const name = normalizeApp(raw);
    if (sec > 0) merged.set(name, (merged.get(name) || 0) + sec);
  }
  return [...merged].sort((a, b) => b[1] - a[1]);
}
