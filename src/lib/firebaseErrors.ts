const mensagensPorCodigo: Record<string, string> = {
  'permission-denied': 'Acesso negado. Verifique as permissões do Firestore.',
  unauthenticated: 'Faça login para continuar.',
  'not-found': 'O registro solicitado não foi encontrado.',
  'already-exists': 'Este registro já existe.',
  'invalid-argument': 'Os dados enviados são inválidos.',
  'failed-precondition': 'O Firestore precisa de uma configuração adicional para esta operação.',
  'resource-exhausted': 'O limite de armazenamento ou operações foi excedido.',
  unavailable: 'O serviço está temporariamente indisponível. Tente novamente.',
  'deadline-exceeded': 'A operação demorou mais do que o esperado. Tente novamente.',
  cancelled: 'A operação foi cancelada.',
  internal: 'O Firebase encontrou um erro interno.',
  'data-loss': 'O Firebase informou uma falha na integridade dos dados.',
}

export function mensagemErroFirebase(error: unknown) {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code
    if (typeof code === 'string' && mensagensPorCodigo[code]) {
      return mensagensPorCodigo[code]
    }
  }
  return error instanceof Error ? error.message : 'Ocorreu um erro inesperado.'
}
