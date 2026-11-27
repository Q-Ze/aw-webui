import { getClient } from './awclient';
import { ScheduleRecord, scheduleRecordUid } from './scheduleProtocol';

export interface ScheduleSnapshot {
  path: string;
  mtime: number;
  records: ScheduleRecord[];
}

export interface ScheduleSubscriptionStatus {
  ready: boolean;
  subscriptionUrl: string;
}

/** Resolve the helper on the AW host, including when the page is served over LAN. */
export function scheduleServiceUrl(): string {
  const pageOrigin =
    typeof window === 'undefined' ? 'http://127.0.0.1:5600' : window.location.origin;
  let awOrigin = pageOrigin;
  try {
    awOrigin = getClient().baseURL || pageOrigin;
  } catch {
    // The subscription dialog can be opened before the AW client is ready.
  }
  let configured: string | null = null;
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function')
      configured = localStorage.getItem('aw-schedule-service-url');
  } catch {
    // Browsers can deny storage access; the default helper address still works.
  }
  const url = new URL(configured || awOrigin, pageOrigin);
  if (!['http:', 'https:'].includes(url.protocol))
    throw new Error('日程服务地址必须使用 HTTP 或 HTTPS');
  if (!configured) url.port = '5601';
  if (!configured && ['localhost', '[::1]'].includes(url.hostname)) url.hostname = '127.0.0.1';
  url.pathname = '';
  url.search = '';
  url.hash = '';
  url.username = '';
  url.password = '';
  return url.origin;
}

async function serviceRequest(path: string, method = 'GET', timeoutMs = 3000): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(scheduleServiceUrl() + path, {
      method,
      signal: controller.signal,
      credentials: 'omit',
    });
    if (!response.ok) throw new Error(`日程服务请求失败 (${response.status})`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

/** Reject the whole file if it could contain an invalid/missing deletion marker. */
export function parseScheduleSnapshot(value: unknown): ScheduleSnapshot {
  const file = value as ScheduleSnapshot;
  if (
    !file ||
    typeof file.path !== 'string' ||
    !file.path ||
    !Number.isFinite(file.mtime) ||
    !Array.isArray(file.records)
  )
    throw new Error('日程快照格式无效');
  const records = file.records.map(record => {
    if (
      !record ||
      typeof record.timestamp !== 'string' ||
      !Number.isFinite(Date.parse(record.timestamp)) ||
      !Number.isFinite(record.duration) ||
      record.duration < 0 ||
      !record.data ||
      typeof record.data !== 'object' ||
      (record.data.deleted === true
        ? !scheduleRecordUid(record)
        : typeof record.data.title !== 'string' || !record.data.title)
    )
      throw new Error(`日程快照记录无效：${file.path}`);
    return { ...record, _bucket_id: file.path, _snapshot_path: file.path };
  });
  return { path: file.path, mtime: file.mtime, records };
}

/** An unavailable helper or one broken file must not break the AW calendar. */
export async function loadScheduleSnapshots(): Promise<ScheduleSnapshot[]> {
  try {
    const response = (await serviceRequest('/api/snapshots')) as {
      snapshots?: unknown[];
      warnings?: unknown[];
    };
    if (!Array.isArray(response?.snapshots)) throw new Error('日程快照响应格式无效');
    response.warnings?.forEach(warning => console.warn('日程快照读取失败：', warning));
    const files: ScheduleSnapshot[] = [];
    for (const value of response.snapshots) {
      try {
        files.push(parseScheduleSnapshot(value));
      } catch (error) {
        console.warn('跳过损坏的日程快照：', error);
      }
    }
    return files.sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path));
  } catch (error) {
    console.warn('日程快照服务暂不可用：', error);
    return [];
  }
}

/** Absorb repeated legacy storage identities in snapshots without comparing editable content. */
export function mergeScheduleSources(
  local: ScheduleRecord[],
  snapshots: ScheduleSnapshot[],
  synced: ScheduleRecord[]
): ScheduleRecord[] {
  const seenLegacy = new Set(
    local
      .filter(record => !scheduleRecordUid(record) && record.id !== undefined)
      .map(record => `${record._bucket_id}|${record.id}`)
  );
  const snapshotRecords = snapshots
    .flatMap(file => file.records)
    .filter(record => {
      if (scheduleRecordUid(record) || !record._origin_bucket_id || record.id === undefined)
        return true;
      const identity = `${record._origin_bucket_id}|${record.id}`;
      if (seenLegacy.has(identity)) return false;
      seenLegacy.add(identity);
      return true;
    });
  return [...local, ...snapshotRecords, ...synced];
}

// Read the live AW state in the helper, rather than posting a potentially stale tab snapshot.
const refreshJobs = new Map<string, { again: boolean; promise: Promise<void> }>();
export function refreshScheduleSnapshot(): Promise<void> {
  let key: string;
  try {
    key = scheduleServiceUrl();
  } catch (error) {
    console.warn('日程快照写入失败：', error);
    return Promise.resolve();
  }
  const running = refreshJobs.get(key);
  if (running) {
    running.again = true;
    return running.promise;
  }
  const job = { again: false, promise: Promise.resolve() };
  job.promise = (async () => {
    do {
      job.again = false;
      try {
        await serviceRequest('/api/refresh', 'POST', 10000);
      } catch (error) {
        console.warn('日程快照写入失败：', error);
      }
    } while (job.again);
  })().finally(() => refreshJobs.delete(key));
  refreshJobs.set(key, job);
  return job.promise;
}

export async function scheduleSubscriptionStatus(): Promise<ScheduleSubscriptionStatus> {
  const subscriptionState = (await serviceRequest('/api/status')) as ScheduleSubscriptionStatus;
  if (!subscriptionState || typeof subscriptionState.ready !== 'boolean')
    throw new Error('日历订阅状态无效');
  // Keep the link on the helper host the browser actually contacted.
  return {
    ready: subscriptionState.ready,
    subscriptionUrl: scheduleServiceUrl() + '/schedule.ics',
  };
}
