import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TemperStore } from '../src/main/temper-store.js';
import type { TemperSave } from '../src/shared/types.js';

const save: TemperSave = {
  version: 1, savedAt: 100, grudge: 20,
  mood: { energy: 30, boredom: 45, affection: 67, curiosity: 20 },
  woken: { date: '2026-12-29', count: 1 }, lastWokeAt: 50,
};

describe('TemperStore', () => {
  let dir: string;
  let file: string;
  let store: TemperStore;

  beforeEach(() => {
    vi.useFakeTimers();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mascot-temper-'));
    file = path.join(dir, 'temper.json');
    store = new TemperStore(dir);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('returns null for missing or truncated files', () => {
    expect(store.load()).toBeNull();
    fs.writeFileSync(file, '{"version":1,');
    expect(store.load()).toBeNull();
  });

  it.each(['{"bad":','{"version":2}'])('backs up invalid data before any replacement: %s',raw=>{
    fs.writeFileSync(file,raw);
    expect(store.load()).toBeNull();
    store.save(save);
    store.flush();
    const copy=fs.readdirSync(dir).find(f=>f.startsWith('temper.json.corrupt-'));
    expect(fs.readFileSync(path.join(dir,copy!),'utf8')).toBe(raw);
    expect(store.load()).toEqual(save);
  });

  it('creates the data directory and reads back the saved value', () => {
    const nested = path.join(dir, 'new');
    const first = new TemperStore(nested);
    first.save(save);
    vi.advanceTimersByTime(2_000);
    expect(new TemperStore(nested).load()).toEqual(save);
    expect(fs.readdirSync(nested)).toEqual(['temper.json']);
  });

  it('commits only the latest of ten saves within two seconds of the first', () => {
    const write = vi.spyOn(fs, 'writeFileSync');
    const rename = vi.spyOn(fs, 'renameSync');
    for (let i = 0; i < 10; i++) {
      store.save({ ...save, grudge: i });
      vi.advanceTimersByTime(150);
    }
    vi.advanceTimersByTime(499);
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(rename).toHaveBeenCalledTimes(1);
    const temp = write.mock.calls[0][0];
    expect(temp).not.toBe(file);
    expect(rename).toHaveBeenCalledWith(temp, file);
    expect(store.load()).toEqual({ ...save, grudge: 9 });
  });

  it('flushes immediately without a duplicate timer write', () => {
    const rename = vi.spyOn(fs, 'renameSync');
    store.save(save);
    store.flush();
    expect(store.load()).toEqual(save);
    store.flush();
    vi.advanceTimersByTime(3_000);
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it('only logs when the directory cannot be written', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fs.writeFileSync(file, 'not a directory');
    const blocked = new TemperStore(file);
    blocked.save(save);
    expect(() => blocked.flush()).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('keeps the previous file intact if replacement fails', () => {
    store.save(save);
    store.flush();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('busy'); });
    store.save({ ...save, grudge: 99 });
    store.flush();
    expect(store.load()).toEqual(save);
  });
});
