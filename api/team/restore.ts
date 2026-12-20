import {
  corsHeaders,
  getDeviceId,
  requestBody,
  requirePost,
  restoreDevice,
  sendApiError,
  sendJson,
  verifiedIdentity,
} from '../../server/teamAccess.js'

async function handler(request: Request) {
  let headers = new Headers()
  try {
    headers = corsHeaders(request)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    requirePost(request)
    const body = await requestBody(request)
    const identity = await verifiedIdentity(request)
    const deviceId = getDeviceId(body.deviceId)
    const result = await restoreDevice(identity, deviceId)
    return sendJson(200, result, headers)
  } catch (reason) {
    return sendApiError(reason, 'Não foi possível restaurar o acesso neste dispositivo.', headers)
  }
}

export const POST = handler
export const OPTIONS = handler
