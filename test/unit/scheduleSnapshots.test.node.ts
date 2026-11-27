import {
  loadScheduleSnapshots,
  parseScheduleSnapshot,
  mergeScheduleSources,
  refreshScheduleSnapshot,
  scheduleServiceUrl,
} from '~/util/scheduleSnapshots';
import { dedupeScheduleEntries, ScheduleEntry } from '~/util/schedule';

const mockClient = { baseURL: 'http://127.0.0.1:5600' };
jest.mock('~/util/awclient', () => ({ getClient: () => mockClient }));
const originalFetch = global.fetch;
const mockFetch = jest.fn();
const event = {
  id: 7,
  timestamp: '2026-11-18T09:00:00+08:00',
  duration: 3600,
  data: { title: '讨论', uid: 'entry-uid' },
};
const snapshot = (path: string, mtime: number, records: unknown[] = [event]) => ({
  path,
  mtime,
  records,
});
const jsonResponse = (value: unknown) => ({ ok: true, json: async () => value });
let warn: jest.SpyInstance;
beforeEach(() => {
  global.fetch = mockFetch;
  mockFetch.mockReset();
  mockClient.baseURL = 'http://127.0.0.1:5600';
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  global.fetch = originalFetch;
  warn.mockRestore();
});

it('preserves tombstones and makes snapshot provenance remote', () => {
  const marker = { ...event, data: { uid: 'entry-uid', deleted: true } };
  const file = parseScheduleSnapshot(snapshot('/sync/peer.json', 2, [event, marker]));
  expect(file.records[0]).toMatchObject({
    _bucket_id: '/sync/peer.json',
    _snapshot_path: '/sync/peer.json',
    data: event.data,
  });
  expect(file.records[1].data.deleted).toBe(true);
  expect(event).not.toHaveProperty('_snapshot_path');
});

it('skips one damaged file while reading the other files newest first', async () => {
  mockFetch.mockResolvedValue(
    jsonResponse({
      snapshots: [
        snapshot('/sync/old.json', 1),
        snapshot('/sync/broken.json', 9, [{ ...event, timestamp: 'broken' }]),
        snapshot('/sync/new.json', 3),
      ],
      warnings: ['half-written.json could not be parsed'],
    })
  );
  const files = await loadScheduleSnapshots();
  expect(files.map(file => file.path)).toEqual(['/sync/new.json', '/sync/old.json']);
  expect(warn).toHaveBeenCalledTimes(2);
});

it('keeps the page usable with an empty directory or unavailable service', async () => {
  mockFetch.mockResolvedValueOnce(jsonResponse({ snapshots: [] }));
  await expect(loadScheduleSnapshots()).resolves.toEqual([]);
  mockFetch.mockRejectedValueOnce(new Error('offline'));
  await expect(loadScheduleSnapshots()).resolves.toEqual([]);
  expect(warn).toHaveBeenCalled();
});

it('merges Seafile conflict copies by uid and applies an out-of-range deletion', async () => {
  const other = { ...event, data: { title: '保留', uid: 'other' } };
  mockFetch.mockResolvedValue(
    jsonResponse({
      snapshots: [
        snapshot('/sync/peer-conflict.json', 3, [event, other]),
        snapshot('/sync/peer.json', 1, [event]),
        snapshot('/sync/delete.json', 4, [
          {
            timestamp: '2026-12-01T00:00:00Z',
            duration: 0,
            data: { uid: 'entry-uid', deleted: true },
          },
        ]),
      ],
    })
  );
  const records = mergeScheduleSources([], await loadScheduleSnapshots(), [event]);
  expect(dedupeScheduleEntries(records as ScheduleEntry[]).map(entry => entry.data.uid)).toEqual([
    'other',
  ]);
});

it('retains local authority while absorbing an exact legacy local snapshot copy', () => {
  const local = { ...event, _bucket_id: 'aw-webui-schedule_self' };
  const legacy = { ...local, id: 8, data: { title: '旧日程' } };
  const file = parseScheduleSnapshot(
    snapshot('/sync/self.json', 2, [
      { ...local, data: { title: '旧版本', uid: 'entry-uid' } },
      { ...legacy, _origin_bucket_id: legacy._bucket_id },
      { ...legacy, id: 9, _origin_bucket_id: legacy._bucket_id },
    ])
  );
  const records = mergeScheduleSources([local, legacy], [file], []);
  const entries = dedupeScheduleEntries(records as ScheduleEntry[]);
  expect(entries.map(entry => entry.data.title)).toEqual(['讨论', '旧日程', '旧日程']);
});

it('re-reads after a save arrives during an in-flight refresh', async () => {
  let finish: (value: unknown) => void;
  mockFetch.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  mockFetch.mockResolvedValue(jsonResponse({}));
  const first = refreshScheduleSnapshot();
  const second = refreshScheduleSnapshot();
  expect(second).toBe(first);
  finish(jsonResponse({}));
  await first;
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect(mockFetch.mock.calls[1][1].method).toBe('POST');
});

it('absorbs legacy conflict copies by original bucket and id while retaining distinct entries', () => {
  const legacy = {
    ...event,
    data: { title: '新版旧日程' },
    _origin_bucket_id: 'aw-webui-schedule_peer',
  };
  const newest = parseScheduleSnapshot(snapshot('/sync/peer-conflict.json', 3, [legacy]));
  const old = parseScheduleSnapshot(
    snapshot('/sync/peer.json', 1, [
      { ...legacy, data: { title: '旧版本' } },
      { ...legacy, id: 8 },
      { ...legacy, _origin_bucket_id: 'aw-webui-schedule_other' },
    ])
  );
  const entries = dedupeScheduleEntries(
    mergeScheduleSources([], [newest, old], []) as ScheduleEntry[]
  );
  expect(entries).toHaveLength(3);
  expect(entries[0].data.title).toBe('新版旧日程');
});

it('does not reject a successful AW save when snapshot refresh fails', async () => {
  mockFetch.mockRejectedValue(new Error('disk full'));
  await expect(refreshScheduleSnapshot()).resolves.toBeUndefined();
  expect(warn).toHaveBeenCalled();
});

it('addresses the AW server host rather than an unrelated local machine', () => {
  mockClient.baseURL = 'http://air.local:5600';
  expect(scheduleServiceUrl()).toBe('http://air.local:5601');
});

it.each(['localhost', '[::1]'])('uses the IPv4 loopback helper for an AW page on %s', hostname => {
  mockClient.baseURL = `http://${hostname}:5600`;
  expect(scheduleServiceUrl()).toBe('http://127.0.0.1:5601');
});
