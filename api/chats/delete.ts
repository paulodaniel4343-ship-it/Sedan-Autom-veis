import { adminDb, corsHeaders, requestBody, sendJson, TeamAccessError, verifiedIdentity } from '../../server/teamAccess.js'

async function handler(request: Request) {
  let headers = new Headers()
  try {
    headers = corsHeaders(request)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (request.method !== 'POST') throw new TeamAccessError('Método não permitido.', 405)
    const identity = await verifiedIdentity(request)
    const profile = await adminDb().collection('users').doc(identity.uid).get()
    if (!['owner', 'manager'].includes(String(profile.data()?.role))) {
      throw new TeamAccessError('Você não tem permissão para excluir conversas.', 403)
    }
    const body = await requestBody(request)
    if (typeof body.chatId !== 'string' || !body.chatId.trim()) throw new TeamAccessError('Conversa inválida.', 400)
    const chatId = body.chatId.trim()
    const chat = await adminDb().collection('chats').doc(chatId).get()
    await adminDb().recursiveDelete(adminDb().collection('chats').doc(chatId))
    if (body.deleteLead === true) {
      const leadId = chat.data()?.leadId
      if (typeof leadId === 'string' && leadId) await adminDb().collection('leads').doc(leadId).delete()
    }
    return sendJson(200, { ok: true }, headers)
  } catch (reason) {
    const status = reason instanceof TeamAccessError ? reason.statusCode : 500
    return sendJson(status, { ok: false, error: status === 500 ? 'Não foi possível excluir a conversa.' : reason instanceof Error ? reason.message : 'Solicitação inválida.' }, headers)
  }
}

export const POST = handler
export const OPTIONS = handler
