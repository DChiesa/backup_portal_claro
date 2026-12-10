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
window.fetch=cachedFetch;
window.PortalDataCache={version:VERSION,async clear(){await Promise.all([CACHE,...OLD_CACHES].map(x=>caches.delete(x)));meta={};save()},async status(){const cache=await caches.open(CACHE),keys=await cache.keys();return{version:VERSION,items:keys.length,metadata:Object.keys(meta).length,recheckMs:RECHECK_MS,recheckMinutes:RECHECK_MS/60000}},async remove(url){const key=keyFor(url),cache=await caches.open(CACHE);await cache.delete(key,{ignoreVary:true});delete meta[key];save()}};
OLD_CACHES.forEach(x=>caches.delete(x).catch(()=>{}));
})();

/* Version-aware workbook cache, shared across reports. */
(function(){'use strict';
const CACHE='portal-workbooks-v1',PREFIX='portal-wb-meta-v1:',CHECK=5*60*1000;
const inflight=new Map();
const metaKey=(bucket,path)=>PREFIX+bucket+'/'+path;
function readMeta(k){try{return JSON.parse(localStorage.getItem(k)||'null')}catch(_){return null}}
function saveMeta(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(_){}}
function cacheKey(bucket,path,version){return new URL('/__portal_workbook_cache__/'+encodeURIComponent(bucket)+'/'+path.split('/').map(encodeURIComponent).join('/')+'?version='+encodeURIComponent(version),location.origin).href}
async function getBlob(key){try{const c=await caches.open(CACHE),r=await c.match(key);return r?await r.blob():null}catch(_){return null}}
async function saveBlob(key,blob){try{const c=await caches.open(CACHE);await c.put(key,new Response(blob));return true}catch(e){console.warn('[WorkbookCache] Nao foi possivel armazenar:',e);return false}}
function versionOf(o){return [o?.updated_at||'',o?.id||'',o?.metadata?.eTag||o?.metadata?.etag||'',o?.metadata?.size||'',o?.metadata?.lastModified||''].join('|')}
async function remoteVersion(sb,bucket,path){const parts=path.split('/'),name=parts.pop(),folder=parts.join('/');const {data,error}=await sb.storage.from(bucket).list(folder,{limit:1000,offset:0,search:name});if(error)throw error;const file=(data||[]).find(x=>x.name===name&&x.id!==null);if(!file)throw Error('Arquivo nao localizado no Storage: '+bucket+'/'+path);const version=versionOf(file);if(!version.replace(/\|/g,''))throw Error('Metadados de versao indisponiveis');return version}
async function load(sb,bucket,path,options={}){const key=metaKey(bucket,path),old=readMeta(key),now=Date.now(),force=!!options.force;let version='',checked=false;
try{if(!force&&old&&now-old.checkedAt<CHECK){version=old.version;checked=true}else{version=await remoteVersion(sb,bucket,path);checked=true}}catch(error){console.warn('[WorkbookCache] Falha na consulta de versao:',error);if(old){const blob=await getBlob(cacheKey(bucket,path,old.version));if(blob)return {buffer:await blob.arrayBuffer(),fromCache:true,stale:true,version:old.version,error:error.message}}throw error}
const cacheId=cacheKey(bucket,path,version);if(!force){const hit=await getBlob(cacheId);if(hit){saveMeta(key,{version,checkedAt:now});return {buffer:await hit.arrayBuffer(),fromCache:true,stale:false,version}}}
try{const {data,error}=await sb.storage.from(bucket).download(path);if(error)throw error;const blob=data instanceof Blob?data:new Blob([data]);if(blob.size<4)throw Error('Arquivo remoto vazio');await saveBlob(cacheId,blob);saveMeta(key,{version,checkedAt:now});if(old&&old.version!==version){try{const c=await caches.open(CACHE);await c.delete(cacheKey(bucket,path,old.version))}catch(_){}}return {buffer:await blob.arrayBuffer(),fromCache:false,stale:false,version}}
catch(error){if(old){const hit=await getBlob(cacheKey(bucket,path,old.version));if(hit)return {buffer:await hit.arrayBuffer(),fromCache:true,stale:true,version:old.version,error:error.message}}throw error}}
window.PortalWorkbookCache={load,checkIntervalMs:CHECK,async invalidate(bucket,path){const key=metaKey(bucket,path),old=readMeta(key);localStorage.removeItem(key);if(old){try{(await caches.open(CACHE)).delete(cacheKey(bucket,path,old.version))}catch(_){}}}};
})();
