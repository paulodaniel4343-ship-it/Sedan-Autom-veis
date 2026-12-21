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
    const chatRef = adminDb().collection('chats').doc(input.chatId)
    const chatSnapshot = await chatRef.get()
    if (chatSnapshot.data()?.handoff === true) {
      return sendJson(200, { ok: true, data: { handoff: true, answer: 'Nossa equipe já foi avisada e vai continuar por aqui.' } }, headers)
    }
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
    let vehicleName = typeof body.vehicleName === 'string' ? body.vehicleName.trim() : ''
    if (!vehicleName && typeof body.vehicleId === 'string' && body.vehicleId.trim()) {
      const vehicle = await adminDb().collection('veiculos').doc(body.vehicleId.trim()).get()
      const data = vehicle.data()
      if (data) vehicleName = [data.make, data.model, data.version, data.year].filter(Boolean).join(' ')
    }
    const vehicleContext = vehicleName
      ? `Veículo de interesse informado pelo cliente: ${vehicleName}`
      : ''
    etapa = 'chamada_groq'
    const answerRaw = await callGroq(config.functions.atendenteVirtual, [
      { role: 'system', content: `Contexto: ${JSON.stringify({ company: config.businessContext, inventory })}${vehicleContext ? `\n${vehicleContext}` : ''}` },
      ...history.map((item: { role: 'user' | 'assistant'; content: string }) => ({ role: item.role, content: item.content })),
      { role: 'user', content: input.message },
    ], process.env.GROQ_MODEL_ATENDENTE)
    const handoff = answerRaw.includes('[ENCAMINHAR_EQUIPE]')
    const answer = answerRaw.replace('[ENCAMINHAR_EQUIPE]', '').trim()
    etapa = 'gravar_mensagem'
    const messages = adminDb().collection('chats').doc(input.chatId).collection('messages')
    await messages.add({ text: answer, senderId: 'groq', senderRole: 'assistant', author: 'ia-atendente', createdAt: FieldValue.serverTimestamp() })
    await chatRef.set({
      aiMode: 'atendente',
      lastMessageAt: FieldValue.serverTimestamp(),
      ...(handoff ? { handoff: true, handoffAt: FieldValue.serverTimestamp() } : {}),
    }, { merge: true })
    etapa = 'analise'
    await analyzeChatIfDue(input.chatId).catch(() => undefined)
    return sendJson(200, { ok: true, data: { answer, handoff } }, headers)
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
