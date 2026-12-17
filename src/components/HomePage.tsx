import { useEffect, useMemo, useState } from 'react'
import { collection, onSnapshot, query, where } from 'firebase/firestore'
import { ArrowRight, CarFront, Check, ChevronDown, MessageCircle, Search, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { db, firebaseConfigured } from '../firebase'
import { mensagemErroFirebase } from '../lib/firebaseErrors'
import type { Vehicle, VehicleCategory } from '../types'
import { ErrorMessage, FirebaseSetupNotice, LoadingState } from './StatusMessage'

const categories: Array<'Todos' | VehicleCategory> = ['Todos', 'SUV', 'Sedan', 'Hatch', 'Picape', 'Náutica']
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
        <div className="hero-art" aria-hidden="true">
          <div className="hero-glow" />
          <div className="hero-road" />
          <div className="hero-car">
            <svg viewBox="0 0 640 280" role="presentation" fill="none" xmlns="http://www.w3.org/2000/svg">
              <defs><linearGradient id="car-paint" x1="120" y1="100" x2="500" y2="230" gradientUnits="userSpaceOnUse"><stop stopColor="#d5dce5" /><stop offset="1" stopColor="#8e9db0" /></linearGradient></defs>
              <path d="m88 181 29-46c8-13 18-21 34-25l99-25c27-7 47-3 67 14l57 48 105 7c26 2 45 14 57 37l14 27c5 10 0 19-12 21l-33 3h-27a48 48 0 0 0-95 0H229a48 48 0 0 0-95 0h-26c-14 0-22-9-21-22l1-20c0-7 0-13 0-19Z" fill="url(#car-paint)" stroke="#344c69" strokeWidth="8" strokeLinejoin="round" />
              <path d="m165 122 82-21c19-5 32-2 47 10l42 35H145l15-24c2-3 3-4 5-5Z" fill="#dfe6ee" stroke="#516985" strokeWidth="6" strokeLinejoin="round" />
              <path d="m356 146-48-38c-12-10-22-12-38-9l-13 2-17 45h116Z" fill="#aebbc9" stroke="#516985" strokeWidth="6" strokeLinejoin="round" />
              <path d="M126 174h44m303-12 20 2" stroke="#526982" strokeWidth="6" strokeLinecap="round" />
              <circle cx="181" cy="215" r="36" fill="#24354e" stroke="#172943" strokeWidth="7" />
              <circle cx="181" cy="215" r="18" fill="#c6ced8" stroke="#718198" strokeWidth="6" />
              <circle cx="446" cy="215" r="36" fill="#24354e" stroke="#172943" strokeWidth="7" />
              <circle cx="446" cy="215" r="18" fill="#c6ced8" stroke="#718198" strokeWidth="6" />
            </svg>
          </div>
          <div className="hero-note"><span className="note-check"><Check size={16} /></span><span><b>Boas escolhas.</b><small>Boas histórias pela frente.</small></span></div>
          <span className="hero-orbit orbit-one" /><span className="hero-orbit orbit-two" />
        </div>
        <div className="hero-index"><span>01</span> / 03</div>
      </section>

      <section className="stock-section" id="estoque">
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
            <button type="submit" aria-label="Buscar"><ArrowRight size={18} /></button>
          </form>
          <label className="sort-select"><SlidersHorizontal size={17} /><span>Ordenar:</span>
            <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Ordenar veículos">
              <option value="recentes">Mais recentes</option><option value="menor-preco">Menor preço</option><option value="maior-preco">Maior preço</option>
            </select><ChevronDown size={15} />
          </label>
        </div>
        <div className="category-filter" role="group" aria-label="Filtrar por categoria">
          {categories.map((category) => <button key={category} className={activeCategory === category ? 'category-filter-button selected' : 'category-filter-button'} type="button" onClick={() => setActiveCategory(category)}>{category}</button>)}
        </div>
        <div className="inventory-count"><span><strong>{filteredVehicles.length}</strong> {filteredVehicles.length === 1 ? 'veículo disponível' : 'veículos disponíveis'}</span><span>Atualizado em tempo real</span></div>
        {error && <ErrorMessage message={error} />}
        {loading ? <LoadingState label="Buscando veículos do estoque..." /> : filteredVehicles.length > 0
          ? <div className="vehicle-grid">{filteredVehicles.map((vehicle) => <VehicleCard key={vehicle.id} vehicle={vehicle} onNavigate={onNavigate} />)}</div>
          : <div className="empty-stock"><div className="empty-icon"><CarFront size={28} /></div><h3>{vehicles.length === 0 ? 'Novidades chegando em breve' : 'Nenhum veículo encontrado'}</h3><p>{vehicles.length === 0 ? 'Estamos preparando uma seleção especial para você. Volte em breve ou fale com nosso time.' : 'Tente outra busca ou escolha uma categoria diferente.'}</p>{vehicles.length === 0 && <button className="secondary-button" type="button" onClick={() => onNavigate('/chat')}>Falar com um consultor <ArrowRight size={16} /></button>}</div>}
      </section>

      <section className="trust-section" id="sobre">
        <div><span className="trust-icon"><ShieldCheck size={21} /></span><span><strong>Procedência garantida</strong><small>Transparência em cada detalhe.</small></span></div>
        <div><span className="trust-icon"><MessageCircle size={21} /></span><span><strong>Atendimento de verdade</strong><small>Gente que entende o que importa.</small></span></div>
        <div><span className="trust-icon"><CarFront size={21} /></span><span><strong>Escolha sem pressa</strong><small>Seu próximo carro, do seu jeito.</small></span></div>
      </section>
    </main>
  )
}
