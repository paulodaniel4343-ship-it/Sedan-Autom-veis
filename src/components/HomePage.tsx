import { useEffect, useMemo, useState } from 'react'
import { signInAnonymously } from 'firebase/auth'
import { collection, onSnapshot, orderBy, query, where } from 'firebase/firestore'
import { ArrowRight, CarFront, Check, ChevronDown, MessageCircle, Search, ShieldCheck, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import { auth, db, firebaseConfigured } from '../firebase'
import { mensagemErroFirebase } from '../lib/firebaseErrors'
import type { Vehicle, VehicleCategory, VehicleCategoryRecord } from '../types'
import { ErrorMessage, FirebaseSetupNotice, LoadingState } from './StatusMessage'
import { heroSlides } from '../data/heroSlides'

const fallbackCategories: Array<'Todos' | VehicleCategory> = ['Todos', 'SUV', 'Sedan', 'Hatch', 'Picape', 'Náutica']
const whatsappNumber = import.meta.env.VITE_WHATSAPP_NUMBER as string | undefined

function vehicleName(vehicle: Vehicle) {
  return [vehicle.make, vehicle.model, vehicle.version].filter(Boolean).join(' ')
}

function formatPrice(price: number | null) {
  if (price === null) return 'Preço sob consulta'
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(price)
}

function VehicleCard({
  vehicle,
  onNavigate,
}: {
  vehicle: Vehicle
  onNavigate: (path: string) => void
}) {
  const message = encodeURIComponent(`Olá! Tenho interesse no ${vehicleName(vehicle)}.`)
  const href = whatsappNumber
    ? `https://wa.me/${whatsappNumber.replace(/\D/g, '')}?text=${message}`
    : '/chat'

  return (
    <article className="vehicle-card">
      <div className="vehicle-image">
        {vehicle.capaThumb
          ? <img src={vehicle.capaThumb} alt={vehicleName(vehicle)} loading="lazy" />
          : <div className="vehicle-image-empty"><CarFront size={42} strokeWidth={1.4} /><span>Foto em breve</span></div>}
        <span className="category-tag">{vehicle.category}</span>
        {vehicle.featured && <span className="featured-tag">Destaque</span>}
      </div>
      <div className="vehicle-info">
        <div className="vehicle-overline">{vehicle.make} <span>·</span> {vehicle.year}</div>
        <h3>
          <button
            className="vehicle-title-link"
            type="button"
            onClick={() => onNavigate(`/veiculo/${encodeURIComponent(vehicle.id)}`)}
          >
            {vehicleName(vehicle)}
          </button>
        </h3>
        <p className="vehicle-specs">{vehicle.fuel} <span>·</span> {vehicle.transmission} <span>·</span> {vehicle.mileage.toLocaleString('pt-BR')} km</p>
        <div className="vehicle-card-bottom">
          <strong>{formatPrice(vehicle.price)}</strong>
          <a className="whatsapp-button" href={href} target={whatsappNumber ? '_blank' : undefined} rel={whatsappNumber ? 'noreferrer' : undefined}>
            <MessageCircle size={17} /> Tenho interesse
          </a>
        </div>
      </div>
    </article>
  )
}

export default function HomePage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [loading, setLoading] = useState(firebaseConfigured)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [activeCategory, setActiveCategory] = useState<string>('Todos')
  const [sort, setSort] = useState('recentes')
  const [consultorOpen, setConsultorOpen] = useState(false)
  const [consultorQuestion, setConsultorQuestion] = useState('')
  const [consultorAnswer, setConsultorAnswer] = useState('')
  const [consultorVehicles, setConsultorVehicles] = useState<Array<{ id: string; marca?: string; modelo?: string; ano?: string }>>([])
  const [consultorLoading, setConsultorLoading] = useState(false)
  const [categories, setCategories] = useState<VehicleCategoryRecord[]>([])
  const [heroIndex, setHeroIndex] = useState(0)
  const [heroPaused, setHeroPaused] = useState(false)

  useEffect(() => {
    if (heroPaused || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setInterval(() => setHeroIndex((current) => (current + 1) % heroSlides.length), 5000)
    return () => window.clearInterval(timer)
  }, [heroPaused])

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) entry.target.classList.add('in-view')
      })
    }, { threshold: 0.14 })
    document.querySelectorAll('.reveal-section').forEach((section) => observer.observe(section))
    return () => observer.disconnect()
  }, [])

  async function askConsultor(question = consultorQuestion) {
    if (!auth || !question.trim()) return
    setConsultorLoading(true)
    setConsultorAnswer('')
    setConsultorVehicles([])
    try {
      const activeUser = auth.currentUser ?? (await signInAnonymously(auth)).user
      const token = await activeUser.getIdToken()
      const apiBase = ((import.meta.env.VITE_TEAM_API_URL as string | undefined) ?? '').replace(/\/+$/, '')
      const response = await fetch(`${apiBase}/api/groq/consultor`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: question.trim(), history: [] }),
      })
      const payload = await response.json() as { ok?: boolean; data?: { answer?: string; recommendations?: Array<{ id: string; marca?: string; modelo?: string; ano?: string }> }; error?: string }
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'Não foi possível consultar agora.')
      setConsultorAnswer(payload.data?.answer || '')
      setConsultorVehicles(payload.data?.recommendations || [])
    } catch (reason) {
      setConsultorAnswer(reason instanceof Error ? reason.message : 'Não foi possível consultar agora.')
    } finally {
      setConsultorLoading(false)
    }
  }

  const naturalSearch = /(^|\s)(quero|procuro|preciso|busco|gostaria|família|orcamento|orçamento|cambio|câmbio|combustível)/i.test(search)

  useEffect(() => {
    if (!db) return
    const vehicleQuery = query(
      collection(db, 'veiculos'),
      where('published', '==', true),
      where('status', '==', 'available'),
    )
    return onSnapshot(vehicleQuery, (snapshot) => {
      setVehicles(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Vehicle)))
      setLoading(false)
      setError('')
    }, (reason: Error) => {
      setError(`Não foi possível carregar o estoque: ${mensagemErroFirebase(reason)}`)
      setLoading(false)
    })
  }, [])

  useEffect(() => {
    if (!db) return
    return onSnapshot(query(collection(db, 'categorias'), orderBy('ordem', 'asc')), (snapshot) => {
      setCategories(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as VehicleCategoryRecord)).filter((item) => item.active))
    })
  }, [])

  const visibleCategories: Array<'Todos' | VehicleCategory> = categories.length
    ? ['Todos', ...categories.map((category) => category.name)]
    : fallbackCategories

  const filteredVehicles = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('pt-BR')
    return vehicles
      .filter((vehicle) => activeCategory === 'Todos' || vehicle.category === activeCategory)
      .filter((vehicle) => !term || `${vehicle.make} ${vehicle.model} ${vehicle.version} ${vehicle.category}`.toLocaleLowerCase('pt-BR').includes(term))
      .sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || (sort === 'menor-preco'
        ? (a.price ?? Number.MAX_SAFE_INTEGER) - (b.price ?? Number.MAX_SAFE_INTEGER)
        : sort === 'maior-preco'
          ? (b.price ?? -1) - (a.price ?? -1)
          : (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)))
  }, [activeCategory, search, sort, vehicles])

  return (
    <main className="storefront">
      <header className="store-header">
        <div className="store-header-inner">
          <button className="logo-button" type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="Sedan Automóveis - início">
            <img src="/assets/sedan-logo.gif" alt="Sedan Automóveis" />
          </button>
          <nav className="top-nav" aria-label="Navegação principal">
            <a className="top-nav-link active" href="#estoque">Estoque</a>
            <a className="top-nav-link" href="#sobre">Sobre nós</a>
            <button type="button" className="top-nav-link" onClick={() => onNavigate('/chat')}>Fale com a gente</button>
          </nav>
          <a className="header-contact" href={whatsappNumber ? `https://wa.me/${whatsappNumber.replace(/\D/g, '')}` : '/chat'} target={whatsappNumber ? '_blank' : undefined} rel={whatsappNumber ? 'noreferrer' : undefined}>
            <MessageCircle size={18} /> <span>WhatsApp</span>
          </a>
        </div>
      </header>

      <section className="hero-section">
        <div className="hero-copy">
          <span className="eyebrow"><span className="eyebrow-dot" /> SEU PRÓXIMO CAPÍTULO COMEÇA AQUI</span>
          <h1>Encontre o carro<br />que <span>combina com você.</span></h1>
          <p>Uma seleção especial de seminovos, com procedência e atendimento que faz a diferença.</p>
          <button className="hero-cta" type="button" onClick={() => document.getElementById('estoque')?.scrollIntoView({ behavior: 'smooth' })}>
            Explorar estoque <ArrowRight size={18} />
          </button>
          <div className="hero-proof"><ShieldCheck size={18} /><span>Veículos selecionados e revisados</span><span className="proof-divider">·</span><span>Atendimento próximo</span></div>
        </div>
        <div className="hero-art hero-carousel" onMouseEnter={() => setHeroPaused(true)} onMouseLeave={() => setHeroPaused(false)}>
          <div className="hero-carousel-track">
            {heroSlides.map((slide, index) => <img key={slide.src} className={index === heroIndex ? 'active' : ''} src={slide.src} alt={slide.alt} />)}
          </div>
          <button className="hero-carousel-arrow previous" type="button" aria-label="Foto anterior" onClick={() => setHeroIndex((heroIndex - 1 + heroSlides.length) % heroSlides.length)}>‹</button>
          <button className="hero-carousel-arrow next" type="button" aria-label="Próxima foto" onClick={() => setHeroIndex((heroIndex + 1) % heroSlides.length)}>›</button>
          <div className="hero-carousel-dots">{heroSlides.map((slide, index) => <button key={slide.src} type="button" className={index === heroIndex ? 'active' : ''} aria-label={`Mostrar foto ${index + 1}`} onClick={() => setHeroIndex(index)} />)}</div>
          <div className="hero-note"><span className="note-check"><Check size={16} /></span><span><b>Boas escolhas.</b><small>Boas histórias pela frente.</small></span></div>
        </div>
        <div className="hero-index"><span>01</span> / 03</div>
      </section>

      <section className="stock-section reveal-section" id="estoque">
        <div className="section-heading">
          <div>
            <span className="section-kicker">ESCOLHA COM CALMA</span>
            <h2>Um carro para cada <span>boa história.</span></h2>
            <p>Descubra veículos que estão prontos para seguir com você.</p>
          </div>
          <button className="text-link" type="button" onClick={() => onNavigate('/chat')}>Precisa de ajuda? <ArrowRight size={16} /></button>
        </div>

        {!firebaseConfigured && <FirebaseSetupNotice />}
        <div className="inventory-toolbar">
          <form className="vehicle-search" onSubmit={(event) => event.preventDefault()}>
            <Search size={19} />
            <input aria-label="Buscar veículo" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Busque por marca ou modelo" />
            {naturalSearch && <button type="button" className="consultor-search-offer" onClick={() => { setConsultorOpen(true); setConsultorQuestion(search); void askConsultor(search) }}>Perguntar ao consultor</button>}
            <button type="submit" aria-label="Buscar"><ArrowRight size={18} /></button>
          </form>
          <label className="sort-select"><SlidersHorizontal size={17} /><span>Ordenar:</span>
            <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Ordenar veículos">
              <option value="recentes">Mais recentes</option><option value="menor-preco">Menor preço</option><option value="maior-preco">Maior preço</option>
            </select><ChevronDown size={15} />
          </label>
        </div>
        <div className="category-filter" role="group" aria-label="Filtrar por categoria">
          {visibleCategories.map((category) => <button key={category} className={activeCategory === category ? 'category-filter-button selected' : 'category-filter-button'} type="button" onClick={() => setActiveCategory(category)}>{category}</button>)}
        </div>
        <div className="inventory-count"><span><strong>{filteredVehicles.length}</strong> {filteredVehicles.length === 1 ? 'veículo disponível' : 'veículos disponíveis'}</span><span>Atualizado em tempo real</span></div>
        {error && <ErrorMessage message={error} />}
        {loading ? <LoadingState label="Buscando veículos do estoque..." /> : filteredVehicles.length > 0
          ? <div className="vehicle-grid">{filteredVehicles.map((vehicle) => <VehicleCard key={vehicle.id} vehicle={vehicle} onNavigate={onNavigate} />)}</div>
          : <div className="empty-stock"><div className="empty-icon"><CarFront size={28} /></div><h3>{vehicles.length === 0 ? 'Novidades chegando em breve' : 'Nenhum veículo encontrado'}</h3><p>{vehicles.length === 0 ? 'Estamos preparando uma seleção especial para você. Volte em breve ou fale com nosso time.' : 'Tente outra busca ou escolha uma categoria diferente.'}</p>{vehicles.length === 0 && <button className="secondary-button" type="button" onClick={() => onNavigate('/chat')}>Falar com um consultor <ArrowRight size={16} /></button>}</div>}
      </section>

      <section className="trust-section reveal-section" id="sobre">
        <div><span className="trust-icon"><ShieldCheck size={21} /></span><span><strong>Procedência garantida</strong><small>Transparência em cada detalhe.</small></span></div>
        <div><span className="trust-icon"><MessageCircle size={21} /></span><span><strong>Atendimento de verdade</strong><small>Gente que entende o que importa.</small></span></div>
        <div><span className="trust-icon"><CarFront size={21} /></span><span><strong>Escolha sem pressa</strong><small>Seu próximo carro, do seu jeito.</small></span></div>
      </section>
      <button className="consultor-fab" type="button" onClick={() => setConsultorOpen(true)} aria-label="Abrir consultor de necessidades"><Sparkles size={21} /><span>Consultor</span></button>
      {consultorOpen && (
        <section className="consultor-panel" aria-label="Consultor de necessidades">
          <header><strong>Consultor de necessidades</strong><button type="button" onClick={() => setConsultorOpen(false)} aria-label="Fechar"><X size={18} /></button></header>
          <textarea value={consultorQuestion} onChange={(event) => setConsultorQuestion(event.target.value)} placeholder="Ex.: preciso de um SUV para família, até R$ 120 mil" />
          <button type="button" disabled={consultorLoading || !consultorQuestion.trim()} onClick={() => void askConsultor()}>{consultorLoading ? 'Consultando...' : 'Consultar'}</button>
          {consultorAnswer && <p className="consultor-answer">{consultorAnswer}</p>}
          {consultorVehicles.length > 0 && <div className="consultor-recommendations">{consultorVehicles.map((vehicle) => (
            <button type="button" key={vehicle.id} onClick={() => onNavigate(`/veiculo/${encodeURIComponent(vehicle.id)}`)}>{vehicle.marca} {vehicle.modelo} {vehicle.ano}</button>
          ))}</div>}
        </section>
      )}
    </main>
  )
}
