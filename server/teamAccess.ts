import { createHash, timingSafeEqual } from 'node:crypto'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'

export type TeamRole = 'owner' | 'manager' | 'staff'

export class TeamAccessError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message)
    this.name = 'TeamAccessError'
  }
}

function firebaseApp() {
  const existing = getApps()[0]
  if (existing) return existing

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  if (!serviceAccountJson) {
    throw new TeamAccessError('O backend ainda não foi configurado no Vercel.', 503)
  }

  let serviceAccount: { project_id?: string; client_email?: string; private_key?: string }
  try {
    serviceAccount = JSON.parse(serviceAccountJson) as typeof serviceAccount
  } catch {
    throw new TeamAccessError('A credencial de serviço do Firebase está inválida.', 503)
  }

  if (!serviceAccount.project_id || !serviceAccount.client_email || !serviceAccount.private_key) {
    throw new TeamAccessError('A credencial de serviço do Firebase está incompleta.', 503)
  }

  return initializeApp({
    credential: cert({
      projectId: serviceAccount.project_id,
      clientEmail: serviceAccount.client_email,
      privateKey: serviceAccount.private_key.replace(/\\n/g, '\n'),
    }),
    projectId: serviceAccount.project_id,
  })
}

export function adminAuth() {
  return getAuth(firebaseApp())
}

export function adminDb() {
  return getFirestore(firebaseApp())
}

export function sendJson(statusCode: number, body: Record<string, unknown>, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers)
  responseHeaders.set('Cache-Control', 'no-store')
  responseHeaders.set('Content-Type', 'application/json; charset=utf-8')
  return new Response(JSON.stringify(body), { status: statusCode, headers: responseHeaders })
}

export function corsHeaders(request: Request) {
  const headers = new Headers()
  const origin = request.headers.get('origin')
  if (!origin) return headers

  const forwardedProtocol = request.headers.get('x-forwarded-proto')
  const protocol = forwardedProtocol?.split(',')[0].trim() || 'https'
  const host = request.headers.get('host')
  const sameOrigin = host !== null && origin === `${protocol}://${host}`
  const configuredOrigins = (process.env.TEAM_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  let allowedOrigins: string[]
  try {
    allowedOrigins = configuredOrigins.map((value) => new URL(value).origin)
  } catch {
    throw new TeamAccessError('A lista de origens permitidas do Vercel está inválida.', 503)
  }
  if (!sameOrigin && !allowedOrigins.includes(origin)) {
    throw new TeamAccessError('Esta origem não está autorizada a validar o acesso.', 403)
  }

  headers.set('Access-Control-Allow-Origin', origin)
  headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type')
  headers.set('Access-Control-Max-Age', '600')
  headers.set('Vary', 'Origin')
  return headers
}

export function sendApiError(reason: unknown, fallback: string, headers?: HeadersInit) {
  if (reason instanceof TeamAccessError) {
    return sendJson(reason.statusCode, { error: reason.message }, headers)
  }
  console.error(fallback, reason)
  return sendJson(500, { error: fallback }, headers)
}

export function requirePost(request: Request) {
  if (request.method !== 'POST') {
    throw new TeamAccessError('Método não permitido.', 405)
  }
}

export async function requestBody(request: Request) {
  let value: unknown
  try {
    value = await request.json()
  } catch {
    throw new TeamAccessError('Envie os dados da solicitação em JSON.', 400)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TeamAccessError('Envie os dados da solicitação em JSON.', 400)
  }
  return value as Record<string, unknown>
}

export function getDeviceId(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new TeamAccessError('Identificador de dispositivo inválido.', 400)
  }
  return value.toLowerCase()
}

export async function verifiedIdentity(request: Request): Promise<DecodedIdToken> {
  const authorization = request.headers.get('authorization')
  if (!authorization?.startsWith('Bearer ')) {
    throw new TeamAccessError('Entre com sua conta antes de validar o acesso.', 401)
  }

  let identity: DecodedIdToken
  try {
    identity = await adminAuth().verifyIdToken(authorization.slice(7), true)
  } catch {
    throw new TeamAccessError('A sessão expirou. Entre novamente e tente de novo.', 401)
  }
  if (!identity.email || identity.email_verified !== true) {
    throw new TeamAccessError('Confirme seu e-mail antes de ativar o acesso da equipe.', 403)
  }
  return identity
}

export function deviceDocumentId(uid: string, deviceId: string) {
  return createHash('sha256').update(`${uid}:${deviceId}`).digest('hex')
}

function equalCode(candidate: string, configured: string) {
  const left = Buffer.from(candidate)
  const right = Buffer.from(configured)
  return left.length === right.length && timingSafeEqual(left, right)
}

function activationCodes() {
  const adminCode = process.env.TEAM_ADMIN_ACTIVATION_CODE?.trim().toUpperCase()
  const staffCode = process.env.TEAM_STAFF_ACTIVATION_CODE?.trim().toUpperCase()
  if (!adminCode || !staffCode || adminCode === staffCode) {
    throw new TeamAccessError('Configure os códigos de ativação no ambiente do Vercel.', 503)
  }
  return { adminCode, staffCode }
}

function ownerEmails() {
  const emails = (process.env.TEAM_OWNER_EMAILS ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
  if (!emails.length) {
    throw new TeamAccessError('Configure TEAM_OWNER_EMAILS no Vercel antes de ativar o primeiro dono.', 503)
  }
  return new Set(emails)
}

function roleFromProfile(value: unknown, email: string, allowlistedOwners: Set<string>): TeamRole | null {
  if (value === 'owner') return allowlistedOwners.has(email) ? 'owner' : null
  if (value === 'manager') return 'manager'
  if (value === 'staff') return 'staff'
  if (value === 'admin') return allowlistedOwners.has(email) ? 'owner' : 'manager'
  return null
}

function activationRole(
  email: string,
  candidate: string,
  currentRole: TeamRole | null,
  allowlistedOwners: Set<string>,
): TeamRole | null {
  const { adminCode, staffCode } = activationCodes()
  const isAdminCode = equalCode(candidate, adminCode)
  const isStaffCode = equalCode(candidate, staffCode)
  if (!isAdminCode && !isStaffCode) return null

  if (isAdminCode) {
    if (currentRole === 'staff') {
      throw new TeamAccessError('Esta conta já está registrada como funcionária.', 403)
    }
    if (currentRole === 'owner' && !allowlistedOwners.has(email)) {
      throw new TeamAccessError('A conta do proprietário não está autorizada.', 403)
    }
    return allowlistedOwners.has(email) ? 'owner' : currentRole ?? 'manager'
  }

  if (currentRole && currentRole !== 'staff') {
    throw new TeamAccessError('Esta conta precisa usar o código de proprietário/gerência.', 403)
  }
  if (allowlistedOwners.has(email)) {
    throw new TeamAccessError('A conta do proprietário precisa usar o código de proprietário/gerência.', 403)
  }
  return 'staff'
}

async function assertAttemptsAllowed(uid: string) {
  const attempts = await adminDb().collection('teamActivationAttempts').doc(uid).get()
  const lockedUntil = attempts.data()?.lockedUntil
  if (lockedUntil instanceof Timestamp && lockedUntil.toMillis() > Date.now()) {
    throw new TeamAccessError('Muitas tentativas. Aguarde 15 minutos antes de tentar novamente.', 429)
  }
}

async function recordFailedAttempt(uid: string) {
  const ref = adminDb().collection('teamActivationAttempts').doc(uid)
  return adminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref)
    const now = Date.now()
    const data = snapshot.data()
    const startedAt = data?.windowStartedAt
    const inWindow = startedAt instanceof Timestamp && now - startedAt.toMillis() < 15 * 60_000
    const attempts = (inWindow ? Number(data?.attempts) || 0 : 0) + 1
    const windowStartedAt = inWindow ? startedAt : Timestamp.fromMillis(now)
    const lockedUntil = attempts >= 5 ? Timestamp.fromMillis(now + 15 * 60_000) : null
    transaction.set(ref, { attempts, windowStartedAt, lockedUntil })
    return attempts
  })
}

export async function activateDevice(
  identity: DecodedIdToken,
  deviceId: string,
  rawCode: unknown,
) {
  if (typeof rawCode !== 'string' || rawCode.trim().length < 6 || rawCode.trim().length > 64) {
    throw new TeamAccessError('Informe um código de ativação válido.', 400)
  }
  const email = identity.email!.trim().toLowerCase()
  const candidate = rawCode.trim().toUpperCase()
  const owners = ownerEmails()
  await assertAttemptsAllowed(identity.uid)

  const database = adminDb()
  const profileRef = database.collection('users').doc(identity.uid)
  const deviceHash = deviceDocumentId(identity.uid, deviceId)
  const deviceRef = profileRef.collection('devices').doc(deviceHash)
  let role: TeamRole
  try {
    role = await database.runTransaction(async (transaction) => {
      const [profile, device] = await Promise.all([
        transaction.get(profileRef),
        transaction.get(deviceRef),
      ])
      const existingRole = roleFromProfile(profile.data()?.role, email, owners)
      const assignedRole = activationRole(email, candidate, existingRole, owners)
      if (!assignedRole) throw new TeamAccessError('Código de ativação incorreto.', 401)
      if (device.exists && device.data()?.active === false) {
        throw new TeamAccessError('O acesso deste dispositivo foi desativado pelo gerente.', 403)
      }

      const now = FieldValue.serverTimestamp()
      transaction.set(profileRef, {
        role: assignedRole,
        email,
        displayName: typeof identity.name === 'string' ? identity.name : email.split('@')[0],
        ...(profile.exists ? {} : { createdAt: now }),
        updatedAt: now,
      }, { merge: true })
      transaction.set(deviceRef, {
        active: true,
        role: assignedRole,
        ...(device.exists ? {} : { createdAt: now }),
        lastUsedAt: now,
      }, { merge: true })
      return assignedRole
    })
  } catch (reason) {
    if (reason instanceof TeamAccessError && reason.statusCode === 401) {
      const attempts = await recordFailedAttempt(identity.uid)
      if (attempts >= 5) {
        throw new TeamAccessError('Muitas tentativas. Aguarde 15 minutos antes de tentar novamente.', 429)
      }
    }
    throw reason
  }

  await database.collection('teamActivationAttempts').doc(identity.uid).delete()
  const customToken = await adminAuth().createCustomToken(identity.uid, {
    teamRole: role,
    teamDevice: deviceHash,
  })
  return { customToken, role, deviceHash }
}

export async function restoreDevice(identity: DecodedIdToken, deviceId: string) {
  const email = identity.email!.trim().toLowerCase()
  const database = adminDb()
  const profileRef = database.collection('users').doc(identity.uid)
  const profile = await profileRef.get()
  const allowlistedOwners = new Set(
    (process.env.TEAM_OWNER_EMAILS ?? '')
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  )
  const role = roleFromProfile(profile.data()?.role, email, allowlistedOwners)
  const deviceHash = deviceDocumentId(identity.uid, deviceId)
  const device = await profileRef.collection('devices').doc(deviceHash).get()
  if (!role || !device.exists || device.data()?.active !== true || device.data()?.role !== role) {
    throw new TeamAccessError('Este dispositivo ainda precisa de um código de ativação.', 404)
  }

  await device.ref.update({ lastUsedAt: FieldValue.serverTimestamp() })
  const customToken = await adminAuth().createCustomToken(identity.uid, {
    teamRole: role,
    teamDevice: deviceHash,
  })
  return { customToken, role, deviceHash }
}
