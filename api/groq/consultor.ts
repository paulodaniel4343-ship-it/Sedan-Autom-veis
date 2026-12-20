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
    const snapshot = await adminDb().collection('veiculos').limit(50).get()
    const inventory = snapshot.docs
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
          category: data.category,
          features: data.features,
          published: data.published,
          status: data.status,
        }
      })
      .filter((vehicle) => vehicle.published !== false && vehicle.status === 'available')
      .slice(0, 30)
      .map(({ published: _published, status: _status, ...vehicle }) => vehicle)
    const suppliedMessages = chatMessages(body.messages)
    const messages = suppliedMessages.length ? suppliedMessages : [
      { role: 'user' as const, content: userMessage(body.message) },
    ]
    const answer = await callGroq(config.functions.consultorNecessidades, [
      { role: 'system', content: `Estoque atual disponível:\n${JSON.stringify(inventory)}` },
      ...messages,
    ])
    return sendJson(200, { answer }, headers)
  } catch (reason) {
    return sendApiError(reason, 'Não foi possível consultar as necessidades do cliente.', headers)
  }
}

export const POST = handler
export const OPTIONS = handler
