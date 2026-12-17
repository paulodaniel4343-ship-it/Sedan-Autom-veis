import { useEffect, useRef, useState, type FormEvent } from 'react'
import { signInAnonymously } from 'firebase/auth'
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore'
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
  const [error, setError] = useState(restored.error)
  const messagesEnd = useRef<HTMLDivElement>(null)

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
      const session = await createConversation(db, { name, phone, ownerUid: activeUser.uid })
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
    setSending(true)
    setError('')
    try {
      await sendChatMessage(db, { chatId, leadId, ownerUid: user.uid, text: draft })
      setDraft('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível enviar a mensagem.')
    } finally {
      setSending(false)
    }
  }

  const whatsappNumber = (import.meta.env.VITE_WHATSAPP_NUMBER as string | undefined)?.replace(/\D/g, '')
  const hasConversation = Boolean(chatId && leadId)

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
          <div><strong>Olá! Que bom ter você por aqui.</strong><p>Conte o que está procurando e nossa equipe vai ajudar a encontrar o carro ideal.</p></div>
        </div>
        {!firebaseConfigured && <FirebaseSetupNotice />}
        {error && <ErrorMessage message={error} />}
        {hasConversation ? (
          <div className="chat-messages">
            {messages.length === 0 && <p className="chat-first-note">Pode mandar sua primeira mensagem quando quiser. Nosso time receberá seu contato.</p>}
            {messages.map((message) => (
              <article className={`chat-bubble ${message.senderRole === 'customer' ? 'outgoing' : 'incoming'}`} key={message.id}>
                <p>{message.text}</p>
                <time>{message.createdAt?.toDate?.().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) ?? ''}</time>
              </article>
            ))}
            <div ref={messagesEnd} />
          </div>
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
