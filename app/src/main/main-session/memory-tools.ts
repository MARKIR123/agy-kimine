import {isDeepStrictEqual} from 'node:util';
import type {BridgeEvent} from '../../shared/types.js';
import type {MemoryStore} from '../memory-store.js';

type Bound = {conversationId:string};
type Grant = {owner:Bound; until:number; call:NonNullable<BridgeEvent['memoryCall']>};
const denied = {ok:false,error:'请在已绑定的主会话中调用记忆工具'};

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
    if(event.ev!=='PreToolUse' || !event.memoryCall)return;
    const now=Date.now();
    this.grants=this.grants.filter(g=>g.owner===owner && g.until>now).slice(-15);
    this.grants.push({owner,until:now+15000,call:event.memoryCall});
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
      if(name==='neon_recall'){
        if([query,from,to].some(s=>s!==undefined && typeof s!=='string'))return invalid;
        const items=await this.store.recall({query:query as string|undefined,from:from as string|undefined,
          to:to as string|undefined,limit:20});
        return owner===this.selected()?items:denied;
      }
      if(name==='neon_forget' && typeof id==='string' && id){
        if(!await this.store.forget(id))return {ok:false,error:'找不到这条记忆'};
        this.changed?.();
        return {ok:true,id};
      }
      if(typeof text!=='string')return invalid;
      const result=name==='neon_remember' && (kind==='about_you'||kind==='diary'||kind==='self')
        ? await this.store.remember(kind,text)
        : name==='neon_update_memory' && typeof id==='string' && id ? await this.store.update(id,text) : null;
      if(!result)return invalid;
      if('rejected' in result)return {ok:false,error:{sensitive:'含敏感信息',duplicate:'已经记过了',
        empty:'内容为空',not_found:'找不到这条记忆'}[result.rejected]};
      this.changed?.();
      return {ok:true,id:result.id};
    } catch { return {ok:false,error:'记忆读写失败'}; }
  }
}
