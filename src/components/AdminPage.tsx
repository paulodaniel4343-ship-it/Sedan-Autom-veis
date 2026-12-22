import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore'
import { signOut } from 'firebase/auth'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CarFront,
  Check,
  ImagePlus,
  LogOut,
  MessageCircle,
  Pencil,
  Plus,
  Search,
  Send,
  Star,
  Trash2,
  UsersRound,
  X,
} from 'lucide-react'
import { auth, db } from '../firebase'
import {
  adicionarFoto,
  definirCapa,
  excluirFoto,
  excluirTodasFotos,
  listarFotos,
  reordenarFotos,
} from '../lib/fotos'
import type { Chat, ChatMessage, Lead, TeamRole, Vehicle, VehicleCategory, VehicleCategoryRecord, VehicleStatus } from '../types'
import { ErrorMessage, LoadingState } from './StatusMessage'

type AdminTab = 'vehicles' | 'leads' | 'chats' | 'categories'
type VehicleForm = {
  make: string
  model: string
  version: string
  year: string
  category: VehicleCategory
  price: string
  mileage: string
  fuel: string
  transmission: string
  color: string
  features: string
  description: string
  status: VehicleStatus
  published: boolean
  featured: boolean
}
type EditorPhoto = {
  key: string
  photoId?: string
  file?: File
  preview: string
  cover: boolean
}
type VehicleEditor = { id?: string; form: VehicleForm; photos: EditorPhoto[] }

const initialVehicleForm = (): VehicleForm => ({
  make: '',
  model: '',
  version: '',
  year: '',
  category: 'Sedan',
  price: '',
  mileage: '0',
  fuel: '',
  transmission: '',
  color: '',
  features: '',
  description: '',
  status: 'available',
  published: true,
  featured: false,
})

function formatPriceInput(value: number | string) {
  const digits = String(value ?? '').replace(/\D/g, '')
  if (!digits) return ''
  const cents = Number(digits)
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 }).format(cents / 100)
}

function parsePriceInput(value: string) {
  const digits = value.replace(/\D/g, '')
  return digits ? Number(digits) / 100 : null
}

function formatMileageInput(value: number | string) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits ? new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(Number(digits)) : ''
}

function parseMileageInput(value: string) {
  return Number(value.replace(/\D/g, '')) || 0
}

const categoryOptions: VehicleCategory[] = ['SUV', 'Sedan', 'Hatch', 'Picape', 'Náutica']
const vehicleStatusLabel: Record<VehicleStatus, string> = {
  available: 'Disponível',
  reserved: 'Reservado',
  sold: 'Vendido',
}
const leadStatusLabel: Record<Lead['status'], string> = {
  new: 'Novo',
  in_progress: 'Em atendimento',
  converted: 'Convertido',
  lost: 'Perdido',
}
const leadScoreLabel: Record<Lead['score'], string> = {
  hot: 'Quente',
  warm: 'Morno',
  cold: 'Frio',
}

function priceLabel(price: number | null) {
  return price === null
    ? 'Preço sob consulta'
    : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(price)
}

function vehicleTitle(vehicle: Vehicle) {
  return [vehicle.make, vehicle.model, vehicle.version].filter(Boolean).join(' ')
}

function dateLabel(value?: { toDate?: () => Date }) {
  const date = value?.toDate?.()
  return date ? date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'Agora'
}

export default function AdminPage({ onNavigate, role }: { onNavigate: (path: string) => void; role: TeamRole }) {
  const canManage = role === 'owner' || role === 'manager'
  const [tab, setTab] = useState<AdminTab>(canManage ? 'vehicles' : 'chats')
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [leads, setLeads] = useState<Lead[]>([])
  const [chats, setChats] = useState<Chat[]>([])
  const [categories, setCategories] = useState<VehicleCategoryRecord[]>([])
  const [categoryName, setCategoryName] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loadedMessagesChatId, setLoadedMessagesChatId] = useState('')
  const [selectedChatId, setSelectedChatId] = useState('')
  const [editor, setEditor] = useState<VehicleEditor | null>(null)
  const [search, setSearch] = useState('')
  const [aiLabelFilter, setAiLabelFilter] = useState('all')
  const [deleteLeadWithChat, setDeleteLeadWithChat] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(() => window.localStorage.getItem('sedan-admin-sound') === 'on')
  const knownHandoffs = useRef(new Set<string>())
  const [draftMessage, setDraftMessage] = useState('')
  const [loading, setLoading] = useState(canManage)
  const [saving, setSaving] = useState(false)
  const [aiEnabled, setAiEnabled] = useState(false)
  const [aiDescription, setAiDescription] = useState('')
  const [aiSuggestions, setAiSuggestions] = useState<Record<string, unknown> | null>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [cropKey, setCropKey] = useState<string | null>(null)
  const [cropRatio, setCropRatio] = useState<'livre' | '4:3' | '16:9' | 'original'>('livre')
  const [cropRotation, setCropRotation] = useState(0)
  const [cropZoom, setCropZoom] = useState(1)
  const [originalAll, setOriginalAll] = useState(false)
  const previewUrls = useRef(new Set<string>())
  const photoSequence = useRef(0)

  useEffect(() => () => {
    previewUrls.current.forEach((url) => URL.revokeObjectURL(url))
    previewUrls.current.clear()
  }, [])

  useEffect(() => {
    if (!db) return
    const unsubscribeVehicles = canManage
      ? onSnapshot(collection(db, 'veiculos'), (snapshot) => {
        setVehicles(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Vehicle)))
        setLoading(false)
      }, (reason: Error) => {
        setError(`Não foi possível carregar o estoque: ${reason.message}`)
        setLoading(false)
      })
      : () => {}
    const unsubscribeLeads = onSnapshot(query(collection(db, 'leads'), orderBy('lastMessageAt', 'desc')), (snapshot) => {
      setLeads(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Lead)))
    }, (reason: Error) => setError(`Não foi possível carregar os leads: ${reason.message}`))
    const unsubscribeChats = onSnapshot(query(collection(db, 'chats'), orderBy('lastMessageAt', 'desc')), (snapshot) => {
      const nextChats = snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Chat))
      setChats(nextChats)
      setSelectedChatId((current) => current || nextChats[0]?.id || '')
    }, (reason: Error) => setError(`Não foi possível carregar as conversas: ${reason.message}`))
    const unsubscribeCategories = onSnapshot(query(collection(db!, 'categorias'), orderBy('ordem', 'asc')), (snapshot) => {
      setCategories(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as VehicleCategoryRecord)))
      if (snapshot.empty) {
        const defaults = ['SUV', 'Sedan', 'Hatch', 'Picape', 'Náutica']
        defaults.forEach((name, index) => void addDoc(collection(db!, 'categorias'), { name, slug: name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '-'), ordem: index, active: true }))
      }
    }, (reason: Error) => setError(`Não foi possível carregar categorias: ${reason.message}`))
    return () => {
      unsubscribeVehicles()
      unsubscribeLeads()
      unsubscribeChats()
      unsubscribeCategories()
    }
  }, [canManage])

  useEffect(() => {
    const newHandoffs = chats.filter((chat) => chat.handoff && !knownHandoffs.current.has(chat.id))
    if (knownHandoffs.current.size && newHandoffs.length && soundEnabled) {
      const context = new AudioContext()
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.connect(gain)
      gain.connect(context.destination)
      oscillator.frequency.value = 880
      gain.gain.value = 0.08
      oscillator.start()
      oscillator.stop(context.currentTime + 0.18)
    }
    chats.filter((chat) => chat.handoff).forEach((chat) => knownHandoffs.current.add(chat.id))
  }, [chats, soundEnabled])

  useEffect(() => {
    if (!db || !selectedChatId) return
    return onSnapshot(
      query(collection(db, 'chats', selectedChatId, 'messages'), orderBy('createdAt', 'asc')),
      (snapshot) => {
        setMessages(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as ChatMessage)))
        setLoadedMessagesChatId(selectedChatId)
      },
      (reason: Error) => setError(`Não foi possível carregar as mensagens: ${reason.message}`),
    )
  }, [selectedChatId])

  useEffect(() => {
    const chat = chats.find((item) => item.id === selectedChatId)
    if (!chat) return
    const lastMessage = chat.lastMessageAt?.toMillis?.() ?? 0
    const lastAnalysis = chat.aiLastAnalyzedAt?.toMillis?.() ?? 0
    if (lastMessage > lastAnalysis) void analyzeNow()
  }, [selectedChatId, chats])

  async function analyzeNow() {
    if (!auth?.currentUser || !selectedChatId) return
    try {
      const token = await auth.currentUser.getIdToken()
      const apiBase = ((import.meta.env.VITE_TEAM_API_URL as string | undefined) ?? '').replace(/\/+$/, '')
      const response = await fetch(`${apiBase}/api/groq/analisar-chats`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId: selectedChatId }),
      })
      const payload = await response.json() as { ok?: boolean; error?: string }
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'Não foi possível analisar.')
      setNotice('Chat analisado.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível analisar.')
    }
  }

  const filteredVehicles = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('pt-BR')
    return vehicles
      .filter((vehicle) => !term || `${vehicle.make} ${vehicle.model} ${vehicle.version} ${vehicle.year}`.toLocaleLowerCase('pt-BR').includes(term))
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
  }, [search, vehicles])
  const selectedChat = chats.find((chat) => chat.id === selectedChatId)
  const selectedLead = leads.find((lead) => lead.id === selectedChat?.leadId)
  const visibleMessages = loadedMessagesChatId === selectedChatId ? messages : []

  function releasePreview(url: string) {
    URL.revokeObjectURL(url)
    previewUrls.current.delete(url)
  }

  async function openEditor(vehicle?: Vehicle) {
    setError('')
    setNotice('')
    setAiEnabled(false)
    setAiDescription('')
    setAiSuggestions(null)
    if (!vehicle) {
      setEditor({ form: initialVehicleForm(), photos: [] })
      return
    }
    try {
      const photos = await listarFotos(vehicle.id)
      setEditor({
        id: vehicle.id,
        form: {
          make: vehicle.make ?? '',
          model: vehicle.model ?? '',
          version: vehicle.version ?? '',
          year: vehicle.year ?? '',
          category: vehicle.category ?? 'Sedan',
          price: vehicle.price === null || vehicle.price === undefined ? '' : formatPriceInput(Math.round(vehicle.price * 100)),
          mileage: formatMileageInput(vehicle.mileage ?? 0),
          fuel: vehicle.fuel ?? '',
          transmission: vehicle.transmission ?? '',
          color: vehicle.color ?? '',
          features: (vehicle.features ?? []).join(', '),
          description: vehicle.description ?? '',
          status: vehicle.status ?? 'available',
          published: vehicle.published ?? true,
          featured: vehicle.featured ?? false,
        },
        photos: photos.map((photo) => ({
          key: photo.id,
          photoId: photo.id,
          preview: photo.data,
          cover: photo.capa,
        })),
      })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível abrir as fotos deste veículo.')
    }
  }

  async function suggestVehicleData() {
    if (!auth?.currentUser || !aiDescription.trim()) return
    setAiLoading(true)
    setError('')
    try {
      const token = await auth.currentUser.getIdToken()
      const apiBase = ((import.meta.env.VITE_TEAM_API_URL as string | undefined) ?? '').replace(/\/+$/, '')
      const response = await fetch(`${apiBase}/api/groq/preencher-veiculo`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: aiDescription.trim() }),
      })
      const payload = await response.json() as { ok?: boolean; data?: Record<string, unknown>; error?: string }
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'Não foi possível sugerir dados.')
      setAiSuggestions(payload.data || {})
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível sugerir dados.')
    } finally {
      setAiLoading(false)
    }
  }

  async function migratePhotoDimensions() {
    if (role !== 'owner' || !db) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      let updated = 0
      for (const vehicle of vehicles) {
        const photos = await listarFotos(vehicle.id)
        if (!photos.length) continue
        const batch = writeBatch(db)
        let cover = photos.find((photo) => photo.capa) ?? photos[0]
        for (const photo of photos) {
          if (!photo.width || !photo.height) {
            const bitmap = await createImageBitmap(await (await fetch(photo.data)).blob())
            batch.update(doc(db, 'veiculos', vehicle.id, 'fotos', photo.id), { width: bitmap.width, height: bitmap.height })
            bitmap.close()
            updated += 1
          }
        }
        const coverResponse = await fetch(cover.data)
        const coverBitmap = await createImageBitmap(await coverResponse.blob())
        const coverWidth = coverBitmap.width
        const coverHeight = coverBitmap.height
        const scale = Math.min(1, 600 / Math.max(coverBitmap.width, coverBitmap.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(coverBitmap.width * scale))
        canvas.height = Math.max(1, Math.round(coverBitmap.height * scale))
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Não foi possível preparar a capa.')
        context.drawImage(coverBitmap, 0, 0, canvas.width, canvas.height)
        const capaThumb = canvas.toDataURL('image/webp', 0.6)
        if (capaThumb.length > 80_000) throw new Error('A capa gerada excede o limite de 80.000 caracteres.')
        coverBitmap.close()
        batch.update(doc(db, 'veiculos', vehicle.id), {
          capaThumb,
          capaThumbWidth: coverWidth,
          capaThumbHeight: coverHeight,
          updatedAt: serverTimestamp(),
        })
        await batch.commit()
      }
      setNotice(`Migração concluída. ${updated} fotos receberam dimensões; capas regeneradas.`)
    } catch (reason) {
      const code = reason && typeof reason === 'object' && 'code' in reason ? String((reason as { code?: unknown }).code) : ''
      setError(`${reason instanceof Error ? reason.message : 'Não foi possível migrar as fotos.'}${code ? ` [${code}]` : ''}`)
    } finally {
      setSaving(false)
    }
  }

  function applyAiSuggestions(emptyOnly: boolean) {
    if (!editor || !aiSuggestions) return
    const text = (key: string) => typeof aiSuggestions[key] === 'string' ? String(aiSuggestions[key]) : ''
    const shouldApply = (key: keyof VehicleForm) => !emptyOnly || !String(editor.form[key]).trim()
    setEditor({
      ...editor,
      form: {
        ...editor.form,
        ...(shouldApply('make') && text('marca') ? { make: text('marca') } : {}),
        ...(shouldApply('model') && text('modelo') ? { model: text('modelo') } : {}),
        ...(shouldApply('version') && text('versao') ? { version: text('versao') } : {}),
        ...(shouldApply('year') && text('ano') ? { year: text('ano') } : {}),
        ...(shouldApply('category') && text('categoria') ? { category: text('categoria') } : {}),
        ...(shouldApply('transmission') && text('cambio') ? { transmission: text('cambio') } : {}),
        ...(shouldApply('fuel') && text('combustivel') ? { fuel: text('combustivel') } : {}),
        ...(shouldApply('features') && Array.isArray(aiSuggestions.opcionais) ? { features: aiSuggestions.opcionais.join(', ') } : {}),
        ...(shouldApply('description') && text('descricao') ? { description: text('descricao') } : {}),
      },
    })
  }

  function closeEditor() {
    editor?.photos.forEach((photo) => {
      if (photo.file) releasePreview(photo.preview)
    })
    setEditor(null)
  }

  function selectPhotos(files: FileList | null) {
    if (!editor || !files?.length) return
    const selected = Array.from(files)
    if (editor.photos.length + selected.length > 12) {
      setError('Cada veículo pode ter no máximo 12 fotos.')
      return
    }
    if (selected.some((file) => !file.type.startsWith('image/'))) {
      setError('Selecione somente arquivos de imagem.')
      return
    }
    setError('')
    const additions = selected.map((file) => {
      const preview = URL.createObjectURL(file)
      previewUrls.current.add(preview)
      photoSequence.current += 1
      return { key: `pending-${photoSequence.current}`, file, preview, cover: false }
    })
    setEditor((current) => current ? {
      ...current,
      photos: [
        ...current.photos,
        ...additions.map((photo, index) => ({
          ...photo,
          cover: current.photos.length === 0 && index === 0,
        })),
      ],
    } : current)
  }

  function openPhotoCrop(photo: EditorPhoto) {
    setCropKey(photo.key)
    setCropRatio('livre')
    setCropRotation(0)
    setCropZoom(1)
  }

  async function applyPhotoCrop() {
    if (!editor || !cropKey) return
    const photo = editor.photos.find((item) => item.key === cropKey)
    if (!photo) return
    const bitmap = await createImageBitmap(photo.file ?? await (await fetch(photo.preview)).blob())
    const swapped = cropRotation % 180 !== 0
    const rotatedWidth = swapped ? bitmap.height : bitmap.width
    const rotatedHeight = swapped ? bitmap.width : bitmap.height
    const ratio = cropRatio === '4:3' ? 4 / 3 : cropRatio === '16:9' ? 16 / 9 : cropRatio === 'original' ? rotatedWidth / rotatedHeight : 0
    const cropRatioValue = ratio || rotatedWidth / rotatedHeight
    let cropWidth = rotatedWidth
    let cropHeight = cropWidth / cropRatioValue
    if (cropHeight > rotatedHeight) {
      cropHeight = rotatedHeight
      cropWidth = cropHeight * cropRatioValue
    }
    cropWidth /= cropZoom
    cropHeight /= cropZoom
    const sourceX = (rotatedWidth - cropWidth) / 2
    const sourceY = (rotatedHeight - cropHeight) / 2

    const rotated = document.createElement('canvas')
    rotated.width = rotatedWidth
    rotated.height = rotatedHeight
    const rotatedContext = rotated.getContext('2d')
    if (!rotatedContext) return
    rotatedContext.translate(rotatedWidth / 2, rotatedHeight / 2)
    rotatedContext.rotate(cropRotation * Math.PI / 180)
    rotatedContext.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
    const outputWidth = 1200
    const outputHeight = Math.round(outputWidth / cropRatioValue)
    const canvas = document.createElement('canvas')
    canvas.width = outputWidth
    canvas.height = outputHeight
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(rotated, sourceX, sourceY, cropWidth, cropHeight, 0, 0, outputWidth, outputHeight)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
    bitmap.close()
    if (!blob) return
    const file = new File([blob], photo.file?.name ?? 'foto-veiculo.jpg', { type: 'image/jpeg' })
    const preview = URL.createObjectURL(blob)
    previewUrls.current.add(preview)
    setEditor((current) => current ? {
      ...current,
      photos: current.photos.map((item) => item.key === cropKey ? { ...item, file, preview } : item),
    } : current)
    setCropKey(null)
  }

  function movePhoto(index: number, direction: -1 | 1) {
    if (!editor) return
    const nextIndex = index + direction
    if (nextIndex < 0 || nextIndex >= editor.photos.length) return
    const photos = [...editor.photos]
    ;[photos[index], photos[nextIndex]] = [photos[nextIndex], photos[index]]
    setEditor({ ...editor, photos })
  }

  async function removePhoto(photo: EditorPhoto) {
    if (!editor) return
    if (photo.photoId) {
      if (!editor.id) {
        setError('Salve o veículo antes de alterar as fotos existentes.')
        return
      }
      const vehicleId = editor.id
      if (!window.confirm('Excluir esta foto do veículo?')) return
      setSaving(true)
      setError('')
      try {
        await excluirFoto(vehicleId, photo.photoId)
        const remaining = await listarFotos(vehicleId)
        setEditor((current) => {
          if (!current) return current
          const preservedCoverKey = current.photos.find((item) => item.cover && item.key !== photo.key)?.key
          const remainingById = new Map(remaining.map((item) => [item.id, item]))
          return {
            ...current,
            photos: current.photos
              .filter((item) => !item.photoId || remainingById.has(item.photoId))
              .map((item) => {
                if (!item.photoId) return { ...item, cover: preservedCoverKey ? item.key === preservedCoverKey : item.cover }
                const persisted = remainingById.get(item.photoId)
                return {
                  ...item,
                  preview: persisted?.data ?? item.preview,
                  cover: preservedCoverKey ? item.key === preservedCoverKey : Boolean(persisted?.capa),
                }
              }),
          }
        })
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Não foi possível excluir a foto.')
      } finally {
        setSaving(false)
      }
      return
    }
    releasePreview(photo.preview)
    setEditor({
      ...editor,
      photos: editor.photos
        .filter((item) => item.key !== photo.key)
        .map((item, index) => ({ ...item, cover: photo.cover && index === 0 ? true : item.cover })),
    })
  }

  function chooseCover(key: string) {
    if (!editor) return
    setEditor({ ...editor, photos: editor.photos.map((photo) => ({ ...photo, cover: photo.key === key })) })
  }

  async function saveVehicle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!db || !editor) return
    const mileage = parseMileageInput(editor.form.mileage)
    const price = parsePriceInput(editor.form.price)
    if (!Number.isFinite(mileage) || mileage < 0 || (price !== null && (!Number.isFinite(price) || price < 0))) {
      setError('Informe valores válidos para quilometragem e preço.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const values = {
        make: editor.form.make.trim(),
        model: editor.form.model.trim(),
        version: editor.form.version.trim(),
        year: editor.form.year.trim(),
        category: editor.form.category,
        price,
        mileage,
        fuel: editor.form.fuel.trim(),
        transmission: editor.form.transmission.trim(),
        color: editor.form.color.trim(),
        features: editor.form.features.split(',').map((feature) => feature.trim()).filter(Boolean),
        description: editor.form.description.trim(),
        status: editor.form.status,
        published: editor.form.published,
        featured: editor.form.featured,
        updatedAt: serverTimestamp(),
      }
      let vehicleId = editor.id
      if (vehicleId) {
        await updateDoc(doc(db, 'veiculos', vehicleId), values)
      } else {
        const created = await addDoc(collection(db, 'veiculos'), {
          ...values,
          imageUrls: [],
          capaThumb: '',
          fotosCount: 0,
          createdAt: serverTimestamp(),
        })
        vehicleId = created.id
        setEditor((current) => current ? { ...current, id: created.id } : current)
      }

      const uploadedIds = new Map<string, string>()
      for (const photo of editor.photos) {
        if (photo.file) {
          uploadedIds.set(photo.key, await adicionarFoto(vehicleId, photo.file))
        }
      }
      const orderedIds = editor.photos
        .map((photo) => photo.photoId ?? uploadedIds.get(photo.key))
        .filter((id): id is string => Boolean(id))
      if (orderedIds.length) {
        await reordenarFotos(vehicleId, orderedIds)
        const cover = editor.photos.find((photo) => photo.cover)
        const coverId = cover?.photoId ?? (cover ? uploadedIds.get(cover.key) : undefined)
        if (coverId) await definirCapa(vehicleId, coverId)
      }

      editor.photos.forEach((photo) => {
        if (photo.file) releasePreview(photo.preview)
      })
      setEditor(null)
      setNotice('Veículo salvo com sucesso.')
    } catch (reason) {
      const code = reason && typeof reason === 'object' && 'code' in reason ? String((reason as { code?: unknown }).code) : ''
      setError(`${reason instanceof Error ? reason.message : 'Não foi possível salvar o veículo.'}${code ? ` [${code}]` : ''}`)
    } finally {
      setSaving(false)
    }
  }

  async function deleteVehicle(vehicle: Vehicle) {
    if (!db || !window.confirm(`Excluir ${vehicleTitle(vehicle)} e todas as fotos?`)) return
    setError('')
    setNotice('')
    try {
      await excluirTodasFotos(vehicle.id)
      await deleteDoc(doc(db, 'veiculos', vehicle.id))
      setNotice('Veículo e fotos excluídos.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível excluir o veículo.')
    }
  }

  async function updateVehicle(vehicle: Vehicle, values: Partial<Pick<Vehicle, 'published' | 'featured' | 'status'>>) {
    if (!db) return
    setError('')
    try {
      await updateDoc(doc(db, 'veiculos', vehicle.id), { ...values, updatedAt: serverTimestamp() })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível atualizar o veículo.')
    }
  }

  async function updateLead(lead: Lead, values: Partial<Pick<Lead, 'status' | 'score'>>) {
    if (!db) return
    setError('')
    try {
      await updateDoc(doc(db, 'leads', lead.id), values)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível atualizar o lead.')
    }
  }

  async function createCategory() {
    if (!db || !categoryName.trim()) return
    const name = categoryName.trim()
    await addDoc(collection(db, 'categorias'), {
      name,
      slug: name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '-'),
      ordem: categories.length,
      active: true,
    })
    setCategoryName('')
  }

  async function updateCategory(category: VehicleCategoryRecord, patch: Partial<VehicleCategoryRecord>) {
    if (!db) return
    await updateDoc(doc(db, 'categorias', category.id), patch)
  }

  async function updateChatStatus(chat: Chat) {
    if (!db) return
    const status = chat.status === 'open' ? 'closed' : 'open'
    setError('')
    try {
      await updateDoc(doc(db, 'chats', chat.id), { status })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível atualizar a conversa.')
    }
  }

  async function apiTeamAction(path: string, chatId: string, extra: Record<string, unknown> = {}) {
    if (!auth?.currentUser) return
    const token = await auth.currentUser.getIdToken()
    const apiBase = ((import.meta.env.VITE_TEAM_API_URL as string | undefined) ?? '').replace(/\/+$/, '')
    const response = await fetch(`${apiBase}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId, ...extra }),
    })
    const payload = await response.json() as { ok?: boolean; error?: string }
    if (!response.ok || !payload.ok) throw new Error(payload.error || 'Não foi possível concluir a operação.')
  }

  async function returnToAi(chat: Chat) {
    try {
      await apiTeamAction('/api/chats/ai-control', chat.id)
      setNotice('Conversa devolvida à IA.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível devolver à IA.')
    }
  }

  async function deleteChat(chat: Chat) {
    if (!window.confirm('Excluir definitivamente esta conversa e todas as mensagens?')) return
    try {
      await apiTeamAction('/api/chats/delete', chat.id, { deleteLead: deleteLeadWithChat })
      setSelectedChatId('')
      setNotice('Conversa excluída.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível excluir a conversa.')
    }
  }

  async function sendStaffMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!db || !auth?.currentUser || !selectedChat || !selectedLead || !draftMessage.trim()) return
    const text = draftMessage.trim()
    if (text.length > 2000) {
      setError('A mensagem deve ter no máximo 2.000 caracteres.')
      return
    }
    setSending(true)
    setError('')
    try {
      const now = serverTimestamp()
      const batch = writeBatch(db)
      const messageRef = doc(collection(db, 'chats', selectedChat.id, 'messages'))
      batch.set(messageRef, {
        text,
        senderId: auth.currentUser.uid,
        senderRole: 'staff',
        author: 'funcionario',
        createdAt: now,
      })
      batch.update(doc(db, 'chats', selectedChat.id), { lastMessageAt: now })
      batch.update(doc(db, 'leads', selectedLead.id), { lastMessage: text, lastMessageAt: now })
      await batch.commit()
      setDraftMessage('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível enviar a resposta.')
    } finally {
      setSending(false)
    }
  }

  async function logout() {
    if (!auth) return
    try {
      await signOut(auth)
      onNavigate('/')
    } catch (reason) {
      setError(reason instanceof Error ? `Não foi possível encerrar a sessão: ${reason.message}` : 'Não foi possível encerrar a sessão.')
    }
  }

  return (
    <main className="admin-page">
      <header className="admin-header">
        <div className="admin-header-inner">
          <button className="leads-back" type="button" onClick={() => onNavigate('/')} aria-label="Voltar ao estoque"><ArrowLeft size={19} /></button>
          <div className="admin-brand">
            <img src="/assets/sedan-logo.gif" alt="Sedan Automóveis" />
            <span className="section-kicker">PAINEL ADMINISTRATIVO</span>
          </div>
          <button className="logout-button" type="button" onClick={() => void logout()}><LogOut size={17} /><span>Sair</span></button>
        </div>
      </header>

      <section className="admin-content">
        <div className="admin-heading">
          <div><span className="section-kicker">GESTÃO DA CONCESSIONÁRIA</span><h1>Tudo sob <span>controle.</span></h1><p>Gerencie o estoque, os contatos e os atendimentos em um só lugar.</p></div>
          {canManage && tab === 'vehicles' && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {role === 'owner' && <button className="secondary-button" type="button" disabled={saving} onClick={() => void migratePhotoDimensions()}>Migrar fotos</button>}
            <button className="primary-button" type="button" onClick={() => void openEditor()}><Plus size={17} /> Novo veículo</button>
          </div>}
        </div>

        <div className="admin-stats">
          {canManage && <div><CarFront size={19} /><strong>{vehicles.length}</strong><span>veículos cadastrados</span></div>}
          {canManage && <div><UsersRound size={19} /><strong>{leads.filter((lead) => lead.status === 'new').length}</strong><span>leads novos</span></div>}
          <div><MessageCircle size={19} /><strong>{chats.filter((chat) => chat.status === 'open').length}</strong><span>conversas abertas</span></div>
        </div>

        <nav className="admin-tabs" aria-label="Seções do painel">
          {canManage && <button type="button" className={tab === 'vehicles' ? 'selected' : ''} onClick={() => setTab('vehicles')}><CarFront size={17} /> Veículos <span>{vehicles.length}</span></button>}
          {canManage && <button type="button" className={tab === 'categories' ? 'selected' : ''} onClick={() => setTab('categories')}>Categorias <span>{categories.length}</span></button>}
          {canManage && <button type="button" className={tab === 'leads' ? 'selected' : ''} onClick={() => setTab('leads')}><UsersRound size={17} /> Leads <span>{leads.length}</span></button>}
          <button type="button" className={tab === 'chats' ? 'selected' : ''} onClick={() => setTab('chats')}><MessageCircle size={17} /> Conversas <span>{chats.length}</span></button>
        </nav>

        {error && <ErrorMessage message={error} />}
        {notice && <div className="success-message" role="status">{notice}</div>}

        {canManage && tab === 'categories' && (
          <section className="admin-section">
            <div className="admin-section-heading"><div><h2>Categorias</h2><p>Organize os filtros exibidos na vitrine.</p></div></div>
            <div className="category-admin-create"><input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder="Nome da categoria" /><button type="button" onClick={() => void createCategory()} disabled={!categoryName.trim()}><Plus size={16} /> Criar</button></div>
            <div className="category-admin-list">
              {categories.map((category) => (
                <div className="category-admin-row" key={category.id}>
                  <input defaultValue={category.name} onBlur={(event) => { const name = event.target.value.trim(); if (name && name !== category.name) void updateCategory(category, { name, slug: name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '-') }) }} />
                  <button type="button" onClick={() => void updateCategory(category, { ordem: Math.max(0, category.ordem - 1) })}><ArrowUp size={15} /></button>
                  <button type="button" onClick={() => void updateCategory(category, { ordem: category.ordem + 1 })}><ArrowDown size={15} /></button>
                  <button type="button" onClick={() => void updateCategory(category, { active: !category.active })}>{category.active ? 'Desativar' : 'Ativar'}</button>
                  <button type="button" className="danger" onClick={() => { if (vehicles.some((vehicle) => vehicle.category === category.name)) { setError('Categoria em uso. Reatribua os veículos antes de excluí-la.') ; return } void deleteDoc(doc(db!, 'categorias', category.id)) }}>Excluir</button>
                </div>
              ))}
            </div>
          </section>
        )}

        {canManage && tab === 'vehicles' && (
          <section className="admin-section">
            <div className="admin-section-heading">
              <div><h2>Estoque de veículos</h2><p>Cadastre, edite e controle o que aparece na vitrine.</p></div>
              <label className="leads-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar veículo" aria-label="Buscar veículo" /></label>
            </div>
            {loading ? <LoadingState label="Carregando estoque..." /> : filteredVehicles.length ? (
              <div className="admin-vehicle-list">
                {filteredVehicles.map((vehicle) => (
                  <article className="admin-vehicle-card" key={vehicle.id}>
                    <div className="admin-vehicle-thumb">{vehicle.capaThumb ? <img src={vehicle.capaThumb} alt="" /> : <CarFront size={24} />}</div>
                    <div className="admin-vehicle-main">
                      <div className="admin-vehicle-title"><h3>{vehicleTitle(vehicle)}</h3><span className={`admin-status ${vehicle.status}`}>{vehicleStatusLabel[vehicle.status] ?? vehicle.status}</span></div>
                      <p>{vehicle.year} · {(vehicle.mileage ?? 0).toLocaleString('pt-BR')} km · {priceLabel(vehicle.price ?? null)}</p>
                      <div className="admin-vehicle-flags">
                        <span className={vehicle.published ? 'flag published' : 'flag'}>{vehicle.published ? 'Publicado' : 'Oculto'}</span>
                        {vehicle.featured && <span className="flag featured">Destaque na home</span>}
                      </div>
                    </div>
                    <div className="admin-vehicle-actions">
                      <button className="icon-button" type="button" onClick={() => void updateVehicle(vehicle, { published: !vehicle.published })} aria-label={vehicle.published ? 'Ocultar veículo' : 'Publicar veículo'} title={vehicle.published ? 'Ocultar' : 'Publicar'}>{vehicle.published ? <X size={17} /> : <Check size={17} />}</button>
                      <button className={`icon-button ${vehicle.featured ? 'is-featured' : ''}`} type="button" onClick={() => void updateVehicle(vehicle, { featured: !vehicle.featured })} aria-label={vehicle.featured ? 'Remover destaque' : 'Destacar na home'} title="Destaque na home"><Star size={17} /></button>
                      <button className="icon-button" type="button" onClick={() => void openEditor(vehicle)} aria-label="Editar veículo"><Pencil size={17} /></button>
                      <button className="icon-button danger" type="button" onClick={() => void deleteVehicle(vehicle)} aria-label="Excluir veículo"><Trash2 size={17} /></button>
                    </div>
                  </article>
                ))}
              </div>
            ) : <div className="admin-empty"><CarFront size={28} /><h3>Nenhum veículo cadastrado</h3><p>Adicione o primeiro veículo para começar a montar sua vitrine.</p><button className="primary-button" type="button" onClick={() => void openEditor()}><Plus size={16} /> Cadastrar veículo</button></div>}
          </section>
        )}

        {canManage && tab === 'leads' && (
          <section className="admin-section">
            <div className="admin-section-heading"><div><h2>Leads recebidos</h2><p>Acompanhe os contatos e atualize o andamento de cada oportunidade.</p></div><span className="summary-live"><span /> Atualização ao vivo</span></div>
            {leads.length ? (
              <div className="lead-list">
                {leads.map((lead) => (
                  <article className="lead-card admin-lead-card" key={lead.id}>
                    <div className="lead-avatar">{lead.name.split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toLocaleUpperCase('pt-BR')}</div>
                    <div className="lead-main">
                      <div className="lead-title-row"><h2>{lead.name}</h2><time>{dateLabel(lead.lastMessageAt)}</time></div>
                      <div className="lead-tags"><span className={`score-tag ${lead.score}`}>{leadScoreLabel[lead.score] ?? 'Frio'}</span>{lead.aiLabel && <span className={`ai-label ai-label-${lead.aiLabel.replace(/\s+/g, '-').toLowerCase()}`}>{lead.aiLabel}</span>} {(lead.veiculoNome || lead.interest) && <span className="interest-tag">{lead.veiculoNome || lead.interest}</span>}</div>
                      <p>{lead.lastMessage || `Novo contato pelo site · ${lead.phone}`}</p>
                      {(lead.aiSummary || lead.aiAlert) && <p>{lead.aiAlert ? 'Alerta: requer atenção. ' : ''}{lead.aiSummary}</p>}
                      <a className="admin-lead-contact" href={`tel:${lead.phone}`}>{lead.phone}</a>
                    </div>
                    <div className="admin-lead-controls">
                      <label>Prioridade<select value={lead.score} onChange={(event) => void updateLead(lead, { score: event.target.value as Lead['score'] })}><option value="hot">Quente</option><option value="warm">Morno</option><option value="cold">Frio</option></select></label>
                      <label>Etapa<select value={lead.status} onChange={(event) => void updateLead(lead, { status: event.target.value as Lead['status'] })}>{Object.entries(leadStatusLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                    </div>
                    <a className="lead-whatsapp" href={`https://wa.me/${lead.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" aria-label={`Responder ${lead.name} no WhatsApp`}><MessageCircle size={19} /></a>
                    <button type="button" className="lead-delete-button" onClick={async () => {
                      if (!db || !window.confirm(`Excluir definitivamente o lead ${lead.name}?`)) return
                      await deleteDoc(doc(db, 'leads', lead.id))
                    }}>Excluir lead</button>
                  </article>
                ))}
              </div>
            ) : <div className="admin-empty"><UsersRound size={28} /><h3>Os novos leads aparecerão aqui</h3><p>Quando alguém iniciar um atendimento, os dados serão exibidos nesta lista.</p></div>}
          </section>
        )}

        {tab === 'chats' && (
          <section className="admin-section">
            <div className="admin-section-heading"><div><h2>Conversas com clientes</h2><p>Leia o histórico, responda e encerre atendimentos.</p></div><label className="ai-filter">Etiqueta<select value={aiLabelFilter} onChange={(event) => setAiLabelFilter(event.target.value)}><option value="all">Todas</option><option value="Só curioso">Só curioso</option><option value="Possível cliente">Possível cliente</option><option value="Pronto para fechar">Pronto para fechar</option><option value="Precisa de retorno">Precisa de retorno</option></select></label><button type="button" className="sound-toggle" onClick={() => { const next = !soundEnabled; setSoundEnabled(next); window.localStorage.setItem('sedan-admin-sound', next ? 'on' : 'off') }}>Som {soundEnabled ? 'ligado' : 'desligado'}</button><span className="summary-live"><span /> Atualização ao vivo</span></div>
            <div className="ai-chat-counters">
              <span className="counter-ready">Pronto para fechar: {chats.filter((chat) => chat.aiLabel === 'Pronto para fechar').length}</span>
              <span className="counter-possible">Possível cliente: {chats.filter((chat) => chat.aiLabel === 'Possível cliente').length}</span>
              <span className="counter-curious">Só curioso: {chats.filter((chat) => chat.aiLabel === 'Só curioso').length}</span>
              <span className="counter-handoff">Encaminhados: {chats.filter((chat) => chat.handoff).length}</span>
            </div>
            <div className="admin-chat-layout">
              <div className="admin-chat-list">
                {chats.filter((chat) => aiLabelFilter === 'all' || chat.aiLabel === aiLabelFilter).map((chat) => {
                  const lead = leads.find((item) => item.id === chat.leadId)
                  return (
                    <button className={`admin-chat-item ${selectedChatId === chat.id ? 'selected' : ''}`} key={chat.id} type="button" onClick={() => setSelectedChatId(chat.id)}>
                      <span className="chat-list-avatar">{lead?.name.slice(0, 1).toLocaleUpperCase('pt-BR') ?? '?'}</span>
                      <span className="chat-list-copy"><strong>{lead?.name ?? 'Contato'}</strong>{chat.handoff && <small className="handoff-badge">Encaminhado</small>}{chat.aiLabel && <small className={`ai-label ai-label-${chat.aiLabel.replace(/\s+/g, '-').toLowerCase()}`}>{chat.aiLabel}</small>}<small>{lead?.lastMessage || 'Conversa iniciada'}</small><small>{dateLabel(chat.lastMessageAt)}</small></span>
                      <span className={`chat-state ${chat.status}`}>{chat.status === 'open' ? 'Aberta' : 'Encerrada'}</span>
                    </button>
                  )
                })}
                {!chats.length && <div className="admin-empty compact"><MessageCircle size={23} /><p>Nenhuma conversa iniciada.</p></div>}
              </div>
              {selectedChat ? (
                <div className="admin-chat-thread">
                  <header className="admin-chat-thread-header">
                    <div><strong>{selectedLead?.name ?? 'Conversa'}</strong><span>{selectedLead?.phone ?? 'Contato não associado'}</span>{selectedChat.aiLabel && <span className={`ai-label ai-label-${selectedChat.aiLabel.replace(/\s+/g, '-').toLowerCase()}`}>{selectedChat.aiLabel}</span>}{selectedChat.aiSummary && <small>{selectedChat.aiSummary}</small>}{selectedChat.aiAlert && <strong className="ai-alert">Alerta: requer atenção</strong>}</div>
                    <div>
                      <button type="button" className="chat-close-button" onClick={() => void analyzeNow()}>Analisar agora</button>
                      <button type="button" className="chat-close-button" onClick={() => void returnToAi(selectedChat)}>Devolver à IA</button>
                      {canManage && <label className="delete-lead-check"><input type="checkbox" checked={deleteLeadWithChat} onChange={(event) => setDeleteLeadWithChat(event.target.checked)} /> Excluir também o lead</label>}
                      {canManage && <button type="button" className="chat-close-button danger" onClick={() => void deleteChat(selectedChat)}>Excluir conversa</button>}
                      {canManage && <button className={`chat-close-button ${selectedChat.status}`} type="button" onClick={() => void updateChatStatus(selectedChat)}>{selectedChat.status === 'open' ? 'Encerrar conversa' : 'Reabrir conversa'}</button>}
                    </div>
                  </header>
                  <div className="admin-message-list">
                    {visibleMessages.length ? visibleMessages.map((message) => (
                      <article className={`chat-bubble ${message.author?.startsWith('ia-') ? 'ai' : message.senderRole === 'staff' ? 'staff outgoing' : 'customer incoming'}`} key={message.id}>
                        {message.author?.startsWith('ia-') && <span className="ai-badge">IA</span>}<p>{message.text}</p><time>{dateLabel(message.createdAt)}</time>
                      </article>
                    )) : <p className="admin-no-messages">Ainda não há mensagens nesta conversa.</p>}
                  </div>
                  <form className="admin-reply-form" onSubmit={(event) => void sendStaffMessage(event)}>
                    <input value={draftMessage} maxLength={2000} onChange={(event) => setDraftMessage(event.target.value)} placeholder={selectedChat.status === 'open' ? 'Escreva uma resposta...' : 'Reabra a conversa para responder'} disabled={selectedChat.status !== 'open'} aria-label="Resposta para o cliente" />
                    <button type="submit" disabled={sending || !draftMessage.trim() || selectedChat.status !== 'open'} aria-label="Enviar resposta"><Send size={17} /></button>
                  </form>
                </div>
              ) : <div className="admin-chat-thread admin-empty"><MessageCircle size={28} /><p>Selecione uma conversa para ver as mensagens.</p></div>}
            </div>
          </section>
        )}
      </section>

      {editor && (
        <div className="admin-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) closeEditor() }}>
          <section className="admin-editor" role="dialog" aria-modal="true" aria-labelledby="vehicle-editor-title">
            <header className="admin-editor-header">
              <div><span className="section-kicker">GESTÃO DO ESTOQUE</span><h2 id="vehicle-editor-title">{editor.id ? 'Editar veículo' : 'Cadastrar veículo'}</h2></div>
              <button className="icon-button" type="button" onClick={closeEditor} disabled={saving} aria-label="Fechar formulário"><X size={19} /></button>
            </header>
            <form className="admin-editor-form" onSubmit={(event) => void saveVehicle(event)}>
              {error && <ErrorMessage message={error} />}
              <details className="vehicle-ai-assistant">
                <summary><span>✨ Assistente de cadastro (opcional)</span></summary>
                <div className="vehicle-ai-body">
                  <label className="ai-toggle"><input type="checkbox" checked={aiEnabled} onChange={(event) => setAiEnabled(event.target.checked)} /><span /> Ligar assistente</label>
                  {aiEnabled && <>
                    <label>Descreva o carro<input maxLength={120} value={aiDescription} onChange={(event) => setAiDescription(event.target.value)} placeholder="Ex.: BMW 320i 2012" /></label>
                    <button type="button" className="secondary-button" disabled={aiLoading || aiDescription.trim().length < 3} onClick={() => void suggestVehicleData()}>{aiLoading ? 'Consultando...' : 'Sugerir dados'}</button>
                    <small>Dados vêm do conhecimento do modelo, não de consulta em tempo real. Preço, km, cor e placa não são sugeridos.</small>
                    {aiSuggestions && <div className="ai-suggestions"><strong>Sugestões — confira antes de aplicar</strong>{Object.entries(aiSuggestions).filter(([, value]) => value && (!Array.isArray(value) || value.length)).map(([key, value]) => <span key={key}>{key}: {Array.isArray(value) ? value.join(', ') : String(value)} <em>sugerido pela IA - confira</em></span>)}
                      <div><button type="button" onClick={() => applyAiSuggestions(true)}>Aplicar campos vazios</button><button type="button" onClick={() => applyAiSuggestions(false)}>Aplicar sugestões</button></div>
                    </div>}
                  </>}
                </div>
              </details>
              <div className="admin-form-grid">
                <datalist id="vehicle-makes">{[...new Set(vehicles.map((vehicle) => vehicle.make).filter(Boolean))].map((value) => <option key={value} value={value} />)}</datalist>
                <datalist id="vehicle-transmissions">{[...new Set(vehicles.map((vehicle) => vehicle.transmission).filter(Boolean))].map((value) => <option key={value} value={value} />)}</datalist>
                <datalist id="vehicle-fuels">{[...new Set(vehicles.map((vehicle) => vehicle.fuel).filter(Boolean))].map((value) => <option key={value} value={value} />)}</datalist>
                <datalist id="vehicle-colors">{[...new Set(vehicles.map((vehicle) => vehicle.color).filter(Boolean))].map((value) => <option key={value} value={value} />)}</datalist>
                <label>Marca<input list="vehicle-makes" required value={editor.form.make} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, make: event.target.value } })} placeholder="Ex.: Toyota" /></label>
                <label>Modelo<input required value={editor.form.model} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, model: event.target.value } })} placeholder="Ex.: Corolla" /></label>
                <label>Versão<input value={editor.form.version} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, version: event.target.value } })} placeholder="Ex.: XEi 2.0" /></label>
                <label>Ano<input required value={editor.form.year} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, year: event.target.value } })} placeholder="2022/2023" /></label>
                <label>Categoria<select value={editor.form.category} onChange={(event) => {
                  if (event.target.value === '__new__') {
                    const name = window.prompt('Nome da nova categoria')?.trim()
                    if (!name || !db) return
                    void addDoc(collection(db, 'categorias'), { name, slug: name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '-'), ordem: categories.length, active: true }).then(() => setEditor({ ...editor, form: { ...editor.form, category: name } }))
                    return
                  }
                  setEditor({ ...editor, form: { ...editor.form, category: event.target.value as VehicleCategory } })
                }}>{(categories.length ? categories.filter((category) => category.active).map((category) => category.name) : categoryOptions).map((category) => <option key={category}>{category}</option>)}<option value="__new__">+ Nova categoria</option></select></label>
                <label>Preço (R$)<input type="text" inputMode="decimal" value={editor.form.price} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, price: formatPriceInput(event.target.value) } })} placeholder="R$ 0,00" /></label>
                <label>Quilometragem<input type="text" inputMode="numeric" value={editor.form.mileage} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, mileage: formatMileageInput(event.target.value) } })} /></label>
                <label>Câmbio<input list="vehicle-transmissions" required value={editor.form.transmission} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, transmission: event.target.value } })} placeholder="Automático" /></label>
                <label>Combustível<input list="vehicle-fuels" required value={editor.form.fuel} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, fuel: event.target.value } })} placeholder="Flex" /></label>
                <label>Cor<input list="vehicle-colors" value={editor.form.color} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, color: event.target.value } })} placeholder="Prata" /></label>
                <label>Opcionais<input value={editor.form.features} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, features: event.target.value } })} placeholder="Ar-condicionado, câmera de ré..." /><small>Separe os itens por vírgula.</small></label>
                <label>Status<select value={editor.form.status} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, status: event.target.value as VehicleStatus } })}>{Object.entries(vehicleStatusLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                <label className="admin-form-wide">Descrição<textarea rows={4} value={editor.form.description} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, description: event.target.value } })} placeholder="Conte os detalhes importantes deste veículo." /></label>
              </div>

              <div className="admin-toggle-row">
                <label><input type="checkbox" checked={editor.form.published} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, published: event.target.checked } })} /> Publicar na vitrine</label>
                <label><input type="checkbox" checked={editor.form.featured} onChange={(event) => setEditor({ ...editor, form: { ...editor.form, featured: event.target.checked } })} /> Destacar na home</label>
              </div>

              <section className="admin-photo-section">
                <div className="admin-photo-heading"><div><h3>Fotos do veículo</h3><p>{editor.photos.length} de 12 fotos · As imagens são comprimidas e armazenadas no Firestore.</p></div><label className="photo-add-button"><ImagePlus size={17} /> Adicionar fotos<input type="file" accept="image/*" multiple disabled={editor.photos.length >= 12 || saving} onChange={(event) => { selectPhotos(event.currentTarget.files); event.currentTarget.value = '' }} /></label></div>
                {editor.photos.length ? (
                  <div className="admin-photo-grid">
                    {editor.photos.map((photo, index) => (
                      <article className={`admin-photo-item ${photo.cover ? 'cover' : ''}`} key={photo.key}>
                        <img src={photo.preview} alt={`Foto ${index + 1} do veículo`} />
                        {photo.cover && <span className="photo-cover-badge"><Star size={12} /> Capa</span>}
                        <div className="admin-photo-actions">
                          {photo.file && <button type="button" onClick={() => openPhotoCrop(photo)} disabled={saving}>Ajustar foto</button>}
                          <button type="button" onClick={() => movePhoto(index, -1)} disabled={index === 0 || saving} aria-label="Mover foto para cima"><ArrowUp size={15} /></button>
                          <button type="button" onClick={() => movePhoto(index, 1)} disabled={index === editor.photos.length - 1 || saving} aria-label="Mover foto para baixo"><ArrowDown size={15} /></button>
                          {!photo.cover && <button type="button" onClick={() => chooseCover(photo.key)} disabled={saving} aria-label="Definir como capa"><Star size={15} /></button>}
                          <button type="button" onClick={() => void removePhoto(photo)} disabled={saving} aria-label="Excluir foto"><Trash2 size={15} /></button>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : <div className="admin-photo-empty"><ImagePlus size={22} /><span>Adicione até 12 fotos para apresentar o veículo.</span></div>}
              </section>
              {cropKey && editor && (() => {
                const photo = editor.photos.find((item) => item.key === cropKey)
                return photo ? (
                  <div className="photo-crop-modal" role="dialog" aria-modal="true" aria-label="Ajustar foto">
                    <div className="photo-crop-dialog">
                      <header><strong>Ajustar foto</strong><button type="button" onClick={() => setCropKey(null)} aria-label="Fechar"><X size={18} /></button></header>
                      <div className="photo-crop-preview"><img src={photo.preview} alt="" style={{ transform: `rotate(${cropRotation}deg) scale(${cropZoom})` }} /></div>
                      <div className="photo-crop-controls">
                        <label>Proporção<select value={cropRatio} onChange={(event) => setCropRatio(event.target.value as typeof cropRatio)}><option value="livre">Livre</option><option value="4:3">4:3</option><option value="16:9">16:9</option><option value="original">Original</option></select></label>
                        <button type="button" onClick={() => setCropRotation((cropRotation + 90) % 360)}>Girar 90°</button>
                        <label>Zoom<input type="range" min="1" max="3" step=".1" value={cropZoom} onChange={(event) => setCropZoom(Number(event.target.value))} /></label>
                      </div>
                      <label className="photo-original-all"><input type="checkbox" checked={originalAll} onChange={(event) => { setOriginalAll(event.target.checked); if (event.target.checked) setCropKey(null) }} /> Usar original em todas</label>
                      <footer>
                        <button type="button" onClick={() => setCropKey(null)}>Usar original</button>
                        <button type="button" className="primary-button" onClick={() => void applyPhotoCrop()}>Aplicar</button>
                      </footer>
                    </div>
                  </div>
                ) : null
              })()}
              <footer className="admin-editor-footer">
                <button className="secondary-button" type="button" onClick={closeEditor} disabled={saving}>Cancelar</button>
                <button className="primary-button" type="submit" disabled={saving}>{saving ? 'Salvando...' : editor.id ? 'Salvar alterações' : 'Cadastrar veículo'}</button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </main>
  )
}
