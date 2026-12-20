import { FieldValue } from 'firebase-admin/firestore'
import {
  adminDb,
  corsHeaders,
  requestBody,
  requirePost,
  sendJson,
  TeamAccessError,
  verifiedIdentity,
} from '../../server/teamAccess.js'
import { callGroq, errorDetails, groqConfig, logServerFailure } from '../../server/groq.js'

async function handler(request: Request) {
  let headers = new Headers()
  let etapa = 'inicio'
  try {
    headers = corsHeaders(request)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    requirePost(request)
    etapa = 'token'
    const identity = await verifiedIdentity(request)
    etapa = 'mensagens'
    const profile = await adminDb().collection('users').doc(identity.uid).get()
    if (!['owner', 'manager', 'staff'].includes(String(profile.data()?.role))) {
      throw new TeamAccessError('Você não tem permissão para analisar chats.', 403)
    }
    const body = await requestBody(request)
    if (typeof body.chatId !== 'string' || !body.chatId.trim()) {
      throw new TeamAccessError('Informe o chatId.', 400)
    }
    const chatId = body.chatId.trim()
    let messages: Array<{ role: 'user' | 'assistant'; content: string }>
    if (Array.isArray(body.messages)) {
      messages = body.messages
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          role: item.senderRole === 'staff' || item.role === 'assistant' ? 'assistant' as const : 'user' as const,
          content: typeof item.text === 'string' ? item.text : typeof item.content === 'string' ? item.content : '',
        }))
        .filter((item) => item.content.trim())
        .slice(-30)
    } else {
      const snapshot = await adminDb()
        .collection('chats').doc(chatId).collection('messages')
        .orderBy('createdAt', 'desc').limit(30).get()
      messages = snapshot.docs.reverse().map((doc) => {
        const data = doc.data()
        return {
          role: data.senderRole === 'staff' ? 'assistant' as const : 'user' as const,
          content: typeof data.text === 'string' ? data.text : '',
        }
      }).filter((item) => item.content.trim())
    }
    if (!messages.length) throw new TeamAccessError('O chat não possui mensagens para analisar.', 400)

    etapa = 'config_groq'
    const config = await groqConfig()
    etapa = 'chamada_groq'
    const raw = await callGroq(config.functions.analisadorChats, [
      { role: 'system', content: `Mensagens recentes:\n${messages.map((item) => `${item.role}: ${item.content}`).join('\n')}` },
    ], process.env.GROQ_MODEL_ANALISADOR)
    let analysis: { label?: unknown; summary?: unknown; alert?: unknown; confidence?: unknown }
    try {
      const jsonText = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
      analysis = JSON.parse(jsonText) as typeof analysis
    } catch {
      throw new TeamAccessError('A análise da Groq não veio em JSON válido.', 502)
    }
    const labels = config.functions.analisadorChats.validLabels || []
    const label = labels.includes(String(analysis.label)) ? String(analysis.label) : 'Só curioso'
    const summary = typeof analysis.summary === 'string' ? analysis.summary.slice(0, 500) : 'Sem resumo disponível.'
    const alert = analysis.alert === true
    const confidenceValue = Number(analysis.confidence)
    const confidence = Number.isFinite(confidenceValue) ? Math.max(0, Math.min(1, confidenceValue)) : 0
    const analysisData = { label, summary, alert, confidence, analyzedAt: FieldValue.serverTimestamp() }
    etapa = 'gravar_analise'
    await adminDb().collection('chats').doc(chatId).set({
      aiAnalysis: analysisData,
      aiLabel: label,
      aiSummary: summary,
      aiAlert: alert,
      aiLastAnalyzedAt: FieldValue.serverTimestamp(),
    }, { merge: true })
    return sendJson(200, { ok: true, data: { label, summary, alert, confidence } }, headers)
  } catch (reason) {
    logServerFailure(etapa, reason)
    const diagnostic = errorDetails(reason)
    const status = reason instanceof TeamAccessError ? reason.statusCode : 500
    const message = status === 500 ? 'Não foi possível analisar o chat.' : reason instanceof Error ? reason.message : 'Solicitação inválida.'
    const codigo = status === 500
      ? (diagnostic.codigo !== 'erro_interno' ? diagnostic.codigo : etapa === 'mensagens' || etapa === 'gravar_analise' ? 'firestore_erro' : 'erro_interno')
      : 'solicitacao_invalida'
    return sendJson(status, { ok: false, error: message, etapa: diagnostic.etapa !== 'solicitacao' ? diagnostic.etapa : etapa, codigo }, headers)
  }
}

export const POST = handler
export const OPTIONS = handler
