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

export type ShortKind = 'week' | 'month';

// Anchor boundaries to the user's local clock. Period end is exclusive.
// For an unfinished period, compare only through the same local day and time.
export function shortPeriods(
  kind: ShortKind,
  date: string,
  startOfDay: string,
  startOfWeek: string,
  now = moment()
) {
  const [h, m] = startOfDay.split(':').map(Number);
  const at = (d: Moment) => d.clone().startOf('day').hour(h).minute(m);
  const logicalToday = now.clone().startOf('day');
  if (now.isBefore(at(now))) logicalToday.subtract(1, 'day');
  const firstDay = startOfWeek === 'Saturday' ? 6 : startOfWeek === 'Sunday' ? 0 : 1;
  const floor = (d: Moment) =>
    kind === 'month'
      ? d.clone().startOf('month')
      : d.clone().subtract((d.day() + 7 - firstDay) % 7, 'days');
  const present = floor(logicalToday);
  const picked = date ? moment(date, 'YYYY-MM-DD', true) : present.clone().subtract(1, kind);
  if (!picked.isValid() || picked.isAfter(logicalToday, 'day'))
    throw new Error('请选择有效的日期，不能晚于今天。');
  const anchor = floor(picked);
  const start = at(anchor),
    limit = at(anchor.clone().add(1, kind));
  const priorStart = at(anchor.clone().subtract(1, kind));
  const complete = !now.isBefore(limit);
  const end = complete ? limit : now.clone();
  const dayIndex = logicalToday.diff(anchor, 'days');
  const priorDay = priorStart.clone().startOf('day').add(dayIndex, 'days');
  // A 31st, for example, may not exist in the comparison month.
  const matched = complete || priorDay.isBefore(anchor, 'day');
  const priorEnd =
    complete || !matched
      ? start.clone()
      : priorDay
          .add(now.clone().startOf('day').diff(logicalToday, 'days'), 'days')
          .hour(now.hour())
          .minute(now.minute())
          .second(now.second())
          .millisecond(now.millisecond());
  const range = (from: Moment, to: Moment): ReportPeriod => ({
    start: from,
    end: to,
    year: from.year(),
    startOfDay,
    complete,
  });
  return {
    current: range(start, end),
    previous: matched ? range(priorStart, moment.min(priorEnd, start)) : null,
    today: logicalToday.format('YYYY-MM-DD'),
    here: anchor.format('YYYY-MM-DD'),
    back: priorStart.format('YYYY-MM-DD'),
    next: complete ? limit.format('YYYY-MM-DD') : '',
  };
}
