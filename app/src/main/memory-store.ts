import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { promises as fsPromises } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MASCOT_DATA_DIR } from '../shared/config.js';

export type MemoryKind = 'about_you' | 'diary' | 'self';

export interface MemoryItem {
  id: string;
  kind: MemoryKind;
  date: string; // YYYY-MM-DD (may be '' for undated hand-edited lines)
  text: string;
}

export type RememberRejectReason = 'sensitive' | 'empty' | 'duplicate';
export type RememberResult = MemoryItem | { rejected: RememberRejectReason };

export type UpdateRejectReason = 'sensitive' | 'empty' | 'not_found';
export type UpdateResult = MemoryItem | { rejected: UpdateRejectReason };

export interface RecallOptions {
  query?: string;
  from?: string;
  to?: string;
  limit?: number;
}

export interface GitRunner {
  commit(message: string): Promise<void>;
}

export interface GitRunnerOptions {
  gitBin?: string;
}

export interface MemoryStoreFs {
  mkdir(dir: string, options: { recursive: true }): Promise<string | undefined>;
  readFile(file: string, encoding: 'utf8'): Promise<string>;
  writeFile(file: string, data: string, encoding: 'utf8'): Promise<void>;
  readdir(dir: string): Promise<string[]>;
  rename(from:string,to:string): Promise<void>;
  unlink(file: string): Promise<void>;
}

export interface MemoryStoreOptions {
  dir?: string;
  now?: () => Date;
  git?: GitRunner | null;
  fs?: MemoryStoreFs;
}

const MAX_ITEM_CHARS = 300;
const DEFAULT_RECALL_LIMIT = 20;
const DEFAULT_SUMMARY_MAX_CHARS = 3000;
const SUMMARY_RECENT_DIARY_DAYS = 3;
const COMMIT_PREVIEW_CHARS = 30;
const ID_LENGTH = 8;

const ABOUT_YOU_FILE = 'about-you.md';
const SELF_FILE = 'self.md';
const DIARY_DIR = 'diary';
const DIARY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.md$/;
const ITEM_SUFFIX_RE =
  /^(.*?)\s*〔记于\s*(\d{4}-\d{2}-\d{2})\s*[｜|]\s*([^\s〕]+)〕\s*$/;
const BULLET_PREFIX_RE = /^[-*]\s+/;

const GIT_AUTHOR_NAME = 'Neon Cat';
const GIT_AUTHOR_EMAIL = 'neon@local';

const SENSITIVE_PATTERNS: readonly RegExp[] = [
  // Continuous 13-19 digits (bank card numbers, numeric IDs)
  /(?<!\d)\d{13,19}(?!\d)/,
  // Formatted 4-digit card groups (e.g. 4111-2222-3333-4444 or spaced)
  /(?<!\d)(?:\d{4}[\s-]){3}\d{1,4}(?!\d)/,
  // 18-char Chinese resident ID (including trailing X/x)
  /(?<!\d)\d{17}[\dXx](?![\dA-Za-z])/,
  // Common API keys & tokens
  /(?<![A-Za-z0-9_])sk-[A-Za-z0-9_-]{12,}/,
  /(?<![A-Za-z0-9_])sk_(?:live|test)_[A-Za-z0-9]{12,}/,
  /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{16,})/,
  /(?<![A-Za-z0-9])A(?:KIA|SIA)[0-9A-Z]{12,}(?![A-Za-z0-9])/,
  /(?<![A-Za-z0-9_])AIza[0-9A-Za-z_-]{20,}/,
  /(?<![A-Za-z0-9_])xox[baprs]-[0-9A-Za-z-]{12,}/,
  /(?<![A-Za-z0-9_])(?:hf_[A-Za-z0-9]{16,}|glpat-[A-Za-z0-9_-]{16,})/,
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  // Password phrases in Chinese and English
  /(?:密码|口令)\s*(?:是|为|:|：)\s*\S+/,
  /(?<![A-Za-z])(?:password|passwd|pwd)\s*(?:is\b|:|=)\s*\S+/i,
  // Private key headers
  /-----BEGIN\b/,
];

export function getMemoryDir(homeDir: string = os.homedir()): string {
  return path.join(homeDir, MASCOT_DATA_DIR, 'memory');
}

export function isSensitive(text: string): boolean {
  for (const pattern of SENSITIVE_PATTERNS) {
    if (pattern.test(text)) {
      return true;
    }
  }
  return false;
}

function isEnoent(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'code' in err &&
      (err as { code?: unknown }).code === 'ENOENT',
  );
}

function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function cleanText(raw: string): string {
  return raw.replace(/\r?\n+/g, ' ').trim();
}

function truncateChars(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  if (maxChars <= 0) return '';
  if (maxChars === 1) return '…';
  return `${chars.slice(0, maxChars - 1).join('')}…`;
}

function previewText(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return chars.slice(0, maxChars).join('');
}

function normalizeForDedup(text: string): string {
  const stripped = text.replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase();
  if (stripped.length > 0) return stripped;
  return text.replace(/\s+/g, '').toLowerCase();
}

function formatItemLine(text: string, date: string, id: string): string {
  return `- ${text} 〔记于 ${date}｜${id}〕`;
}

function headerFor(kind: MemoryKind, date?: string): string {
  if (kind === 'about_you') return '# 关于你';
  if (kind === 'self') return '# 她自己';
  return `# ${date ?? ''}`.trimEnd();
}

function stableHashId(
  kind: MemoryKind,
  date: string,
  text: string,
  occurrence: number,
): string {
  const payload =
    occurrence === 0
      ? `${kind}\0${date}\0${text}`
      : `${kind}\0${date}\0${text}\0${occurrence}`;
  return crypto
    .createHash('sha256')
    .update(payload, 'utf8')
    .digest('hex')
    .slice(0, ID_LENGTH);
}

function generateShortId(now: Date): string {
  const timePart = Math.floor(now.getTime())
    .toString(36)
    .slice(-4)
    .padStart(4, '0');
  const randNum = crypto.randomBytes(4).readUInt32BE(0);
  const randPart = randNum.toString(36).slice(-4).padStart(4, '0');
  return `${timePart}${randPart}`.toLowerCase();
}

interface ParsedFileLine {
  item: MemoryItem;
  lineIndex: number;
}

interface ParsedFile {
  lines: string[];
  entries: ParsedFileLine[];
}

function parseMarkdownFile(
  raw: string,
  kind: MemoryKind,
  fileDate?: string,
): ParsedFile {
  const lines = raw.length === 0 ? [] : raw.replace(/\r\n/g, '\n').split('\n');
  // Drop trailing empty element from final newline so line indices stay clean
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const entries: ParsedFileLine[] = [];
  const handEditedCounts = new Map<string, number>();

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const body = trimmed.replace(BULLET_PREFIX_RE, '').trim();
    if (!body) continue;

    const match = ITEM_SUFFIX_RE.exec(body);
    if (match && match[1].trim().length > 0) {
      entries.push({
        lineIndex: i,
        item: {
          id: match[3],
          kind,
          date: match[2],
          text: match[1].trim(),
        },
      });
    } else {
      const date = fileDate ?? '';
      const key = `${date}\0${body}`;
      const occurrence = handEditedCounts.get(key) ?? 0;
      handEditedCounts.set(key, occurrence + 1);
      entries.push({
        lineIndex: i,
        item: {
          id: stableHashId(kind, date, body, occurrence),
          kind,
          date,
          text: body,
        },
      });
    }
  }

  return { lines, entries };
}

function serializeLines(lines: readonly string[]): string {
  if (lines.length === 0) return '';
  return `${lines.join('\n')}\n`;
}

function buildIsolatedGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  delete env.GIT_COMMON_DIR;
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null';
  env.GIT_AUTHOR_NAME = GIT_AUTHOR_NAME;
  env.GIT_AUTHOR_EMAIL = GIT_AUTHOR_EMAIL;
  env.GIT_COMMITTER_NAME = GIT_AUTHOR_NAME;
  env.GIT_COMMITTER_EMAIL = GIT_AUTHOR_EMAIL;
  return env;
}

function execGit(
  gitBin: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      gitBin,
      args,
      { cwd, env, windowsHide: true },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

export function createGitRunner(
  dir: string,
  opts: GitRunnerOptions = {},
): GitRunner {
  const gitBin = opts.gitBin ?? 'git';
  let initialized = false;

  return {
    async commit(message: string): Promise<void> {
      try {
        const env = buildIsolatedGitEnv();
        if (!initialized) {
          let hasGitDir = false;
          try {
            await fsPromises.access(path.join(dir, '.git'));
            hasGitDir = true;
          } catch {
            hasGitDir = false;
          }
          if (!hasGitDir) {
            await execGit(gitBin, ['init'], dir, env);
          }
          initialized = true;
        }

        await execGit(gitBin, ['add', '-A'], dir, env);
        const status = await execGit(
          gitBin,
          ['status', '--porcelain'],
          dir,
          env,
        );
        if (!status.trim()) {
          return;
        }

        await execGit(
          gitBin,
          [
            '-c',
            `user.name=${GIT_AUTHOR_NAME}`,
            '-c',
            `user.email=${GIT_AUTHOR_EMAIL}`,
            '-c',
            'commit.gpgsign=false',
            'commit',
            '-m',
            message,
          ],
          dir,
          env,
        );
      } catch (err) {
        console.debug('[memory-store] git commit skipped:', err);
      }
    },
  };
}

function renderSummary(
  aboutLines: readonly string[],
  selfLines: readonly string[],
  diaryLines: readonly string[],
): string {
  const sections: string[] = [];
  if (aboutLines.length > 0) {
    sections.push(`关于你：\n${aboutLines.join('\n')}`);
  }
  if (selfLines.length > 0) {
    sections.push(`她自己：\n${selfLines.join('\n')}`);
  }
  if (diaryLines.length > 0) {
    sections.push(`最近日记：\n${diaryLines.join('\n')}`);
  }
  if (sections.length === 0) return '';
  return `【记忆】\n${sections.join('\n')}`;
}

export class MemoryStore {
  readonly dir: string;
  private readonly now: () => Date;
  private readonly git: GitRunner | null;
  private readonly fs: MemoryStoreFs;
  private queue: Promise<void> = Promise.resolve();
  private _revision = 0;

  constructor(opts: MemoryStoreOptions = {}) {
    this.dir = opts.dir ?? getMemoryDir();
    this.now = opts.now ?? (() => new Date());
    this.fs = opts.fs ?? fsPromises;
    this.git = opts.git === undefined ? createGitRunner(this.dir) : opts.git;
  }

  get revision(): number {
    return this._revision;
  }

  remember(kind: MemoryKind, text: string): Promise<RememberResult> {
    return this.enqueue(async () => {
      const cleaned = cleanText(text);
      if (cleaned.length === 0) {
        return { rejected: 'empty' };
      }
      if (isSensitive(cleaned)) {
        return { rejected: 'sensitive' };
      }

      const finalText = truncateChars(cleaned, MAX_ITEM_CHARS);
      const existingOfKind = await this.listKindUnsafe(kind);
      const normalizedNew = normalizeForDedup(finalText);
      if (
        existingOfKind.some(
          (item) => normalizeForDedup(item.text) === normalizedNew,
        )
      ) {
        return { rejected: 'duplicate' };
      }

      const otherKinds: MemoryKind[] = (
        ['about_you', 'self', 'diary'] as const
      ).filter((k) => k !== kind);
      const otherItems = (
        await Promise.all(otherKinds.map((k) => this.listKindUnsafe(k)))
      ).flat();
      const existingIds = new Set<string>(
        [...existingOfKind, ...otherItems].map((item) => item.id),
      );
      const nowDate = this.now();
      const dateStr = formatDate(nowDate);
      let id = generateShortId(nowDate);
      while (existingIds.has(id)) {
        id = generateShortId(nowDate);
      }

      const filePath = this.filePathFor(kind, dateStr);
      await this.fs.mkdir(path.dirname(filePath), { recursive: true });

      const existingRaw = await this.readOptionalFileUnsafe(filePath);
      const line = formatItemLine(finalText, dateStr, id);
      let nextContent: string;
      if (existingRaw === null || existingRaw.trim().length === 0) {
        nextContent = `${headerFor(kind, dateStr)}\n${line}\n`;
      } else {
        const normalizedExisting = existingRaw.replace(/\r\n/g, '\n');
        const sep = normalizedExisting.endsWith('\n') ? '' : '\n';
        nextContent = `${normalizedExisting}${sep}${line}\n`;
      }

      await this.replaceFile(filePath, nextContent, 'utf8');
      this._revision += 1;

      await this.commitUnsafe(
        `remember ${kind}: ${previewText(finalText, COMMIT_PREVIEW_CHARS)}`,
      );

      return { id, kind, date: dateStr, text: finalText };
    });
  }

  update(id: string, text: string): Promise<UpdateResult> {
    return this.enqueue(async () => {
      const cleaned = cleanText(text);
      if (cleaned.length === 0) {
        return { rejected: 'empty' };
      }
      if (isSensitive(cleaned)) {
        return { rejected: 'sensitive' };
      }

      const finalText = truncateChars(cleaned, MAX_ITEM_CHARS);
      const target = await this.findByIdUnsafe(id);
      if (!target) {
        return { rejected: 'not_found' };
      }

      const effectiveDate = target.item.date || formatDate(this.now());
      target.parsed.lines[target.lineIndex] = formatItemLine(
        finalText,
        effectiveDate,
        target.item.id,
      );

      await this.replaceFile(
        target.filePath,
        serializeLines(target.parsed.lines),
        'utf8',
      );
      this._revision += 1;

      await this.commitUnsafe(
        `update ${target.item.kind}: ${previewText(finalText, COMMIT_PREVIEW_CHARS)}`,
      );

      return {
        id: target.item.id,
        kind: target.item.kind,
        date: effectiveDate,
        text: finalText,
      };
    });
  }

  forget(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const target = await this.findByIdUnsafe(id);
      if (!target) {
        return false;
      }

      target.parsed.lines.splice(target.lineIndex, 1);
      await this.replaceFile(
        target.filePath,
        serializeLines(target.parsed.lines),
        'utf8',
      );
      this._revision += 1;

      await this.commitUnsafe(
        `forget ${target.item.kind}: ${previewText(target.item.text, COMMIT_PREVIEW_CHARS)}`,
      );

      return true;
    });
  }

  list(kind?: MemoryKind): Promise<MemoryItem[]> {
    return this.enqueue(async () => {
      if (kind) {
        return this.listKindUnsafe(kind);
      }
      return this.listAllUnsafe();
    });
  }

  recall(opts: RecallOptions = {}): Promise<MemoryItem[]> {
    return this.enqueue(async () => {
      const limit = opts.limit ?? DEFAULT_RECALL_LIMIT;
      if (limit <= 0) return [];

      const query = opts.query?.trim().toLowerCase() ?? '';
      const from = opts.from?.trim() ?? '';
      const to = opts.to?.trim() ?? '';

      const all = await this.listAllUnsafe();
      const indexed = all
        .map((item, order) => ({ item, order }))
        .filter(({ item }) => {
          if (query && !item.text.toLowerCase().includes(query)) {
            return false;
          }
          if (from && (!item.date || item.date < from)) {
            return false;
          }
          if (to && (!item.date || item.date > to)) {
            return false;
          }
          return true;
        });

      indexed.sort((a, b) => {
        if (a.item.date !== b.item.date) {
          return b.item.date < a.item.date ? -1 : 1;
        }
        return b.order - a.order;
      });

      return indexed.slice(0, limit).map((entry) => entry.item);
    });
  }

  summary(maxChars: number = DEFAULT_SUMMARY_MAX_CHARS): Promise<string> {
    return this.enqueue(async () => {
      if (maxChars <= 0) return '';

      const aboutItems = await this.listKindUnsafe('about_you');
      const selfItems = await this.listKindUnsafe('self');
      const diaryItems = await this.listKindUnsafe('diary');

      // Pick the latest 3 diary dates that have items
      const diaryDatesDesc = Array.from(
        new Set(diaryItems.map((i) => i.date).filter((d) => d.length > 0)),
      ).sort((a, b) => b.localeCompare(a));
      const recentDateSet = new Set(
        diaryDatesDesc.slice(0, SUMMARY_RECENT_DIARY_DAYS),
      );
      const recentDiaryItems = diaryItems
        .filter((i) => recentDateSet.has(i.date))
        .sort((a, b) => a.date.localeCompare(b.date));

      const aboutLines = aboutItems.map((i) => `- ${i.text}`);
      const selfLines = selfItems.map((i) => `- ${i.text}`);
      const diaryLines = recentDiaryItems.map((i) => `- [${i.date}] ${i.text}`);

      let out = renderSummary(aboutLines, selfLines, diaryLines);
      if (out.length <= maxChars) return out;

      // 1. Trim diary first, dropping oldest items so newest stay
      while (diaryLines.length > 0 && out.length > maxChars) {
        diaryLines.shift();
        out = renderSummary(aboutLines, selfLines, diaryLines);
      }
      if (out.length <= maxChars) return out;

      // 2. Trim "self" next
      while (selfLines.length > 0 && out.length > maxChars) {
        selfLines.pop();
        out = renderSummary(aboutLines, selfLines, diaryLines);
      }
      if (out.length <= maxChars) return out;

      // 3. Trim "about_you" last
      while (aboutLines.length > 1 && out.length > maxChars) {
        aboutLines.pop();
        out = renderSummary(aboutLines, selfLines, diaryLines);
      }
      if (out.length <= maxChars) return out;

      return truncateChars(out, maxChars);
    });
  }

  clearAll(): Promise<void> {
    return this.enqueue(async () => {
      const aboutPath = this.filePathFor('about_you');
      if ((await this.readOptionalFileUnsafe(aboutPath)) !== null) {
        await this.replaceFile(aboutPath, `${headerFor('about_you')}\n`, 'utf8');
      }

      const selfPath = this.filePathFor('self');
      if ((await this.readOptionalFileUnsafe(selfPath)) !== null) {
        await this.replaceFile(selfPath, `${headerFor('self')}\n`, 'utf8');
      }

      const diaryFiles = await this.listDiaryFilesUnsafe();
      for (const file of diaryFiles) {
        await this.fs.unlink(file.filePath);
      }

      this._revision += 1;
      await this.commitUnsafe('clear all memories');
    });
  }

  private async replaceFile(file:string, data:string, encoding:'utf8') {
    const temp=file+'.'+crypto.randomUUID()+'.tmp';
    try {
      await this.fs.writeFile(temp,data,encoding);
      await this.fs.rename(temp,file);
    } catch(error) {
      await this.fs.unlink(temp).catch(()=>{});
      throw error;
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private filePathFor(kind: MemoryKind, date?: string): string {
    if (kind === 'about_you') return path.join(this.dir, ABOUT_YOU_FILE);
    if (kind === 'self') return path.join(this.dir, SELF_FILE);
    return path.join(this.dir, DIARY_DIR, `${date}.md`);
  }

  private async readOptionalFileUnsafe(filePath: string): Promise<string | null> {
    try {
      return await this.fs.readFile(filePath, 'utf8');
    } catch (err) {
      if (isEnoent(err)) return null;
      throw err;
    }
  }

  private async listDiaryFilesUnsafe(): Promise<
    Array<{ date: string; filePath: string }>
  > {
    const diaryDir = path.join(this.dir, DIARY_DIR);
    let names: string[];
    try {
      names = await this.fs.readdir(diaryDir);
    } catch (err) {
      if (isEnoent(err)) return [];
      throw err;
    }

    const result: Array<{ date: string; filePath: string }> = [];
    for (const name of names) {
      const match = DIARY_FILE_RE.exec(name);
      if (match) {
        result.push({
          date: match[1],
          filePath: path.join(diaryDir, name),
        });
      }
    }
    result.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return result;
  }

  private async listKindUnsafe(kind: MemoryKind): Promise<MemoryItem[]> {
    if (kind === 'about_you' || kind === 'self') {
      const raw = await this.readOptionalFileUnsafe(this.filePathFor(kind));
      if (raw === null) return [];
      return parseMarkdownFile(raw, kind).entries.map((e) => e.item);
    }

    const diaryFiles = await this.listDiaryFilesUnsafe();
    const raws = await Promise.all(
      diaryFiles.map((file) => this.readOptionalFileUnsafe(file.filePath)),
    );
    const items: MemoryItem[] = [];
    for (let i = 0; i < diaryFiles.length; i++) {
      const raw = raws[i];
      if (raw === null) continue;
      for (const entry of parseMarkdownFile(raw, 'diary', diaryFiles[i].date).entries) {
        items.push(entry.item);
      }
    }
    return items;
  }

  private async listAllUnsafe(): Promise<MemoryItem[]> {
    const [about, self, diary] = await Promise.all([
      this.listKindUnsafe('about_you'),
      this.listKindUnsafe('self'),
      this.listKindUnsafe('diary'),
    ]);
    return [...about, ...self, ...diary];
  }

  private async findByIdUnsafe(id: string): Promise<{
    filePath: string;
    parsed: ParsedFile;
    lineIndex: number;
    item: MemoryItem;
  } | null> {
    const candidates: Array<{
      kind: MemoryKind;
      filePath: string;
      fileDate?: string;
    }> = [
      { kind: 'about_you', filePath: this.filePathFor('about_you') },
      { kind: 'self', filePath: this.filePathFor('self') },
    ];

    const diaryFiles = await this.listDiaryFilesUnsafe();
    for (const f of diaryFiles) {
      candidates.push({ kind: 'diary', filePath: f.filePath, fileDate: f.date });
    }

    for (const candidate of candidates) {
      const raw = await this.readOptionalFileUnsafe(candidate.filePath);
      if (raw === null) continue;
      const parsed = parseMarkdownFile(raw, candidate.kind, candidate.fileDate);
      const found = parsed.entries.find((e) => e.item.id === id);
      if (found) {
        return {
          filePath: candidate.filePath,
          parsed,
          lineIndex: found.lineIndex,
          item: found.item,
        };
      }
    }
    return null;
  }

  private async commitUnsafe(message: string): Promise<void> {
    if (!this.git) return;
    try {
      await this.git.commit(message);
    } catch (err) {
      console.debug('[memory-store] git commit skipped:', err);
    }
  }
}
