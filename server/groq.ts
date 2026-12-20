import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TeamAccessError } from './teamAccess.js'

export type GroqDiagnostic = {
  etapa: string
  codigo: string
  statusCode: number
}

export function errorDetails(reason: unknown): GroqDiagnostic {
  if (reason instanceof GroqDiagnosticError) {
    return { etapa: reason.etapa, codigo: reason.codigo, statusCode: reason.statusCode }
  }
  if (reason instanceof TeamAccessError) {
    return { etapa: 'solicitacao', codigo: 'solicitacao_invalida', statusCode: reason.statusCode }
  }
  if (reason instanceof Error) {
    const text = `${reason.name} ${reason.message}`.toLowerCase()
    if (text.includes('index') || text.includes('índice') || text.includes('failed_precondition')) {
      return { etapa: 'firestore', codigo: 'firestore_indice', statusCode: 500 }
    }
  }
  return { etapa: 'interno', codigo: 'erro_interno', statusCode: 500 }
}

export class GroqDiagnosticError extends TeamAccessError {
  constructor(message: string, readonly statusCode: number, readonly etapa: string, readonly codigo: string) {
    super(message, statusCode)
  }
}

export function logServerFailure(etapa: string, reason: unknown) {
  const error = reason instanceof Error ? reason : new Error(String(reason))
  const code = 'code' in error ? String((error as Error & { code?: unknown }).code ?? '') : ''
  console.error('[groq-etapa]', {
    etapa,
    name: error.name,
    code,
    message: error.message,
  })
}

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
  const moduleDir = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    join(process.cwd(), 'groq', 'groq.json'),
    join(moduleDir, '..', 'groq', 'groq.json'),
    join(moduleDir, 'groq', 'groq.json'),
  ]
  let lastError: unknown
  for (const path of [...new Set(candidates)]) {
    try {
      const parsed = JSON.parse(await readFile(path, 'utf8')) as GroqConfig
      return parsed
    } catch (reason) {
      lastError = reason
    }
  }
  logServerFailure('config_groq', lastError)
  throw new GroqDiagnosticError(
    'A configuração da Groq não foi encontrada no servidor.',
    503,
    'config_groq',
    'config_nao_encontrada',
  )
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
  if (!apiKey) {
    const error = new GroqDiagnosticError('GROQ_API_KEY não está configurada no servidor.', 503, 'chamada_groq', 'groq_sem_chave')
    logServerFailure('chamada_groq', error)
    throw error
  }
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
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>
      error?: { code?: string; message?: string }
    }
    if (response.ok) {
      const content = payload.choices?.[0]?.message?.content?.trim()
      if (content) return content
    }
    logServerFailure('chamada_groq', new Error(`HTTP ${response.status}${payload.error?.code ? ` ${payload.error.code}` : ''}`))
  }
  throw new GroqDiagnosticError('A Groq não conseguiu processar a solicitação.', 502, 'chamada_groq', 'groq_modelo_invalido')
}

export function userMessage(raw: unknown) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new TeamAccessError('Envie uma mensagem.', 400)
  }
  return raw.trim().slice(0, 4000)
}
