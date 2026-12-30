import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createGitRunner,
  isSensitive,
  MemoryStore,
  type GitRunner,
  type MemoryStoreFs,
} from '../src/main/memory-store.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-mascot-memory-'));
  tempDirs.push(dir);
  return dir;
}

function makeFakeGit(): { git: GitRunner; commits: string[] } {
  const commits: string[] = [];
  return {
    commits,
    git: {
      async commit(message: string) {
        commits.push(message);
      },
    },
  };
}

function makeInMemoryFs(): MemoryStoreFs {
  const files = new Map<string, string>();
  const norm = (p: string) => path.resolve(p);
  const enoent = (p: string) =>
    Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });

  return {
    mkdir: async () => undefined,
    readFile: async (file) => {
      const val = files.get(norm(file));
      if (val === undefined) throw enoent(file);
      return val;
    },
    writeFile: async (file, data) => {
      files.set(norm(file), data);
    },
    rename: async (a,b)=>{ files.set(norm(b),files.get(norm(a))!); files.delete(norm(a)); },
    readdir: async (dir) => {
      const targetDir = norm(dir);
      const names: string[] = [];
      for (const filePath of files.keys()) {
        if (path.dirname(filePath) === targetDir) {
          names.push(path.basename(filePath));
        }
      }
      if (names.length === 0) throw enoent(dir);
      // Reverse insertion order so MemoryStore's own date sorting is genuinely exercised.
      return names.reverse();
    },
    unlink: async (file) => {
      const key = norm(file);
      if (!files.delete(key)) throw enoent(file);
    },
  };
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe('MemoryStore', () => {
  it('remembers into the right file with id and date', async () => {
    const dir = await makeTempDir();
    const { git } = makeFakeGit();
    const store = new MemoryStore({
      dir,
      now: () => new Date(2026, 11, 4, 10, 30, 0),
      git,
    });

    expect(store.revision).toBe(0);

    const about = await store.remember('about_you', '  喜欢喝冰美式  ');
    const self = await store.remember('self', '喜欢窝在窗口角落');
    const diary = await store.remember('diary', '今天一起实现了长期记忆');

    expect('rejected' in about).toBe(false);
    expect('rejected' in self).toBe(false);
    expect('rejected' in diary).toBe(false);
    if ('rejected' in about || 'rejected' in self || 'rejected' in diary) return;

    expect(about).toMatchObject({
      kind: 'about_you',
      date: '2026-12-04',
      text: '喜欢喝冰美式',
    });
    expect(self).toMatchObject({
      kind: 'self',
      date: '2026-12-04',
      text: '喜欢窝在窗口角落',
    });
    expect(diary).toMatchObject({
      kind: 'diary',
      date: '2026-12-04',
      text: '今天一起实现了长期记忆',
    });

    for (const item of [about, self, diary]) {
      expect(item.id).toMatch(/^[0-9a-z]{8}$/);
    }
    expect(new Set([about.id, self.id, diary.id]).size).toBe(3);
    expect(store.revision).toBe(3);

    const aboutFile = await fs.readFile(path.join(dir, 'about-you.md'), 'utf8');
    expect(aboutFile).toContain('# 关于你');
    expect(aboutFile).toContain(`- 喜欢喝冰美式 〔记于 2026-12-04｜${about.id}〕`);

    const selfFile = await fs.readFile(path.join(dir, 'self.md'), 'utf8');
    expect(selfFile).toContain('# 她自己');
    expect(selfFile).toContain(`- 喜欢窝在窗口角落 〔记于 2026-12-04｜${self.id}〕`);

    const diaryFile = await fs.readFile(
      path.join(dir, 'diary', '2026-12-04.md'),
      'utf8',
    );
    expect(diaryFile).toContain('# 2026-12-04');
    expect(diaryFile).toContain(
      `- 今天一起实现了长期记忆 〔记于 2026-12-04｜${diary.id}〕`,
    );

    expect(await store.list('about_you')).toEqual([about]);
    expect(await store.list('self')).toEqual([self]);
    expect(await store.list('diary')).toEqual([diary]);
    expect(await store.list()).toHaveLength(3);
  });

  it('rejects empty and duplicate', async () => {
    const dir = await makeTempDir();
    const { git, commits } = makeFakeGit();
    const store = new MemoryStore({
      dir,
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      git,
    });

    expect(await store.remember('about_you', '')).toEqual({ rejected: 'empty' });
    expect(await store.remember('about_you', '   \n\t  ')).toEqual({
      rejected: 'empty',
    });
    expect(store.revision).toBe(0);
    expect(commits).toHaveLength(0);

    const first = await store.remember('about_you', '喜欢喝 拿铁。');
    expect('rejected' in first).toBe(false);
    expect(store.revision).toBe(1);

    // Same text ignoring whitespace and punctuation in same kind -> duplicate
    expect(await store.remember('about_you', '喜欢喝拿铁！')).toEqual({
      rejected: 'duplicate',
    });
    expect(await store.remember('about_you', '  喜欢喝，拿铁  ')).toEqual({
      rejected: 'duplicate',
    });
    expect(store.revision).toBe(1);
    expect(commits).toHaveLength(1);

    // Same text in a different kind is allowed
    const otherKind = await store.remember('self', '喜欢喝拿铁！');
    expect('rejected' in otherKind).toBe(false);
    expect(store.revision).toBe(2);
  });

  it('rejects sensitive text (card, id, key, password, private key)', async () => {
    const dir = await makeTempDir();
    const { git, commits } = makeFakeGit();
    const store = new MemoryStore({
      dir,
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      git,
    });

    const sensitiveSamples = [
      '我的银行卡号是 6222021234567890',
      '卡号 4111-2222-3333-4444',
      '身份证 11010119900307123X',
      '身份证 110101199003071234',
      'OpenAI key: sk-1234567890abcdefghij',
      'GitHub token ghp_1234567890abcdefghij',
      'AWS key AKIAIOSFODNN7EXAMPLE',
      '登录密码是 mySecret123',
      'wifi password is super-secret',
      'db pwd: hunter2',
      '-----BEGIN RSA PRIVATE KEY----- MIIEpA...',
      '-----BEGIN PRIVATE KEY-----',
    ];

    for (const sample of sensitiveSamples) {
      expect(isSensitive(sample), `expected sensitive: ${sample}`).toBe(true);
      expect(await store.remember('about_you', sample)).toEqual({
        rejected: 'sensitive',
      });
    }

    expect(store.revision).toBe(0);
    expect(commits).toHaveLength(0);
    expect(await store.list()).toEqual([]);

    // Benign text mentioning security concepts without secrets should pass
    expect(isSensitive('今天配置了 GitHub 仓库，聊到了密码管理工具')).toBe(false);
    const ok = await store.remember(
      'about_you',
      '今天配置了 GitHub 仓库，聊到了密码管理工具',
    );
    expect('rejected' in ok).toBe(false);
  });

  it('truncates over 300 chars', async () => {
    const dir = await makeTempDir();
    const { git } = makeFakeGit();
    const store = new MemoryStore({
      dir,
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      git,
    });

    const exact300 = '字'.repeat(300);
    const exactRes = await store.remember('about_you', exact300);
    expect('rejected' in exactRes).toBe(false);
    if ('rejected' in exactRes) return;
    expect(exactRes.text).toBe(exact300);
    expect(exactRes.text.length).toBe(300);

    const over300 = '啊'.repeat(350);
    const truncRes = await store.remember('diary', over300);
    expect('rejected' in truncRes).toBe(false);
    if ('rejected' in truncRes) return;
    expect(truncRes.text.length).toBe(300);
    expect(truncRes.text.endsWith('…')).toBe(true);
    expect(truncRes.text).toBe(`${'啊'.repeat(299)}…`);

    // Sensitive content past char 300 must still be rejected before truncation
    const hiddenSecret = `${'普通内容'.repeat(80)} sk-1234567890abcdefghij`;
    expect(await store.remember('diary', hiddenSecret)).toEqual({
      rejected: 'sensitive',
    });
  });

  it('parses hand-edited lines without ids', async () => {
    const dir = await makeTempDir();
    await fs.mkdir(path.join(dir, 'diary'), { recursive: true });
    await fs.writeFile(
      path.join(dir, 'about-you.md'),
      [
        '# 关于你',
        '',
        '- 用户手写的偏好',
        '- 带编号的记忆 〔记于 2026-12-01｜abcd1234〕',
        '* 星号列表项',
      ].join('\n') + '\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(dir, 'diary', '2026-12-02.md'),
      ['# 2026-12-02', '- 手写日记内容'].join('\n') + '\n',
      'utf8',
    );

    const { git } = makeFakeGit();
    const store = new MemoryStore({
      dir,
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      git,
    });

    const firstRead = await store.list('about_you');
    const secondRead = await store.list('about_you');
    expect(firstRead).toHaveLength(3);
    expect(firstRead.map((i) => i.text)).toEqual([
      '用户手写的偏好',
      '带编号的记忆',
      '星号列表项',
    ]);
    expect(firstRead[1].id).toBe('abcd1234');
    expect(firstRead[1].date).toBe('2026-12-01');
    expect(firstRead[0].id).toMatch(/^[0-9a-z]{8}$/);
    expect(firstRead[0].id).toBe(secondRead[0].id);
    expect(firstRead[2].id).toBe(secondRead[2].id);
    expect(firstRead[0].id).not.toBe(firstRead[2].id);

    const diaryItems = await store.list('diary');
    expect(diaryItems).toHaveLength(1);
    expect(diaryItems[0]).toMatchObject({
      kind: 'diary',
      date: '2026-12-02',
      text: '手写日记内容',
    });
    expect(diaryItems[0].id).toMatch(/^[0-9a-z]{8}$/);

    // Updating a hand-edited item by its stable id persists properly
    const updated = await store.update(firstRead[0].id, '更新后的手写偏好');
    expect('rejected' in updated).toBe(false);
    const afterUpdate = await store.list('about_you');
    expect(afterUpdate.map((i) => i.text)).toEqual([
      '更新后的手写偏好',
      '带编号的记忆',
      '星号列表项',
    ]);
  });

  it('update and forget rewrite the line', async () => {
    const dir = await makeTempDir();
    const { git } = makeFakeGit();
    const store = new MemoryStore({
      dir,
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      git,
    });

    const a = await store.remember('about_you', '旧称呼');
    const b = await store.remember('about_you', '保留条目');
    if ('rejected' in a || 'rejected' in b) throw new Error('unexpected reject');

    const updated = await store.update(a.id, '新称呼');
    expect('rejected' in updated).toBe(false);
    if ('rejected' in updated) return;
    expect(updated).toEqual({
      id: a.id,
      kind: 'about_you',
      date: '2026-12-04',
      text: '新称呼',
    });

    const rawAfterUpdate = await fs.readFile(
      path.join(dir, 'about-you.md'),
      'utf8',
    );
    expect(rawAfterUpdate).toContain(`- 新称呼 〔记于 2026-12-04｜${a.id}〕`);
    expect(rawAfterUpdate).not.toContain('旧称呼');
    expect(rawAfterUpdate).toContain(`- 保留条目 〔记于 2026-12-04｜${b.id}〕`);

    // Invalid updates are rejected
    expect(await store.update(a.id, '   ')).toEqual({ rejected: 'empty' });
    expect(await store.update(a.id, '密码是 123456')).toEqual({
      rejected: 'sensitive',
    });
    expect(await store.update('missing1', 'hello')).toEqual({
      rejected: 'not_found',
    });

    const revBeforeForget = store.revision;
    expect(await store.forget('missing1')).toBe(false);
    expect(store.revision).toBe(revBeforeForget);

    expect(await store.forget(a.id)).toBe(true);
    expect(store.revision).toBe(revBeforeForget + 1);

    const rawAfterForget = await fs.readFile(
      path.join(dir, 'about-you.md'),
      'utf8',
    );
    expect(rawAfterForget).not.toContain(a.id);
    expect(rawAfterForget).toContain(`- 保留条目 〔记于 2026-12-04｜${b.id}〕`);
    expect(await store.list('about_you')).toEqual([b]);
  });

  it('recall filters by query and date, newest first, max 20', async () => {
    const { git } = makeFakeGit();
    let currentDate = new Date(2026, 10, 1, 12, 0, 0);
    const store = new MemoryStore({
      dir: 'virtual-recall-memory',
      now: () => currentDate,
      fs: makeInMemoryFs(),
      git,
    });

    // Write 25 diary items across 25 consecutive days
    for (let i = 0; i < 25; i++) {
      currentDate = new Date(2026, 10, 1 + i, 12, 0, 0);
      const tag = i % 3 === 0 ? 'TypeScript' : '日常';
      await store.remember('diary', `第 ${i + 1} 天 ${tag} 笔记`);
    }

    // Default limit is 20, ordered newest first
    const all = await store.recall();
    expect(all).toHaveLength(20);
    expect(all[0].date).toBe('2026-11-25');
    expect(all[19].date).toBe('2026-11-06');
    for (let i = 1; i < all.length; i++) {
      expect(all[i - 1].date >= all[i].date).toBe(true);
    }

    // Case-insensitive substring query
    const tsMatches = await store.recall({ query: 'typescript' });
    expect(tsMatches.length).toBeGreaterThan(0);
    expect(tsMatches.every((m) => m.text.toLowerCase().includes('typescript'))).toBe(
      true,
    );
    expect(tsMatches[0].date).toBe('2026-11-25');

    // Date range filter (inclusive)
    const ranged = await store.recall({ from: '2026-11-10', to: '2026-11-12' });
    expect(ranged.map((m) => m.date)).toEqual([
      '2026-11-12',
      '2026-11-11',
      '2026-11-10',
    ]);

    // Explicit limit
    const top3 = await store.recall({ limit: 3 });
    expect(top3).toHaveLength(3);
    expect(top3.map((m) => m.date)).toEqual([
      '2026-11-25',
      '2026-11-24',
      '2026-11-23',
    ]);
  });

  it('summary puts about_you first and trims diary first when too long', async () => {
    const dir = await makeTempDir();
    const { git } = makeFakeGit();
    let currentDate = new Date(2026, 11, 1, 12, 0, 0);
    const store = new MemoryStore({
      dir,
      now: () => currentDate,
      git,
    });

    // Empty store returns empty summary
    expect(await store.summary()).toBe('');

    await store.remember('about_you', '关于你条目A');
    await store.remember('self', '她自己条目B');

    // Write 5 days of diary (Dec 1 .. Dec 5)
    for (let day = 1; day <= 5; day++) {
      currentDate = new Date(2026, 11, day, 12, 0, 0);
      await store.remember('diary', `日记第${day}天_${'内容'.repeat(25)}`);
    }

    const full = await store.summary(3000);
    expect(full.startsWith('【记忆】')).toBe(true);
    expect(full.indexOf('关于你条目A')).toBeGreaterThan(-1);
    expect(full.indexOf('她自己条目B')).toBeGreaterThan(
      full.indexOf('关于你条目A'),
    );
    expect(full.indexOf('日记第5天')).toBeGreaterThan(
      full.indexOf('她自己条目B'),
    );
    // Only the latest 3 diary days (Dec 3, 4, 5) are included
    expect(full).not.toContain('日记第1天');
    expect(full).not.toContain('日记第2天');
    expect(full).toContain('日记第3天');
    expect(full).toContain('日记第4天');
    expect(full).toContain('日记第5天');

    // Trim diary first when maxChars is tight, keeping newest diary
    const trimDiary = await store.summary(120);
    expect(trimDiary.length).toBeLessThanOrEqual(120);
    expect(trimDiary).toContain('关于你条目A');
    expect(trimDiary).toContain('她自己条目B');
    expect(trimDiary).toContain('日记第5天');
    expect(trimDiary).not.toContain('日记第3天');

    // Even tighter: drop all diary, keep about_you & self; then drop self before about_you
    const aboutOnlyBudget = '【记忆】\n关于你：\n- 关于你条目A'.length + 2;
    const trimSelf = await store.summary(aboutOnlyBudget);
    expect(trimSelf.length).toBeLessThanOrEqual(aboutOnlyBudget);
    expect(trimSelf).toContain('关于你条目A');
    expect(trimSelf).not.toContain('她自己条目B');
    expect(trimSelf).not.toContain('日记第5天');
  });

  it('writes are serialized', async () => {
    const files = new Map<string, string>();
    let activeWrites = 0;
    let maxConcurrentWrites = 0;
    const writeOrder: string[] = [];

    const enoent = (file: string) =>
      Object.assign(new Error(`ENOENT: ${file}`), { code: 'ENOENT' });

    const fakeFs: MemoryStoreFs = {
      mkdir: async () => undefined,
      readFile: async (file) => {
        const val = files.get(file);
        if (val === undefined) throw enoent(file);
        return val;
      },
      writeFile: async (file, data) => {
        activeWrites++;
        maxConcurrentWrites = Math.max(maxConcurrentWrites, activeWrites);
        const tag = data.includes('third')
          ? 'third'
          : data.includes('second')
            ? 'second'
            : 'first';
        const delayMs = tag === 'first' ? 30 : tag === 'second' ? 15 : 5;
        await new Promise((r) => setTimeout(r, delayMs));
        files.set(file, data);
        writeOrder.push(tag);
        activeWrites--;
      },
      rename: async (a,b)=>{ files.set(b,files.get(a)!); files.delete(a); },
      readdir: async () => [],
      unlink: async (file) => {
        files.delete(file);
      },
    };

    const { git } = makeFakeGit();
    const store = new MemoryStore({
      dir: 'virtual-memory',
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      fs: fakeFs,
      git,
    });

    await Promise.all([
      store.remember('about_you', 'first'),
      store.remember('about_you', 'second'),
      store.remember('about_you', 'third'),
    ]);

    expect(maxConcurrentWrites).toBe(1);
    expect(writeOrder).toEqual(['first', 'second', 'third']);
    const items = await store.list('about_you');
    expect(items.map((i) => i.text)).toEqual(['first', 'second', 'third']);
  });

  it('commits after each write and survives missing git', async () => {
    const dir = await makeTempDir();
    const { git, commits } = makeFakeGit();
    const store = new MemoryStore({
      dir,
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      git,
    });

    const item = await store.remember('about_you', '喜欢在深夜听爵士乐写代码');
    if ('rejected' in item) throw new Error('unexpected reject');
    await store.update(item.id, '喜欢在深夜听摇滚乐写代码');
    await store.forget(item.id);
    await store.clearAll();

    expect(commits).toHaveLength(4);
    expect(commits[0]).toBe('remember about_you: 喜欢在深夜听爵士乐写代码');
    expect(commits[1]).toContain('update');
    expect(commits[2]).toContain('forget');
    expect(commits[3]).toContain('clear');

    // Missing git binary should not throw and should only log via console.debug
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const missingGitDir = await makeTempDir();
    const missingGitStore = new MemoryStore({
      dir: missingGitDir,
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      git: createGitRunner(missingGitDir, {
        gitBin: 'nonexistent-git-binary-agy-mascot-test',
      }),
    });

    const res = await missingGitStore.remember('self', '没有 git 也能记住');
    expect('rejected' in res).toBe(false);
    expect(await missingGitStore.list('self')).toHaveLength(1);
    expect(debugSpy).toHaveBeenCalled();

    // Throwing custom GitRunner is also swallowed gracefully
    const failingStore = new MemoryStore({
      dir: await makeTempDir(),
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      git: {
        async commit() {
          throw new Error('git boom');
        },
      },
    });
    const res2 = await failingStore.remember('about_you', 'git 报错也不崩');
    expect('rejected' in res2).toBe(false);
    expect(await failingStore.list('about_you')).toHaveLength(1);
  });

  it('clearAll empties all files', async () => {
    const dir = await makeTempDir();
    const { git, commits } = makeFakeGit();
    let currentDate = new Date(2026, 11, 3, 12, 0, 0);
    const store = new MemoryStore({
      dir,
      now: () => currentDate,
      git,
    });

    await store.remember('about_you', '条目一');
    await store.remember('self', '条目二');
    await store.remember('diary', '昨天日记');
    currentDate = new Date(2026, 11, 4, 12, 0, 0);
    await store.remember('diary', '今天日记');

    expect(await store.list()).toHaveLength(4);
    const revBefore = store.revision;

    await store.clearAll();

    expect(await store.list()).toEqual([]);
    expect(await store.summary()).toBe('');
    expect(store.revision).toBe(revBefore + 1);
    expect(commits.at(-1)).toContain('clear');

    // Files on disk contain no memory items
    const aboutRaw = await fs.readFile(path.join(dir, 'about-you.md'), 'utf8');
    expect(aboutRaw).not.toContain('条目一');
    const selfRaw = await fs.readFile(path.join(dir, 'self.md'), 'utf8');
    expect(selfRaw).not.toContain('条目二');

    // Remembering after clearAll works cleanly
    const after = await store.remember('about_you', '重新开始记');
    expect('rejected' in after).toBe(false);
    expect(await store.list('about_you')).toHaveLength(1);
  });
});

it('keeps the original memory when atomic replacement fails',async()=>{
  const fs=makeInMemoryFs();
  const store=new MemoryStore({fs,dir:'memory-test',git:null});
  await store.remember('self','喜欢午睡');
  const [first]=await store.list();
  fs.rename=async()=>{throw Error('busy')};
  await expect(store.update(first.id,'想喝牛奶')).rejects.toThrow('busy');
  expect(await store.list()).toEqual([first]);
});
