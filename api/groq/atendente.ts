import { FieldValue } from 'firebase-admin/firestore'
import { adminDb, requestBody, requirePost, sendJson, TeamAccessError } from '../../server/teamAccess.js'
import { callGroq, groqConfig } from '../../server/groq.js'
import { assertChatOwner, publicHeaders, publicIdentity, rateLimit, validatePublicInput } from '../../server/groqPublic.js'
import { analyzeChatIfDue, recentHumanResponse } from '../../server/chatAi.js'

async function handler(request: Request) {
  let headers = new Headers()
  try {
    headers = publicHeaders(request)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    requirePost(request)
    const identity = await publicIdentity(request)
    const body = await requestBody(request)
    const input = validatePublicInput(body)
    await assertChatOwner(input.chatId, identity.uid)
    rateLimit(request, identity.uid)
    if (await recentHumanResponse(input.chatId)) {
      return sendJson(200, { ok: true, data: { paused: true, answer: 'Um atendente humano assumiu a conversa.' } }, headers)
    }
    const config = await groqConfig()
    const vehicles = await adminDb().collection('veiculos').limit(40).get()
    const inventory = vehicles.docs.filter((doc) => doc.data().published === true && doc.data().status === 'available').slice(0, 15).map((doc) => {
      const data = doc.data()
      return { id: doc.id, marca: data.make, modelo: data.model, ano: data.year, preco: data.price, km: data.mileage, cambio: data.transmission, combustivel: data.fuel }
    })
    const history = Array.isArray(body.history) ? body.history.slice(-8) : []
    const answer = await callGroq(config.functions.atendenteVirtual, [
      { role: 'system', content: `Contexto: ${JSON.stringify({ company: config.businessContext, inventory })}` },
      ...history.map((item: { role: 'user' | 'assistant'; content: string }) => ({ role: item.role, content: item.content })),
      { role: 'user', content: input.message },
    ], process.env.GROQ_MODEL_ATENDENTE)
    const messages = adminDb().collection('chats').doc(input.chatId).collection('messages')
    await messages.add({ text: answer, senderId: 'groq', senderRole: 'assistant', author: 'ia-atendente', createdAt: FieldValue.serverTimestamp() })
    await adminDb().collection('chats').doc(input.chatId).set({ aiMode: 'atendente', lastMessageAt: FieldValue.serverTimestamp() }, { merge: true })
    await analyzeChatIfDue(input.chatId).catch(() => undefined)
    return sendJson(200, { ok: true, data: { answer } }, headers)
  } catch (reason) {
    const status = reason instanceof TeamAccessError ? reason.statusCode : 500
    return sendJson(status, { ok: false, error: status === 500 ? 'Não foi possível processar a solicitação.' : reason instanceof Error ? reason.message : 'Solicitação inválida.' }, headers)
  }
}

export const POST = handler
export const OPTIONS = handler
