import { describe, expect, it } from 'vitest';
import { BusyError, LockClosedError, SessionLock } from './lock';

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('SessionLock', () => {
  it('grants the lock immediately when free and reports the holder', async () => {
    const lock = new SessionLock();
    expect(lock.holder).toBeUndefined();
    const lease = await lock.acquire({ owner: 'flash', kind: 'loader' });
    expect(lock.holder).toMatchObject({ owner: 'flash', kind: 'loader', preemptible: false });
    lease.release();
    expect(lock.holder).toBeUndefined();
  });

  it('queues requests in FIFO order', async () => {
    const lock = new SessionLock();
    const order: string[] = [];
    const first = await lock.acquire({ owner: 'a', kind: 'loader' });
    const p2 = lock.acquire({ owner: 'b', kind: 'raw' }).then((l) => { order.push('b'); return l; });
    const p3 = lock.acquire({ owner: 'c', kind: 'raw' }).then((l) => { order.push('c'); return l; });
    await tick();
    expect(order).toEqual([]);
    expect(lock.waiting).toBe(2);
    first.release();
    const second = await p2;
    expect(lock.holder?.owner).toBe('b');
    second.release();
    (await p3).release();
    expect(order).toEqual(['b', 'c']);
    expect(lock.holder).toBeUndefined();
  });

  it('throws BusyError (naming the holder) when wait is false', async () => {
    const lock = new SessionLock();
    const lease = await lock.acquire({ owner: 'monitor', kind: 'raw' });
    await expect(lock.acquire({ owner: 'flash', kind: 'loader', wait: false })).rejects.toMatchObject({ name: 'BusyError', holder: { owner: 'monitor' } });
    await expect(lock.acquire({ owner: 'flash', kind: 'loader', wait: false })).rejects.toBeInstanceOf(BusyError);
    lease.release();
  });

  it('preempts a preemptible holder by aborting its signal, then hands over', async () => {
    const lock = new SessionLock();
    const monitor = await lock.acquire({ owner: 'monitor', kind: 'raw', preemptible: true });
    expect(monitor.signal.aborted).toBe(false);
    const pending = lock.acquire({ owner: 'flash', kind: 'loader', preempt: true });
    expect(monitor.signal.aborted).toBe(true);
    monitor.release(); // the monitor reacts to the abort and lets go
    const flash = await pending;
    expect(lock.holder?.owner).toBe('flash');
    flash.release();
  });

  it('never preempts a holder that did not opt in', async () => {
    const lock = new SessionLock();
    const flash = await lock.acquire({ owner: 'flash', kind: 'loader' });
    const pending = lock.acquire({ owner: 'monitor', kind: 'raw', preempt: true });
    await tick();
    expect(flash.signal.aborted).toBe(false);
    flash.release();
    (await pending).release();
  });

  it('removes a waiter whose signal aborts', async () => {
    const lock = new SessionLock();
    const first = await lock.acquire({ owner: 'a', kind: 'loader' });
    const ctl = new AbortController();
    const pending = lock.acquire({ owner: 'b', kind: 'raw', signal: ctl.signal });
    ctl.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(lock.waiting).toBe(0);
    first.release();
  });

  it('run() always releases, even when the task throws', async () => {
    const lock = new SessionLock();
    await expect(lock.run({ owner: 'x', kind: 'loader' }, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(lock.holder).toBeUndefined();
    expect(await lock.run({ owner: 'y', kind: 'raw' }, async (l) => l.owner)).toBe('y');
  });

  it('close() aborts the holder and rejects waiters and future requests', async () => {
    const lock = new SessionLock();
    const lease = await lock.acquire({ owner: 'a', kind: 'loader' });
    const waiter = lock.acquire({ owner: 'b', kind: 'raw' });
    lock.close();
    expect(lease.signal.aborted).toBe(true);
    await expect(waiter).rejects.toBeInstanceOf(LockClosedError);
    await expect(lock.acquire({ owner: 'c', kind: 'raw' })).rejects.toBeInstanceOf(LockClosedError);
  });

  it('notifies subscribers about holder changes', async () => {
    const lock = new SessionLock();
    const seen: (string | undefined)[] = [];
    lock.subscribe((b) => seen.push(b?.owner));
    const lease = await lock.acquire({ owner: 'a', kind: 'loader' });
    lease.release();
    expect(seen).toEqual(['a', undefined]);
  });

  it('release() is idempotent and cannot free someone else’s lock', async () => {
    const lock = new SessionLock();
    const a = await lock.acquire({ owner: 'a', kind: 'loader' });
    const pending = lock.acquire({ owner: 'b', kind: 'raw' });
    a.release();
    const b = await pending;
    a.release();
    expect(lock.holder?.owner).toBe('b');
    b.release();
  });
});
