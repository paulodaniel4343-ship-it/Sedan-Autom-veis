# Sedan Automóveis

Base mobile-first para a vitrine pública, atendimento e acompanhamento de leads da Sedan Automóveis.

## Requisitos

- Node.js 20.19 ou superior
- Projeto Firebase com Authentication e Cloud Firestore habilitados

## Desenvolvimento

```bash
npm install
cp .env.example .env.local
npm run dev
```

Preencha `.env.local` com as credenciais do app Web em Firebase Console → Configurações do projeto → Seus apps. Os valores `VITE_FIREBASE_*` são configurações públicas do cliente; não coloque chaves privadas ou contas de serviço no frontend.

Ative os provedores **E-mail/senha** e **Anônimo** em Authentication → Sign-in method. O acesso anônimo identifica o visitante durante o chat. Contas da equipe precisam confirmar o e-mail antes de ativar o painel. Configure também `VITE_WHATSAPP_NUMBER` usando apenas dígitos no formato internacional.

## Firestore e acesso

Publique as regras e índices do Firestore pelo Firebase CLI:

```bash
firebase deploy --only firestore:rules,firestore:indexes --project sedan-automoveis
```

O painel fica em `/admin`, separado da tela `/login`. A equipe entra com e-mail/senha Firebase, confirma o e-mail e informa um código de ativação na primeira entrada de cada perfil de navegador. A tela tenta restaurar a ativação em outros acessos; outro navegador/perfil ou a limpeza do armazenamento local pedirá o código novamente. Não é uma identificação física do aparelho: a ativação é vinculada à conta e ao identificador local do navegador.

O código não fica no frontend. As rotas Vercel `/api/team/activate` e `/api/team/restore` validam o ID token do Firebase, exigem e-mail confirmado e emitem um token Firebase temporário com papel e dispositivo. As regras do Firestore verificam esse token e o registro de dispositivo ativo; entrar diretamente em outra rota não concede acesso.

### Backend de ativação no Vercel

Implante o frontend e as rotas do diretório `api/` no Vercel, ou hospede o frontend em outro lugar e aponte `VITE_TEAM_API_URL` para a origem da API. Configure estes valores em **Vercel → Project → Settings → Environment Variables**:

- `FIREBASE_SERVICE_ACCOUNT_JSON`: JSON de uma conta de serviço Firebase do mesmo projeto. Mantenha-o somente como segredo do servidor; nunca o prefixe com `VITE_` ou o inclua no repositório.
- `TEAM_ADMIN_ACTIVATION_CODE`: código de proprietário/gerência para a demonstração.
- `TEAM_STAFF_ACTIVATION_CODE`: código de funcionário para a demonstração.
- `TEAM_OWNER_EMAILS`: e-mails do dono, separados por vírgula. O código de proprietário/gerência concede papel `owner` apenas a esses endereços confirmados; os demais recebem `manager`.
- `TEAM_ALLOWED_ORIGINS`: origens do frontend separadas por vírgula, necessárias se a API e o site estiverem em domínios diferentes (por exemplo, Firebase Hosting e Vercel). Não inclua caminhos.
- `GROQ_API_KEY`: chave secreta da Groq usada somente pelas funções serverless. Não use prefixo `VITE_`.
- `VITE_TEAM_API_URL`: origem pública da API quando ela estiver em outro domínio. Deixe vazia para frontend e API no mesmo domínio.

As configurações padrão da Groq estão centralizadas em [groq/groq.json](./groq/groq.json). As funções serverless `api/groq/atendente.ts`, `api/groq/consultor.ts` e `api/groq/analisar-chats.ts` chamam o backend da Groq, consultam o estoque ou os chats no Firestore e não recebem nem persistem a chave da API no frontend.

Para a demonstração, informe os códigos escolhidos somente nas variáveis do Vercel. Eles não estão no código-fonte. Como são códigos compartilhados, troque-os antes de divulgar a aplicação; a rotação é feita atualizando as variáveis e reimplantando. A API limita tentativas inválidas por conta. O endpoint de ativação cria `users/{uid}` e `users/{uid}/devices/{deviceHash}` com Admin SDK, sem permitir que o cliente altere seu próprio papel.

Crie as contas pelo cadastro da tela de login ou pelo Firebase Console → Authentication. O Firebase CLI é útil para publicar regras, mas não oferece um comando simples de criação de conta E-mail/senha; por isso não criei contas sem os endereços do dono/gerentes e acesso administrativo ao projeto.

Papéis `owner` e `manager` podem gerenciar estoque e leads; `staff` tem acesso ao atendimento e às conversas. `/leads` permanece restrita a dono e gerentes. O código de gerente é compartilhado nesta demonstração; convites individuais gerados pelo painel não estão habilitados nesta etapa.

O painel permite gerenciar veículos e suas fotos WebP em base64 no Firestore (até 12 fotos por veículo), definir disponibilidade/publicação/destaque, atualizar leads e responder/encerrar chats. A vitrine prioriza os veículos marcados como destaque. A integração Groq e os indicadores de faixa de preço por IA ficam para a próxima etapa; as respostas manuais já incluem o UID da conta para atribuição futura.

Veja [docs/firestore-schema.md](./docs/firestore-schema.md) para os modelos e campos esperados. A vitrine lê veículos publicados em `veiculos`; as capas vêm apenas de `capaThumb`, e a galeria só consulta a subcoleção de fotos na página de detalhe. As fotos são comprimidas para WebP e armazenadas como data URLs no Firestore para esta demonstração; cada imagem fica em um documento separado.

## Rotas incluídas

- `/` — vitrine pública, busca e filtros de veículos do Firestore.
- `/veiculo/:id` — detalhes do veículo e galeria carregada sob demanda.
- `/chat` — coleta de contato e conversa persistida em Firestore. Nesta fase não há resposta automática nem integração Groq.
- `/login` — cadastro, login, código de ativação e redefinição de senha via Firebase Authentication.
- `/admin` — painel protegido para equipe ativada; estoque e leads para `owner`/`manager`, atendimento para todos.
- `/leads` — lista de oportunidades protegida para `owner`/`manager`.

Sem `.env.local`, a aplicação exibe um aviso de configuração e não substitui consultas reais por dados de demonstração.
