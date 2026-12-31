import {isDeepStrictEqual} from 'node:util';
import type {BridgeEvent} from '../../shared/types.js';
import type {MemoryStore} from '../memory-store.js';

type Bound = {conversationId:string};
type Grant = {owner:Bound; until:number; call:NonNullable<BridgeEvent['memoryCall']>};
const denied = {ok:false,error:'请在已绑定的主会话中调用记忆工具'};
const TOOL_ARG_KEYS:Record<string,readonly string[]> = {
  kimine_say:['kind','text','face'],
  kimine_look:[],
  kimine_recall:['query','from','to'],
  kimine_remember:['kind','text'],
  kimine_update_memory:['id','text'],
  kimine_forget:['id'],
};

function isPlainObject(value:unknown):value is Record<string,unknown>{
  if(typeof value!=='object' || value===null || Array.isArray(value))return false;
  const proto=Object.getPrototypeOf(value);
  return proto===Object.prototype || proto===null;
}

function pickDeclaredArgs(name:unknown,args:unknown):NonNullable<BridgeEvent['memoryCall']>|null{
  if(typeof name!=='string' || !Object.hasOwn(TOOL_ARG_KEYS,name) || !isPlainObject(args))return null;
  const picked:Record<string,unknown>={};
  for(const key of TOOL_ARG_KEYS[name]){
    if(Object.hasOwn(args,key) && args[key]!==undefined)picked[key]=args[key];
  }
  return {name,args:picked};
}

// MCP stdio does not identify its caller. Accept only the exact operation
// observed in the selected root's PreToolUse, for one call and one binding.
export class MemoryTools {
  private grants:Grant[]=[];
  constructor(private store:MemoryStore,private selected:()=>Bound|null,private changed?:()=>void){}

  authorize(event:BridgeEvent){
    const owner=this.selected();
    if(!owner || owner.conversationId!==event.conversationId || event.store==='cli' ||
      (event.rootConversationId!==undefined && event.rootConversationId!==owner.conversationId))return;
    if(event.ev==='Stop')this.grants=[];
    if(event.ev!=='PreToolUse' || !isPlainObject(event.memoryCall))return;
    const call=pickDeclaredArgs(event.memoryCall.name,event.memoryCall.args);
    if(!call)return;
    const now=Date.now();
    this.grants=this.grants.filter(g=>g.owner===owner && g.until>now).slice(-15);
    this.grants.push({owner,until:now+15000,call});
  }

  consume(body:Record<string,unknown>){
    const owner=this.selected();
    const index=this.grants.findIndex(g=>g.owner===owner && g.until>Date.now() && isDeepStrictEqual(body,g.call));
    if(index<0)return;
    return this.grants.splice(index,1)[0].call;
  }

  async call(body:Record<string,unknown>){
    const owner=this.selected();
    const grant=this.consume(body);
    if(!grant)return denied;
    const {name,args}=grant;
    if(!args || typeof args!=='object' || Array.isArray(args))return denied;
    const {kind,text,id,query,from,to}=args;
    const invalid={ok:false,error:'记忆参数无效'};
    try {
      if(name==='kimine_recall'){
        if([query,from,to].some(s=>s!==undefined && typeof s!=='string'))return invalid;
        const items=await this.store.recall({query:query as string|undefined,from:from as string|undefined,
          to:to as string|undefined,limit:20});
        return owner===this.selected()?items:denied;
      }
      if(name==='kimine_forget' && typeof id==='string' && id){
        if(!await this.store.forget(id))return {ok:false,error:'找不到这条记忆'};
        this.changed?.();
        return {ok:true,id};
      }
      if(typeof text!=='string')return invalid;
      const result=name==='kimine_remember' && (kind==='about_you'||kind==='diary'||kind==='self')
        ? await this.store.remember(kind,text)
        : name==='kimine_update_memory' && typeof id==='string' && id ? await this.store.update(id,text) : null;
      if(!result)return invalid;
      if('rejected' in result)return {ok:false,error:{sensitive:'含敏感信息',duplicate:'已经记过了',
        empty:'内容为空',not_found:'找不到这条记忆'}[result.rejected]};
      this.changed?.();
      return {ok:true,id:result.id};
    } catch { return {ok:false,error:'记忆读写失败'}; }
  }
}
