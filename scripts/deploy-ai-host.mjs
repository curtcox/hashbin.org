import {createHash} from 'node:crypto';
import { readFile, mkdir, writeFile, access } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assetInventory } from './deploy-owned-apps.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const AI_HOST = Object.freeze({origin:'https://ai.hashbin.page', version:'0.4.3', allowedOrigins:['https://r.hashbin.page']});

export const FLEET_HOST=Object.freeze({path:'fleet-v0.4.3',kitVersion:'0.4.3',allowedOrigins:["https://gnuplot.hashbin.page", "https://livelier.hashbin.page", "https://audio.hashbin.page", "https://pages.hashbin.page", "https://manim.hashbin.page", "https://apptron.hashbin.page", "https://sheets.hashbin.page", "https://modl.hashbin.page", "https://gripeline.hashbin.page"]});

/** Slidev Online uses the Fragment Kit v0.4.4 client, so it gets its own immutable v0.4.4 entry. */
export const SLIDES_HOST=Object.freeze({path:'slides-v0.4.4',kitVersion:'0.4.4',allowedOrigins:['https://slides.hashbin.page']});

/** Notebook Online uses the Fragment Kit v0.12.1 client, so it gets its own immutable v0.12.1 entry. */
export const NOTEBOOK_HOST=Object.freeze({path:'notebook-v0.12.1',kitVersion:'0.12.1',allowedOrigins:['https://notebook.hashbin.page']});

const PYTHON_ORIGINS=Object.freeze(['https://python.hashbin.page']);

/**
 * OpenAI shut these snapshots down on 2027-01-14 (developers.openai.com/api/docs/deprecations,
 * read 2026-12-13). Legacy entries are immutable and keep them; a new entry may not pin them.
 */
export const RETIRED_MODELS=Object.freeze(['openai:gpt-4.1-mini-2025-04-14','openai:gpt-4.1-2025-04-14','openai:gpt-4o-mini-2024-07-18','openai:gpt-4.1-mini','openai:gpt-4.1','openai:gpt-4o','openai:gpt-4o-mini','openai:gpt-4o-2024-08-06','openai:gpt-4o-2024-11-20']);

/**
 * Every immutable entry, in deployment order. `id` is what validateAiHost and
 * aiHostVersionHeaders take; `path` is the served directory. `kit` names the checkout
 * (current v0.4.3, previous v0.4.0, slides v0.4.4, notebook v0.12.1) whose exact bytes the entry serves.
 */
export const AI_HOST_ENTRIES=Object.freeze([
  {id:'0.4.0',path:'v0.4.0',kit:'previous',config:'ai-host.config.json',allowedOrigins:PYTHON_ORIGINS,legacy:true},
  {id:AI_HOST.version,path:'v'+AI_HOST.version,kit:'current',config:'ai-host-r.config.json',allowedOrigins:AI_HOST.allowedOrigins,legacy:true},
  {id:FLEET_HOST.path,path:FLEET_HOST.path,kit:'current',config:'ai-host-fleet.config.json',allowedOrigins:FLEET_HOST.allowedOrigins,fleet:true,legacy:true},
  {id:SLIDES_HOST.path,path:SLIDES_HOST.path,kit:'slides',config:'ai-host-slides.config.json',allowedOrigins:SLIDES_HOST.allowedOrigins,legacy:true},
  // The next four: same kit bytes and origins as the four above, with OpenAI models that outlive 2027-01-14.
  {id:'python-v0.4.0-2026-12',path:'python-v0.4.0-2026-12',kit:'previous',config:'ai-host-python-2026-12.config.json',allowedOrigins:PYTHON_ORIGINS},
  {id:'r-v0.4.3-2026-12',path:'r-v0.4.3-2026-12',kit:'current',config:'ai-host-r-2026-12.config.json',allowedOrigins:AI_HOST.allowedOrigins},
  {id:'fleet-v0.4.3-2026-12',path:'fleet-v0.4.3-2026-12',kit:'current',config:'ai-host-fleet-2026-12.config.json',allowedOrigins:FLEET_HOST.allowedOrigins,fleet:true},
  {id:'slides-v0.4.4-2026-12',path:'slides-v0.4.4-2026-12',kit:'slides',config:'ai-host-slides-2026-12.config.json',allowedOrigins:SLIDES_HOST.allowedOrigins},
  {id:NOTEBOOK_HOST.path,path:NOTEBOOK_HOST.path,kit:'notebook',config:'ai-host-notebook.config.json',allowedOrigins:NOTEBOOK_HOST.allowedOrigins},
].map(entry=>Object.freeze(entry)));
const KIT_VERSIONS=Object.freeze({previous:'0.4.0',current:AI_HOST.version,slides:SLIDES_HOST.kitVersion,notebook:NOTEBOOK_HOST.kitVersion});
const entryFor=id=>AI_HOST_ENTRIES.find(entry=>entry.id===id);

/** Keep this credential origin separate from editors, previews, accounts and run origins. */
export function validateAiHost(config, version) {
  const entry=entryFor(version);
  if(!entry)throw new Error('AI host requires the registered exact kit version.');
  if(JSON.stringify(config.allowedOrigins)!==JSON.stringify(entry.allowedOrigins))throw new Error('AI host app origins require a registry review.');
  if(!entry.legacy&&(config.models??[]).some(model=>RETIRED_MODELS.includes(model.ref)))throw new Error('A new AI host entry may not pin a retired model.');
}

/** Apply each origin policy only inside its immutable version directory. */
export function aiHostVersionHeaders(version, source) {
  const entry=entryFor(version);
  if(!entry)throw new Error('Unregistered host version.');
  const csp=source.split('\n').find(line=>line.startsWith('  Content-Security-Policy:'));
  if(!csp)throw new Error('Staged host CSP is missing.');
  return '/'+entry.path+'/*\n'+csp+'\n'+(entry.fleet?'  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: require-corp\n  Cross-Origin-Resource-Policy: cross-origin\n':'');
}

/** Every previously published versioned byte must survive a later host deployment. */
export async function assertAiHostPreserved(assets,fetchSource=globalThis.fetch){
  const response=await fetchSource(AI_HOST.origin+'/release.json',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!response.ok||!response.body)throw new Error('Published AI host inventory is unavailable; do not deploy.');
  const reader=response.body.getReader(),chunks=[];let length=0;
  try{for(;;){const{done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>1024*1024){await reader.cancel();throw new Error('Published AI host inventory exceeds its limit.');}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  const previous=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(!previous.assets||typeof previous.assets!=='object'||Array.isArray(previous.assets))throw new Error('Invalid published AI host inventory.');
  let preserved=0;
  for(const[name,entry]of Object.entries(previous.assets)){
    if(name.length>2048||!/^[A-Za-z0-9._/-]+$/.test(name)||name.split('/').some(part=>!part||part==='..'))throw new Error('Invalid published AI host asset path.');
    if(!name.includes('/'))continue; // Root metadata and the scoped header table can grow.
    if(!entry||!Number.isSafeInteger(entry.bytes)||entry.bytes<0||typeof entry.sha256!=='string'||!/^[a-f0-9]{64}$/.test(entry.sha256))throw new Error('Invalid published AI host asset record.');
    const current=assets[name];if(!current||current.bytes!==entry.bytes||current.sha256!==entry.sha256)throw new Error('Published AI host asset is immutable: '+name);
    preserved++;
  }
  if(!preserved)throw new Error('Published AI host inventory has no retained versions.');
  return preserved;
}

/** Stage a new version; preserve every existing version when assembling a later deployment. */
export async function stageAiHostDeployment({kit, previousKit, slidesKit, notebookKit, output=join(root,'build-reports','ai-host'), published=true}={}) {
  if(!kit||!previousKit||!slidesKit||!notebookKit)throw new Error('Exact current, previous, Slidev and Notebook Fragment Kit checkouts are required.');
  kit=resolve(kit);output=resolve(output);
  const current=JSON.parse(await readFile(join(kit,'package.json'),'utf8'));
  if(current.version!==AI_HOST.version)throw new Error('Current AI host requires the registered exact kit version.');
  const previous=JSON.parse(await readFile(join(resolve(previousKit),'package.json'),'utf8'));
  if(previous.version!=='0.4.0')throw new Error('Retain the exact previously deployed kit version.');
  const slides=JSON.parse(await readFile(join(resolve(slidesKit),'package.json'),'utf8'));
  if(slides.version!==SLIDES_HOST.kitVersion)throw new Error('Slidev AI host requires the registered exact kit version.');
  const headers=['/*\n  Strict-Transport-Security: max-age=31536000\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n'];
  const sources={previous:resolve(previousKit),current:kit,slides:resolve(slidesKit),notebook:resolve(notebookKit)};
  for(const entry of AI_HOST_ENTRIES) {
    const source=sources[entry.kit];
    const pkg=JSON.parse(await readFile(join(source,'package.json'),'utf8'));
    if(pkg.version!==KIT_VERSIONS[entry.kit])throw new Error('AI host entry '+entry.path+' requires kit '+KIT_VERSIONS[entry.kit]+'.');
    const config=JSON.parse(await readFile(join(root,'scripts',entry.config),'utf8'));
    validateAiHost(config,entry.id);
    // Exact reviewed release checkout; never execute a remotely supplied module.
    // eslint-disable-next-line no-unsanitized/method, node/no-unsupported-features/es-syntax
    const {verifyManifest,sync}=await import(pathToFileURL(join(source,'tools','vendor-sync.mjs')));
    const pin=await sync({source,target:join(output,'.verified-kit')});
    await verifyManifest(pin,{published});
    const destination=join(output,'public',entry.path);
    try {await access(destination);throw new Error('Version already staged; never overwrite an immutable AI host.');}catch(error){if(error.code!=='ENOENT')throw error;}
    await mkdir(dirname(destination),{recursive:true});
    // eslint-disable-next-line no-unsanitized/method, node/no-unsupported-features/es-syntax
    const {stageAiHost}=await import(pathToFileURL(join(pin,'tools','stage-ai-host.mjs')));
    await stageAiHost({config,output:destination});
    if(entry.fleet){
      await writeFile(join(destination,'fleet-host.mjs'),await readFile(join(root,'scripts/owned-apps/ai-fleet-host.mjs')));
      await writeFile(join(destination,'ai-host-handoff.mjs'),await readFile(join(root,'scripts/owned-apps/ai-host-handoff.mjs')));
      await writeFile(join(destination,'LICENSE-fragment-kit'),await readFile(join(root,'scripts/owned-apps/ai-fleet-host.LICENSE')));
      const html=await readFile(join(destination,'host.html'),'utf8');
      await writeFile(join(destination,'host.html'),html.replace('src="src/ai/host/host.js"','src="fleet-host.mjs"'));
      const inventory=await assetInventory(destination),files=Object.fromEntries(Object.entries(inventory).filter(([name])=>name!=='ai-host-manifest.json').map(([name,entry])=>[name,entry.sha256]));
      await writeFile(join(destination,'ai-host-manifest.json'),JSON.stringify({protocol:1,version:createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0,24),files},null,2)+'\n');
    }
    headers.push(aiHostVersionHeaders(entry.id,await readFile(join(destination,'_headers'),'utf8')));
  }
  // Cloudflare reads only the root header file. Scope every frame policy by version.
  await writeFile(join(output,'public','_headers'),headers.join('\n'));
  const assets=await assetInventory(join(output,'public'));
  const preservedAssets=published?await assertAiHostPreserved(assets):0;
  await writeFile(join(output,'public','release.json'),JSON.stringify({origin:AI_HOST.origin,kitVersion:current.version,kitVersions:['0.4.0',current.version,SLIDES_HOST.kitVersion,NOTEBOOK_HOST.kitVersion],hostEntries:AI_HOST_ENTRIES.map(entry=>entry.path),publishedPinVerified:published,preservedAssets,assets},null,2)+'\n');
  await writeFile(join(output,'wrangler.json'),JSON.stringify({name:'hashbin-ai-host',compatibility_date:'2026-11-08',workers_dev:false,preview_urls:false,routes:[{pattern:'ai.hashbin.page',custom_domain:true}],assets:{directory:'./public',not_found_handling:'none'}},null,2)+'\n');
  return output;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))stageAiHostDeployment({kit:process.argv[2],previousKit:process.argv[3],slidesKit:process.argv[4],notebookKit:process.argv[5]}).then(console.log).catch(error=>{console.error(error.message);process.exitCode=1;});
