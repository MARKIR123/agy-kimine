import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export interface MainBinding { conversationId: string; title: string; boundAt: number }

export function readJson(file: string) {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function writeJson(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID();
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flush: true });
  renameSync(tmp, file);
}

function entry(raw: any): MainBinding | undefined {
  if (typeof raw?.conversationId==='string' && raw.conversationId && typeof raw.title==='string' &&
    Number.isFinite(raw.boundAt)) return { conversationId:raw.conversationId,title:raw.title,boundAt:raw.boundAt };
}

export class MainSessionBinding {
  private current: MainBinding | null;
  private saved = new Map<string,MainBinding>();

  constructor(private file: string) {
    const raw=readJson(file);
    for(const value of Array.isArray(raw?.saved)?raw.saved:[]) {
      const item=entry(value);
      if(item)this.saved.set(item.conversationId,item);
    }
    this.current=entry(raw)??null;
    if(this.current)this.saved.set(this.current.conversationId,this.current);
  }
  get(){return this.current}
  list(){return [...this.saved.values()].sort((a,b)=>b.boundAt-a.boundAt)}

  // Keep the top-level ID for existing hooks and the auto-start helper.
  private write(current:MainBinding|null,saved:Map<string,MainBinding>){
    writeJson(this.file,{...current,saved:[...saved.values()]});
    this.saved=saved;
    this.current=current;
  }
  set(b: Pick<MainBinding, 'conversationId' | 'title'> | null, remove?:string) {
    const saved=new Map(this.saved);
    if(remove)saved.delete(remove);
    const current=b && {...b,boundAt:Date.now()};
    if(current)saved.set(current.conversationId,current);
    this.write(current,saved);
  }
  edit(id:string,title?:string){
    const item=this.saved.get(id);
    if(!item)return;
    const saved=new Map(this.saved);
    if(title===undefined)saved.delete(id);
    else saved.set(id,{...item,title});
    this.write(this.current?.conversationId===id?saved.get(id)??null:this.current,saved);
  }
}
