import { FieldValue } from 'firebase-admin/firestore'
import { adminDb, requestBody, requirePost, sendJson, TeamAccessError } from '../../server/teamAccess.js'
import { callGroq, errorDetails, GroqDiagnosticError, groqConfig, logServerFailure } from '../../server/groq.js'
import { assertChatOwner, publicHeaders, publicIdentity, rateLimit, validatePublicInput } from '../../server/groqPublic.js'
import { analyzeChatIfDue, recentHumanResponse } from '../../server/chatAi.js'

function extractJsonObject(text: string) {
  const start = text.indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    if (char === '{') depth += 1
    if (char === '}') {
      depth -= 1
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, index + 1)) as unknown } catch { return null }
      }
    }
  }
  return null
}

function fallbackInventory(text: string, inventory: Array<{ id: string; marca: unknown; modelo: unknown; versao: unknown; ano: unknown; preco: unknown; km: unknown; cambio: unknown; combustivel: unknown; categoria: unknown; miniatura: unknown }>) {
  const normalized = text.toLocaleLowerCase('pt-BR')
  const budgetMatch = normalized.match(/(?:até|max(?:imo)?|orçamento(?: de)?|r\$?\s*)\s*(\d+(?:[.,]\d+)?)\s*(mil|milhões?|k)?/i)
  let budget = budgetMatch ? Number(budgetMatch[1].replace(',', '.')) : null
  if (budget !== null && /mil/i.test(budgetMatch?.[2] ?? '')) budget *= 1000
  if (budget !== null && budget < 1000 && /k/i.test(budgetMatch?.[2] ?? '')) budget *= 1000
  return inventory.filter((vehicle) => {
    if (budget !== null && typeof vehicle.preco === 'number' && vehicle.preco > budget) return false
    if (/(automátic|automatic)/i.test(normalized) && !/automátic|automatic/i.test(String(vehicle.cambio))) return false
    if (/(manual)/i.test(normalized) && !/manual/i.test(String(vehicle.cambio))) return false
    if (/flex/i.test(normalized) && !/flex/i.test(String(vehicle.combustivel))) return false
    const category = String(vehicle.categoria).toLocaleLowerCase('pt-BR')
    const mentionedCategory = ['suv', 'sedan', 'hatch', 'picape', 'náutica'].find((item) => normalized.includes(item))
    return !mentionedCategory || category.includes(mentionedCategory)
  }).slice(0, 3)
}

function recommendationsFromParsed(parsed: unknown, inventory: Array<{ id: string; marca: unknown; modelo: unknown; versao: unknown; ano: unknown; preco: unknown; km: unknown; cambio: unknown; combustivel: unknown; categoria: unknown; miniatura: unknown }>) {
  if (!parsed || typeof parsed !== 'object') return null
  const object = parsed as { resumo?: unknown; recomendacoes?: unknown }
  if (typeof object.resumo !== 'string' || !Array.isArray(object.recomendacoes)) return null
  const validIds = new Set(inventory.map((vehicle) => vehicle.id))
  const recommendations = object.recomendacoes
    .filter((item): item is { veiculoId: string; motivo: string } => Boolean(item && typeof item === 'object'
      && typeof (item as { veiculoId?: unknown }).veiculoId === 'string'
      && typeof (item as { motivo?: unknown }).motivo === 'string'))
    .filter((item, index, items) => items.findIndex((candidate) => candidate.veiculoId === item.veiculoId) === index)
    .filter((item) => validIds.has(item.veiculoId))
    .slice(0, 3)
  return { resumo: object.resumo.replace(/\*\*/g, '').trim(), recommendations }
}

function enrichedRecommendations(items: Array<{ veiculoId: string; motivo: string }>, inventory: Array<{ id: string; marca: unknown; modelo: unknown; versao: unknown; ano: unknown; preco: unknown; km: unknown; cambio: unknown; combustivel: unknown; categoria: unknown; miniatura: unknown }>) {
  return items.map((item) => {
    const vehicle = inventory.find((candidate) => candidate.id === item.veiculoId)!
    return {
      veiculoId: vehicle.id,
      nome: [vehicle.marca, vehicle.modelo, vehicle.versao, vehicle.ano].filter(Boolean).join(' '),
      preco: vehicle.preco,
      km: vehicle.km,
      miniatura: typeof vehicle.miniatura === 'string' ? vehicle.miniatura : '',
      motivo: item.motivo.replace(/\*\*/g, '').trim(),
    }
  })
}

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
        categoria: data.category,
        miniatura: data.capaThumb,
      }
    })
    const history = Array.isArray(body.history) ? body.history.slice(-8) : []
    etapa = 'chamada_groq'
    const groqMessages = [
      { role: 'system' as const, content: `Estoque disponível: ${JSON.stringify(inventory)}` },
      ...history.map((item: { role: 'user' | 'assistant'; content: string }) => ({ role: item.role, content: item.content })),
      { role: 'user' as const, content: input.message },
    ]
    let parsedResult: { resumo: string; recommendations: Array<{ veiculoId: string; motivo: string }> } | null = null
    try {
      const answer = await callGroq(config.functions.consultorNecessidades, groqMessages, process.env.GROQ_MODEL_CONSULTOR)
      parsedResult = (() => {
        const parsed = extractJsonObject(answer)
        const validated = recommendationsFromParsed(parsed, inventory)
        return validated ? { resumo: validated.resumo, recommendations: validated.recommendations } : null
      })()
      if (!parsedResult) {
        const simpleAnswer = await callGroq(config.functions.consultorNecessidades, [
          { role: 'system', content: 'Retorne somente JSON com resumo e recomendacoes. recomendacoes deve conter veiculoId e motivo. Use apenas ids deste estoque: ' + JSON.stringify(inventory.map(({ id, marca, modelo, versao, ano }) => ({ id, marca, modelo, versao, ano }))) },
          { role: 'user', content: input.message },
        ], process.env.GROQ_MODEL_CONSULTOR)
        const validated = recommendationsFromParsed(extractJsonObject(simpleAnswer), inventory)
        if (validated) parsedResult = { resumo: validated.resumo, recommendations: validated.recommendations }
      }
    } catch (reason) {
      console.error('[groq-consultor]', { etapa, codigo: reason instanceof GroqDiagnosticError ? reason.codigo : 'groq_falha' })
    }
    if (!parsedResult) {
      const fallback = fallbackInventory(input.message, inventory)
      parsedResult = fallback.length
        ? { resumo: 'Encontrei opções próximas no estoque disponível.', recommendations: fallback.map((vehicle) => ({ veiculoId: vehicle.id, motivo: 'Opção disponível que atende aos critérios informados.' })) }
        : { resumo: 'Não encontramos uma opção disponível com esses critérios. Conte outros requisitos ou fale com a equipe.', recommendations: [] }
    }
    etapa = 'gravar_mensagem'
    const recommendations = enrichedRecommendations(parsedResult.recommendations, inventory)
    const resumo = parsedResult.resumo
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
