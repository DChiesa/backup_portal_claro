(function(){
'use strict';
const $=id=>document.getElementById(id);
const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase();
const esc=v=>String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const fmtInt=v=>Number(v||0).toLocaleString('pt-BR');
const fmtPct=(v,d=2)=>Number(v||0).toFixed(d).replace('.',',')+'%';
const SUPABASE_URL='https://losklyhtdahljgpvscqk.supabase.co';
const SUPABASE_KEY='sb_publishable_cW8Ol7vL0b5OmA3y7ND48A_anc7bUAp';
const BUCKET='atual';
const CURRENT_FOLDER='';
const CURRENT_NAME='analitico_unificado.xlsx';
const CURRENT_PATH=CURRENT_NAME;
const HISTORY_FOLDER='historico';
const HISTORY_RE=/^dashboard_at1_historico_(\d{4})\.(\d{2})\.xlsx$/i;
const REFRESH_MS=5*60*1000;
const FILE_CACHE_DB='at1_dashboard_file_cache_v12';
const FILE_CACHE_STORE='workbooks';
let currentObjectVersion='';
let loadedObjectVersion='';
let codigoIndex=new Map();
const METAS={TOTAL:.024,GPON:.014,HFC:.024,HIBRIDO:.035};
let sb=null,chart=null,refreshTimer=null;
let state={analitico:[],base:[],historico:[],codigos:[],contractMode:'top',baixaMode:'code',baixaStatus:'all',nodeStatus:'exec',summaryNode:'TODOS',expandedNodes:new Set(),city:'BAGE',type:'TOTAL',start:'',end:'',node:'TODOS',baixa:'TODOS',file:null,sourceKind:'current',catalog:[]};
const MONTHS=['JANEIRO','FEVEREIRO','MARÇO','ABRIL','MAIO','JUNHO','JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];
function removeDuplicatePortalBanners(){
  try{
    if(window.self===window.top||!window.parent?.document)return;
    const doc=window.parent.document,frames=[...doc.querySelectorAll('iframe')],mine=frames.find(f=>f.contentWindow===window);
    if(!mine)return;
    const candidates=[...doc.body.children].filter(el=>el!==mine&&!el.contains(mine));
    const banners=candidates.filter(el=>{const t=(el.textContent||'').replace(/\s+/g,' ').trim().toUpperCase();return t.includes('PORTAL DE INDICADORES')&&t.includes('SERVIÇOS TÉCNICOS')});
    /* Preserve portal shell and parent banners. */
  }catch(_){/* origem diferente: nenhuma alteração no portal-pai */}
}
function enforceFastPortalLayout(){
  removeDuplicatePortalBanners();
  let style=document.getElementById('at1-fast-portal-style');
  if(!style){style=document.createElement('style');style.id='at1-fast-portal-style';style.textContent='.source{display:none!important}.date-legacy{display:none!important}.toolbar{grid-template-columns:repeat(6,minmax(120px,1fr))!important}.portal-duplicate-hidden{display:none!important}@media(max-width:1100px){.toolbar{grid-template-columns:repeat(3,1fr)!important}}@media(max-width:650px){.toolbar{grid-template-columns:repeat(2,1fr)!important}}';document.head.appendChild(style)}
  document.querySelectorAll('.source').forEach(e=>e.style.setProperty('display','none','important'));
  ['fStart','fEnd'].forEach(id=>$(id)?.closest('.field')?.classList.add('date-legacy'));
  const root=$('dashboardRoot');
  [...document.body.children].forEach(el=>{if(el===root||el.contains(root)||el.tagName==='SCRIPT'||el.id==='standaloneNav')return;const t=(el.textContent||'').replace(/\s+/g,' ').trim().toUpperCase();if(el.id==='claroReportShell')return;});
}
function applySelectedMonth(value,doRender=true){if(!value)return;const [y,m]=value.split('-').map(Number);state.start=`${y}-${String(m).padStart(2,'0')}-01`;state.end=`${y}-${String(m).padStart(2,'0')}-${String(new Date(y,m,0).getDate()).padStart(2,'0')}`;if($('fStart'))$('fStart').value=state.start;if($('fEnd'))$('fEnd').value=state.end;if(doRender&&state.analitico.length)render()}
function setupMonthSelector(){
  enforceFastPortalLayout();let sel=$('fMonth');
  if(!sel){const start=$('fStart')?.closest('.field');if(!start)return;const field=document.createElement('div');field.className='field';field.innerHTML='<label>MÊS</label><select id="fMonth" aria-label="Selecionar mês"></select>';start.parentElement.insertBefore(field,start);sel=$('fMonth')}
  const months=[...new Set(state.analitico.map(rowDate).filter(Boolean).map(d=>`${d.y}-${String(d.m).padStart(2,'0')}`))].sort(),previous=sel.value;
  sel.innerHTML=months.map(v=>{const [y,m]=v.split('-').map(Number);return `<option value="${v}">${MONTHS[m-1]}/${y}</option>`}).join('');sel.value=months.includes(previous)?previous:(months.at(-1)||'');sel.onchange=e=>applySelectedMonth(e.target.value,true);applySelectedMonth(sel.value,false);
}
function postPortal(type,text){try{parent.postMessage({source:'portal-panel',type,page:'dashboard_at1_historico.html',text},location.origin)}catch(_){}}
function setStatus(text,kind=''){if($('status'))$('status').textContent=text;if($('statusbar'))$('statusbar').className='statusbar '+kind;postPortal(kind==='err'?'error':kind==='ok'?'ok':'loading',text)}
function humanError(e){const raw=String(e?.message||e||'Erro desconhecido');if(/401|jwt|unauthorized|session/i.test(raw))return'Sessão não autorizada pelo Supabase. Entre novamente pelo portal.';if(/403|row-level|rls|policy/i.test(raw))return'Acesso negado pela política SELECT do Storage para o bucket '+BUCKET+'.';if(/404|not found|object not found/i.test(raw))return'Objeto não encontrado no bucket '+BUCKET+'. Caminho solicitado: '+(state.file||CURRENT_PATH)+'.';return raw}
function timeout(promise,ms,label){return Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Tempo excedido em '+label)),ms))])}
function getField(r,names){const keys=Object.keys(r||{});for(const name of names){const k=keys.find(x=>norm(x)===norm(name));if(k!==undefined)return r[k]}return''}
function num(v){if(v==null||v==='')return 0;if(typeof v==='number')return v;let s=String(v).trim().replace(/\s/g,'').replace('%','');if(s.includes(',')&&s.includes('.'))s=s.replace(/\./g,'').replace(',','.');else if(s.includes(','))s=s.replace(',','.');return Number(s)||0}
function mk(y,m,d){return{y,m,d,key:`${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`}}
function dateParts(v){if(v==null||v==='')return null;if(v instanceof Date&&!isNaN(v))return mk(v.getFullYear(),v.getMonth()+1,v.getDate());if(typeof v==='number'&&!isNaN(v)){const d=new Date(Math.round((v-25569)*864e5));return mk(d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate())}let s=String(v).trim(),m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);if(m)return mk(+m[1],+m[2],+m[3]);m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);if(m)return mk(+m[3],+m[2],+m[1]);const d=new Date(s);return isNaN(d)?null:mk(d.getFullYear(),d.getMonth()+1,d.getDate())}
function city(r){return norm(getField(r,['MUNICIPIO','MUNICÍPIO','CIDADE','CIDADE BASE']))}
function node(r){return String(getField(r,['CD_NODE','NODE'])).trim()}
function baixa(r){return String(getField(r,['CD_BAIXA','CODIGO_BAIXA','CÓDIGO DE BAIXA','COD BAIXA'])).trim()}
function parceira(r){return String(getField(r,['NM_EMPRESA_EXECUCAO','EMPRESA_EXECUCAO','PARCEIRA'])).trim()||'SEM PARCEIRA'}
function codigoInfo(code){const key=norm(code),row=codigoIndex.get(key);return{name:row?String(getField(row,['NOME DO CÓDIGO','NOME DO CODIGO'])).trim():'',group:row?String(getField(row,['GRUPO DO CODIGO','GRUPO BAIXA','GRUPO'])).trim():'SEM GRUPO'}}
function baixaNome(r){const c=baixa(r),i=codigoInfo(c);return i.name||c||'-'}
function baixaGrupo(r){return codigoInfo(baixa(r)).group||'SEM GRUPO'}
/* ALTERACAO: produto separado prioritariamente e exclusivamente por DSC_SEG_PRODUTO quando a coluna existe. */
function tipo(r){const keys=Object.keys(r||{}),segProdutoKey=keys.find(k=>norm(k)==='DSC_SEG_PRODUTO');const raw=segProdutoKey?String(r[segProdutoKey]??''):getField(r,['DSC_SEGMENTACAO']),v=norm(raw);if(v==='GPON')return'GPON';if(v==='HFC')return'HFC';if(v==='HIBRIDO'||v==='HIBRIDO')return'HIBRIDO';return v}
function statusOS(r){return norm(getField(r,['NM_STATUS_OS']))}
function expurgo(r){return norm(getField(r,['EXPURGO_AT1']))}
/* ALTERACAO: mesma unidade de contagem da tabela dinamica: Contagem de NR_CONTRATO. */
function contrato(r){return String(getField(r,['NR_CONTRATO','NUMERO_CONTRATO','NÚMERO CONTRATO','CONTRATO'])).trim()}
function hasContrato(r){return contrato(r)!==''}
function generated(r){return dateParts(getField(r,['DATA','Data_nota','DATA_NOTA','DT_ABERTURA']))}
function executed(r){return dateParts(getField(r,['DT_FIM_EXECUCAO']))}
function rowDate(r){return generated(r)||executed(r)}
function isAT1(r){return hasContrato(r)&&statusOS(r)==='EXECUTADA'&&expurgo(r)==='NAO'}
function isG1(r){return hasContrato(r)&&['EXECUTADA','CANCELADA'].includes(statusOS(r))}
/* ALTERACAO: GERADAS segue a tabela dinamica: executadas sem expurgo + canceladas, contando NR_CONTRATO preenchido. */
function isGerada(r){return hasContrato(r)&&((statusOS(r)==='EXECUTADA'&&expurgo(r)==='NAO')||statusOS(r)==='CANCELADA')}
function matches(r,detail=true){const d=rowDate(r);return city(r)===state.city&&(state.type==='TOTAL'||tipo(r)===state.type)&&(!detail||((!state.start||d?.key>=state.start)&&(!state.end||d?.key<=state.end)&&(state.node==='TODOS'||node(r)===state.node)&&(state.baixa==='TODOS'||baixa(r)===state.baixa)))}
/* V10: base mensal lida pela linha 2 da aba base, com datas Excel convertidas. */
function parseBase(ws){
  if(!ws)return[];
  const data=XLSX.utils.sheet_to_json(ws,{header:1,defval:'',raw:true});
  if(data.length<3)return[];
  const head=data[1]||[],out=[];
  for(let r=2;r<data.length;r++){
    const row=data[r]||[],cid=norm(row[0]),prod=norm(row[1]);
    if(!cid||!prod)continue;
    const bases={};
    for(let c=2;c<head.length;c++){
      const d=dateParts(head[c]);if(!d)continue;
      const key=`${d.y}-${String(d.m).padStart(2,'0')}`;
      const value=num(row[c]);
      bases[key]=value;
    }
    out.push({city:cid,type:prod,valueByMonth:bases});
  }
  return out;
}
function selectedPeriod(){
  const d=dateParts(state.start)||dateParts(state.end);
  if(d)return{y:d.y,m:d.m,days:new Date(d.y,d.m,0).getDate(),last:1};
  return period(state.analitico);
}
function latestDataPeriod(){
  const ds=state.analitico.map(rowDate).filter(Boolean).sort((a,b)=>a.key.localeCompare(b.key));
  const d=ds.at(-1);return d?{y:d.y,m:d.m,key:`${d.y}-${String(d.m).padStart(2,'0')}`} : null;
}
function baseValue(p){
  const key=`${p.y}-${String(p.m).padStart(2,'0')}`,cid=state.city,prod=norm(state.type);
  if(prod!=='TOTAL'){
    const row=state.base.find(r=>r.city===cid&&r.type===prod);
    return row?num(row.valueByMonth[key]):0;
  }
  const totalRow=state.base.find(r=>r.city===cid&&r.type==='TOTAL');
  const officialTotal=totalRow?num(totalRow.valueByMonth[key]):0;
  if(officialTotal>0)return officialTotal;
  return state.base.filter(r=>r.city===cid&&r.type!=='TOTAL').reduce((acc,r)=>acc+num(r.valueByMonth[key]),0);
}
function parseHistorico(ws){
  if(!ws)return[];
  const data=XLSX.utils.sheet_to_json(ws,{header:1,defval:'',raw:true});
  if(data.length<3)return[];
  const title=data[0]||[],head=data[1]||[],out=[];
  const blocks=[];
  for(let c=0;c<title.length;c++){const t=norm(title[c]);if(t.includes('AT1'))blocks.push({kind:'AT1',start:c});if(t.includes('G1'))blocks.push({kind:'G1',start:c})}
  if(!blocks.length)blocks.push({kind:'AT1',start:3},{kind:'G1',start:15});
  for(let i=0;i<blocks.length;i++){blocks[i].end=(blocks[i+1]?.start??head.length)-1}
  for(let r=2;r<data.length;r++){const row=data[r]||[],cid=norm(row[0]),prod=norm(row[1]);if(!cid||!prod)continue;for(const b of blocks){for(let c=b.start;c<=b.end;c++){const mes=String(head[c]??'').trim();if(!/^\d{2}\/\d{2}$/.test(mes))continue;const val=num(row[c]);if(row[c]===''||row[c]==null)continue;out.push({city:cid,type:prod==='TOTAL'?'TOTAL':prod,metric:b.kind,month:mes,value:val})}}}
  return out
}
function historicoValue(metric,p){
  const monthKey=`${String(p.m).padStart(2,'0')}/${String(p.y).slice(-2)}`;
  const prod=state.type==='TOTAL'?'TOTAL':norm(state.type);
  const row=state.historico.find(x=>x.metric===metric&&x.city===state.city&&x.type===prod&&x.month===monthKey);
  return row?row.value:null
}
function period(rows){const ds=rows.map(rowDate).filter(Boolean).sort((a,b)=>a.key.localeCompare(b.key));const p=ds.at(-1)||mk(new Date().getFullYear(),new Date().getMonth()+1,1);return{y:p.y,m:p.m,days:new Date(p.y,p.m,0).getDate(),last:Math.max(1,...ds.filter(x=>x.y===p.y&&x.m===p.m).map(x=>x.d))}}
function fillSelect(id,values,current,all){const e=$(id);e.innerHTML=`<option value="TODOS">${all}</option>`+values.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join('');e.value=values.includes(current)?current:'TODOS';return e.value}
function cityProducts(cid){
  const allowed=['TOTAL','GPON','HFC','HIBRIDO'];
  const found=new Set();
  state.base.filter(r=>r.city===cid).forEach(r=>{const t=norm(r.type);if(allowed.includes(t))found.add(t)});
  state.analitico.filter(r=>city(r)===cid).forEach(r=>{const t=tipo(r);if(allowed.includes(t))found.add(t)});
  const technologies=allowed.filter(t=>t!=='TOTAL'&&found.has(t));
  if(technologies.length===1&&technologies[0]==='GPON')return['GPON'];
  return allowed.filter(t=>found.has(t)||(t==='TOTAL'&&technologies.length>1));
}
function syncProductSelect(){
  const options=cityProducts(state.city),onlyGpon=options.length===1&&options[0]==='GPON';
  if(onlyGpon||!options.includes(state.type))state.type=onlyGpon?'GPON':(options.includes('TOTAL')?'TOTAL':(options[0]||'GPON'));
  $('fType').innerHTML=options.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join('');
  $('fType').value=state.type;
}
function populate(){const cities=[...new Set(state.analitico.map(city).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'));$('fCity').innerHTML=cities.map(v=>`<option>${esc(v)}</option>`).join('');if(!cities.includes(state.city))state.city=cities[0]||'BAGE';$('fCity').value=state.city;syncProductSelect();const baseRows=state.analitico.filter(r=>city(r)===state.city&&(state.type==='TOTAL'||tipo(r)===state.type));state.node=fillSelect('fNode',[...new Set(baseRows.map(node).filter(Boolean))].sort(),state.node,'TODOS OS NODES');state.baixa=fillSelect('fBaixa',[...new Set(baseRows.filter(r=>state.node==='TODOS'||node(r)===state.node).map(baixa).filter(Boolean))].sort(),state.baixa,'TODOS OS CÓDIGOS');$('fStart').value=state.start;$('fEnd').value=state.end}
function top(rows,getter,dateGetter,p,limit=20,only){const map=new Map();for(const r of rows){if(only&&!only(r))continue;const k=getter(r),d=dateGetter(r)||rowDate(r);if(!k||!d||d.y!==p.y||d.m!==p.m)continue;if(!map.has(k))map.set(k,{label:k,total:0,days:{}});const o=map.get(k);o.total++;o.days[d.d]=(o.days[d.d]||0)+1}return[...map.values()].sort((a,b)=>b.total-a.total||a.label.localeCompare(b.label)).slice(0,limit)}
function heat(id,label,items,p,total,baseAt1=0,showAt1=false){let h=`<table class="heat"><thead><tr><th>${label}</th>`;for(let d=1;d<=p.days;d++)h+=`<th>${d}</th>`;h+='<th>TOTAL</th><th>%</th>'+(showAt1?'<th>% / AT1</th>':'')+'</tr></thead><tbody>';for(const x of items){h+=`<tr><td class="label">${esc(x.label)}</td>`;for(let d=1;d<=p.days;d++){const v=x.days[d]||0,c=v===0?'c0':v===1?'c1':v<=3?'c2':v<=5?'c3':'c4';h+=`<td class="${c}">${v||''}</td>`}h+=`<td>${x.total}</td><td>${fmtPct(total?x.total/total*100:0)}</td>`+(showAt1?`<td>${fmtPct(baseAt1?x.total/baseAt1*100:0)} p.p.</td>`:'')+'</tr>'}if(!items.length)h+=`<tr><td colspan="${p.days+3+(showAt1?1:0)}">Sem dados para o filtro selecionado.</td></tr>`;$(id).innerHTML=h+'</tbody></table>'}


/* V13: controles locais sem alterar os filtros globais. */
function ensureV13UI(){
 const main=document.querySelector('#dashboardRoot main.main');if(!main)return;
 if(!$('at1-v13-style')){const s=document.createElement('style');s.id='at1-v13-style';s.textContent=`.panel.at1-collapsed > :not(.at1-panel-heading){display:none!important}.at1-panel-heading{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px}.at1-panel-heading h2{margin:0}.at1-collapse{border:1px solid #d0d5dd;border-radius:5px;background:#fff;color:#667085;font-size:10px;padding:3px 7px;cursor:pointer}.at1-collapse:focus-visible,.node-expand:focus-visible{outline:2px solid #d00000;outline-offset:2px}.summary-node-field{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:bold}.summary-node-field select{max-width:200px;min-width:110px;border:1px solid #98a2b3;border-radius:5px;background:#fff;padding:5px;font-size:11px}.node-expand{border:0;background:transparent;color:#344054;cursor:pointer;font-weight:bold;font-size:11px;text-align:left}.node-child .label{padding-left:18px!important;font-weight:500!important;min-width:190px;white-space:normal}.node-child .node-badge{font-size:9px;color:#fff;background:#2563eb;border-radius:3px;padding:2px 4px;margin-right:4px}.node-child .node-badge.cancel{background:#667085}.node-child .node-badge.generated{background:#b54708}.node-actions{display:flex;gap:5px;flex-wrap:wrap}.node-actions .btn{height:28px;font-size:10px;padding:0 9px}@media(max-width:650px){.summary-node-field select{max-width:130px}}`;document.head.appendChild(s)}
 main.querySelectorAll('.panel').forEach((panel,i)=>{
  if(panel.querySelector('#chart'))return;
  if(panel.dataset.at1CollapseReady)return;
  const head=panel.querySelector(':scope > .panel-head');let heading=head;
  if(!heading){const h=panel.querySelector(':scope > h2');if(!h)return;heading=document.createElement('div');heading.className='at1-panel-heading';panel.insertBefore(heading,h);heading.appendChild(h)}else head.classList.add('at1-panel-heading');
  const button=document.createElement('button');button.type='button';button.className='at1-collapse';button.textContent='− Recolher';button.setAttribute('aria-expanded','true');button.setAttribute('aria-label','Recolher card');heading.appendChild(button);
  button.addEventListener('click',()=>{const closed=panel.classList.toggle('at1-collapsed');button.textContent=closed?'+ Exibir':'− Recolher';button.setAttribute('aria-expanded',String(!closed));button.setAttribute('aria-label',closed?'Exibir card':'Recolher card')});panel.dataset.at1CollapseReady='1';
 });
 const detail=$('detail')?.closest('.panel');if(detail&&!$('summaryNode')){const heading=detail.querySelector('.at1-panel-heading');const label=document.createElement('label');label.className='summary-node-field';label.textContent='NODE ';const sel=document.createElement('select');sel.id='summaryNode';sel.setAttribute('aria-label','Filtrar somente o resumo por node');label.appendChild(sel);heading.insertBefore(label,heading.querySelector('.at1-collapse'));sel.addEventListener('change',()=>{state.summaryNode=sel.value;renderSummaryDetail()})}
 const panel=$('nodeHeat')?.closest('.panel');if(panel&&!$('nodeExec')){const heading=panel.querySelector('.at1-panel-heading');const actions=document.createElement('div');actions.className='node-actions';actions.innerHTML='<button type="button" class="btn active" id="nodeExec">EXECUTADAS</button><button type="button" class="btn secondary" id="nodeGenerated">GERADAS</button><button type="button" class="btn secondary" id="nodeCancel">CANCELADAS</button>';heading.insertBefore(actions,heading.querySelector('.at1-collapse'));[['nodeExec','exec'],['nodeGenerated','generated'],['nodeCancel','cancel']].forEach(([id,v])=>$(id).addEventListener('click',()=>{state.nodeStatus=v;state.expandedNodes.clear();renderNodeDaily()}));$('nodeHeat').addEventListener('click',e=>{const btn=e.target.closest('.node-expand');if(!btn)return;const n=btn.dataset.node;if(state.expandedNodes.has(n))state.expandedNodes.delete(n);else state.expandedNodes.add(n);renderNodeDaily()})}
}
function renderSummaryDetail(){
 const all=state.analitico.filter(r=>matches(r,true));const available=[...new Set(all.map(node).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'));const sel=$('summaryNode');if(sel){const old=state.summaryNode;sel.innerHTML='<option value="TODOS">TODOS OS NODES</option>'+available.map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('');state.summaryNode=available.includes(old)?old:'TODOS';sel.value=state.summaryNode}
 const rows=all.filter(r=>state.summaryNode==='TODOS'||node(r)===state.summaryNode),p=selectedPeriod();$('mReg').textContent=fmtInt(rows.length);$('mNodes').textContent=fmtInt(new Set(rows.map(node).filter(Boolean)).size);$('mBaixas').textContent=fmtInt(new Set(rows.map(baixa).filter(Boolean)).size);$('mAt1').textContent=fmtInt(rows.filter(r=>{const d=executed(r);return isAT1(r)&&d&&d.y===p.y&&d.m===p.m}).length);
 const map=new Map();for(const r of rows){const n=node(r)||'-',b=baixa(r)||'-',k=n+'|'+b;if(!map.has(k))map.set(k,{n,b,total:0,at1:0,g1:0});const o=map.get(k);o.total++;if(isAT1(r))o.at1++;if(isGerada(r))o.g1++}
 let h='<table><thead><tr><th>NODE</th><th>CÓD. BAIXA</th><th>TOTAL</th><th>AT1</th><th>G1</th></tr></thead><tbody>';for(const o of [...map.values()].sort((a,b)=>b.total-a.total).slice(0,30))h+=`<tr><td>${esc(o.n)}</td><td>${esc(o.b)}</td><td>${o.total}</td><td>${o.at1}</td><td>${o.g1}</td></tr>`;$('detail').innerHTML=h+(map.size?'':'<tr><td colspan="5">Sem dados.</td></tr>')+'</tbody></table>';
}
function renderNodeDaily(){
 const rows=state.analitico.filter(r=>matches(r,true)),p=selectedPeriod(),mode=state.nodeStatus;
 const predicate=mode==='exec'?isAT1:mode==='cancel'?(r=>hasContrato(r)&&statusOS(r)==='CANCELADA'):isGerada;
 const dateFn=mode==='exec'?executed:rowDate;
 const groups=new Map();for(const r of rows){if(!predicate(r))continue;const d=dateFn(r);if(!d||d.y!==p.y||d.m!==p.m)continue;const n=node(r)||'-',code=baixa(r)||'-';if(!groups.has(n))groups.set(n,{label:n,total:0,days:{},codes:new Map()});const g=groups.get(n);g.total++;g.days[d.d]=(g.days[d.d]||0)+1;if(!g.codes.has(code))g.codes.set(code,{label:code,name:baixaNome(r),total:0,days:{}});const c=g.codes.get(code);c.total++;c.days[d.d]=(c.days[d.d]||0)+1}
 const list=[...groups.values()].sort((a,b)=>b.total-a.total||a.label.localeCompare(b.label)).slice(0,20),total=[...groups.values()].reduce((s,x)=>s+x.total,0),base=baseValue(p);
 [['nodeExec','exec'],['nodeGenerated','generated'],['nodeCancel','cancel']].forEach(([id,v])=>{if($(id))$(id).className='btn '+(mode===v?'active':'secondary')});
 let h='<table class="heat"><thead><tr><th>NODE / CÓDIGO</th>';for(let d=1;d<=p.days;d++)h+=`<th>${d}</th>`;h+='<th>TOTAL</th><th>%</th><th>% / AT1</th></tr></thead><tbody>';
 function row(x,label,child=false){h+=`<tr class="${child?'node-child':''}"><td class="label">${label}</td>`;for(let d=1;d<=p.days;d++){const v=x.days[d]||0,c=v===0?'c0':v===1?'c1':v<=3?'c2':v<=5?'c3':'c4';h+=`<td class="${c}">${v||''}</td>`}h+=`<td>${x.total}</td><td>${fmtPct(total?x.total/total*100:0)}</td><td>${fmtPct(base?x.total/base*100:0)} p.p.</td></tr>`}
 for(const g of list){const expanded=state.expandedNodes.has(g.label);row(g,`<button type="button" class="node-expand" data-node="${esc(g.label)}" aria-expanded="${expanded}">${expanded?'▾':'▸'} ${esc(g.label)}</button>`);if(expanded){const codes=[...g.codes.values()].sort((a,b)=>b.total-a.total||a.label.localeCompare(b.label));for(const c of codes){const badge=mode==='exec'?'EXEC':mode==='cancel'?'CANC':'GER';row(c,`<span class="node-badge ${mode==='cancel'?'cancel':mode==='generated'?'generated':''}">${badge}</span>${esc(c.label)} · ${esc(c.name!==c.label?c.name:'')}`,true)}}}
 if(!list.length)h+=`<tr><td colspan="${p.days+4}">Sem dados para o filtro selecionado.</td></tr>`;$('nodeHeat').innerHTML=h+'</tbody></table>';
}
function ensureV8UI(){
  enforceFastPortalLayout();
  const main=document.querySelector('#dashboardRoot main.main');
  if(!main)return false;
  const source=document.querySelector('.source');if(source)source.style.setProperty('display','none','important');
  ['fStart','fEnd'].forEach(id=>{const el=$(id),field=el?.closest('.field');if(field)field.style.setProperty('display','none','important')});
  let month=$('fMonth');
  if(!month){
    const start=$('fStart')?.closest('.field'),field=document.createElement('div');field.className='field';field.innerHTML='<label>MÊS</label><select id="fMonth" aria-label="Selecionar mês"></select>';
    if(start?.parentElement)start.parentElement.insertBefore(field,start);month=$('fMonth');
  }
  if(!$('v8-runtime-style')){
    const st=document.createElement('style');st.id='v8-runtime-style';st.textContent='.source,.date-legacy{display:none!important}.toolbar{grid-template-columns:repeat(6,minmax(120px,1fr))!important}.panel-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.panel-head h2{margin:0}.view-actions{display:flex;gap:7px;flex-wrap:wrap}.view-actions .btn{height:32px;font-size:10px}.btn.active{background:#171717}.contract-kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:9px;margin:10px 0 12px}.contract-card{min-height:105px;border:1px solid #e4e7ec;border-top:4px solid #d00000;border-radius:12px;background:#fff;padding:13px 14px;box-shadow:0 7px 18px #1018280d}.contract-card b{display:block;font-size:10px;color:#475467}.contract-card strong{display:block;font-size:22px;margin-top:14px}.contract-card small{display:block;color:#667085;font-size:10px;margin-top:8px}.contract-table th,.contract-daily th{background:#72080c}.contract-table td{text-align:left;vertical-align:top;line-height:1.35}.contract-table td.num{text-align:center}.contract-daily{min-width:1200px}.contract-daily td.contract-label{text-align:left;font-weight:900;white-space:nowrap}.contract-daily details{min-width:280px}.contract-daily summary{cursor:pointer;color:#a90000;font-weight:900}.visit-detail{margin:6px 0 0;padding:7px;background:#f9fafb;border:1px solid #eaecf0;border-radius:6px;line-height:1.45}.mode-note{font-size:10px;color:#667085;margin-top:5px}@media(max-width:1100px){.contract-kpis{grid-template-columns:repeat(3,1fr)}.toolbar{grid-template-columns:repeat(3,1fr)!important}}@media(max-width:650px){.contract-kpis{grid-template-columns:repeat(2,1fr)}.toolbar{grid-template-columns:repeat(2,1fr)!important}}';document.head.appendChild(st);
  }
  const baixa=$('baixaHeat')?.closest('.panel');
  if(baixa&&!$('baixaByCode'))baixa.innerHTML='<div class="panel-head"><div><h2 id="baixaTitle">Diário CÓDIGO DE BAIXA - TOP 20</h2><div class="mode-note">Código com nomenclatura da aba desc cod baixa.</div></div><div class="view-actions"><button class="btn active" id="baixaByCode" type="button">POR CÓDIGO</button><button class="btn secondary" id="baixaByGroup" type="button">AGRUPAR CÓDIGOS</button><span class="baixa-status-actions"><button class="btn active" id="baixaAll" type="button">TODOS</button><button class="btn secondary" id="baixaExec" type="button">EXECUTADOS</button><button class="btn secondary" id="baixaCancel" type="button">CANCELADOS</button></span></div></div><div class="heatwrap" id="baixaHeat"></div>';
  if(!$('contractsPanel')){
    const panel=document.createElement('section');panel.className='panel';panel.id='contractsPanel';panel.innerHTML='<div class="panel-head"><div><h2 id="contractsTitle">TOP 30 DE CONTRATOS</h2><div class="mode-note">Respeita município, produto, mês, NODE e código de baixa selecionados.</div></div><div class="view-actions"><button class="btn active" id="contractsTopBtn" type="button">TOP 30</button><button class="btn secondary" id="contractsDailyBtn" type="button">CONTRATOS DIÁRIOS</button></div></div><div class="contract-kpis"><div class="contract-card"><b>VISITAS TOTAIS</b><strong id="cVisits">0</strong><small>Executadas + canceladas</small></div><div class="contract-card"><b>CONTRATOS ÚNICOS</b><strong id="cUnique">0</strong><small id="cReturns">0 retornos à agenda</small></div><div class="contract-card"><b>EXECUTADAS</b><strong id="cExec">0</strong><small id="cExecPct">0,00%</small></div><div class="contract-card"><b>CANCELADAS</b><strong id="cCancel">0</strong><small id="cCancelPct">0,00%</small></div><div class="contract-card"><b>AT1 PROJ. ÚNICOS</b><strong id="cAt1">0,00%</strong><small id="cAt1Info">Contratos executados distintos</small></div><div class="contract-card"><b>G1 PROJEÇÃO</b><strong id="cG1">0,00%</strong><small id="cG1Info">Executadas + canceladas</small></div></div><div class="tablewrap" id="contractsData" style="max-height:620px"></div>';
    const insights=$('insights')?.closest('.panel');if(insights)main.insertBefore(panel,insights);else main.appendChild(panel);
  }
  return !!($('baixaByCode')&&$('baixaByGroup')&&$('contractsTopBtn')&&$('contractsDailyBtn'));
}

function contractRows(rows){return rows.filter(isGerada)}
function contractsSummary(rows,p,base,daysElapsed,monthOpen){
  const visits=contractRows(rows),execRows=visits.filter(isAT1),cancelRows=visits.filter(r=>statusOS(r)==='CANCELADA'),uniqueAll=new Set(visits.map(contrato)).size,uniqueExec=new Set(execRows.map(contrato)).size,elapsed=monthOpen?daysElapsed:p.days;
  const at1=base?(uniqueExec/Math.max(1,elapsed)*p.days)/base*100:0,g1=base?(visits.length/Math.max(1,elapsed)*p.days)/base*100:0,returns=Math.max(0,visits.length-uniqueAll);
  $('cVisits').textContent=fmtInt(visits.length);$('cUnique').textContent=fmtInt(uniqueAll);$('cReturns').textContent=fmtInt(returns)+' retornos à agenda';$('cExec').textContent=fmtInt(execRows.length);$('cExecPct').textContent=fmtPct(visits.length?execRows.length/visits.length*100:0);$('cCancel').textContent=fmtInt(cancelRows.length);$('cCancelPct').textContent=fmtPct(visits.length?cancelRows.length/visits.length*100:0);$('cAt1').textContent=fmtPct(at1);$('cAt1Info').textContent=fmtInt(uniqueExec)+' únicos ÷ '+elapsed+' dias × '+p.days+' ÷ base '+fmtInt(base);$('cG1').textContent=fmtPct(g1);$('cG1Info').textContent=fmtInt(visits.length)+' visitas ÷ '+elapsed+' dias × '+p.days+' ÷ base '+fmtInt(base);
  return visits;
}
function codeCounts(list){const m=new Map();list.forEach(r=>{const c=baixa(r)||'-',label=baixaNome(r);const k=c+'|'+label;m.set(k,(m.get(k)||0)+1)});return [...m.entries()].sort((a,b)=>b[1]-a[1]).map(([k,v])=>{const parts=k.split('|'),code=parts.shift(),label=parts.join('|');return (label&&norm(label)!==norm(code)?label:code)+' ('+v+')'}).join(', ')}
function renderContractTop(visits){const groups=new Map();for(const r of visits){const c=contrato(r);if(!groups.has(c))groups.set(c,{c,rows:[],exec:[],cancel:[]});const o=groups.get(c);o.rows.push(r);if(isAT1(r))o.exec.push(r);if(statusOS(r)==='CANCELADA')o.cancel.push(r)}const list=[...groups.values()].sort((a,b)=>b.rows.length-a.rows.length||a.c.localeCompare(b.c)).slice(0,30);let h='<table class="contract-table"><thead><tr><th>Rank</th><th>Cidade</th><th>Contrato</th><th>Node</th><th>Tecnologia</th><th>Executadas</th><th>Códigos executados</th><th>Canceladas</th><th>Códigos cancelados</th><th>Total</th></tr></thead><tbody>';list.forEach((o,i)=>{const first=o.rows[0];h+=`<tr><td class="num">${i+1}</td><td>${esc(city(first))}</td><td>${esc(o.c)}</td><td>${esc(node(first)||'-')}</td><td>${esc(tipo(first)||'-')}</td><td class="num">${o.exec.length}</td><td>${esc(codeCounts(o.exec)||'-')}</td><td class="num">${o.cancel.length}</td><td>${esc(codeCounts(o.cancel)||'-')}</td><td class="num"><b>${o.rows.length}</b></td></tr>`});if(!list.length)h+='<tr><td colspan="10">Sem contratos para o filtro selecionado.</td></tr>';$('contractsData').innerHTML=h+'</tbody></table>'}
function renderContractDaily(visits,p){const groups=new Map();for(const r of visits){const c=contrato(r),d=rowDate(r);if(!d||d.y!==p.y||d.m!==p.m)continue;if(!groups.has(c))groups.set(c,{c,rows:[],days:{}});const o=groups.get(c);o.rows.push(r);(o.days[d.d]??=[]).push(r)}const list=[...groups.values()].sort((a,b)=>b.rows.length-a.rows.length||a.c.localeCompare(b.c)).slice(0,30);let h='<table class="contract-daily"><thead><tr><th>CONTRATO / DETALHES</th>';for(let d=1;d<=p.days;d++)h+=`<th>${d}</th>`;h+='<th>TOTAL</th></tr></thead><tbody>';for(const o of list){h+=`<tr><td class="contract-label"><details><summary>${esc(o.c)}</summary>`;const byPartner=new Map();o.rows.forEach(r=>{const k=parceira(r);(byPartner.get(k)??byPartner.set(k,[]).get(k)).push(r)});for(const [partner,rr] of byPartner){const detail=rr.sort((a,b)=>(rowDate(a)?.key||'').localeCompare(rowDate(b)?.key||'')).map(r=>{const d=rowDate(r);return (d?String(d.d).padStart(2,'0')+'/'+String(d.m).padStart(2,'0'):'--/--')+' · '+statusOS(r)+' · '+baixaNome(r)}).join('<br>');h+=`<div class="visit-detail"><b>${esc(partner)}</b><br>${detail}</div>`};h+='</details></td>';for(let d=1;d<=p.days;d++){const v=o.days[d]?.length||0,c=v===0?'c0':v===1?'c1':v<=3?'c2':v<=5?'c3':'c4';h+=`<td class="${c}">${v||''}</td>`}h+=`<td><b>${o.rows.length}</b></td></tr>`}if(!list.length)h+=`<tr><td colspan="${p.days+2}">Sem contratos para o filtro selecionado.</td></tr>`;$('contractsData').innerHTML=h+'</tbody></table>'}
function renderContracts(rows,p,base,daysElapsed,monthOpen){const visits=contractsSummary(rows,p,base,daysElapsed,monthOpen),daily=state.contractMode==='daily';$('contractsTitle').textContent=daily?'TOP 30 DE CONTRATOS DIÁRIOS':'TOP 30 DE CONTRATOS';$('contractsTopBtn').className='btn '+(daily?'secondary':'active');$('contractsDailyBtn').className='btn '+(daily?'active':'secondary');daily?renderContractDaily(visits,p):renderContractTop(visits)}

function render(){
  populate();
  ensureV13UI();
  const rows=state.analitico.filter(r=>matches(r,true)),all=state.analitico.filter(r=>matches(r,false)),p=selectedPeriod(),base=baseValue(p),meta=METAS[state.type]??METAS.TOTAL,latest=latestDataPeriod(),selectedKey=`${p.y}-${String(p.m).padStart(2,'0')}`,monthOpen=!!latest&&latest.key===selectedKey;
  const globalMonthDates=state.analitico.map(rowDate).filter(d=>d&&d.y===p.y&&d.m===p.m),daysElapsed=monthOpen?Math.max(1,...globalMonthDates.map(d=>d.d)):p.days;
  const execRows=rows.filter(r=>{const d=executed(r);return isAT1(r)&&d&&d.y===p.y&&d.m===p.m}),generatedRows=rows.filter(r=>{const d=rowDate(r);return isGerada(r)&&d&&d.y===p.y&&d.m===p.m});
  const exec=execRows.length,ger=generatedRows.length,histAt1=!monthOpen?historicoValue('AT1',p):null,histG1=!monthOpen?historicoValue('G1',p):null;
  const at1Calc=base?(exec/Math.max(1,daysElapsed)*p.days)/base*100:0,g1Calc=base?(ger/Math.max(1,daysElapsed)*p.days)/base*100:0,at1=monthOpen?at1Calc:(histAt1??(base?exec/base*100:0)),g1p=monthOpen?g1Calc:(histG1??(base?ger/base*100:0));
  $('kAt1').textContent=fmtPct(at1);$('kG1').textContent=fmtPct(g1p);$('kExec').textContent=fmtInt(exec);$('kGer').textContent=fmtInt(ger);$('kBase').textContent=fmtInt(base);$('kMeta').textContent=fmtPct(meta*100,1);renderSummaryDetail();
  const labels=Array.from({length:p.days},(_,i)=>String(i+1)),ex=Array(p.days).fill(0),ge=Array(p.days).fill(0);
  for(const r of rows){const ed=executed(r),gd=rowDate(r);if(isAT1(r)&&ed&&ed.y===p.y&&ed.m===p.m)ex[ed.d-1]++;if(isGerada(r)&&gd&&gd.y===p.y&&gd.m===p.m)ge[gd.d-1]++}
  let acExec=0;const projAt1=ex.map((v,i)=>{acExec+=v;const day=i+1;return base?(acExec/day*p.days)/base*100:0});
  if(chart)chart.destroy();Chart.register(ChartDataLabels);chart=new Chart($('chart'),{data:{labels,datasets:[{type:'bar',label:'VT EXECUTADA',data:ex,backgroundColor:ex.map(v=>v<=base*meta/p.days?'#16803a':'#d00000'),yAxisID:'y',order:2},{type:'line',label:'VT GERADA',data:ge,borderColor:'#f79009',borderDash:[6,5],borderWidth:2,pointRadius:2,yAxisID:'y',order:1},{type:'line',label:'AT1 PROJEÇÃO DIÁRIA',data:projAt1,borderColor:'#101828',backgroundColor:'transparent',borderWidth:4,borderDash:[10,6],pointRadius:0,pointHitRadius:8,tension:.18,spanGaps:true,clip:8,yAxisID:'p',order:0}]},options:{maintainAspectRatio:false,interaction:{mode:'index',intersect:false},plugins:{legend:{position:'bottom'},datalabels:{color:'#344054',anchor:'end',align:'top',formatter:(v,c)=>v?(c.dataset.yAxisID==='p'?fmtPct(v):fmtInt(v)):''}},scales:{y:{beginAtZero:true},p:{position:'right',grid:{drawOnChartArea:false},ticks:{callback:v=>v+'%'}}}}});
  $('chartTitle').textContent=`Evolução diária - ${state.city} / ${state.type} - ${String(p.m).padStart(2,'0')}/${p.y}`;
  renderNodeDaily();const grouped=state.baixaMode==='group',baixaGetter=grouped?baixaGrupo:baixaNome,baixaFilter=state.baixaStatus==='exec'?isAT1:state.baixaStatus==='cancel'?(r=>hasContrato(r)&&statusOS(r)==='CANCELADA'):isGerada,baixaRows=rows.filter(baixaFilter),baixaTotal=baixaRows.length;$('baixaTitle').textContent=grouped?'Diário GRUPO DE BAIXA - TOP 20':'Diário CÓDIGO DE BAIXA - TOP 20';$('baixaByCode').className='btn '+(grouped?'secondary':'active');$('baixaByGroup').className='btn '+(grouped?'active':'secondary');if($('baixaAll'))$('baixaAll').className='btn '+(state.baixaStatus==='all'?'active':'secondary');if($('baixaExec'))$('baixaExec').className='btn '+(state.baixaStatus==='exec'?'active':'secondary');if($('baixaCancel'))$('baixaCancel').className='btn '+(state.baixaStatus==='cancel'?'active':'secondary');heat('baixaHeat',grouped?'GRUPO DE BAIXA':'CÓD. BAIXA / NOMENCLATURA',top(baixaRows,baixaGetter,rowDate,p,20),p,baixaTotal,base,true);
  renderContracts(rows,p,base,daysElapsed,monthOpen);
  const gap=at1-meta*100,tn=top(rows,node,executed,p,1,isAT1)[0],tb=top(rows,baixa,rowDate,p,1)[0],mode=monthOpen?'projetado pelo acumulado diário':'oficial da aba histórico';$('insights').innerHTML=`<ul><li>AT1 ${mode}: <b>${fmtPct(at1)}</b>; meta: <b>${fmtPct(meta*100,1)}</b>; diferença: <b>${fmtPct(Math.abs(gap))} p.p. ${gap>0?'acima':'abaixo'}</b>.</li><li>G1 ${mode}: <b>${fmtPct(g1p)}</b>. Base mensal: <b>${fmtInt(base)}</b>.</li><li>Arquivo: <b>${esc(state.file)}</b>.</li><li>Top NODE: <b>${esc(tn?.label||'-')}</b>. Top código de baixa: <b>${esc(tb?.label||'-')}</b>.</li></ul>`;
}
function createClient(){if(!window.supabase?.createClient)throw new Error('Biblioteca Supabase não carregou.');return window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}})}
async function listFolder(folder){const result=await timeout(sb.storage.from(BUCKET).list(folder||'',{limit:1000,offset:0,sortBy:{column:'name',order:'asc'}}),15000,'listagem de '+folder);if(result.error)throw result.error;return(result.data||[]).filter(x=>x.id!==null&&/\.xlsx?$/i.test(x.name)).map(x=>({name:x.name,path:folder?folder+'/'+x.name:x.name,folder,updated:x.updated_at||x.created_at||''}))}
function historyLabel(item){const m=item.name.match(HISTORY_RE);if(!m)return item.name;const names=['','JANEIRO','FEVEREIRO','MARÇO','ABRIL','MAIO','JUNHO','JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];return`${names[Number(m[2])]||m[2]}/${m[1]} — ${item.name}`}
async function refreshCatalog(loadCurrent=false){
  if(!sb||!sb.storage)throw new Error('Cliente Supabase indisponível. Reabra o relatório pelo portal.');
  let listed=[];try{listed=await listFolder(CURRENT_FOLDER)}catch(e){console.warn('Listagem indisponivel; download direto sera tentado:',e)}const remote=listed.find(x=>x.name===CURRENT_NAME);
  const current={name:CURRENT_NAME,path:CURRENT_PATH,folder:CURRENT_FOLDER,kind:'current',updated:remote?.updated||''};
  currentObjectVersion=current.updated;
  state.catalog=[current];
  const select=$('sourceSelect');
  if(select){select.innerHTML='';select.add(new Option('BASE ÚNICA — '+CURRENT_PATH,CURRENT_PATH));select.value=CURRENT_PATH;}
  setStatus(remote?'Arquivo localizado: '+CURRENT_PATH:'Verificando acesso ao arquivo: '+CURRENT_PATH,remote?'ok':'');
  if(loadCurrent&&(!state.analitico.length||!currentObjectVersion||currentObjectVersion!==loadedObjectVersion))await loadPath(CURRENT_PATH,'current');
  return{current,history:[]}
}
function openFileCache(){return new Promise((resolve,reject)=>{const req=indexedDB.open(FILE_CACHE_DB,1);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains(FILE_CACHE_STORE))db.createObjectStore(FILE_CACHE_STORE,{keyPath:'key'})};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
async function cacheRead(key){try{const db=await openFileCache();return await new Promise((resolve,reject)=>{const req=db.transaction(FILE_CACHE_STORE,'readonly').objectStore(FILE_CACHE_STORE).get(key);req.onsuccess=()=>resolve(req.result?.buffer||null);req.onerror=()=>reject(req.error)})}catch(e){console.warn('Cache IndexedDB indisponível:',e);return null}}
async function cacheWrite(key,path,buffer){try{const db=await openFileCache();await new Promise((resolve,reject)=>{const tx=db.transaction(FILE_CACHE_STORE,'readwrite'),store=tx.objectStore(FILE_CACHE_STORE);store.put({key,path,buffer,savedAt:new Date().toISOString()});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});return true}catch(e){console.warn('Não foi possível gravar o cache:',e);return false}}
async function fetchWorkbook(path,force=false){
 const result=await window.PortalWorkbookCache.load(sb,BUCKET,path,{force});
 if(result.stale)setStatus('ATENCAO: usando cache anterior; nao foi possivel verificar a versao no Supabase.','err');
 return {buffer:result.buffer,fromCache:result.fromCache,stale:result.stale};
}
function findSheet(wb,names,index){const wanted=names.map(norm);return wb.SheetNames.find(n=>wanted.includes(norm(n)))||wb.SheetNames[index]||null}
async function loadPath(path,kind,force=false){if(!path)return;const started=performance.now();state.file=path;if($('loadBtn'))$('loadBtn').disabled=true;if($('refreshBtn'))$('refreshBtn').disabled=true;if($('forceBaseBtn'))$('forceBaseBtn').disabled=true;setStatus('Baixando '+path+'...');try{const fetched=await fetchWorkbook(path,force),buf=fetched.buffer;if(!buf?.byteLength)throw new Error('Arquivo vazio: '+path);setStatus('Arquivo recebido; processando abas do Excel...');await new Promise(resolve=>setTimeout(resolve,0));const wb=XLSX.read(buf,{type:'array',cellDates:true}),an=findSheet(wb,['ANALITICO','ANALÍTICO'],0),bn=findSheet(wb,['BASE','BASE CLIENTE','BASE_CLIENTE'],1),hn=findSheet(wb,['HISTORICO','HISTÓRICO'],-1),cn=findSheet(wb,['DESC COD BAIXA','DESCRICAO COD BAIXA','DESCRIÇÃO COD BAIXA'],-1);if(!an||!bn)throw new Error('Abas necessárias não encontradas. Disponíveis: '+wb.SheetNames.join(', '));const analitico=XLSX.utils.sheet_to_json(wb.Sheets[an],{defval:'',raw:true}),base=parseBase(wb.Sheets[bn]),historico=parseHistorico(wb.Sheets[hn]),codigos=cn?XLSX.utils.sheet_to_json(wb.Sheets[cn],{defval:'',raw:true}):[];if(!analitico.length||!base.length)throw new Error('Planilha sem registros nas abas '+an+' / '+bn);loadedObjectVersion=currentObjectVersion;state.analitico=analitico;state.base=base;state.historico=historico;state.codigos=codigos;codigoIndex=new Map(codigos.map(x=>[norm(getField(x,['CÓDIGO','CODIGO'])),x]));state.file=path;state.sourceKind=kind||(path.startsWith(CURRENT_FOLDER+'/')?'current':'history');state.city='BAGE';state.type='TOTAL';state.start='';state.end='';state.node='TODOS';state.baixa='TODOS';setupMonthSelector();render();const lastDate=analitico.map(rowDate).filter(Boolean).sort((a,b)=>a.key.localeCompare(b.key)).at(-1);$('updated').textContent='Carregado em '+new Date().toLocaleString('pt-BR')+(lastDate?' | Dados ate '+String(lastDate.d).padStart(2,'0')+'/'+String(lastDate.m).padStart(2,'0')+'/'+lastDate.y:' | Sem data valida');$('fileInfo').textContent=`Supabase: ${BUCKET}/${path} | Abas: ${an} e ${bn} | ${fmtInt(analitico.length)} registros`;setStatus((fetched.stale?'CACHE ANTIGO: nao foi possivel verificar o Supabase · ':fetched.fromCache?'Base atual confirmada no cache: ':'Nova base baixada: ')+path+' · '+((performance.now()-started)/1000).toFixed(1).replace('.',',')+' s',fetched.stale?'err':'ok')}catch(e){console.error(e);setStatus('Falha: '+humanError(e),'err')}finally{if($('loadBtn'))$('loadBtn').disabled=false;if($('refreshBtn'))$('refreshBtn').disabled=false;if($('forceBaseBtn'))$('forceBaseBtn').disabled=false}}
async function connect(){
  try{
    setStatus('Conectando à base única...');
    sb=createClient();
    if(!sb||!sb.storage)throw new Error('Cliente Supabase não foi criado.');
    await refreshCatalog(true);
    if(refreshTimer)clearInterval(refreshTimer);
    refreshTimer=setInterval(()=>refreshCatalog(true).catch(e=>console.warn('Atualização automática:',e)),REFRESH_MS);
  }catch(e){console.error(e);setStatus('Falha: '+humanError(e),'err')}
}
ensureV8UI();
$('baixaByCode')?.addEventListener('click',()=>{state.baixaMode='code';render()});$('baixaByGroup')?.addEventListener('click',()=>{state.baixaMode='group';render()});$('baixaAll')?.addEventListener('click',()=>{state.baixaStatus='all';render()});$('baixaExec')?.addEventListener('click',()=>{state.baixaStatus='exec';render()});$('baixaCancel')?.addEventListener('click',()=>{state.baixaStatus='cancel';render()});$('contractsTopBtn')?.addEventListener('click',()=>{state.contractMode='top';render()});$('contractsDailyBtn')?.addEventListener('click',()=>{state.contractMode='daily';render()});
$('refreshBtn')?.addEventListener('click',()=>refreshCatalog(false).then(()=>loadPath(CURRENT_PATH,'current',true)).catch(e=>setStatus('Falha: '+humanError(e),'err')));
$('loadBtn')?.addEventListener('click',()=>loadPath(CURRENT_PATH,'current',false));
$('forceBaseBtn')?.addEventListener('click',async()=>{try{setStatus('Limpando cache local e solicitando nova base ao Supabase...');await window.PortalWorkbookCache.invalidate(BUCKET,CURRENT_PATH);await loadPath(CURRENT_PATH,'current',true)}catch(e){setStatus('Falha ao forcar atualizacao: '+humanError(e),'err')}});
if($('fCity'))$('fCity').onchange=e=>{state.city=e.target.value;state.node=state.baixa='TODOS';render()};if($('fType'))$('fType').onchange=e=>{state.type=e.target.value;state.node=state.baixa='TODOS';render()};if($('fStart'))$('fStart').onchange=e=>{state.start=e.target.value;render()};if($('fEnd'))$('fEnd').onchange=e=>{state.end=e.target.value;render()};if($('fNode'))$('fNode').onchange=e=>{state.node=e.target.value;state.baixa='TODOS';render()};if($('fBaixa'))$('fBaixa').onchange=e=>{state.baixa=e.target.value;render()};if($('clearBtn'))$('clearBtn').onclick=()=>{state.node=state.baixa='TODOS';const sel=$('fMonth');if(sel&&sel.value)applySelectedMonth(sel.value,false);render()};if($('pngBtn'))$('pngBtn').onclick=async()=>{const c=await html2canvas($('dashboardRoot'),{scale:2,backgroundColor:'#f2f4f7'}),a=document.createElement('a');a.href=c.toDataURL('image/png');a.download=`dashboard_at1_${state.city}_${state.type}.png`;a.click()};
window.addEventListener('beforeunload',()=>refreshTimer&&clearInterval(refreshTimer));
enforceFastPortalLayout();
new MutationObserver(()=>{enforceFastPortalLayout();ensureV8UI()}).observe(document.body,{childList:true,subtree:true});
setStatus('V12 · Preparando base única anual com cache persistente.');
connect();
})();
