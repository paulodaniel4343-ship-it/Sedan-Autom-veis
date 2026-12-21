import { adminDb, corsHeaders, requestBody, sendJson, TeamAccessError, verifiedIdentity } from '../../server/teamAccess.js'

async function handler(request: Request) {
  const headers = corsHeaders(request)
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  try {
    if (request.method !== 'POST') throw new TeamAccessError('Método não permitido.', 405)
    const identity = await verifiedIdentity(request)
    const role = identity.teamRole
    if (role !== 'owner' && role !== 'manager') throw new TeamAccessError('Somente dono ou gerente pode limpar leads.', 403)
    const body = await requestBody(request)
    if (body.confirmation !== 'EXCLUIR') throw new TeamAccessError('Confirmação inválida.', 400)
    const db = adminDb()
    const profile = await db.collection('users').doc(identity.uid).get()
    if (profile.data()?.role !== role) throw new TeamAccessError('O papel desta conta foi alterado.', 403)

    const deleteChats = body.deleteChats === true
    const ids = Array.isArray(body.leadIds) ? body.leadIds.filter((id): id is string => typeof id === 'string' && Boolean(id)).slice(0, 500) : []
    const all = body.all === true
    if (!all && ids.length === 0) throw new TeamAccessError('Selecione ao menos um lead.', 400)

    const leads = all ? (await db.collection('leads').get()).docs : await Promise.all(ids.map((id) => db.collection('leads').doc(id).get()))
    let deleted = 0
    for (const lead of leads) {
      if (!lead.exists) continue
      if (deleteChats) {
        const chats = await db.collection('chats').where('leadId', '==', lead.id).get()
        for (const chat of chats.docs) await db.recursiveDelete(chat.ref)
      }
      await lead.ref.delete()
      deleted += 1
    }
    return sendJson(200, { ok: true, deleted }, headers)
  } catch (reason) {
    if (reason instanceof TeamAccessError) return sendJson(reason.statusCode, { ok: false, error: reason.message }, headers)
    console.error('Erro ao excluir leads', reason)
    return sendJson(500, { ok: false, error: 'Não foi possível excluir os leads.' }, headers)
  }
}

export const POST = handler
export const OPTIONS = handler
