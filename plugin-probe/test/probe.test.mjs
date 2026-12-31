import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProbe } from '../scripts/server.mjs';

const cwd = fileURLToPath(new URL('../',import.meta.url));
const rpc = (method,params={},id=1) => ({jsonrpc:'2.0',id,method,params});
const call = (name,args={}) => rpc('tools/call',{name,arguments:args});
function run(script,input,dir) {
  const env = {...process.env};
  delete env.PLUGIN_DATA;
  if (dir) env.PLUGIN_DATA = dir;
  const result = spawnSync(process.execPath,['scripts/'+script+'.mjs'],{cwd,env,input,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  return result.stdout.trim().split('\n').map(s=>JSON.parse(s));
}

test('stdio handshake, notification, list, read, both empty calls and counter',()=>{
  const frames = [rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}},0),
    {jsonrpc:'2.0',method:'notifications/initialized'},rpc('ping'),rpc('tools/list'),rpc('resources/list'),
    ...['panel','inline'].map(name=>rpc('resources/read',{uri:'ui://agy-mascot-probe/'+name+'.html'})),
    call('probe_panel'),call('probe_inline'),call('probe_action'),call('probe_action')];
  const replies = run('server',frames.map(f=>JSON.stringify(f)).join('\n')+'\n');
  assert.equal(replies.length,frames.length-1);
  assert.equal(replies[0].id,0);
  const [init,ping,list,resources,...results] = replies.map(r=>r.result);
  assert.equal(init.protocolVersion,'2025-06-18');
  assert.deepEqual(init.capabilities,{tools:{},resources:{}});
  assert.deepEqual(ping,{});
  assert.deepEqual(list.tools.map(t=>t.name),['probe_panel','probe_inline','probe_action']);
  assert.deepEqual(list.tools[0]._meta['com.google.antigravity/ui'].entrypoints,[{type:'aux_pane',title:'氖猫测试'}]);
  assert.deepEqual(Object.keys(list.tools[1]._meta),['ui']);
  assert.equal(resources.resources.length,2);
  for (const [i,res] of resources.resources.entries()){
    assert.equal(list.tools[i]._meta.ui.resourceUri,res.uri);
    const [content]=results[i].contents;
    assert.equal(content.uri,res.uri);
    assert.equal(content.mimeType,'text/html;profile=mcp-app');
    assert.ok(Buffer.byteLength(content.text)<45000);
    assert.match(content.text,/data:image\/png;base64,/);
    assert.doesNotMatch(content.text,/https?:|_PNG|setInterval|setTimeout|fetch\(|localStorage|sessionStorage/);
    assert.match(results[i+2].content[0].text,/仅模拟/);
    assert.equal(results[i+2].structuredContent.count,0);
  }
  assert.equal(results[4].structuredContent.count,1);
  assert.equal(results[5].structuredContent.count,2);
  assert.match(results[5].content[0].text,/2/);
});

test('bad input never increments or reads arbitrary files',()=>{
  const ask=createProbe();
  assert.equal(ask(rpc('resources/read',{uri:'file:///other'})).error.code,-32002);
  assert.equal(ask(rpc('unknown')).error.code,-32601);
  for (const bad of [call('unknown'),call('probe_action',[]),call('probe_inline',null),
    call('probe_panel',{secret:'private'}),call('probe_panel',{source:'other'}),
    call('probe_action',{action:'unknown'}),call('probe_action',{constructor:1})]) {
    assert.equal(ask(bad).error.code,-32602);
  }
  assert.equal(ask(call('probe_panel',{source:'agent'})).result.structuredContent.agent,true);
  assert.equal(ask(call('probe_action',{from:'panel',action:'summon'})).result.structuredContent.count,1);
  assert.equal(ask(call('probe_inline')).result.structuredContent.outside,true);
  const outside = ask(rpc('resources/read',{uri:'ui://agy-mascot-probe/inline.html'}));
  assert.match(outside.result.contents[0].text,/id="card" class="on"/);
  assert.equal(ask(call('probe_action',{action:'dismiss'})).result.structuredContent.outside,false);
  assert.equal(run('server','{bad json}\n')[0].error.code,-32700);
});

test('only exact eager probe calls are allowed into the bounded, anonymous log',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'neon-probe-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const hooks = JSON.parse(readFileSync(join(cwd,'hooks.json'),'utf8'));
  const matcher = new RegExp(hooks['agy-mascot-probe'].PreToolUse[0].matcher);
  const payload = name=>({hookEventName:'PreToolUse',toolCall:{name,args:{text:'private'}},transcriptPath:'private'});
  const allow = data=>assert.deepEqual(run('hook',JSON.stringify(data),dir),[{decision:'allow'}]);
  for (const tool of ['mcp_agy-mascot_pet_neon_say','call_mcp_tool','mcp_other_probe_action','mcp_agy-mascot-probe_probe_probe_action_extra']){
    assert.equal(matcher.test(tool),false);
    allow(payload(tool));
  }
  assert.deepEqual(readdirSync(dir),[]);
  const names=['probe_panel','probe_inline','probe_action'];
  for (const [i,tool] of names.entries()){
    const name='mcp_agy-mascot-probe_probe_'+tool;
    assert.equal(matcher.test(name),true);
    allow({...payload(name),conversationId:i ? 'private' : undefined});
  }
  assert.deepEqual(readdirSync(dir),['probe-events.json']);
  const path=join(dir,'probe-events.json');
  const rows=JSON.parse(readFileSync(path,'utf8'));
  assert.deepEqual(rows,names.map((tool,i)=>({tool,hasConversation:!!i,event:'PreToolUse'})));
  const snapshot=run('server',JSON.stringify(call('probe_panel')),dir)[0];
  assert.deepEqual(snapshot.result._meta.events,rows);
  assert.doesNotMatch(JSON.stringify(snapshot),/private/);
  // A full log drops the oldest event and does not copy extra fields.
  const {writeFileSync} = await import('node:fs');
  writeFileSync(path,JSON.stringify(Array(16).fill({...rows[0],unknown:'private'})));
  allow(payload('mcp_agy-mascot-probe_probe_probe_inline'));
  const bounded=JSON.parse(readFileSync(path,'utf8'));
  assert.equal(bounded.length,16);
  assert.equal(bounded.at(-1).tool,'probe_inline');
  assert.doesNotMatch(JSON.stringify(bounded),/private/);
  assert.deepEqual(run('hook','invalid'),[{decision:'allow'}]);
  assert.deepEqual(run('hook',JSON.stringify(payload('mcp_agy-mascot-probe_probe_probe_action'))),[{decision:'allow'}]);
});
