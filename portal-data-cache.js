/* Cache persistente compartilhado dos dashboards do portal.
 * Mantem arquivos do Supabase no Cache Storage e revalida a versao remota
 * no maximo uma vez por hora usando HEAD/ETag/Last-Modified.
 */
(()=>{'use strict';
const VERSION='3.0.0';
const CACHE='portal-dados-v3';
const OLD_CACHES=['portal-dados-v1','portal-dados-v2'];
const META='portal_dados_cache_meta_v3';
const RECHECK_MS=60*60*1000; // 1 hora
const pending=new Map();
const nativeFetch=window.fetch.bind(window);
let meta={};
try{meta=JSON.parse(localStorage.getItem(META)||'{}')||{}}catch(_){meta={}}
const save=()=>{try{localStorage.setItem(META,JSON.stringify(meta))}catch(_){}};
function isStorage(url){return /\.supabase\.co\/storage\/v1\/object\//i.test(url)&&!/\/list(?:\?|\/|$)/i.test(url)}
function keyFor(url){const u=new URL(url,location.href);['_ts','ts','t','v','nocache','cacheBust','token'].forEach(k=>u.searchParams.delete(k));u.hash='';return u.origin+u.pathname+(u.searchParams.toString()?'?'+u.searchParams:'')}
function validators(headers){return{etag:headers.get('etag')||'',modified:headers.get('last-modified')||'',length:headers.get('content-length')||''}}
function sameVersion(a,b){if(!a||!b)return false;if(a.etag&&b.etag)return a.etag===b.etag;if(a.modified&&b.modified)return a.modified===b.modified&&(!a.length||!b.length||a.length===b.length);return false}
async function remoteVersion(req){const headers=new Headers(req.headers);headers.delete('range');const probe=new Request(req.url,{method:'HEAD',headers,credentials:req.credentials,mode:req.mode,redirect:req.redirect,referrer:req.referrer,referrerPolicy:req.referrerPolicy,cache:'no-store'});const response=await nativeFetch(probe);if(!response.ok)throw new Error('HEAD '+response.status);return validators(response.headers)}
async function store(cache,key,response){await cache.put(key,response.clone());const v=validators(response.headers);meta[key]={...v,checkedAt:Date.now(),savedAt:Date.now()};save()}
async function cachedFetch(input,init={}){
 const req=input instanceof Request?input:new Request(input,init);
 if(req.method!=='GET'||!isStorage(req.url)||init.__semCachePortal)return nativeFetch(input,init);
 const key=keyFor(req.url);
 if(pending.has(key))return(await pending.get(key)).clone();
 const job=(async()=>{
  const cache=await caches.open(CACHE),hit=await cache.match(key,{ignoreVary:true,ignoreSearch:false}),info=meta[key]||null;
  if(hit){
   if(info&&Date.now()-(info.checkedAt||0)<RECHECK_MS)return hit.clone();
   try{
    const remote=await remoteVersion(req);
    if(sameVersion(info,remote)){meta[key]={...info,...remote,checkedAt:Date.now()};save();return hit.clone()}
    if(!remote.etag&&!remote.modified){meta[key]={...info,checkedAt:Date.now()};save();return hit.clone()}
   }catch(error){console.warn('[PortalDataCache] Validacao remota indisponivel; usando cache local.',error);return hit.clone()}
  }
  const response=await nativeFetch(req,{cache:'no-store'});if(response.ok)await store(cache,key,response);return response;
 })();
 pending.set(key,job);try{return(await job).clone()}finally{pending.delete(key)}
}
window.fetch=function(input,init){
    const force=new URLSearchParams(location.search).has('at1_force_refresh');
    if(force){
      const req=input instanceof Request?new Request(input,init):new Request(input,init);
      if(req.method==='GET' && /\.supabase\.co\/storage\/v1\/object\//i.test(req.url) && /\/diario_at1\.xlsx(?:\?|$)/i.test(req.url)){
        const url=new URL(req.url);url.searchParams.set('_portal_fresh',String(Date.now()));
        return nativeFetch(new Request(url.href,req),{cache:'no-store'});
      }
    }
    return nativeFetch(input,init);
  };
window.PortalDataCache={version:VERSION,async clear(){await Promise.all([CACHE,...OLD_CACHES].map(x=>caches.delete(x)));meta={};save()},async status(){const cache=await caches.open(CACHE),keys=await cache.keys();return{version:VERSION,items:keys.length,metadata:Object.keys(meta).length,recheckMs:RECHECK_MS,recheckMinutes:RECHECK_MS/60000}},async remove(url){const key=keyFor(url),cache=await caches.open(CACHE);await cache.delete(key,{ignoreVary:true});delete meta[key];save()}};
OLD_CACHES.forEach(x=>caches.delete(x).catch(()=>{}));
})();

/* Shared workbook cache. Remote metadata is checked before downloading. */
(function(){'use strict';
const CACHE='portal-workbooks-v5', PREFIX='portal-wb-v5:',CHECK=5*60*1000;
const pending=new Map();
function key(bucket,path){return PREFIX+bucket+'/'+path}
function read(k){try{return JSON.parse(localStorage.getItem(k)||'null')}catch{return null}}
function save(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(_){}}
function requestKey(bucket,path){return new URL('/__portal_wb_v5__/'+encodeURIComponent(bucket)+'/'+path.split('/').map(encodeURIComponent).join('/'),location.origin).href}
async function blobFromCache(k){try{return (await (await caches.open(CACHE)).match(k))?.blob()||null}catch{return null}}
async function cachePut(k,blob){try{await (await caches.open(CACHE)).put(k,new Response(blob));return true}catch(e){console.warn('[WorkbookCache] Cache indisponivel:',e);return false}}
function versionOf(d){if(!d)return '';return [d.updated_at||d.updatedAt||'',d.id||'',d.etag||d.eTag||d.metadata?.eTag||'',d.size||d.metadata?.size||'',d.last_modified||d.lastModified||''].join('|')}
async function probe(sb,bucket,path){
  // Prefer object metadata. If unavailable, fall back to the folder listing.
  let firstError;
  try {
    const {data,error}=await sb.storage.from(bucket).info(path);
    if(error)throw error;
    const v=versionOf(data);
    if(v.replace(/\|/g,''))return v;
    throw new Error('Metadados de versao vazios');
  } catch(e){firstError=e}
  const parts=path.split('/'),name=parts.pop(),folder=parts.join('/');
  try {
    const {data,error}=await sb.storage.from(bucket).list(folder,{limit:1000,search:name});
    if(error)throw error;
    const item=(data||[]).find(x=>x.name===name);
    if(!item)throw new Error('Arquivo nao encontrado na listagem');
    const v=versionOf(item);
    if(!v.replace(/\|/g,''))throw new Error('Metadados de versao vazios na listagem');
    return v;
  } catch(e){throw new Error('Falha ao consultar versao remota: '+firstError.message+' / '+e.message)}
}
async function load(sb,bucket,path,options={}){
  const force=!!options.force || (bucket==='atual'&&path==='diario_at1.xlsx'&&new URLSearchParams(location.search).has('at1_force_refresh'));
  const k=key(bucket,path),pendingKey=k+(force?':force':':normal');
  if(pending.has(pendingKey))return pending.get(pendingKey).then(r=>({...r,buffer:r.buffer.slice(0)}));
  const job=(async()=>{
    const old=read(k),now=Date.now(),cached=force?null:await blobFromCache(requestKey(bucket,path));
    let version='',verified=false,probeError=null;
    try{version=await probe(sb,bucket,path);verified=true}
    catch(e){probeError=e;console.warn('[WorkbookCache] Versao remota indisponivel; tentando download:',e)}
    if(cached&&verified&&old?.version===version){
      save(k,{...old,version,checkedAt:now});
      return {buffer:await cached.arrayBuffer(),fromCache:true,stale:false,version};
    }
    try{
      const {data,error}=await sb.storage.from(bucket).download(path);
      if(error)throw error;
      const blob=data instanceof Blob?data:new Blob([data]);
      if(blob.size<4)throw new Error('Excel vazio');
      await cachePut(requestKey(bucket,path),blob);
      save(k,{version:verified?version:'unverified-'+now,checkedAt:verified?now:0,savedAt:now});
      return {buffer:await blob.arrayBuffer(),fromCache:false,stale:!verified,version:verified?version:'',warning:probeError?.message||''};
    }catch(error){
      if(cached&&!force)return {buffer:await cached.arrayBuffer(),fromCache:true,stale:true,version:old?.version||'',error:error.message};
      throw error;
    }
  })();
  pending.set(pendingKey,job);
  try{return await job}finally{pending.delete(pendingKey)}
}
window.PortalWorkbookCache={load,checkIntervalMs:CHECK,async invalidate(bucket,path){localStorage.removeItem(key(bucket,path));try{await (await caches.open(CACHE)).delete(requestKey(bucket,path))}catch(_){}}};
})();
