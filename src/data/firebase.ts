import {
  collection,
  doc,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore'

export async function createConversation(
  db: Firestore,
  input: { name: string; phone: string; ownerUid: string; veiculoId?: string; veiculoNome?: string },
) {
  const leadRef = doc(collection(db, 'leads'))
  const chatRef = doc(collection(db, 'chats'))
  const now = serverTimestamp()
  const batch = writeBatch(db)

  batch.set(leadRef, {
    name: input.name.trim(),
    phone: input.phone.trim(),
    ownerUid: input.ownerUid,
    source: 'website',
    ...(input.veiculoId ? { veiculoId: input.veiculoId } : {}),
    ...(input.veiculoNome ? { veiculoNome: input.veiculoNome } : {}),
    score: 'cold',
    status: 'new',
    lastMessage: '',
    lastMessageAt: now,
    createdAt: now,
  })

  batch.set(chatRef, {
    leadId: leadRef.id,
    ownerUid: input.ownerUid,
    status: 'open',
    aiMode: 'atendente',
    ...(input.veiculoId ? { veiculoId: input.veiculoId } : {}),
    ...(input.veiculoNome ? { veiculoNome: input.veiculoNome } : {}),
    createdAt: now,
    lastMessageAt: now,
  })
  await batch.commit()

  return { leadId: leadRef.id, chatId: chatRef.id }
}

export async function setChatAiMode(db: Firestore, chatId: string, mode: 'atendente' | 'consultor') {
  await updateDoc(doc(db, 'chats', chatId), { aiMode: mode })
}

export async function sendChatMessage(
  db: Firestore,
  input: { chatId: string; leadId: string; ownerUid: string; text: string },
) {
  const text = input.text.trim()
  if (!text) throw new Error('Digite uma mensagem antes de enviar.')

  const messageRef = doc(collection(db, 'chats', input.chatId, 'messages'))
  const chatRef = doc(db, 'chats', input.chatId)
  const leadRef = doc(db, 'leads', input.leadId)
  const now = serverTimestamp()
  const batch = writeBatch(db)

  batch.set(messageRef, {
    text,
    senderId: input.ownerUid,
    senderRole: 'customer',
    author: 'cliente',
    createdAt: now,
  })
  batch.update(chatRef, { lastMessageAt: now })
  batch.update(leadRef, { lastMessage: text, lastMessageAt: now })
  await batch.commit()
}
