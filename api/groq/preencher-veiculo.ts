import { adminDb, corsHeaders, requestBody, sendJson, TeamAccessError, verifiedIdentity } from '../../server/teamAccess.js'
import { callGroq, groqConfig } from '../../server/groq.js'

const windows = new Map<string, { start: number; count: number }>()

async function handler(request: Request) {
  let headers = new Headers()
  try {
    headers = corsHeaders(request)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (request.method !== 'POST') throw new TeamAccessError('Método não permitido.', 405)
    const identity = await verifiedIdentity(request)
    const profile = await adminDb().collection('users').doc(identity.uid).get()
    if (!['owner', 'manager'].includes(String(profile.data()?.role))) throw new TeamAccessError('Sem permissão.', 403)
    const body = await requestBody(request)
    if (typeof body.description !== 'string' || body.description.trim().length < 3 || body.description.length > 120) throw new TeamAccessError('Descrição inválida.', 400)
    const now = Date.now()
    const current = windows.get(identity.uid)
    if (!current || now - current.start >= 10 * 60_000) windows.set(identity.uid, { start: now, count: 1 })
    else {
      if (current.count >= 20) throw new TeamAccessError('Muitas solicitações. Tente novamente em alguns minutos.', 429)
      current.count++
    }
    const categories = await adminDb().collection('categorias').where('active', '==', true).get()
    const categoryNames = categories.docs.map((doc) => String(doc.data().name || '')).filter(Boolean)
    const config = await groqConfig()
    const raw = await callGroq(config.functions.preencherVeiculo, [
      { role: 'system', content: `Categorias existentes: ${JSON.stringify(categoryNames)}\nDescrição do usuário: ${body.description.trim()}` },
    ], process.env.GROQ_MODEL_PREENCHER_VEICULO)
    let parsed: Record<string, unknown>
    try { parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as Record<string, unknown> } catch { throw new TeamAccessError('A IA não retornou JSON válido.', 502) }
    const text = (key: string) => typeof parsed[key] === 'string' ? String(parsed[key]).slice(0, 120) : ''
    const opcionais = Array.isArray(parsed.opcionais) ? parsed.opcionais.filter((item): item is string => typeof item === 'string').slice(0, 20) : []
    const result = {
      marca: text('marca'),
      modelo: text('modelo'),
      versao: text('versao'),
      ano: text('ano'),
      categoria: text('categoria'),
      cambio: text('cambio'),
      combustivel: text('combustivel'),
      opcionais,
      descricao: text('descricao').slice(0, 500),
    }
    return sendJson(200, { ok: true, data: result }, headers)
  } catch (reason) {
    const status = reason instanceof TeamAccessError ? reason.statusCode : 500
    return sendJson(status, { ok: false, error: status === 500 ? 'Não foi possível sugerir os dados.' : reason instanceof Error ? reason.message : 'Solicitação inválida.' }, headers)
  }
}

export const POST = handler
export const OPTIONS = handler
