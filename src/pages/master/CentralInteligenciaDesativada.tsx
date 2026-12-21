import { Link } from 'react-router-dom'
import { Card } from '@/components/ui'

export default function CentralInteligenciaDesativada() {
  return <Card role="region" className="mt-5 space-y-3 p-5" aria-labelledby="central-inteligencia-titulo">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="central-inteligencia-titulo" className="text-lg font-bold">Central de Inteligência</h2>
      <span className="rounded-full border px-3 py-1 text-xs font-semibold">Desativada</span>
    </div>
    <p className="text-sm text-muted-foreground">Liberar Agentes de IA por plano ou cliente não conecta a Central a um grupo. <Link className="font-semibold text-primary underline" to="/master/whatsapp#central-por-grupo">Consultar grupos cadastrados</Link>.</p>
    <p className="text-sm text-muted-foreground">A Central ainda não está disponível para ativação. Nenhuma conexão, chave ou configuração da Central pode ser cadastrada nesta versão.</p>
    <p className="text-sm text-muted-foreground">As configurações de IA abaixo continuam valendo para os agentes existentes. Esta seção não altera a Consultora nem o WhatsApp atual.</p>
  </Card>
}
