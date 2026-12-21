import { useEffect, useRef, useState, type FormEvent } from 'react'
import { signInAnonymously } from 'firebase/auth'
import { collection, doc, getDoc, onSnapshot, orderBy, query, serverTimestamp, updateDoc } from 'firebase/firestore'
import { ArrowLeft, ArrowUpRight, MessageCircle, Send, ShieldCheck } from 'lucide-react'
import { auth, db, firebaseConfigured } from '../firebase'
import { createConversation, sendChatMessage } from '../data/firebase'
import type { ChatMessage } from '../types'
import { ErrorMessage, FirebaseSetupNotice, LoadingState } from './StatusMessage'

const sessionKey = (uid: string) => `sedan-chat-v1-${uid}`

function restoreConversation(uid?: string) {
  if (!uid) return { session: null, error: '' }
  try {
    const saved = window.localStorage.getItem(sessionKey(uid))
    if (!saved) return { session: null, error: '' }
    const session = JSON.parse(saved) as { chatId?: string; leadId?: string }
    return session.chatId && session.leadId
      ? { session: { chatId: session.chatId, leadId: session.leadId }, error: '' }
      : { session: null, error: '' }
  } catch (reason) {
    return {
      session: null,
      error: reason instanceof Error ? `Não foi possível restaurar a conversa: ${reason.message}` : 'Não foi possível restaurar a conversa.',
    }
  }
}

export default function ChatPage({
  user,
  onNavigate,
}: {
  user: { uid: string } | null
  onNavigate: (path: string) => void
}) {
  const [restored] = useState(() => restoreConversation(user?.uid))
  const [chatId, setChatId] = useState(restored.session?.chatId ?? '')
  const [leadId, setLeadId] = useState(restored.session?.leadId ?? '')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [retryText, setRetryText] = useState('')
  const [handoffFixedShown, setHandoffFixedShown] = useState(false)
  const vehicleInterestId = new URLSearchParams(window.location.search).get('veiculo')?.trim() ?? ''
  const [vehicleInterestName, setVehicleInterestName] = useState('')
  const [error, setError] = useState(restored.error)
  const messagesEnd = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!vehicleInterestId || !db) {
      setVehicleInterestName('')
      return
    }
    let active = true
    void getDoc(doc(db, 'veiculos', vehicleInterestId)).then((snapshot) => {
      if (!active) return
      const data = snapshot.data()
      const name = data ? [data.make, data.model, data.version, data.year].filter(Boolean).join(' ') : ''
      setVehicleInterestName(name)
    }).catch(() => setVehicleInterestName(''))
    return () => { active = false }
  }, [vehicleInterestId])

  useEffect(() => {
    if (!db || !chatId) return
    const messagesQuery = query(collection(db, 'chats', chatId, 'messages'), orderBy('createdAt', 'asc'))
    return onSnapshot(messagesQuery, (snapshot) => {
      setMessages(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as ChatMessage)))
      setError('')
    }, (reason: Error) => setError(`Não foi possível carregar as mensagens: ${reason.message}`))
  }, [chatId])

  useEffect(() => {
    messagesEnd.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  async function beginConversation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!auth || !db) {
      setError('Configure o Firebase antes de iniciar uma conversa.')
      return
    }
    setLoading(true)
    setError('')
    try {
      const activeUser = auth.currentUser ?? (await signInAnonymously(auth)).user
      const session = await createConversation(db, {
        name,
        phone,
        ownerUid: activeUser.uid,
        veiculoId: vehicleInterestId || undefined,
        veiculoNome: vehicleInterestName || undefined,
      })
      window.localStorage.setItem(sessionKey(activeUser.uid), JSON.stringify(session))
      setLeadId(session.leadId)
      setChatId(session.chatId)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível iniciar a conversa.')
    } finally {
      setLoading(false)
    }
  }

  async function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!db || !user || !chatId || !leadId || !draft.trim()) return
    await sendToAi(draft)
  }

  async function sendToAi(text: string) {
    if (!db || !auth?.currentUser || !chatId || !leadId) return
    const trimmed = text.trim()
    if (!trimmed) return
    setSending(true)
    setAiLoading(true)
    setError('')
    try {
      await sendChatMessage(db, { chatId, leadId, ownerUid: auth.currentUser.uid, text: trimmed })
      setDraft('')
      setRetryText('')
      const token = await auth.currentUser.getIdToken()
      const apiBase = ((import.meta.env.VITE_TEAM_API_URL as string | undefined) ?? '').replace(/\/+$/, '')
      const history = messages.slice(-8).map((message) => ({
        role: message.senderRole === 'customer' ? 'user' as const : 'assistant' as const,
        content: message.text,
      }))
      const response = await fetch(`${apiBase}/api/groq/atendente`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId, message: trimmed, history, vehicleId: vehicleInterestId || undefined, vehicleName: vehicleInterestName || undefined }),
      })
      const payload = await response.json() as { ok?: boolean; data?: { answer?: string; paused?: boolean; handoff?: boolean }; error?: string }
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'Não foi possível responder agora.')
      if (payload.data?.paused) setError(payload.data.answer || 'Um atendente humano assumiu a conversa.')
      if (payload.data?.handoff) setHandoffFixedShown(true)
    } catch (reason) {
      setRetryText(trimmed)
      setError(reason instanceof Error ? reason.message : 'Não foi possível enviar a mensagem.')
    } finally {
      setSending(false)
      setAiLoading(false)
    }
  }

  const whatsappNumber = (import.meta.env.VITE_WHATSAPP_NUMBER as string | undefined)?.replace(/\D/g, '')
  const hasConversation = Boolean(chatId && leadId)

  async function deleteConversation() {
    if (!db || !chatId || !window.confirm('Apagar esta conversa da sua visão?')) return
    await updateDoc(doc(db, 'chats', chatId), { clientDeletedAt: serverTimestamp() })
    const saved = auth?.currentUser ? sessionKey(auth.currentUser.uid) : ''
    if (saved) window.localStorage.removeItem(saved)
    setChatId('')
    setLeadId('')
    setMessages([])
  }

  useEffect(() => {
    if (!db || !chatId) return
    void getDoc(doc(db, 'chats', chatId)).then((snapshot) => {
      if (snapshot.data()?.clientDeletedAt) {
        setChatId('')
        setLeadId('')
      }
    })
  }, [chatId])

  return (
    <main className="chat-page">
      <header className="chat-header">
        <button className="chat-back" type="button" onClick={() => onNavigate('/')} aria-label="Voltar à vitrine"><ArrowLeft size={21} /></button>
        <div className="consultant-avatar">S</div>
        <div className="chat-header-copy"><strong>Atendimento Sedan</strong><span><span className="online-dot" /> Nossa equipe está por aqui</span></div>
        {whatsappNumber && <a className="chat-header-whatsapp" href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noreferrer">WhatsApp <ArrowUpRight size={15} /></a>}
      </header>
      <section className="chat-content">
        <div className="chat-date"><span>ATENDIMENTO</span></div>
        <div className="chat-welcome">
          <div className="welcome-icon"><MessageCircle size={20} /></div>
          <div><strong>Olá! Que bom ter você por aqui.</strong><p>{vehicleInterestId ? `Seu interesse no veículo ${vehicleInterestName || 'o veículo escolhido'} foi levado ao atendimento.` : 'Conte o que está procurando e nossa equipe vai ajudar a encontrar o carro ideal.'}</p></div>
        </div>
        {!firebaseConfigured && <FirebaseSetupNotice />}
        {error && <ErrorMessage message={error} />}
        {hasConversation ? (
          <>
            {whatsappNumber && <div className="chat-human-paused"><a href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noreferrer">Falar com a equipe</a></div>}
            {handoffFixedShown && <div className="chat-system-message">Nossa equipe já foi avisada e vai continuar por aqui.</div>}
            {retryText && <button type="button" className="chat-retry" onClick={() => void sendToAi(retryText)}>Tentar novamente</button>}
            <button type="button" className="chat-delete" onClick={() => void deleteConversation()}>Apagar conversa</button>
            <div className="chat-messages">
            {messages.length === 0 && <p className="chat-first-note">Pode mandar sua primeira mensagem quando quiser. Nosso time receberá seu contato.</p>}
            {messages.map((message) => (
              <article className={`chat-bubble ${message.senderRole === 'customer' ? 'outgoing' : 'incoming'}`} key={message.id}>
                <p>{message.text}</p>
                <time>{message.createdAt?.toDate?.().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) ?? ''}</time>
              </article>
            ))}
            {aiLoading && <p className="chat-first-note">Digitando...</p>}
            <div ref={messagesEnd} />
            </div>
          </>
        ) : (
          <form className="conversation-start-card" onSubmit={beginConversation}>
            <span className="section-kicker">COMECE UMA CONVERSA</span>
            <h1>Como podemos ajudar?</h1>
            <p>Deixe seus dados para nossa equipe continuar o atendimento com você.</p>
            <label>Seu nome<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nome e sobrenome" autoComplete="name" required minLength={2} /></label>
            <label>WhatsApp<input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="(00) 00000-0000" autoComplete="tel" inputMode="tel" required minLength={10} /></label>
            <button className="primary-button" type="submit" disabled={loading || !firebaseConfigured}>{loading ? 'Iniciando...' : 'Continuar atendimento'} <ArrowUpRight size={17} /></button>
            <div className="privacy-caption"><ShieldCheck size={15} /> Usaremos seus dados somente para este atendimento.</div>
          </form>
        )}
      </section>
      {hasConversation && (
        <form className="message-composer" onSubmit={submitMessage}>
          <label className="visually-hidden" htmlFor="chat-message">Mensagem</label>
          <input id="chat-message" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Escreva sua mensagem..." autoComplete="off" />
          <button type="submit" disabled={sending || !draft.trim()} aria-label="Enviar mensagem">{sending ? <LoadingState label="" /> : <Send size={19} />}</button>
        </form>
      )}
    </main>
  )
}
