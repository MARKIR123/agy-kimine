import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { events } from './log.mjs';

const version = '0.1.0';
const resources = ['panel', 'inline'].map(name => ({
  uri: 'ui://agy-mascot-probe/' + name + '.html',
  name,
  mimeType: 'text/html;profile=mcp-app',
}));
const source = {type:'string', enum:['agent'], description:'代理调用时请传 agent。'};
const tools = [
  {
    name:'probe_panel', description:'在会话旁打开氖猫测试面板。代理请传 source 为 agent。',
    _meta:{
      ui:{resourceUri:resources[0].uri},
      'com.google.antigravity/ui':{entrypoints:[{type:'aux_pane', title:'氖猫测试'}]},
    },
    fields:{source},
  },
  {
    name:'probe_inline', description:'在本条消息中显示氖猫测试卡。代理请传 source 为 agent。',
    _meta:{ui:{resourceUri:resources[1].uri}},
    fields:{source},
  },
  {
    name:'probe_action', description:'氖猫离线测试，传空对象仅给测试计数加一。不会启动桌宠。',
    fields:{
      from:{type:'string',enum:['panel','inline']},
      action:{type:'string',enum:['summon','ping','dismiss']},
    },
  },
].map(({fields,...tool}) => ({
  ...tool, inputSchema:{type:'object',properties:fields,additionalProperties:false},
}));

// Compose a single self-contained document. No filenames come from RPC input.
export function page(name, outside = false) {
  if (!resources.some(r => r.name === name)) throw Error('Unknown page');
  const read = (file,encoding='utf8') => readFileSync(new URL('../ui/'+file,import.meta.url),encoding);
  return read(name+'.html')
    .replace('class="off"', outside ? 'class="on"' : 'class="off"')
    .replace('/*STYLE*/', () => read('style.css'))
    .replace('/*SCRIPT*/', () => read('view.js'))
    .replace('RISE_PNG', () => read('rise.png','base64'))
    .replace('SLEEP_PNG', () => read('sleep.png','base64'));
}

const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const text = value => [{type:'text',text:value}];

export function createProbe() {
  let count = 0, panelClicks = 0, outside = false;
  return message => {
    const {id,method,params={}} = message ?? {};
    const ok = result => ({jsonrpc:'2.0', id, result});
    const fail = (code,message) => ({jsonrpc:'2.0', id:id ?? null, error:{code,message}});
    if (!object(message) || message.jsonrpc !== '2.0' || typeof method !== 'string')
      return fail(-32600,'无效请求');
    if (id === undefined) return;
    if (!object(params)) return fail(-32602,'参数必须是对象');
    if (method === 'initialize') {
      const versions = ['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
      return ok({
        protocolVersion:versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
        capabilities:{tools:{},resources:{}},
        serverInfo:{name:'agy-mascot-probe',version},
      });
    }
    if (method === 'ping') return ok({});
    if (method === 'tools/list') return ok({tools});
    if (method === 'resources/list') return ok({resources});
    if (method === 'resources/templates/list') return ok({resourceTemplates:[]});
    if (method === 'resources/read') {
      const item = resources.find(r => r.uri === params.uri);
      if (!item) return fail(-32002,'没有这个测试资源');
      return ok({contents:[{uri:item.uri,mimeType:item.mimeType,text:page(item.name,outside)}]});
    }
    if (method !== 'tools/call') return fail(-32601,'未知方法');
    const tool = tools.find(t => t.name === params.name);
    if (!tool) return fail(-32602,'未知测试工具');
    const props = tool.inputSchema.properties;
    const args = params.arguments === undefined ? {} : params.arguments;
    if (!object(args) || !Object.entries(args).every(([k,v]) =>
      Object.hasOwn(props,k) && props[k].enum.includes(v))) return fail(-32602,'未知测试参数');

    let line;
    if (tool.name === 'probe_action') {
      count++;
      if (args.from === 'panel') panelClicks++;
      if (args.action === 'summon') outside = true;
      if (args.action === 'dismiss') outside = false;
      line = '按钮测试成功，计数 ' + count + '。';
    } else {
      line = tool.name === 'probe_panel' ? '氖猫测试面板' : '氖猫测试消息卡';
      line += outside ? '。出门了，人在桌面上呢。' : '。氖猫在窝里。';
      line += '仅模拟，不启动桌宠。若没有卡片，请调用 probe_action 测试计数。';
    }
    return ok({
      content:text(line),
      structuredContent:{count,panelClicks,outside,agent:args.source === 'agent'},
      _meta:{events:events()},
    });
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const respond = createProbe();
  for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
    let request,reply;
    try {
      request = JSON.parse(line);
      reply = respond(request);
    } catch {
      reply = {jsonrpc:'2.0',id:request?.id ?? null,error:request === undefined
        ? {code:-32700,message:'无效 JSON'} : {code:-32603,message:'测试资源不可用'}};
    }
    if (reply) process.stdout.write(JSON.stringify(reply)+'\n');
  }
}
