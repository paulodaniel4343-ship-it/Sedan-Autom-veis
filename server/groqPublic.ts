import { adminAuth, adminDb, corsHeaders, TeamAccessError } from './teamAccess.js'
import { logServerFailure } from './groq.js'

const windows = new Map<string, { start: number; count: number }>()

export function publicHeaders(request: Request) {
  try {
    const headers = corsHeaders(request)
    headers.set('Content-Type', 'application/json; charset=utf-8')
    return headers
  } catch (reason) {
    logServerFailure('origem', reason)
    throw reason
  }
}

export async function publicIdentity(request: Request) {
  const authHeader = request.headers.get('authorization')
  if (!authHeader?.startsWith('Bearer ')) throw new TeamAccessError('Autenticação necessária.', 401)
  try {
    return await adminAuth().verifyIdToken(authHeader.slice(7), true)
  } catch (reason) {
    logServerFailure('token', reason)
    throw new TeamAccessError('Sessão inválida ou expirada.', 401)
  }
}

export async function assertChatOwner(chatId: string, uid: string) {
  try {
    const chat = await adminDb().collection('chats').doc(chatId).get()
    if (!chat.exists || chat.data()?.ownerUid !== uid) {
      throw new TeamAccessError('Conversa não encontrada.', 404)
    }
    return chat
  } catch (reason) {
    logServerFailure('dono_do_chat', reason)
    throw reason
  }
}

export function rateLimit(request: Request, uid: string) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const key = `${uid}:${ip}`
  const now = Date.now()
  const current = windows.get(key)
  if (!current || now - current.start >= 10 * 60_000) {
    windows.set(key, { start: now, count: 1 })
    return
  }
  if (current.count >= 20) {
    const error = new TeamAccessError('Muitas solicitações. Tente novamente em alguns minutos.', 429)
    logServerFailure('rate_limit', error)
    throw error
  }
  current.count++
}

export function validatePublicInput(body: Record<string, unknown>) {
  try {
    if (typeof body.chatId !== 'string' && body.chatId !== undefined) throw new TeamAccessError('Conversa inválida.', 400)
    if (body.chatId !== undefined && !String(body.chatId).trim()) throw new TeamAccessError('Conversa inválida.', 400)
    if (typeof body.message !== 'string' || !body.message.trim() || body.message.length > 500) {
      throw new TeamAccessError('Mensagem inválida.', 400)
    }
    if (body.history !== undefined) {
      if (!Array.isArray(body.history) || body.history.length > 8) throw new TeamAccessError('Histórico inválido.', 400)
      for (const item of body.history) {
        if (!item || typeof item !== 'object') throw new TeamAccessError('Histórico inválido.', 400)
        const entry = item as Record<string, unknown>
        if (!['user', 'assistant'].includes(String(entry.role)) || typeof entry.content !== 'string' || entry.content.length > 500) {
          throw new TeamAccessError('Histórico inválido.', 400)
        }
      }
    }
    return { chatId: typeof body.chatId === 'string' ? body.chatId.trim() : '', message: body.message.trim() }
  } catch (reason) {
    logServerFailure('entrada', reason)
    throw reason
  }
}

