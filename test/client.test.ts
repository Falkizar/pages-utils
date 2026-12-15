/**
 * Tests for the browser-runtime admin upgrade helper.
 *
 * Vitest runs in Node, so we mock global `fetch` and `document` rather
 * than spin up jsdom. The helper is tiny — fetch + parse + class toggle.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { upgradeAdminFromMe, refreshRelativeTimes } from '../src/client';

// Minimal stand-ins. Each test resets them via beforeEach.
type ClassListStub = {
  add: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  contains: ReturnType<typeof vi.fn>;
};

let classListStub: ClassListStub;

beforeEach(() => {
  classListStub = {
    add: vi.fn(),
    remove: vi.fn(),
    contains: vi.fn().mockReturnValue(false),
  };
  (globalThis as any).document = { body: { classList: classListStub } };
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as any).document;
});

function mockFetch(body: unknown, ok = true): void {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok,
    json: async () => body,
  } as unknown as Response);
}

describe('upgradeAdminFromMe', () => {
  it('adds is-admin to body when /api/me responds {admin: true}', async () => {
    mockFetch({ admin: true });
    const result = await upgradeAdminFromMe();
    expect(result).toBe(true);
    expect(classListStub.add).toHaveBeenCalledWith('is-admin');
  });

  it('does not add the class when /api/me responds {admin: false}', async () => {
    mockFetch({ admin: false });
    const result = await upgradeAdminFromMe();
    expect(result).toBe(false);
    expect(classListStub.add).not.toHaveBeenCalled();
  });

  it('does not add the class when /api/me returns non-2xx', async () => {
    mockFetch({}, false);
    const result = await upgradeAdminFromMe();
    expect(result).toBe(false);
    expect(classListStub.add).not.toHaveBeenCalled();
  });

  it('swallows fetch errors and returns false (progressive enhancement)', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
    const result = await upgradeAdminFromMe();
    expect(result).toBe(false);
    expect(classListStub.add).not.toHaveBeenCalled();
  });

  it('uses a custom endpoint when provided', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true, json: async () => ({ admin: true }),
    } as unknown as Response);
    await upgradeAdminFromMe({ endpoint: '/api/whoami' });
    expect(spy).toHaveBeenCalledWith('/api/whoami', expect.objectContaining({
      credentials: 'same-origin',
    }));
  });

  it('uses a custom class name when provided', async () => {
    mockFetch({ admin: true });
    await upgradeAdminFromMe({ className: 'has-admin-view' });
    expect(classListStub.add).toHaveBeenCalledWith('has-admin-view');
  });

  it('uses a custom predicate when provided', async () => {
    mockFetch({ role: 'owner' });
    const result = await upgradeAdminFromMe({
      isAdmin: (j: any) => j?.role === 'owner',
    });
    expect(result).toBe(true);
    expect(classListStub.add).toHaveBeenCalledWith('is-admin');
  });

  it('sends credentials: same-origin (required for Access cookie)', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true, json: async () => ({ admin: false }),
    } as unknown as Response);
    await upgradeAdminFromMe();
    expect(spy).toHaveBeenCalledWith('/api/me', expect.objectContaining({
      credentials: 'same-origin',
    }));
  });

  it('passes the AbortSignal through to fetch', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true, json: async () => ({ admin: false }),
    } as unknown as Response);
    const controller = new AbortController();
    await upgradeAdminFromMe({ signal: controller.signal });
    expect(spy).toHaveBeenCalledWith(
      '/api/me',
      expect.objectContaining({ signal: controller.signal }),
    );
  });
});

describe('refreshRelativeTimes', () => {
  type FakeTime = { getAttribute: (n: string) => string | null; textContent: string };
  function mkRoot(times: FakeTime[]) {
    return {
      querySelectorAll: vi.fn((sel: string) => {
        expect(sel).toBe('time.version__rel[datetime]');
        return times;
      }),
    } as unknown as ParentNode;
  }
  const mkTime = (iso: string | null, text = 'just now'): FakeTime => ({
    getAttribute: () => iso,
    textContent: text,
  });

  it('recomputes frozen build-time labels against the current time', () => {
    const commit = mkTime('2026-06-01T12:00:00Z', '1m ago');
    const build = mkTime('2026-06-01T12:01:00Z', 'just now');
    const now = new Date('2026-06-01T15:01:00Z');
    expect(refreshRelativeTimes(mkRoot([commit, build]), now)).toBe(2);
    expect(commit.textContent).toBe('3h ago');
    expect(build.textContent).toBe('3h ago');
  });

  it('keeps the server-rendered text when the datetime is unparseable', () => {
    const bad = mkTime('not-a-date', '5m ago');
    expect(refreshRelativeTimes(mkRoot([bad]), new Date())).toBe(0);
    expect(bad.textContent).toBe('5m ago');
  });

  it('is a no-op without a usable root (SSR / Worker context)', () => {
    expect(refreshRelativeTimes(undefined)).toBe(0);
    expect(refreshRelativeTimes({} as ParentNode)).toBe(0);
  });

  it('never throws if the DOM query does', () => {
    const root = { querySelectorAll: () => { throw new Error('boom'); } } as unknown as ParentNode;
    expect(refreshRelativeTimes(root)).toBe(0);
  });

  it('upgradeAdminFromMe refreshes the footer times too (no app changes needed)', async () => {
    const t = mkTime(new Date(Date.now() - 2 * 3600_000).toISOString(), 'just now');
    (globalThis as any).document.querySelectorAll = () => [t];
    (globalThis as any).fetch = vi.fn().mockResolvedValue({ ok: false });
    await upgradeAdminFromMe();
    expect(t.textContent).toBe('2h ago');
  });
});
