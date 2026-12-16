// Owner-only build step. Node 22, no dependencies, no keys, no visitor calls.
// Reads paintings.json, writes only public/painting-subjects.json and a private build report.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const database = path.join(root,'data','paintings.json');
const out = path.join(root,'public','painting-subjects.json');
const reportPath = path.join(root,'data','subject-build-report.json');
const read = (p, fallback) => { try { return JSON.parse(fs.readFileSync(p,'utf8')); } catch(e) { if (e.code === 'ENOENT' && fallback !== undefined) return fallback; throw e; } };
const save = (p, data) => { fs.writeFileSync(p+'.tmp',JSON.stringify(data)); fs.renameSync(p+'.tmp',p); };
const sleep = ms => new Promise(r => setTimeout(r,ms));
const norm = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
// Cleveland prose is not a controlled subject index. Extract only common subject terms; review for false matches.
const groups = [
'horse horses horseback horseman horsemen equestrian cavalry pony ponies stallion stallions mare mares foal foals',
'dog dogs hound hounds puppy puppies','cat cats kitten kittens','bird birds eagle eagles parrot parrots crane cranes goose geese duck ducks swan swans peacock peacocks',
'flower flowers blossom blossoms bouquet bouquets rose roses lotus lilies tulip tulips chrysanthemum chrysanthemums',
'moon moonlight moonlit','sun sunset sunrise','star stars','ship ships sailboat sailboats','boat boats rowboat rowboats','river rivers','sea ocean waves','waterfall waterfalls','lake lakes','mountain mountains','tree trees forest forests bamboo pine pines','cloud clouds','snow winter ice','rain storm lightning',
'angel angels cherub cherubs cherubim','dragon dragons','lion lions','tiger tigers','elephant elephants','deer stag stags','bear bears','rabbit rabbits hare hares','fish fishes','butterfly butterflies','insect insects','snake snakes serpent serpents','cow cows cattle bull bulls','sheep lamb lambs goats goat','monkey monkeys','camel camels','donkey donkeys','wolf wolves fox foxes',
'sword swords shield shields armor armour bow arrows spear spears','soldier soldiers warrior warriors battle battles','castle castles palace palaces temple temples church churches bridge bridges tower towers','book books reading','music musical lute violin flute drum drums','fruit apple apples grapes pear pears peach peaches pomegranate pomegranates','vase vases pottery','child children infant infants','woman women','man men','dance dancing dancer dancers','garden gardens','landscape landscapes','portrait portraits'
].map(g=>g.split(' '));
const canonical = new Map(groups.flatMap(g=>g.map(w=>[w,g[0]])));
function extract(text) {
  const words = norm(text).match(/[\p{L}\p{N}]+/gu) || [];
  return [...new Set([...words.filter(w=>canonical.has(w)).flatMap(w=>[w,canonical.get(w)]), ...(/\bstill[ -]life\b/.test(norm(text)) ? ['still life'] : [])])];
}
const labels = new Map();
async function get(url) {
  for(let i=0;i<3;i++) {
    try {
      const res = await fetch(url,{headers:{'User-Agent':'TROY-Subject-Index/1.0 (local art catalogue metadata builder; single sequential client)','Accept':'application/json'},signal:AbortSignal.timeout(20000)});
      if(!res.ok) { const error = new Error('HTTP '+res.status); if(res.status===429) await sleep(5000); throw error; }
      return await res.json();
    } catch(e) { if(i===2) throw e; await sleep(1000*(i+1)); }
  }
}
async function wikiEntities(ids, props) {
  const q = new URLSearchParams({action:'wbgetentities',ids:ids.join('|'),props,format:'json',languages:'en',languagefallback:'1'});
  const d=await get('https://www.wikidata.org/w/api.php?'+q);
  if(d.error || !d.entities) throw new Error(d.error?.code || 'Invalid Wikidata response');
  return d.entities;
}
async function depicts(qid) {
  const entity=(await wikiEntities([qid],'claims'))[qid];
  if(!entity || entity.missing!==undefined) throw new Error('Missing Wikidata entity');
  const ids=[...new Set((entity.claims?.P180||[]).filter(c=>c.rank!=='deprecated').map(c=>c.mainsnak?.datavalue?.value?.id).filter(id=>/^Q\d+$/.test(id||'')))];
  const unknown=ids.filter(id=>!labels.has(id));
  for(let i=0;i<unknown.length;i+=40) {
    const block=unknown.slice(i,i+40); const entities=await wikiEntities(block,'labels|aliases');
    for(const id of block) { const e=entities[id]; labels.set(id,[e?.labels?.en?.value,...(e?.aliases?.en||[]).map(a=>a.value)].filter(Boolean)); }
  }
  return ids.flatMap(id=>labels.get(id)||[]);
}
async function getSubjects(p) {
  const url=String(p.objectURL||'');
  const qid=url.match(/^https?:\/\/(?:www\.)?wikidata\.org\/wiki\/(Q\d+)\/?$/i)?.[1];
  if(qid) return {source:'Wikidata P180',tags:await depicts(qid)};
  if(/^https?:\/\/(?:www\.)?metmuseum\.org\/art\/collection\/search\/\d+\/?$/i.test(url)) {
    const id=url.match(/(\d+)\/?$/)[1];
    const d=await get('https://collectionapi.metmuseum.org/public/collection/v1/objects/'+id);
    if(String(d.objectID)!==id) throw new Error('Unexpected Met record');
    return {source:'Met subject tags',tags:(d.tags||[]).map(t=>t.term).filter(Boolean)};
  }
  if(/^https?:\/\/(?:www\.)?clevelandart\.org\/art\//i.test(url)) {
    const id=p.id-20000000;
    const d=(await get('https://openaccess-api.clevelandart.org/api/artworks/'+id)).data;
    if(!d || Number(d.id)!==id) throw new Error('Unexpected Cleveland record');
    return {source:'Cleveland description keywords (review)',tags:extract(d.description)};
  }
  return {source:'unsupported',tags:[]};
}
async function main() {
  const catalogue=read(database); if(!Array.isArray(catalogue.paintings)||!catalogue.paintings.length) throw new Error('Missing catalogue records');
  const index=read(out,{}), report=read(reportPath,{});
  const active=new Set(catalogue.paintings.map(p=>String(p.id)));
  for(const id of Object.keys(index)) if(!active.has(id)) delete index[id];
  for(const id of Object.keys(report)) if(!active.has(id)) delete report[id];
  let done=0, failures=0, streak=0;
  const checkpoint=()=>{save(out,index);save(reportPath,report);};
  for(const p of catalogue.paintings) {
    const id=String(p.id); done++;
    if(report[id]?.status==='ok' && report[id]?.url===p.objectURL && !process.argv.includes('--refresh')) continue;
    try {
      const result=await getSubjects(p);
      const tags=[...new Set([...(index[id]||[]),...result.tags].map(norm).filter(t=>t.length>0&&t.length<=150))];
      if(tags.length) index[id]=tags;
      report[id]={status:result.source==='unsupported'?'unsupported':result.tags.length?'ok':'empty',source:result.source,url:p.objectURL,addedTags:result.tags.length};
      streak=0;
    } catch(e) { failures++; streak++; report[id]={status:'error',url:p.objectURL,error:String(e.message).slice(0,200)}; }
    if(done%25===0 || streak>=5) {checkpoint(); console.log(`${done}/${catalogue.paintings.length} examined; ${Object.keys(index).length} tagged; ${failures} errors this run`);}
    if(streak>=5) {console.error('Five consecutive requests failed. Saved progress; check internet and rerun.');break;}
    await sleep(350);
  }
  checkpoint();
  const summary={}; for(const r of Object.values(report)) summary[r.status]=(summary[r.status]||0)+1;
  console.log('Index saved:',Object.keys(index).length,'of',catalogue.paintings.length,'paintings have extra tags.',summary,'Unprocessed:',catalogue.paintings.length-Object.keys(report).length);
  if(failures) process.exitCode=1;
}
if(require.main===module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={extract};
