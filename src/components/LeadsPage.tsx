import { useEffect, useMemo, useState } from 'react'
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore'
import { signOut } from 'firebase/auth'
import { auth, db } from '../firebase'
import { ArrowLeft, LogOut, MessageCircle, Search, UsersRound } from 'lucide-react'
import type { Lead, LeadScore } from '../types'
import { ErrorMessage, LoadingState } from './StatusMessage'

const scoreLabel: Record<LeadScore, string> = { hot: 'Quente', warm: 'Morno', cold: 'Frio' }

function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join('').toLocaleUpperCase('pt-BR')
}

function relativeDate(date?: Date) {
  if (!date) return 'agora'
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000))
  if (minutes < 1) return 'agora'
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `há ${hours} h`
  const days = Math.floor(hours / 24)
  return days === 1 ? 'ontem' : `há ${days} dias`
}

export default function LeadsPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [leads, setLeads] = useState<Lead[]>([])
  const [filter, setFilter] = useState('Todas')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(Boolean(db))
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)

  async function deleteLeads(all: boolean) {
    if (!auth?.currentUser) return
    const confirmation = window.prompt('Digite EXCLUIR para confirmar')
    if (confirmation !== 'EXCLUIR') return
    const deleteChats = window.confirm('Também apagar conversas ligadas aos leads?')
    setDeleting(true)
    setError('')
    try {
      const token = await auth.currentUser.getIdToken()
      const apiBase = ((import.meta.env.VITE_TEAM_API_URL as string | undefined) ?? '').replace(/\/+$/, '')
      const response = await fetch(`${apiBase}/api/leads/delete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ all, leadIds: all ? [] : Array.from(selected), deleteChats, confirmation }),
      })
      const payload = await response.json() as { ok?: boolean; deleted?: number; error?: string }
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'Não foi possível excluir os leads.')
      setSelected(new Set())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível excluir os leads.')
    } finally {
      setDeleting(false)
    }
  }

  async function logout() {
    if (!auth) return
    try {
      await signOut(auth)
    } catch (reason) {
      setError(reason instanceof Error ? `Não foi possível encerrar a sessão: ${reason.message}` : 'Não foi possível encerrar a sessão.')
    }
  }

  useEffect(() => {
    if (!db) return
    const leadsQuery = query(collection(db, 'leads'), orderBy('lastMessageAt', 'desc'))
    return onSnapshot(leadsQuery, (snapshot) => {
      setLeads(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Lead)))
      setLoading(false)
      setError('')
    }, (reason: Error) => {
      setError(`Não foi possível carregar as conversas. Verifique a permissão de administrador: ${reason.message}`)
      setLoading(false)
    })
  }, [])

  const visibleLeads = useMemo(() => leads.filter((lead) => {
    const matchesScore = filter === 'Todas' || scoreLabel[lead.score] === filter
    const term = search.trim().toLocaleLowerCase('pt-BR')
    return matchesScore && (!term || `${lead.name} ${lead.phone} ${lead.interest ?? ''} ${lead.veiculoNome ?? ''} ${lead.lastMessage}`.toLocaleLowerCase('pt-BR').includes(term))
  }), [filter, leads, search])

  return (
    <main className="leads-page">
      <header className="leads-header">
        <div className="leads-header-inner">
          <button className="leads-back" type="button" onClick={() => onNavigate('/')} aria-label="Voltar ao estoque"><ArrowLeft size={19} /></button>
          <div><span className="section-kicker">PAINEL DO LOJISTA</span><h1>Conversas <span>e oportunidades.</span></h1></div>
          <button className="logout-button" type="button" onClick={() => void logout()}><LogOut size={17} /><span>Sair</span></button>
        </div>
      </header>
      <section className="leads-content">
        <div className="leads-summary"><div className="summary-icon"><UsersRound size={22} /></div><div><strong>{leads.length}</strong><span>leads recebidos</span></div><div className="summary-live"><span /> Atualização ao vivo</div></div>
        <div className="leads-tools">
          <div className="leads-filters" role="group" aria-label="Filtrar conversas">
            {['Todas', 'Quente', 'Morno', 'Frio'].map((option) => <button key={option} type="button" className={filter === option ? 'selected' : ''} onClick={() => setFilter(option)}>{option}</button>)}
          </div>
          <label className="leads-search"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar conversas" aria-label="Buscar conversas" /></label>
        </div>
        <div className="leads-delete-actions">
          <button type="button" disabled={!selected.size || deleting} onClick={() => void deleteLeads(false)}>Excluir selecionados ({selected.size})</button>
          <button type="button" disabled={deleting || !leads.length} onClick={() => void deleteLeads(true)}>Excluir todos os leads</button>
        </div>
        {error && <ErrorMessage message={error} />}
        {loading ? <LoadingState label="Carregando conversas..." /> : visibleLeads.length ? (
          <div className="lead-list">
            {visibleLeads.map((lead) => (
              <article className="lead-card" key={lead.id}>
                <input type="checkbox" checked={selected.has(lead.id)} onChange={(event) => setSelected((current) => {
                  const next = new Set(current)
                  if (event.target.checked) next.add(lead.id)
                  else next.delete(lead.id)
                  return next
                })} aria-label={`Selecionar ${lead.name}`} />
                <div className="lead-avatar">{initials(lead.name)}</div>
                <div className="lead-main">
                  <div className="lead-title-row"><h2>{lead.name}</h2><time>{relativeDate(lead.lastMessageAt?.toDate?.())}</time></div>
                  <div className="lead-tags"><span className={`score-tag ${lead.score}`}>{scoreLabel[lead.score] ?? 'Novo'}</span>{(lead.veiculoNome || lead.interest) && <span className="interest-tag">{lead.veiculoNome || lead.interest}</span>}</div>
                  <p>{lead.lastMessage || `Novo contato pelo site · ${lead.phone}`}</p>
                </div>
                <a className="lead-whatsapp" href={`https://wa.me/${lead.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" aria-label={`Responder ${lead.name} no WhatsApp`}><MessageCircle size={19} /></a>
              </article>
            ))}
          </div>
        ) : <div className="leads-empty"><UsersRound size={26} /><h2>{leads.length ? 'Nenhuma conversa encontrada' : 'As novas conversas aparecerão aqui'}</h2><p>{leads.length ? 'Experimente outro filtro ou termo de busca.' : 'Quando alguém iniciar um atendimento, você verá os dados e a mensagem nesta tela.'}</p></div>}
      </section>
    </main>
  )
}
