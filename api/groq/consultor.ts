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
    if (typeof body.chatId === 'string' && body.chatId.trim()) await assertChatOwner(input.chatId, identity.uid)
    if (input.chatId) {
      const chat = await adminDb().collection('chats').doc(input.chatId).get()
      if (chat.data()?.handoff === true) {
        return sendJson(200, { ok: true, data: { handoff: true, answer: 'Nossa equipe já foi avisada e vai continuar por aqui.' } }, headers)
      }
    }
    etapa = 'rate_limit'
    rateLimit(request, identity.uid)
    if (input.chatId && await recentHumanResponse(input.chatId)) {
      return sendJson(200, { ok: true, data: { paused: true, answer: 'Um atendente humano assumiu a conversa.' } }, headers)
    }
    etapa = 'config_groq'
    const config = await groqConfig()
    etapa = 'estoque'
    const vehicles = await adminDb().collection('veiculos').limit(40).get()
    const inventory = vehicles.docs.filter((doc) => doc.data().published === true && doc.data().status === 'available').slice(0, 15).map((doc) => {
      const data = doc.data()
      return {
        id: doc.id,
        marca: data.make,
        modelo: data.model,
        versao: data.version,
        ano: data.year,
        preco: data.price,
        km: data.mileage,
        cambio: data.transmission,
        combustivel: data.fuel,
        miniatura: data.capaThumb,
      }
    })
    const history = Array.isArray(body.history) ? body.history.slice(-8) : []
    etapa = 'chamada_groq'
    const answer = await callGroq(config.functions.consultorNecessidades, [
      { role: 'system', content: `Estoque disponível: ${JSON.stringify(inventory)}` },
      ...history.map((item: { role: 'user' | 'assistant'; content: string }) => ({ role: item.role, content: item.content })),
      { role: 'user', content: input.message },
    ], process.env.GROQ_MODEL_CONSULTOR)
    etapa = 'gravar_mensagem'
    let parsed: { resumo?: unknown; recomendacoes?: unknown }
    try {
      parsed = JSON.parse(answer.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()) as typeof parsed
    } catch {
      parsed = {}
    }
    const validIds = new Set(inventory.map((vehicle) => vehicle.id))
    const recommendations = Array.isArray(parsed.recomendacoes)
      ? parsed.recomendacoes
        .filter((item): item is { veiculoId: string; motivo: unknown } => Boolean(item && typeof item === 'object' && typeof (item as { veiculoId?: unknown }).veiculoId === 'string'))
        .filter((item, index, items) => items.findIndex((candidate) => candidate.veiculoId === item.veiculoId) === index)
        .filter((item) => validIds.has(item.veiculoId))
        .slice(0, 3)
        .map((item) => {
          const vehicle = inventory.find((candidate) => candidate.id === item.veiculoId)!
          const name = [vehicle.marca, vehicle.modelo, vehicle.versao, vehicle.ano].filter(Boolean).join(' ')
          return {
            veiculoId: vehicle.id,
            nome: name,
            preco: vehicle.preco,
            km: vehicle.km,
            miniatura: typeof vehicle.miniatura === 'string' ? vehicle.miniatura : '',
            motivo: typeof item.motivo === 'string' ? item.motivo.replace(/\*\*/g, '').trim() : '',
          }
        })
      : []
    const resumo = typeof parsed.resumo === 'string' ? parsed.resumo.replace(/\*\*/g, '').trim() : 'Confira estas opções disponíveis.'
    if (input.chatId) {
      await adminDb().collection('chats').doc(input.chatId).collection('messages').add({
        text: JSON.stringify({ resumo, recomendacoes: recommendations.map(({ veiculoId, motivo }) => ({ veiculoId, motivo })) }), senderId: 'groq', senderRole: 'assistant', author: 'ia-consultor', createdAt: FieldValue.serverTimestamp(),
      })
      await adminDb().collection('chats').doc(input.chatId).set({ aiMode: 'consultor', lastMessageAt: FieldValue.serverTimestamp() }, { merge: true })
      etapa = 'analise'
      await analyzeChatIfDue(input.chatId).catch(() => undefined)
    }
    return sendJson(200, { ok: true, data: { resumo, recomendacoes: recommendations } }, headers)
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
