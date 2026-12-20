import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { adminDb } from './teamAccess.js'
import { callGroq, groqConfig, logServerFailure } from './groq.js'

export async function analyzeChatIfDue(chatId: string, force = false) {
  try {
    const db = adminDb()
    const chatRef = db.collection('chats').doc(chatId)
    const chat = await chatRef.get()
    if (!chat.exists) return
    const messages = await chatRef.collection('messages').orderBy('createdAt', 'asc').get()
    const customerCount = messages.docs.filter((doc) => doc.data().senderRole === 'customer').length
    if (!force && customerCount % 4 !== 0) return
    const config = await groqConfig()
  const functionConfig = config.functions.analisadorChats
  const recent = messages.docs.slice(-30).map((doc) => {
    const data = doc.data()
    return { role: data.senderRole === 'staff' ? 'assistant' as const : 'user' as const, content: String(data.text || '').slice(0, 500) }
  }).filter((item) => item.content)
  const raw = await callGroq(functionConfig, [
    { role: 'system', content: `Mensagens recentes:\n${recent.map((item) => `${item.role}: ${item.content}`).join('\n')}` },
  ], process.env.GROQ_MODEL_ANALISADOR)
  let parsed: { label?: unknown; summary?: unknown; alert?: unknown; confidence?: unknown }
  try {
    parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as typeof parsed
  } catch {
    return
  }
  const validLabels = config.functions.analisadorChats.validLabels || []
  const label = validLabels.includes(String(parsed.label)) ? String(parsed.label) : 'Só curioso'
  const summary = typeof parsed.summary === 'string' ? parsed.summary.slice(0, 500) : 'Sem resumo disponível.'
  const alert = parsed.alert === true
  const confidence = Math.max(0, Math.min(1, Number(parsed.confidence) || 0))
  await chatRef.set({
    aiLabel: label,
    aiSummary: summary,
    aiAlert: alert,
    aiAnalysis: { label, summary, alert, confidence, analyzedAt: FieldValue.serverTimestamp() },
    aiLastAnalyzedAt: FieldValue.serverTimestamp(),
  }, { merge: true })
    const leadId = chat.data()?.leadId
    if (typeof leadId === 'string') {
      await db.collection('leads').doc(leadId).set({ aiLabel: label, aiSummary: summary, aiAlert: alert }, { merge: true })
    }
  } catch (reason) {
    logServerFailure('analise', reason)
    throw reason
  }
}

export async function recentHumanResponse(chatId: string) {
  try {
    const snapshot = await adminDb().collection('chats').doc(chatId).collection('messages')
      .where('senderRole', '==', 'staff')
      .orderBy('createdAt', 'desc')
      .limit(1)
      .get()
    if (snapshot.empty) return false
    const createdAt = snapshot.docs[0].data().createdAt as Timestamp | undefined
    return Boolean(createdAt && Date.now() - createdAt.toMillis() < 15 * 60_000)
  } catch (reason) {
    logServerFailure('pausa_humana', reason)
    throw reason
  }
}
