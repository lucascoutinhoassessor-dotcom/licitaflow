import { Link, useLocation } from 'react-router-dom'
import { FileSearch, Users } from 'lucide-react'
import { Button } from '@/components/ui'
import { rotaLeitor } from '@/lib/leitor'

/** As mesmas ações e o mesmo visual em Editais e Ver compra completa. */
export default function AcoesIAEdital({ controle, leitor, fornecedores }: { controle: string; leitor: boolean; fornecedores: boolean }) {
  const { pathname } = useLocation()
  return <>
    {leitor && <Link to={rotaLeitor(controle)} state={{ voltarAssistente: pathname }}><Button tamanho="sm"><FileSearch className="h-4 w-4" />Ler edital com IA</Button></Link>}
    {fornecedores && <Link to={`/app/agentes/fornecedores?controle=${encodeURIComponent(controle)}`}><Button variante="contorno" tamanho="sm"><Users className="h-4 w-4" />Encontrar fornecedores</Button></Link>}
  </>
}
