import { useEffect, useState } from 'react'
import { doc, getDoc } from 'firebase/firestore'
import { ArrowLeft, ArrowRight, CarFront, Check, ChevronLeft, ChevronRight, MessageCircle, ShieldCheck } from 'lucide-react'
import { db, firebaseConfigured } from '../firebase'
import { listarFotos } from '../lib/fotos'
import { mensagemErroFirebase } from '../lib/firebaseErrors'
import type { Vehicle, VehiclePhoto } from '../types'
import { ErrorMessage, FirebaseSetupNotice, LoadingState } from './StatusMessage'

interface DetailState {
  id: string
  vehicle: Vehicle | null
  photos: VehiclePhoto[]
  error: string
}

function displayPrice(price: number | null) {
  return price === null
    ? 'Preço sob consulta'
    : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(price)
}

export default function VehicleDetailPage({
  vehicleId,
  onNavigate,
}: {
  vehicleId: string
  onNavigate: (path: string) => void
}) {
  const [detail, setDetail] = useState<DetailState>({
    id: '',
    vehicle: null,
    photos: [],
    error: '',
  })
  const [selectedId, setSelectedId] = useState('')

  useEffect(() => {
    if (db === null) return
    const database = db
    let active = true

    async function loadVehicle() {
      try {
        const vehicleSnapshot = await getDoc(doc(database, 'veiculos', vehicleId))
        if (!vehicleSnapshot.exists()) {
          throw new Error('Este veículo não foi encontrado ou não está mais disponível.')
        }

        const vehicle = { id: vehicleSnapshot.id, ...vehicleSnapshot.data() } as Vehicle
        const photos = await listarFotos(vehicleId)
        if (!active) return

        setDetail({
          id: vehicleId,
          vehicle,
          photos: photos.sort((first, second) => Number(second.capa) - Number(first.capa) || first.ordem - second.ordem),
          error: '',
        })
      } catch (reason) {
        if (!active) return
        setDetail({
          id: vehicleId,
          vehicle: null,
          photos: [],
          error: reason instanceof Error && 'code' in reason && reason.code === 'permission-denied'
            ? 'Este veículo não foi encontrado ou não está mais disponível.'
            : `Não foi possível carregar este veículo: ${mensagemErroFirebase(reason)}`,
        })
      }
    }

    void loadVehicle()
    return () => {
      active = false
    }
  }, [vehicleId])

  const vehicle = detail.id === vehicleId ? detail.vehicle : null
  const photos = detail.id === vehicleId ? detail.photos : []
  const error = detail.id === vehicleId ? detail.error : ''
  const gallery = photos.length
    ? photos
    : vehicle?.capaThumb
      ? [{ id: 'capa-thumb', data: vehicle.capaThumb, capa: true, ordem: 0 }]
      : []
  const activePhoto = gallery.find((photo) => photo.id === selectedId) ?? gallery[0]
  const whatsappNumber = (import.meta.env.VITE_WHATSAPP_NUMBER as string | undefined)?.replace(/\D/g, '')
  const message = vehicle
    ? encodeURIComponent(`Olá! Tenho interesse no ${vehicle.make} ${vehicle.model} ${vehicle.version}.`)
    : ''
  const contactHref = whatsappNumber ? `https://wa.me/${whatsappNumber}?text=${message}` : '/chat'

  if (!firebaseConfigured) {
    return <main className="vehicle-detail-page"><FirebaseSetupNotice /></main>
  }

  if (!vehicle && !error) {
    return <main className="vehicle-detail-page"><LoadingState label="Carregando veículo e galeria..." /></main>
  }

  if (!vehicle) {
    return (
      <main className="vehicle-detail-page">
        <button className="detail-back" type="button" onClick={() => onNavigate('/')}><ArrowLeft size={17} /> Voltar ao estoque</button>
        <ErrorMessage message={error || 'Não foi possível carregar este veículo.'} />
      </main>
    )
  }

  const name = [vehicle.make, vehicle.model, vehicle.version].filter(Boolean).join(' ')

  function moveSelection(direction: -1 | 1) {
    if (!activePhoto || gallery.length < 2) return
    const index = gallery.findIndex((photo) => photo.id === activePhoto.id)
    const next = (index + direction + gallery.length) % gallery.length
    setSelectedId(gallery[next].id)
  }

  return (
    <main className="vehicle-detail-page">
      <div className="detail-topline">
        <button className="detail-back" type="button" onClick={() => onNavigate('/')}><ArrowLeft size={17} /> Voltar ao estoque</button>
        <span className="detail-breadcrumb">Estoque <ChevronRight size={14} /> {vehicle.category}</span>
      </div>

      <section className="vehicle-detail">
        <div className="detail-gallery">
          <div className="detail-main-photo">
            {activePhoto
              ? <img src={activePhoto.data} alt={`${name} - foto do veículo`} />
              : <div className="vehicle-image-empty"><CarFront size={54} strokeWidth={1.3} /><span>Fotos em breve</span></div>}
            {gallery.length > 1 && (
              <>
                <button className="gallery-arrow previous" type="button" aria-label="Foto anterior" onClick={() => moveSelection(-1)}><ChevronLeft size={21} /></button>
                <button className="gallery-arrow next" type="button" aria-label="Próxima foto" onClick={() => moveSelection(1)}><ChevronRight size={21} /></button>
                <span className="gallery-position">{Math.max(0, gallery.findIndex((photo) => photo.id === activePhoto?.id) + 1)} / {gallery.length}</span>
              </>
            )}
          </div>
          {gallery.length > 1 && (
            <div className="detail-thumbnails" aria-label="Fotos do veículo">
              {gallery.map((photo, index) => (
                <button
                  className={photo.id === activePhoto?.id ? 'detail-thumbnail selected' : 'detail-thumbnail'}
                  key={photo.id}
                  type="button"
                  aria-label={`Ver foto ${index + 1}${photo.capa ? ', capa' : ''}`}
                  onClick={() => setSelectedId(photo.id)}
                >
                  <img src={photo.data} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </div>

        <aside className="detail-information">
          <div className="detail-tags"><span className="category-tag-static">{vehicle.category}</span><span className="available-tag"><Check size={13} /> Disponível</span></div>
          <p className="vehicle-overline">{vehicle.make} <span>·</span> {vehicle.year}</p>
          <h1>{name}</h1>
          <p className="detail-price">{displayPrice(vehicle.price)}</p>
          <p className="detail-description">{vehicle.description || 'Entre em contato para saber mais sobre este veículo e agendar uma visita.'}</p>

          <div className="detail-specs">
            <div><span>Ano</span><strong>{vehicle.year}</strong></div>
            <div><span>Quilometragem</span><strong>{vehicle.mileage.toLocaleString('pt-BR')} km</strong></div>
            <div><span>Combustível</span><strong>{vehicle.fuel}</strong></div>
            <div><span>Câmbio</span><strong>{vehicle.transmission}</strong></div>
            {vehicle.color && <div><span>Cor</span><strong>{vehicle.color}</strong></div>}
          </div>
          {vehicle.features?.length ? <div className="detail-features"><strong>Opcionais</strong><ul>{vehicle.features.map((feature) => <li key={feature}>{feature}</li>)}</ul></div> : null}

          <a className="detail-contact" href={contactHref} target={whatsappNumber ? '_blank' : undefined} rel={whatsappNumber ? 'noreferrer' : undefined}>
            <MessageCircle size={18} /> Tenho interesse neste veículo <ArrowRight size={17} />
          </a>
          <p className="detail-trust"><ShieldCheck size={15} /> Atendimento próximo, sem compromisso.</p>
        </aside>
      </section>
    </main>
  )
}
