import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TeamAccessError } from './teamAccess.js'

type GroqFunctionConfig = {
  model: string
  fallbackModel?: string
  temperature: number
  max_completion_tokens: number
  reasoning_effort?: 'low' | 'medium' | 'high'
  responseFormat?: { type: 'json_object' }
  validLabels?: string[]
  systemPrompt: string
  rules: string[]
}

type GroqConfig = {
  defaults: { model: string; temperature: number; max_completion_tokens: number }
  functions: Record<string, GroqFunctionConfig>
  businessContext: Record<string, string>
}

export async function groqConfig(): Promise<GroqConfig> {
  const path = join(process.cwd(), 'groq', 'groq.json')
  try {
    return JSON.parse(await readFile(path, 'utf8')) as GroqConfig
  } catch {
    throw new TeamAccessError('A configuração da Groq não foi encontrada no servidor.', 503)
  }
}

function asText(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

export function chatMessages(value: unknown) {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item): { role: 'system' | 'user' | 'assistant'; content: string } => ({
      role: item.role === 'assistant' ? 'assistant' : item.role === 'system' ? 'system' : 'user',
      content: asText(item.content),
    }))
    .filter((item) => item.content)
}

export async function callGroq(
  config: GroqFunctionConfig,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  modelOverride?: string,
) {
  const apiKey = process.env.GROQ_API_KEY?.trim()
  if (!apiKey) throw new TeamAccessError('GROQ_API_KEY não está configurada no servidor.', 503)
  const primary = modelOverride?.trim() || config.model
  const candidates = [...new Set([primary, config.fallbackModel].filter(Boolean))] as string[]
  const payloadMessages = [
    { role: 'system', content: `${config.systemPrompt}\nRegras:\n${config.rules.map((rule) => `- ${rule}`).join('\n')}` },
    ...messages,
  ]
  for (const model of candidates) {
    const body: Record<string, unknown> = {
      model,
      temperature: config.temperature,
      max_completion_tokens: config.max_completion_tokens,
      messages: payloadMessages,
    }
    if (model.startsWith('openai/gpt-oss')) body.reasoning_effort = 'low'
    if (config.responseFormat) body.response_format = config.responseFormat
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }>; error?: unknown }
    if (response.ok) {
      const content = payload.choices?.[0]?.message?.content?.trim()
      if (content) return content
    }
  }
  throw new TeamAccessError('A Groq não conseguiu processar a solicitação.', 502)
}

export function userMessage(raw: unknown) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new TeamAccessError('Envie uma mensagem.', 400)
  }
  return raw.trim().slice(0, 4000)
}
