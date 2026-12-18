const deviceIdStorageKey = 'sedan-team-device-v1'
const deviceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const configuredApiBaseUrl = (import.meta.env.VITE_TEAM_API_URL as string | undefined)?.trim() ?? ''
const apiBaseUrl = configuredApiBaseUrl.replace(/\/+$/, '')

export function getTeamDeviceId() {
  try {
    const storedId = window.localStorage.getItem(deviceIdStorageKey)
    if (storedId && deviceIdPattern.test(storedId)) return storedId.toLowerCase()

    const deviceId = window.crypto.randomUUID()
    window.localStorage.setItem(deviceIdStorageKey, deviceId)
    return deviceId
  } catch (reason) {
    throw new Error('Não foi possível salvar a identificação segura deste dispositivo.', { cause: reason })
  }
}

export async function requestTeamSession(
  user: { getIdToken: () => Promise<string> },
  deviceId: string,
  endpoint: '/api/team/activate' | '/api/team/restore',
  code?: string,
) {
  const token = await user.getIdToken()
  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ deviceId, ...(code ? { code } : {}) }),
    })
  } catch (reason) {
    throw new Error('Não foi possível acessar a validação da equipe no Vercel.', { cause: reason })
  }

  const responseText = await response.text()
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || 'não informado'
  let payload: unknown
  if (!responseText) {
    throw new Error(
      `O backend respondeu HTTP ${response.status} com tipo "${contentType}", mas não enviou conteúdo JSON.`,
    )
  }
  try {
    payload = JSON.parse(responseText)
  } catch (reason) {
    throw new Error(
      `O backend respondeu HTTP ${response.status} com tipo "${contentType}", mas o conteúdo não é JSON válido. Verifique a implantação no Vercel.`,
      { cause: reason },
    )
  }
  if (!payload || typeof payload !== 'object') {
    throw new Error(
      `O backend respondeu HTTP ${response.status} com tipo "${contentType}", mas o conteúdo JSON não tem o formato esperado.`,
    )
  }
  const result = payload as { customToken?: unknown; error?: unknown }
  if (!response.ok) {
    if (typeof result.error === 'string') {
      if (response.status === 404 && endpoint === '/api/team/restore') return null
      throw new Error(result.error)
    }
    throw new Error('Não foi possível validar o acesso da equipe.')
  }
  if (typeof result.customToken !== 'string') {
    throw new Error('O backend não retornou uma sessão válida para este dispositivo.')
  }
  return result.customToken
}
