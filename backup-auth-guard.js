/* Guard de sessao do portal backup. Nao altera politicas RLS do Supabase. */
(function(){'use strict';
  function start(){
    const cfg=window.PORTAL_CONFIG;
    if(!cfg||!window.supabase?.createClient)return;
    const client=window.__BACKUP_SB__||window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
    client.auth.getSession().then(({data,error})=>{
      if(error||!data?.session){
        const next=encodeURIComponent(location.pathname.split('/').pop()+location.search);
        location.replace('./index.html?next='+next);
      }
    }).catch(e=>console.warn('[Portal Auth Guard]',e));
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
