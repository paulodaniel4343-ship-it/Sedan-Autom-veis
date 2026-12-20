import { FieldValue } from 'firebase-admin/firestore'
import { adminDb, requestBody, requirePost, sendJson, TeamAccessError } from '../../server/teamAccess.js'
import { callGroq, errorDetails, groqConfig, logServerFailure } from '../../server/groq.js'
import { assertChatOwner, publicHeaders, publicIdentity, rateLimit, validatePublicInput } from '../../server/groqPublic.js'
import { analyzeChatIfDue, recentHumanResponse } from '../../server/chatAi.js'

async function handler(request: Request) {
  let headers = new Headers()
  let etapa = 'inicio'
  try {
    headers = publicHeaders(request)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    requirePost(request)
    etapa = 'token'
    const identity = await publicIdentity(request)
    const body = await requestBody(request)
    const input = validatePublicInput(body)
    etapa = 'dono_do_chat'
    await assertChatOwner(input.chatId, identity.uid)
    etapa = 'rate_limit'
    rateLimit(request, identity.uid)
    if (await recentHumanResponse(input.chatId)) {
      return sendJson(200, { ok: true, data: { paused: true, answer: 'Um atendente humano assumiu a conversa.' } }, headers)
    }
    etapa = 'config_groq'
    const config = await groqConfig()
    etapa = 'estoque'
    const vehicles = await adminDb().collection('veiculos').limit(40).get()
    const inventory = vehicles.docs.filter((doc) => doc.data().published === true && doc.data().status === 'available').slice(0, 15).map((doc) => {
      const data = doc.data()
      return { id: doc.id, marca: data.make, modelo: data.model, ano: data.year, preco: data.price, km: data.mileage, cambio: data.transmission, combustivel: data.fuel }
    })
    const history = Array.isArray(body.history) ? body.history.slice(-8) : []
    etapa = 'chamada_groq'
    const answer = await callGroq(config.functions.atendenteVirtual, [
      { role: 'system', content: `Contexto: ${JSON.stringify({ company: config.businessContext, inventory })}` },
      ...history.map((item: { role: 'user' | 'assistant'; content: string }) => ({ role: item.role, content: item.content })),
      { role: 'user', content: input.message },
    ], process.env.GROQ_MODEL_ATENDENTE)
    etapa = 'gravar_mensagem'
    const messages = adminDb().collection('chats').doc(input.chatId).collection('messages')
    await messages.add({ text: answer, senderId: 'groq', senderRole: 'assistant', author: 'ia-atendente', createdAt: FieldValue.serverTimestamp() })
    await adminDb().collection('chats').doc(input.chatId).set({ aiMode: 'atendente', lastMessageAt: FieldValue.serverTimestamp() }, { merge: true })
    etapa = 'analise'
    await analyzeChatIfDue(input.chatId).catch(() => undefined)
    return sendJson(200, { ok: true, data: { answer } }, headers)
  } catch (reason) {
    logServerFailure(etapa, reason)
    const diagnostic = errorDetails(reason)
    const status = reason instanceof TeamAccessError ? reason.statusCode : 500
    const message = status === 500 ? 'Não foi possível processar a solicitação.' : reason instanceof Error ? reason.message : 'Solicitação inválida.'
    const codigo = status === 500
      ? (diagnostic.codigo !== 'erro_interno' ? diagnostic.codigo : etapa === 'estoque' || etapa === 'dono_do_chat' || etapa === 'gravar_mensagem' ? 'firestore_erro' : 'erro_interno')
      : 'solicitacao_invalida'
    return sendJson(status, { ok: false, error: message, etapa: diagnostic.etapa !== 'solicitacao' ? diagnostic.etapa : etapa, codigo }, headers)
  }
}

export const POST = handler
export const OPTIONS = handler
