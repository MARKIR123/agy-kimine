import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ForegroundProbeProcess } from '../src/main/foreground-probe-process.js';

const foreground = {
  app: 'notepad',
  title: '记事本',
  fullscreen: false,
  cx: 120,
  cy: 240,
  hasCenter: true,
};

class FakeChild extends EventEmitter {
  readonly commands: string[] = [];
  readonly stdout = new PassThrough();
  readonly stdin = new Writable({
    write: (chunk, _encoding, done) => {
      this.commands.push(chunk.toString());
      done();
    },
  });
  readonly kill = vi.fn(() => true);

  reply(result: typeof foreground | null = foreground): void {
    this.stdout.write(JSON.stringify(result) + '\n');
  }
}

describe('ForegroundProbeProcess', () => {
  let children: FakeChild[];
  let probeProcess: ForegroundProbeProcess;

  beforeEach(() => {
    vi.useFakeTimers();
    children = [];
    probeProcess = new ForegroundProbeProcess(() => {
      const child = new FakeChild();
      children.push(child);
      return child;
    });
  });

  afterEach(() => {
    probeProcess.dispose();
    vi.useRealTimers();
  });

  it('reads a UTF-8 JSON line per query and reuses the child', async () => {
    const result = probeProcess.probe();
    const [child] = children;
    expect(child.commands).toEqual(['q\n']);
    const reply = Buffer.from(JSON.stringify(foreground) + '\r\n', 'utf8');
    const split = reply.indexOf(Buffer.from('记')) + 1;
    child.stdout.write(reply.subarray(0, split));
    child.stdout.write(reply.subarray(split));
    await expect(result).resolves.toEqual(foreground);

    const noForeground = probeProcess.probe();
    child.reply(null);
    await expect(noForeground).resolves.toBeNull();
    expect(children).toHaveLength(1);
    expect(child.commands).toEqual(['q\n', 'q\n']);
  });

  it('returns null after 800 ms and keeps the child running', async () => {
    const settled = vi.fn();
    const result = probeProcess.probe().then(settled);
    await vi.advanceTimersByTimeAsync(799);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(settled).toHaveBeenCalledWith(null);
    expect(children[0].kill).not.toHaveBeenCalled();
    expect(children).toHaveLength(1);
  });

  it('discards a late reply before sending the next query', async () => {
    const expired = probeProcess.probe();
    const current = probeProcess.probe();
    const [child] = children;
    await vi.advanceTimersByTimeAsync(800);
    await expect(expired).resolves.toBeNull();
    expect(child.commands).toEqual(['q\n']);

    child.reply({ ...foreground, title: '过时的窗口' });
    expect(child.commands).toEqual(['q\n', 'q\n']);
    child.reply();
    await expect(current).resolves.toEqual(foreground);
  });

  it('restarts after three consecutive timeouts', async () => {
    for (let i = 0; i < 3; i += 1) {
      const result = probeProcess.probe();
      await vi.advanceTimersByTimeAsync(800);
      await expect(result).resolves.toBeNull();
    }
    expect(children[0].kill).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(children).toHaveLength(1);
    await expect(probeProcess.probe()).resolves.toBeNull();
    await vi.advanceTimersByTimeAsync(1);

    expect(children).toHaveLength(2);
    const result = probeProcess.probe();
    children[1].reply();
    await expect(result).resolves.toEqual(foreground);
  });

  it('restarts after an unexpected child exit', async () => {
    const result = probeProcess.probe();
    children[0].emit('exit', 1);
    await expect(result).resolves.toBeNull();
    expect(children[0].kill).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(children).toHaveLength(2);
    const recovered = probeProcess.probe();
    children[1].reply();
    await expect(recovered).resolves.toEqual(foreground);
  });

  it('backs off exponentially up to 30 seconds and resets after a reply', async () => {
    const active = probeProcess.probe();
    let childCount = 1;
    for (const delay of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
      children[childCount - 1].emit('exit', 1);
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(children).toHaveLength(childCount);
      await vi.advanceTimersByTimeAsync(1);
      expect(children).toHaveLength(++childCount);
    }
    await expect(active).resolves.toBeNull();

    const recovered = probeProcess.probe();
    children[childCount - 1].reply();
    await expect(recovered).resolves.toEqual(foreground);
    children[childCount - 1].emit('exit', 1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(children).toHaveLength(childCount + 1);
  });

  it('serializes concurrent requests', async () => {
    const first = probeProcess.probe();
    const second = probeProcess.probe();
    const [child] = children;
    expect(child.commands).toEqual(['q\n']);

    child.reply();
    await expect(first).resolves.toEqual(foreground);
    expect(child.commands).toEqual(['q\n', 'q\n']);
    const next = { ...foreground, title: '另一个窗口' };
    child.reply(next);
    await expect(second).resolves.toEqual(next);
  });

  it('ends active and queued requests and never restarts after disposal', async () => {
    const active = probeProcess.probe();
    const queued = probeProcess.probe();
    probeProcess.dispose();
    expect(children[0].kill).toHaveBeenCalledTimes(1);
    children[0].emit('exit', 1);
    await expect(Promise.all([active, queued])).resolves.toEqual([null, null]);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(probeProcess.probe()).resolves.toBeNull();
    expect(children).toHaveLength(1);
  });

  it('cancels a scheduled restart on disposal', async () => {
    const active = probeProcess.probe();
    children[0].emit('exit', 1);
    probeProcess.dispose();
    await expect(active).resolves.toBeNull();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(children).toHaveLength(1);
  });
});
