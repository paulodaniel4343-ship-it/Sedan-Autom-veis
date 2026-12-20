import {
  corsHeaders,
  requestBody,
  requirePost,
  sendApiError,
  sendJson,
} from '../../server/teamAccess.js'
import { adminDb } from '../../server/teamAccess.js'
import { callGroq, chatMessages, groqConfig, userMessage } from '../../server/groq.js'

async function handler(request: Request) {
  let headers = new Headers()
  try {
    headers = corsHeaders(request)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    requirePost(request)
    const body = await requestBody(request)
    const config = await groqConfig()
    const vehicles = await adminDb().collection('veiculos').limit(40).get()
    const inventory = vehicles.docs
      .map((doc) => {
        const data = doc.data() as Record<string, unknown>
        return {
          id: doc.id,
          make: data.make,
          model: data.model,
          version: data.version,
          year: data.year,
          price: data.price,
          mileage: data.mileage,
          fuel: data.fuel,
          transmission: data.transmission,
          status: data.status,
          published: data.published,
        }
      })
      .filter((vehicle) => vehicle.published !== false && vehicle.status !== 'sold')
      .slice(0, 25)
      .map((vehicle) => vehicle)
    const context = JSON.stringify({
      company: config.businessContext,
      inventory,
    })
    const suppliedMessages = chatMessages(body.messages)
    const message = suppliedMessages.length ? suppliedMessages : [
      { role: 'user' as const, content: userMessage(body.message) },
    ]
    const answer = await callGroq(config.functions.atendenteVirtual, [
      { role: 'system', content: `Contexto autorizado da concessionária:\n${context}` },
      ...message,
    ])
    return sendJson(200, { answer }, headers)
  } catch (reason) {
    return sendApiError(reason, 'Não foi possível obter a resposta do atendente virtual.', headers)
  }
}

export const POST = handler
export const OPTIONS = handler
