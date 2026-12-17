import { CircleAlert, LoaderCircle } from 'lucide-react'

export function LoadingState({ label = 'Carregando...' }: { label?: string }) {
  return (
    <div className="loading-state" role="status">
      <LoaderCircle size={22} className="spin" />
      <span>{label}</span>
    </div>
  )
}

export function ErrorMessage({ message }: { message: string }) {
  return (
    <div className="error-message" role="alert">
      <CircleAlert size={18} />
      <span>{message}</span>
    </div>
  )
}

export function FirebaseSetupNotice() {
  return (
    <div className="setup-notice" role="status">
      <CircleAlert size={18} />
      <div>
        <strong>Firebase ainda não configurado</strong>
        <p>Copie .env.example para .env.local e informe as credenciais do seu projeto.</p>
      </div>
    </div>
  )
}
