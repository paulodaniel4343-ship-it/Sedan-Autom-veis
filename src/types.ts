import type { Timestamp } from 'firebase/firestore'

export type VehicleCategory = string
export type VehicleStatus = 'available' | 'reserved' | 'sold'
export type LeadScore = 'hot' | 'warm' | 'cold'
export type TeamRole = 'owner' | 'manager' | 'staff'

export interface VehicleCategoryRecord {
  id: string
  name: string
  slug: string
  ordem: number
  active: boolean
}

export interface Vehicle {
  id: string
  make: string
  model: string
  version: string
  year: string
  category: VehicleCategory
  price: number | null
  mileage: number
  fuel: string
  transmission: string
  color?: string
  features?: string[]
  description?: string
  featured?: boolean
  imageUrls: string[]
  capaThumb: string
  capaThumbWidth?: number
  capaThumbHeight?: number
  fotosCount: number
  status: VehicleStatus
  published: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
}

export interface VehiclePhoto {
  id: string
  data: string
  width?: number
  height?: number
  ordem: number
  capa: boolean
  criadoEm: Timestamp
}

export interface Lead {
  id: string
  name: string
  phone: string
  email?: string
  ownerUid: string
  source: 'website' | 'whatsapp' | 'referral'
  score: LeadScore
  interest?: string
  veiculoId?: string
  veiculoNome?: string
  budget?: number
  status: 'new' | 'in_progress' | 'converted' | 'lost'
  lastMessage: string
  lastMessageAt: Timestamp
  createdAt: Timestamp
  aiLabel?: string
  aiSummary?: string
  aiAlert?: boolean
}

export interface Chat {
  id: string
  leadId: string
  ownerUid: string
  status: 'open' | 'closed'
  createdAt: Timestamp
  lastMessageAt: Timestamp
  aiMode?: 'atendente' | 'consultor'
  veiculoId?: string
  veiculoNome?: string
  aiLabel?: string
  aiSummary?: string
  aiAlert?: boolean
  aiLastAnalyzedAt?: Timestamp
  handoff?: boolean
  handoffAt?: Timestamp
}

export interface ChatMessage {
  id: string
  text: string
  senderId: string
  senderRole: 'customer' | 'staff' | 'assistant'
  author?: 'cliente' | 'funcionario' | 'ia-atendente' | 'ia-consultor'
  createdAt: Timestamp
}
