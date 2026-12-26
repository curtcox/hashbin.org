import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {AI_HOST,AI_HOST_ENTRIES,FLEET_HOST,NOTEBOOK_HOST,RETIRED_MODELS,SLIDES_HOST,assertAiHostPreserved,validateAiHost,aiHostVersionHeaders} from './deploy-ai-host.mjs';
describe('AI credential host registry',()=>{
  it('keeps Python and R response policies in separate version paths',()=>{
    const policy=origin=>'/*\n  Content-Security-Policy: frame-ancestors '+origin+'\n';
    const headers=aiHostVersionHeaders('0.4.0',policy('https://python.hashbin.page'))+'\n'+aiHostVersionHeaders('0.4.3',policy('https://r.hashbin.page'));
    expect(headers).toBe('/v0.4.0/*\n  Content-Security-Policy: frame-ancestors https://python.hashbin.page\n\n/v0.4.3/*\n  Content-Security-Policy: frame-ancestors https://r.hashbin.page\n');
    expect(()=>aiHostVersionHeaders('0.4.2',policy('https://r.hashbin.page'))).toThrow('Unregistered');
    expect(()=>aiHostVersionHeaders('0.4.3','')).toThrow('missing');
  });
  it('requires each reviewed version and its exact app origin',()=>{
    expect(AI_HOST.origin).toBe('https://ai.hashbin.page');
    expect(()=>validateAiHost({allowedOrigins:['https://python.hashbin.page']},'0.4.0')).not.toThrow();
    expect(()=>validateAiHost({allowedOrigins:['https://r.hashbin.page']},'0.4.3')).not.toThrow();
    expect(()=>validateAiHost({allowedOrigins:['https://r.hashbin.page']},'0.4.0')).toThrow('registry review');
    expect(()=>validateAiHost({allowedOrigins:['https://python.hashbin.page']},'0.4.3')).toThrow('registry review');
    expect(()=>validateAiHost({allowedOrigins:['https://r.hashbin.page','https://python.hashbin.page']},'0.4.3')).toThrow('registry review');
    for(const origin of ['https://curtcox.github.io','https://python.hashbin.app','https://pages.hashbin.us','https://hashbin.org','https://evil.example'])expect(()=>validateAiHost({allowedOrigins:[origin]},'0.4.0')).toThrow('registry review');
    expect(()=>validateAiHost({allowedOrigins:['https://python.hashbin.page','https://evil.example']},'0.4.0')).toThrow('registry review');
    expect(()=>validateAiHost({allowedOrigins:AI_HOST.allowedOrigins},'0.3.5')).toThrow('exact kit version');
  });
});

describe('remaining-client credential host',()=>{
 it('allows exactly the reviewed nine app origins, separately from Python and R',()=>{
  expect(FLEET_HOST.allowedOrigins).toHaveLength(9);
  expect(()=>validateAiHost({allowedOrigins:FLEET_HOST.allowedOrigins},FLEET_HOST.path)).not.toThrow();
  for(const origin of ['https://r.hashbin.page','https://python.hashbin.page','https://curtcox.github.io','https://apptron-vm.hashbin.page','https://evil.example'])expect(()=>validateAiHost({allowedOrigins:[...FLEET_HOST.allowedOrigins,origin]},FLEET_HOST.path)).toThrow('registry review');
 });
 it('scopes isolated-frame compatibility headers to the new entry only',()=>{
  const source='/*\n  Content-Security-Policy: frame-ancestors '+FLEET_HOST.allowedOrigins.join(' ')+'\n';
  const headers=aiHostVersionHeaders(FLEET_HOST.path,source);
  expect(headers).toContain('/fleet-v0.4.3/*\n');
  expect(headers).toContain('Cross-Origin-Embedder-Policy: require-corp');
  expect(headers).toContain('Cross-Origin-Resource-Policy: cross-origin');
  expect(aiHostVersionHeaders('0.4.3',source)).not.toContain('Cross-Origin-Embedder');
 });
});

describe('Slidev credential host',()=>{
 it('allows only the Slidev canonical origin on its own v0.4.4 entry',()=>{
  expect(SLIDES_HOST).toEqual({path:'slides-v0.4.4',kitVersion:'0.4.4',allowedOrigins:['https://slides.hashbin.page']});
  expect(()=>validateAiHost({allowedOrigins:SLIDES_HOST.allowedOrigins},SLIDES_HOST.path)).not.toThrow();
  for(const origin of ['https://curtcox.github.io','https://r.hashbin.page','https://evil.example'])expect(()=>validateAiHost({allowedOrigins:[...SLIDES_HOST.allowedOrigins,origin]},SLIDES_HOST.path)).toThrow('registry review');
  for(const version of ['0.4.0','0.4.3',FLEET_HOST.path])expect(()=>validateAiHost({allowedOrigins:SLIDES_HOST.allowedOrigins},version)).toThrow('registry review');
 });
 it('scopes its policy to the new path without fleet isolation headers',()=>{
  const headers=aiHostVersionHeaders(SLIDES_HOST.path,'/*\n  Content-Security-Policy: frame-ancestors https://slides.hashbin.page\n');
  expect(headers).toBe('/slides-v0.4.4/*\n  Content-Security-Policy: frame-ancestors https://slides.hashbin.page\n');
 });
});

describe('Notebook credential host',()=>{
 it('allows only the Notebook canonical origin on its own v0.12.1 entry',()=>{
  expect(NOTEBOOK_HOST).toEqual({path:'notebook-v0.12.1',kitVersion:'0.12.1',allowedOrigins:['https://notebook.hashbin.page']});
  expect(()=>validateAiHost({allowedOrigins:NOTEBOOK_HOST.allowedOrigins},NOTEBOOK_HOST.path)).not.toThrow();
  for(const origin of ['https://curtcox.github.io','https://python.hashbin.page','https://evil.example'])expect(()=>validateAiHost({allowedOrigins:[...NOTEBOOK_HOST.allowedOrigins,origin]},NOTEBOOK_HOST.path)).toThrow('registry review');
  for(const {id} of AI_HOST_ENTRIES.filter(entry=>entry.id!==NOTEBOOK_HOST.path))expect(()=>validateAiHost({allowedOrigins:NOTEBOOK_HOST.allowedOrigins},id)).toThrow('registry review');
 });
 it('has a checked-in config that pins no retired model, and scopes its policy to its path',()=>{
  const {config}=AI_HOST_ENTRIES.find(entry=>entry.id===NOTEBOOK_HOST.path),checked=JSON.parse(readFileSync(new URL(config,import.meta.url),'utf8'));
  expect(()=>validateAiHost(checked,NOTEBOOK_HOST.path)).not.toThrow();
  expect(checked.models.map(model=>model.ref)).toEqual(['openai:gpt-6-luna']);
  expect(()=>validateAiHost({...checked,models:[{ref:RETIRED_MODELS[0]}]},NOTEBOOK_HOST.path)).toThrow('retired');
  expect(aiHostVersionHeaders(NOTEBOOK_HOST.path,'/*\n  Content-Security-Policy: frame-ancestors https://notebook.hashbin.page\n')).toBe('/notebook-v0.12.1/*\n  Content-Security-Policy: frame-ancestors https://notebook.hashbin.page\n');
 });
});

describe('published host immutability',()=>{
 const entry={bytes:3,sha256:'a'.repeat(64)},assets={'v0.4.0/host.html':entry,'v0.4.3/host.html':entry,'fleet-v0.4.3/fleet-host.mjs':entry};
 const fetchSource=async()=>new Response(JSON.stringify({assets}));
 it('retains every prior version, including the new fleet entry on later deployments',async()=>{expect(await assertAiHostPreserved({...assets,'new-entry/host.html':entry},fetchSource)).toBe(3);for(const path of Object.keys(assets))await expect(assertAiHostPreserved({...assets,[path]:{...entry,sha256:'b'.repeat(64)}},fetchSource)).rejects.toThrow('immutable');await expect(assertAiHostPreserved({},fetchSource)).rejects.toThrow('immutable');});
 it('bounds inventory bytes before UTF-8 decoding and rejects unavailable or malformed inventories',async()=>{await expect(assertAiHostPreserved({},async()=>new Response('x'.repeat(1024*1024+1)))).rejects.toThrow('exceeds');await expect(assertAiHostPreserved({},async()=>new Response('',{status:503}))).rejects.toThrow('unavailable');await expect(assertAiHostPreserved({},async()=>new Response('{"assets":{"../outside":{"bytes":3,"sha256":"bad"}}}'))).rejects.toThrow('path');});
});

describe('entries with models that outlive the 2027-01-14 OpenAI shutdown',()=>{
 const config=entry=>JSON.parse(readFileSync(new URL(entry.config,import.meta.url),'utf8'));
 const current=AI_HOST_ENTRIES.filter(entry=>entry.path.endsWith('-2026-12')),legacy=AI_HOST_ENTRIES.filter(entry=>entry.legacy);
 it('keeps the four legacy entries and adds one new entry for each, on the same kit and origins',()=>{
  expect(legacy.map(entry=>entry.path)).toEqual(['v0.4.0','v0.4.3','fleet-v0.4.3','slides-v0.4.4']);
  expect(current.map(entry=>entry.path)).toEqual(['python-v0.4.0-2026-12','r-v0.4.3-2026-12','fleet-v0.4.3-2026-12','slides-v0.4.4-2026-12']);
  current.forEach((entry,i)=>{expect(entry.kit).toBe(legacy[i].kit);expect(entry.allowedOrigins).toEqual(legacy[i].allowedOrigins);expect(!!entry.fleet).toBe(!!legacy[i].fleet);});
  expect(new Set(AI_HOST_ENTRIES.map(entry=>entry.path)).size).toBe(AI_HOST_ENTRIES.length);
 });
 it('validates every checked-in config against its entry, and new configs pin no retired model',()=>{
  for(const entry of AI_HOST_ENTRIES)expect(()=>validateAiHost(config(entry),entry.id)).not.toThrow();
  for(const entry of current){
   const models=config(entry).models.map(model=>model.ref);
   expect(models.length).toBeGreaterThan(0);
   expect(models.filter(ref=>RETIRED_MODELS.includes(ref))).toEqual([]);
   const {storagePrefix,routes,name}=config(legacy[current.indexOf(entry)]);
   expect({storagePrefix,routes,name}).toEqual({storagePrefix:config(entry).storagePrefix,routes:config(entry).routes,name:config(entry).name});
  }
  for(const entry of legacy)expect(config(entry).models.every(model=>RETIRED_MODELS.includes(model.ref))).toBe(true);
 });
 it('refuses a retired model in a new entry but keeps legacy entries immutable',()=>{
  const entry=current.find(item=>item.fleet);
  expect(()=>validateAiHost({allowedOrigins:entry.allowedOrigins,models:[{ref:'openai:gpt-4.1-2025-04-14'}]},entry.id)).toThrow('retired');
  expect(()=>validateAiHost({allowedOrigins:FLEET_HOST.allowedOrigins,models:[{ref:'openai:gpt-4.1-2025-04-14'}]},FLEET_HOST.path)).not.toThrow();
  expect(()=>validateAiHost({allowedOrigins:['https://r.hashbin.page']},'python-v0.4.0-2026-12')).toThrow('registry review');
 });
 it('scopes each new policy to its own path, with isolation headers only on the fleet entry',()=>{
  const source='/*\n  Content-Security-Policy: frame-ancestors https://example.invalid\n';
  expect(aiHostVersionHeaders('fleet-v0.4.3-2026-12',source)).toContain('/fleet-v0.4.3-2026-12/*\n');
  expect(aiHostVersionHeaders('fleet-v0.4.3-2026-12',source)).toContain('Cross-Origin-Embedder-Policy: require-corp');
  for(const id of ['python-v0.4.0-2026-12','r-v0.4.3-2026-12','slides-v0.4.4-2026-12'])expect(aiHostVersionHeaders(id,source)).toBe('/'+id+'/*\n  Content-Security-Policy: frame-ancestors https://example.invalid\n');
 });
});
