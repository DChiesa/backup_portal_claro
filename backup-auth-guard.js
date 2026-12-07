(function(){
'use strict';
async function start(){
  const cfg=window.PORTAL_CONFIG;
  if(!cfg||!window.supabase?.createClient){location.replace('index.html?erro=config');return;}
  const client=window.__BACKUP_SB__||(window.__BACKUP_SB__=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}}));
  const {data}=await client.auth.getSession();
  if(!data.session){const next=encodeURIComponent(location.pathname.split('/').pop()+location.search);location.replace('index.html?next='+next);return;}
  window.BACKUP_PORTAL_USER=data.session.user;
  window.BACKUP_PORTAL_IS_ADMIN=String(data.session.user.email||'').toLowerCase()===String(cfg.ADMIN_EMAIL||'').toLowerCase();
}
start();
})();
