# Modelos iniciais do Firestore

## `categorias/{categoriaId}`

```ts
{
  name: string,
  slug: string,
  ordem: number,
  active: boolean
}
```

Todos os horários são `Timestamp` do Firestore e devem ser gravados com `serverTimestamp()`. Os identificadores abaixo são os IDs dos documentos, não campos obrigatórios.

## `veiculos/{id}`

```ts
{
  make: string,
  model: string,
  version: string,
  year: string,                    // ex.: "2021/2022"
  category: "SUV" | "Sedan" | "Hatch" | "Picape" | "Náutica",
  price: number | null,             // null exibe "Preço sob consulta"
  mileage: number,
  fuel: string,
  transmission: string,
  color?: string,
  features?: string[],
  description?: string,
  featured?: boolean,
  imageUrls: string[],              // mantido por compatibilidade com os dados anteriores
  capaThumb: string,                // data URL image/webp com até 80.000 caracteres
  fotosCount: number,
  status: "available" | "reserved" | "sold",
  published: boolean,
  createdAt: Timestamp,
  updatedAt: Timestamp
}
```

A vitrine busca documentos com `published == true` e `status == "available"`, prioriza `featured == true` e usa somente `capaThumb` na listagem. A galeria não é lida até a página `/veiculo/:id`.

## `veiculos/{id}/fotos/{fotoId}`

```ts
{
  data: string,                     // data URL image/webp, menos de 900.000 caracteres
  ordem: number,
  capa: boolean,
  criadoEm: Timestamp
}
```

Uma imagem por documento; cada veículo aceita até 12 fotos. As fotos são reduzidas para no máximo 1000 px e qualidade 0,7; a miniatura da capa, para no máximo 600 px e qualidade 0,6. Essa persistência em Firestore é apenas para demonstração; para uso em produção, prefira um serviço de imagens/objetos apropriado.

## `leads/{leadId}`

```ts
{
  name: string,
  phone: string,
  email?: string,
  ownerUid: string,                 // UID Firebase do visitante/cliente
  source: "website" | "whatsapp" | "referral",
  score: "hot" | "warm" | "cold",
  interest?: string,
  budget?: number,
  status: "new" | "in_progress" | "converted" | "lost",
  lastMessage: string,
  lastMessageAt: Timestamp,
  createdAt: Timestamp
}
```

## `chats/{chatId}` e `chats/{chatId}/messages/{messageId}`

```ts
// chats/{chatId}
{
  leadId: string,
  ownerUid: string,                 // mesmo UID do lead
  status: "open" | "closed",
  createdAt: Timestamp,
  lastMessageAt: Timestamp,
  aiLabel?: "Só curioso" | "Possível cliente" | "Pronto para fechar" | "Precisa de retorno",
  aiSummary?: string,
  aiAlert?: boolean,
  handoff?: boolean,
  handoffAt?: Timestamp,
  clientDeletedAt?: Timestamp,
  aiMode?: "atendente" | "consultor",
  aiAnalysis?: {
    label: string,
    summary: string,
    alert: boolean,
    confidence: number,
    analyzedAt: Timestamp
  }
}

// chats/{chatId}/messages/{messageId}
{
  text: string,
  senderId: string,
  senderRole: "customer" | "staff",
  createdAt: Timestamp
}
```

## `users/{uid}` e `users/{uid}/devices/{deviceHash}`

```ts
// Criado pelo endpoint de ativação com Firebase Admin SDK
{
  role: "owner" | "manager" | "staff",
  email: string,
  displayName: string,
  createdAt: Timestamp,
  updatedAt: Timestamp
}

// Uma ativação para cada conta e perfil de navegador
{
  active: boolean,
  role: "owner" | "manager" | "staff",
  createdAt: Timestamp,
  lastUsedAt: Timestamp
}
```

Visitantes só podem ler veículos publicados/disponíveis e suas fotos e abrir conversas associadas ao próprio UID autenticado (inclusive UID anônimo). A equipe usa tokens Firebase customizados emitidos pelo backend Vercel; as regras conferem papel e dispositivo ativo. `owner` e `manager` podem gerenciar veículos/leads, enquanto todos os papéis da equipe podem atender conversas. O cliente não pode criar/alterar papéis nem ativar dispositivos.
