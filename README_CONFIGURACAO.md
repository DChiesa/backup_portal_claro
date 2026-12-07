# backup_portal_claro

## 1. Supabase
1. Abra SQL Editor e execute `CONFIGURACAO_SUPABASE.sql`.
2. Em Authentication > URL Configuration, adicione a URL final do GitHub Pages em Site URL e Redirect URLs.
3. Em Authentication > Providers > Email, mantenha Email habilitado.
4. Em Authentication > Users, crie `demetrius377@gmail.com` e os demais usuários.
5. Não entregue a senha administrativa aos demais usuários.

## 2. Storage
O SQL cria o bucket privado `bases-tecnico`. Envie os arquivos mantendo exatamente estes caminhos:

- `atual/analitico_unificado.xlsx`
- `atual/diario_at1.xlsx`
- `atual/flag_24h.xlsx`
- `atual/LOG_MANUTENCAO.xlsx`
- `atual/tecnico_certificado.xlsx`
- `historico/diario_at1_YYYY-MM.xlsx` para cada mês disponível
- demais históricos com os mesmos nomes já usados pelos respectivos HTMLs

## 3. GitHub
1. Envie todo o conteúdo desta pasta para a raiz do repositório `backup_portal_claro`.
2. Settings > Pages > Deploy from a branch.
3. Branch `main`, pasta `/(root)`, Save.
4. Depois do deploy, copie a URL do Pages e cadastre-a no Supabase em Authentication > URL Configuration.

## 4. Segurança aplicada
- Todos os usuários autenticados podem ler os arquivos.
- Somente `demetrius377@gmail.com` pode inserir, substituir ou excluir arquivos.
- Somente `demetrius377@gmail.com` pode alterar o Diário de Bordo.
- A chave publishable permanece no navegador por projeto do Supabase; a proteção real é feita por RLS e políticas do Storage.

## 5. Teste
1. Entre como usuário comum e abra os cinco relatórios.
2. Confirme que as bases carregam.
3. Tente atualizar um arquivo como usuário comum: deve receber acesso negado.
4. Entre como `demetrius377@gmail.com` e faça uma atualização de teste.
5. Abra AT1 Histórico e confirme leitura e gravação do Diário de Bordo.
