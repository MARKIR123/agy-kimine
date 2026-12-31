import {NICKNAME_MAX,type BridgeEvent} from '../../shared/types.js';

const expired={state:'error',reason:'绑定超时，请在桌面端主会话重新输入 /kimine 绑定。'};
const denied={state:'error',reason:'请在桌面端的主会话绑定，命令行和子代理不支持绑定。'};
type Result={state:string;reason:string};
type Grant={id:string;nickname:string;until:number};

function nicknameOf(value:Record<string,unknown>){
  if(!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>k!=='nickname'))return;
  const name=value.nickname;
  if(name===undefined)return '';
  if(typeof name==='string' && name.trim() && name.length<=NICKNAME_MAX && !/[\x00-\x1f]/.test(name))return name;
}

// Only a hook can supply an ID. Match the MCP call to one short-lived grant,
// including when the HTTP requests arrive in reverse order.
export class BindTool {
  private grants:Grant[]=[];
  private waiting=new Map<string,(id:string)=>void>();
  constructor(private bind:(id:string,nickname:string)=>boolean){}

  authorize(e:BridgeEvent){
    const call=e.bindCall;
    if(e.ev==='Stop'){
      this.grants=this.grants.filter(g=>g.id!==e.conversationId);
      return;
    }
    if(e.ev!=='PreToolUse' || !call || !e.conversationId || typeof e.conversationId!=='string')return;
    const nickname=nicknameOf(call);
    if(nickname===undefined)return;
    const id=e.store==='desktop' && (e.rootConversationId===undefined || e.rootConversationId===e.conversationId)
      ? e.conversationId : '';
    const waiter=this.waiting.get(nickname);
    if(waiter)return waiter(id);
    const now=Date.now();
    this.grants=this.grants.filter(g=>g.until>now).slice(-15);
    this.grants.push({id,nickname,until:now+15000});
  }

  async call(body:Record<string,unknown>):Promise<Result>{
    const nickname=nicknameOf(body);
    if(nickname===undefined)return {state:'error',reason:'昵称限 24 个字符，请勿传入会话 ID。'};
    if(this.waiting.has(nickname))return expired;
    const now=Date.now();
    const matches=this.grants.filter(g=>g.nickname===nickname && g.until>now);
    if(matches.some(g=>g.id!==matches[0].id)){
      this.grants=this.grants.filter(g=>g.nickname!==nickname);
      return {state:'error',reason:'多个会话同时请求绑定，请分别重试。'};
    }
    const index=this.grants.indexOf(matches[0]);
    const id=index>=0?this.grants.splice(index,1)[0].id:await new Promise<string|undefined>(resolve=>{
      const timeout=setTimeout(()=>{this.waiting.delete(nickname);resolve(undefined)},1800);
      this.waiting.set(nickname,id=>{clearTimeout(timeout);this.waiting.delete(nickname);resolve(id)});
    });
    if(id===undefined)return expired;
    if(!id)return denied;
    try {
      if(!this.bind(id,nickname.trim()))return denied;
      return {state:'running',reason:'已绑定并收藏当前会话。'};
    }catch{return {state:'error',reason:'无法保存绑定，请重试。'}}
  }
}
