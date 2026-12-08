-- Executar no SQL Editor do projeto Supabase correto.
-- ATENCAO: politicas existentes do bucket 'atual' podem conceder permissoes adicionais.
-- Conferir em Storage > Policies antes de publicar.
create table if not exists public.portal_log_atualizacoes_v3 (
 id bigint generated always as identity primary key,
 arquivo text not null check (arquivo in ('analitico_unificado.xlsx','diario_at1.xlsx','flag_24h.xlsx','tecnico_certificado.xlsx','LOG_MANUTENCAO.xlsx')),
 usuario_id uuid not null references auth.users(id),
 usuario_email text not null,
 tamanho_bytes bigint not null check(tamanho_bytes>=0),
 atualizado_em timestamptz not null default now()
);
alter table public.portal_log_atualizacoes_v3 enable row level security;
revoke all on public.portal_log_atualizacoes_v3 from anon, authenticated;
grant select on public.portal_log_atualizacoes_v3 to authenticated;
drop policy if exists "portal_log_v3_leitura" on public.portal_log_atualizacoes_v3;
create policy "portal_log_v3_leitura" on public.portal_log_atualizacoes_v3 for select to authenticated using (true);
create or replace function public.portal_registrar_atualizacao_v3(p_arquivo text,p_tamanho bigint)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
 if auth.uid() is null then raise exception 'Login obrigatorio'; end if;
 if p_arquivo not in ('analitico_unificado.xlsx','diario_at1.xlsx','flag_24h.xlsx','tecnico_certificado.xlsx','LOG_MANUTENCAO.xlsx') then raise exception 'Arquivo nao autorizado'; end if;
 insert into public.portal_log_atualizacoes_v3(arquivo,usuario_id,usuario_email,tamanho_bytes)
 values(p_arquivo,auth.uid(),coalesce(auth.jwt()->>'email','usuario'),p_tamanho);
end $$;
revoke all on function public.portal_registrar_atualizacao_v3(text,bigint) from public, anon;
grant execute on function public.portal_registrar_atualizacao_v3(text,bigint) to authenticated;
-- Permissoes de Storage: arquivos atuais, historicos e leitura.
drop policy if exists "portal_v3_ler" on storage.objects;
create policy "portal_v3_ler" on storage.objects for select to authenticated using (bucket_id='atual');
drop policy if exists "portal_v3_inserir" on storage.objects;
create policy "portal_v3_inserir" on storage.objects for insert to authenticated with check (
 bucket_id='atual' and (name in ('analitico_unificado.xlsx','diario_at1.xlsx','flag_24h.xlsx','tecnico_certificado.xlsx','LOG_MANUTENCAO.xlsx')
 or name ~ '^historico/(analitico_unificado|diario_at1|flag_24h|tecnico_certificado|log_manutencao)/[0-9TZ.:-]+_.*[.]xlsx$'));
drop policy if exists "portal_v3_substituir" on storage.objects;
create policy "portal_v3_substituir" on storage.objects for update to authenticated using (
 bucket_id='atual' and name in ('analitico_unificado.xlsx','diario_at1.xlsx','flag_24h.xlsx','tecnico_certificado.xlsx','LOG_MANUTENCAO.xlsx'))
 with check (bucket_id='atual' and name in ('analitico_unificado.xlsx','diario_at1.xlsx','flag_24h.xlsx','tecnico_certificado.xlsx','LOG_MANUTENCAO.xlsx'));
-- Sem politica DELETE adicional.
-- ATENCAO: a funcao de log registra declaracao do cliente, nao prova criptografica do upload.
