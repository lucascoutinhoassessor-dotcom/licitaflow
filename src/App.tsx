import { centralConsultasInternasAtivas, centralWhatsAppAtivo } from '@/lib/centralGate'
const MercadosLayout = lazy(() => import('@/pages/mercados/MercadosLayout'))
const MercadosInicio = lazy(() => import('@/pages/mercados/Inicio'))
const MercadoPagina = lazy(() => import('@/pages/mercados/Mercado'))
const MasterMercados = lazy(() => import('@/pages/master/Mercados'))
const MasterMentoria = lazy(() => import('@/pages/master/Mentoria'))
const MasterSaude = lazy(() => import('@/pages/master/Saude'))
const MasterFornecedores = lazy(() => import('@/pages/master/FornecedoresMaster'))
const MentoriaCliente = lazy(() => import('@/pages/app/Mentoria'))
const MetasCliente = lazy(() => import('@/pages/app/Metas'))
import { Suspense, useEffect, type ReactNode } from 'react'
import { lazy, preCarregarPaginas } from '@/lib/carregarPagina'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from '@/providers/AuthProvider'
import { OrgProvider, useOrg } from '@/providers/OrgProvider'
import { supabaseNaoConfigurado } from '@/lib/supabase'
import { baseDoRoteador, emAppInstalado, enderecoCorreto, PREFIXO_CLIENTE } from '@/lib/pwa'
import { aliasPublicoCampanha } from '@/lib/campanhas'
import { useEhAdmin } from '@/hooks/useAdmin'
import { Carregando } from '@/components/ui'
import { AppLayout } from '@/components/layout/AppLayout'
import { GuardaModulo } from '@/components/GuardaModulo'
import { LimiteDeErro } from '@/components/LimiteDeErro'
import { ConfiguracaoPendente } from '@/pages/ConfiguracaoPendente'
import { ContaSuspensa } from '@/pages/ContaSuspensa'
import { etapaEntrada, pulouPrimeiraEmpresa } from '@/lib/primeiraEmpresa'
import { AvisoPrimeiraEmpresa } from '@/components/AvisoPrimeiraEmpresa'
import { AplicarCupomPendente } from '@/components/CupomPendente'
import { AcessoNegadoMaster } from '@/pages/master/AcessoNegado'

const Landing = lazy(() => import('@/pages/landing/Landing'))
const CampanhaPublica = lazy(() => import('@/pages/landing/CampanhaPublica'))
const Entrar = lazy(() => import('@/pages/auth/Entrar'))
const Cadastro = lazy(() => import('@/pages/auth/Cadastro'))
const Checkout = lazy(() => import('@/pages/Checkout'))
const RecuperarSenha = lazy(() => import('@/pages/auth/RecuperarSenha'))
const RedefinirSenha = lazy(() => import('@/pages/auth/RedefinirSenha'))
const ConfirmarEmail = lazy(() => import('@/pages/auth/ConfirmarEmail'))
const Convite = lazy(() => import('@/pages/Convite'))
const OportunidadePublica = lazy(() => import('@/pages/OportunidadePublica'))
const Onboarding = lazy(() => import('@/pages/Onboarding'))
const Painel = lazy(() => import('@/pages/app/Painel'))
const Empresas = lazy(() => import('@/pages/app/Empresas'))
const Equipe = lazy(() => import('@/pages/app/Equipe'))
const Configuracoes = lazy(() => import('@/pages/app/Configuracoes'))
const Oportunidades = lazy(() => import('@/pages/app/Oportunidades'))
const OportunidadeDetalhe = lazy(() => import('@/pages/app/OportunidadeDetalhe'))
const AnaliseMercado = lazy(() => import('@/pages/app/AnaliseMercado'))
const AnaliseEmpresas = lazy(() => import('@/pages/app/AnaliseEmpresas'))
const AnaliseEmpresaDetalhe = lazy(() => import('@/pages/app/AnaliseEmpresaDetalhe'))
const HistoricoPrecos = lazy(() => import('@/pages/app/HistoricoPrecos'))
const Planilhas = lazy(() => import('@/pages/app/Planilhas'))
const CompraDetalhe = lazy(() => import('@/pages/app/CompraDetalhe'))
const ImportarPropostas = lazy(() => import('@/pages/app/ImportarPropostas'))
const EmBreve = lazy(() => import('@/pages/app/EmBreve'))
const Processos = lazy(() => import('@/pages/app/processos/Processos'))
const ProcessoDetalhe = lazy(() => import('@/pages/app/processos/ProcessoDetalhe'))
const Prazos = lazy(() => import('@/pages/app/Prazos'))
const Documentos = lazy(() => import('@/pages/app/Documentos'))
const Contratos = lazy(() => import('@/pages/app/contratos/Contratos'))
const ContratoDetalhe = lazy(() => import('@/pages/app/contratos/ContratoDetalhe'))
const Financeiro = lazy(() => import('@/pages/app/Financeiro'))
const Juridico = lazy(() => import('@/pages/app/Juridico'))
const Agentes = lazy(() => import('@/pages/app/Agentes'))
const GuardaLeitor = lazy(() => import('@/pages/app/LeitorInicio').then(m => ({ default: m.GuardaLeitor })))
const LeitorInicio = lazy(() => import('@/pages/app/LeitorInicio'))
const LeitorEdital = lazy(() => import('@/pages/app/LeitorEdital'))
const Sentinela = lazy(() => import('@/pages/app/Sentinela'))
const AssistenteGrupo = lazy(() => import('@/pages/app/AssistenteGrupo'))
const RadarAgente = lazy(() => import('@/pages/app/Radar'))
const CotadorInicio = lazy(() => import('@/pages/app/CotadorInicio'))
const Cotador = lazy(() => import('@/pages/app/Cotador'))
const FornecedoresIA = lazy(() => import('@/pages/app/FornecedoresIA'))
const TermometroPagamento = lazy(() => import('@/pages/app/TermometroPagamento'))
const PregaoAoVivo = lazy(() => import('@/pages/app/PregaoAoVivo'))
const InstalarPregaoAoVivo = lazy(() => import('@/pages/app/InstalarPregaoAoVivo'))
const MasterEntrar = lazy(() => import('@/pages/master/MasterEntrar'))
const MasterLayout = lazy(() => import('@/pages/master/MasterLayout'))
const MasterVisaoGeral = lazy(() => import('@/pages/master/VisaoGeral'))
const MasterClientes = lazy(() => import('@/pages/master/Clientes'))
const MasterConteudo = lazy(() => import('@/pages/master/Conteudo'))
const MasterCampanhas = lazy(() => import('@/pages/master/Campanhas'))
const MasterMarketingLeads = lazy(() => import('@/pages/master/MarketingLeads'))
const MasterMarketingVisaoGeral = lazy(() => import('@/pages/master/MarketingVisaoGeral'))
const MasterCliente = lazy(() => import('@/pages/master/ClienteDetalhe'))
const MasterAuditoria = lazy(() => import('@/pages/master/Auditoria'))
const Suporte = lazy(() => import('@/pages/relacionamento/Suporte'))
const Avisos = lazy(() => import('@/pages/relacionamento/Avisos'))
const RelatoriosMaster = lazy(() => import('@/pages/master/Relatorios'))
const RelatoriosCliente = lazy(() => import('@/pages/app/Relatorios'))
const Planos = lazy(() => import('@/pages/master/Planos'))
const MeuPlano = lazy(() => import('@/pages/app/MeuPlano'))
const Cobrancas = lazy(() => import('@/pages/app/Cobrancas'))
const Integracoes = lazy(() => import('@/pages/master/Integracoes'))
const ConfiguracoesMaster = lazy(() => import('@/pages/master/Configuracoes'))
const MasterAtividade = lazy(() => import('@/pages/master/Atividade'))
const MasterPregaoAoVivo = lazy(() => import('@/pages/master/PregaoAoVivo'))
const MasterFinanceiro = lazy(() => import('@/pages/master/Financeiro'))
const MasterAssinaturas = lazy(() => import('@/pages/master/Assinaturas'))
const MasterRanking = lazy(() => import('@/pages/master/Ranking'))
const MasterModulos = lazy(() => import('@/pages/master/Modulos'))
const MasterConsumoIA = lazy(() => import('@/pages/master/ConsumoIA'))
const MasterIAsPlataforma = lazy(() => import('@/pages/master/IAsPlataforma'))
const Tarefas = lazy(() => import('@/pages/app/Tarefas'))
const MasterCupons = lazy(() => import('@/pages/master/Cupons'))
const MasterLogs = lazy(() => import('@/pages/master/Logs'))
const QuadroInformativo = lazy(() => import('@/components/QuadroInformativo'))
const MasterQuadro = lazy(() => import('@/pages/master/Quadro'))
const MasterSugestoes = lazy(() => import('@/pages/master/Sugestoes'))
const SugestoesCliente = lazy(() => import('@/pages/relacionamento/SugestoesCliente'))
const MasterSomAviso = lazy(() => import('@/pages/master/SomAviso'))
const MasterNotificacoes = lazy(() => import('@/pages/master/Notificacoes'))
const MasterMensagensIA = lazy(() => import('@/pages/master/MensagensIA'))
const MasterEngajamento = lazy(() => import('@/pages/master/Engajamento'))
const MasterWhatsappGrupos = lazy(() => import('@/pages/master/WhatsappGrupos'))
const NaoEncontrada = lazy(() => import('@/pages/NaoEncontrada'))

function ExigeLogin({ children }: { children: ReactNode }) {
  const { user, carregando, recuperandoSenha } = useAuth()
  const loc = useLocation()
  if (carregando) return <Carregando telaCheia />
  if (recuperandoSenha) return <Navigate to="/redefinir-senha" replace />
  if (!user) {
    // Link de oportunidade compartilhado: quem não tem conta vê a vitrine pública em vez do login.
    const oportunidade = /^\/app\/oportunidades\/(\d{14})\/(\d{4})\/(\d+)\/?$/.exec(loc.pathname)
    if (oportunidade) return <Navigate to={`/oportunidade/${oportunidade[1]}/${oportunidade[2]}/${oportunidade[3]}`} replace />
  }
  if (!user) return <Navigate to={`/entrar?voltar=${encodeURIComponent(loc.pathname + loc.search)}`} replace />
  const raizApp = loc.pathname === '/app' || loc.pathname === '/app/'
  const entrada = raizApp || loc.pathname.startsWith('/app/') || loc.pathname === '/onboarding' || loc.pathname === '/onboarding/'
  const solicitadas = raizApp ? new URLSearchParams(loc.search).getAll('org') : []
  return <OrgProvider entrada={entrada} orgSolicitada={solicitadas.length === 1 ? solicitadas[0] : null}>{children}</OrgProvider>
}

function ExigeOrganizacao() {
  const { user } = useAuth()
  const { carregando, org, empresas } = useOrg()
  if (carregando) return <Carregando telaCheia />
  const etapa = etapaEntrada(org, empresas.length, !!user && !!org && pulouPrimeiraEmpresa(user.id, org.id))
  if (etapa === 'suspensa') return <ContaSuspensa />
  if (etapa !== 'painel') return <Navigate to="/onboarding" replace />
  return (
    <AppLayout>
      <PreCarregarPaginas />
      <AplicarCupomPendente />
      <LimiteDeErroDaRota>
        <Suspense fallback={<Carregando />}>
          <GuardaModulo><AvisoPrimeiraEmpresa /><Outlet /></GuardaModulo>
        </Suspense>
      </LimiteDeErroDaRota>
    </AppLayout>
  )
}

/** Logado, baixa todas as páginas em segundo plano: trocar de página deixa de depender da rede e do deploy. */
function PreCarregarPaginas() {
  useEffect(() => { preCarregarPaginas() }, [])
  return null
}

/** Erro numa página não apaga o app inteiro; trocar de página limpa o erro. */
function LimiteDeErroDaRota({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return <LimiteDeErro chave={pathname}>{children}</LimiteDeErro>
}

/** Guarda do console master: independente do app do cliente (não exige organização). */
function ExigeMaster() {
  const { user, carregando: carregandoAuth } = useAuth()
  const { ehAdmin, carregando, erro, tentarDeNovo } = useEhAdmin()
  if (carregandoAuth || (user && carregando)) return <Carregando telaCheia />
  if (!user) return <Navigate to="/master/entrar" replace />
  if (erro) return <AcessoNegadoMaster falhaVerificacao aoTentar={tentarDeNovo} />
  if (!ehAdmin) return <AcessoNegadoMaster />
  return (
    <Suspense fallback={<Carregando telaCheia />}>
      <PreCarregarPaginas />
      <MasterLayout />
    </Suspense>
  )
}

/** Master e app do usuário moram em endereços diferentes em produção: navegação interna que cruza a fronteira recarrega no endereço certo. */
function TrocaDeEndereco() {
  const { pathname, search, hash } = useLocation()
  useEffect(() => {
    // Master e área do cliente são apps (escopos) diferentes: cruzar a fronteira recarrega no endereço certo.
    // Dentro de /cliente o master sai para /master; fora dele (landing → entrar) a área do cliente vai para /cliente.
    const master = /^\/master(\/|$)/.test(pathname)
    const base = baseDoRoteador()
    const campanha = /^\/campanha\/[a-z0-9-]+\/?$/.test(pathname) || (!base && aliasPublicoCampanha(pathname))
    if (base && (master || campanha)) { window.location.replace(pathname + search + hash); return }
    if (!base && !master && !campanha && pathname !== '/') { window.location.replace(PREFIXO_CLIENTE + pathname + search + hash); return }
    const destino = enderecoCorreto(window.location.hostname, pathname, search + hash, emAppInstalado())
    if (destino) window.location.replace(destino)
  }, [pathname, search, hash])
  return null
}

function SoVisitante({ children }: { children: ReactNode }) {
  const { user, carregando } = useAuth()
  if (carregando) return <Carregando telaCheia />
  if (user) return <Navigate to="/app" replace />
  return <>{children}</>
}

export default function App() {
  if (supabaseNaoConfigurado) return <ConfiguracaoPendente />

  return (
    <BrowserRouter basename={baseDoRoteador()}>
      <TrocaDeEndereco />
      <LimiteDeErroDaRota>
      <Suspense fallback={<Carregando telaCheia />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/campanha/:slug" element={<CampanhaPublica />} />
          {!baseDoRoteador() && <Route path="/:slug" element={<CampanhaPublica alias />} />}
          <Route path="/checkout" element={<Checkout />} />
          <Route path="/obrigado" element={<Checkout obrigado />} />
          <Route path="/entrar" element={<SoVisitante><Entrar /></SoVisitante>} />
          <Route path="/cadastro" element={<SoVisitante><Cadastro /></SoVisitante>} />
          <Route path="/recuperar-senha" element={<SoVisitante><RecuperarSenha /></SoVisitante>} />
          <Route path="/redefinir-senha" element={<RedefinirSenha />} />
          <Route path="/confirmar-email" element={<ConfirmarEmail />} />
          <Route path="/convite/:token" element={<Convite />} />
          <Route path="/oportunidade/:cnpj/:ano/:seq" element={<OportunidadePublica />} />
          <Route path="/cobrancas" element={<ExigeLogin><div className="painel-conteudo mx-auto max-w-5xl p-4 sm:p-8"><Cobrancas /></div></ExigeLogin>} />
          <Route path="/suporte" element={<ExigeLogin><div className="painel-conteudo mx-auto max-w-5xl p-4 sm:p-8"><Suporte /></div></ExigeLogin>} />
          <Route path="/onboarding" element={<ExigeLogin><Onboarding /></ExigeLogin>} />

          {/* Área própria dos Mercados especializados: outra interface, mesmo login, sem depender do plano de licitações. */}
          <Route path="/mercados" element={<ExigeLogin><MercadosLayout /></ExigeLogin>}>
            <Route index element={<MercadosInicio />} />
            <Route path=":modulo" element={<MercadoPagina />} />
          </Route>

          <Route path="/app" element={<ExigeLogin><ExigeOrganizacao /></ExigeLogin>}>
            <Route index element={<Painel />} />
            <Route path="empresas" element={<Empresas />} />
            <Route path="equipe" element={<Equipe />} />
            <Route path="configuracoes" element={<Configuracoes />} />
            <Route path="oportunidades" element={<Oportunidades />} />
            <Route path="mercados" element={<Navigate to="/mercados" replace />} />
            <Route path="oportunidades/:cnpj/:ano/:seq" element={<OportunidadeDetalhe />} />
            <Route path="analise-mercado" element={<AnaliseMercado />} />
            <Route path="analise-empresas" element={<AnaliseEmpresas />} />
            <Route path="analise-empresas/:cnpj" element={<AnaliseEmpresaDetalhe />} />
            <Route path="historico-precos" element={<HistoricoPrecos />} />
            <Route path="compras/:idCompra" element={<CompraDetalhe />} />
            <Route path="importar-propostas" element={<ImportarPropostas />} />
            <Route path="processos" element={<Processos />} />
            <Route path="tarefas" element={<Tarefas />} />
            <Route path="processos/:id" element={<ProcessoDetalhe />} />
            <Route path="prazos" element={<Prazos />} />
            <Route path="documentos" element={<Documentos />} />
            <Route path="contratos" element={<Contratos />} />
            <Route path="contratos/:id" element={<ContratoDetalhe />} />
            <Route path="financeiro" element={<Financeiro />} />
            <Route path="planilhas" element={<Planilhas />} />
            <Route path="juridico" element={<Juridico />} />
            <Route path="juridico/:tipo" element={<Juridico />} />
            <Route path="agentes" element={<Agentes />} />
            <Route path="agentes/leitor" element={<GuardaLeitor><LeitorInicio /></GuardaLeitor>} />
            <Route path="agentes/leitor/:cnpj/:ano/:seq" element={<GuardaLeitor><LeitorEdital /></GuardaLeitor>} />
            <Route path="agentes/sentinela" element={<Sentinela />} />
            {centralWhatsAppAtivo() && <Route path="agentes/whatsapp" element={<AssistenteGrupo />} />}
            {centralConsultasInternasAtivas() && <Route path="agentes/central" element={<AssistenteGrupo />} />}
            <Route path="agentes/radar" element={<RadarAgente />} />
            <Route path="agentes/cotador" element={<CotadorInicio />} />
            <Route path="agentes/cotador/:processoId" element={<Cotador />} />
            <Route path="agentes/fornecedores" element={<FornecedoresIA />} />
            <Route path="agentes/termometro" element={<TermometroPagamento />} />
            <Route path="pregao-ao-vivo" element={<PregaoAoVivo />} />
            <Route path="pregao-ao-vivo/instalar" element={<InstalarPregaoAoVivo />} />
            <Route path="avisos" element={<Avisos />} />
            <Route path="quadro" element={<QuadroInformativo />} />
            <Route path="mentoria" element={<MentoriaCliente />} />
            <Route path="metas" element={<MetasCliente />} />
            <Route path="sugestoes" element={<SugestoesCliente />} />
            <Route path="relatorios" element={<RelatoriosCliente />} />
            <Route path="plano" element={<MeuPlano />} />
            <Route path=":modulo" element={<EmBreve />} />
          </Route>

          <Route path="/master/entrar" element={<MasterEntrar />} />
          <Route path="/master" element={<ExigeMaster />}>
            <Route index element={<MasterVisaoGeral />} />
            <Route path="clientes" element={<MasterClientes />} />
            <Route path="clientes/:id" element={<MasterCliente />} />
            {/* Abas antigas (Organizações e Usuários) viraram a aba única Clientes. */}
            <Route path="organizacoes" element={<Navigate to="/master/clientes" replace />} />
            <Route path="usuarios" element={<Navigate to="/master/clientes" replace />} />
            <Route path="organizacoes/:id" element={<MasterCliente />} />
            <Route path="conteudo" element={<MasterConteudo />} />
            <Route path="campanhas" element={<MasterCampanhas />} />
            <Route path="marketing" element={<MasterMarketingVisaoGeral />} />
            <Route path="marketing/leads" element={<MasterMarketingLeads />} />
            <Route path="auditoria" element={<MasterAuditoria />} />
            <Route path="suporte" element={<Suporte master />} />
            <Route path="avisos" element={<Avisos master />} />
            <Route path="quadro" element={<MasterQuadro />} />
            <Route path="sugestoes" element={<MasterSugestoes />} />
            <Route path="relatorios" element={<RelatoriosMaster />} />
            <Route path="planos" element={<Planos />} />
            <Route path="financeiro" element={<MasterFinanceiro />} />
            <Route path="assinaturas" element={<MasterAssinaturas />} />
            <Route path="cobrancas" element={<Cobrancas master />} />
            <Route path="ranking" element={<MasterRanking />} />
            <Route path="funcionalidades" element={<MasterModulos />} />
            <Route path="mercados" element={<MasterMercados />} />
            <Route path="mentoria" element={<MasterMentoria />} />
            <Route path="consumo-ia" element={<MasterConsumoIA />} />
            <Route path="ias" element={<MasterIAsPlataforma />} />
            <Route path="ias-agentes" element={<MasterIAsPlataforma />} />
            <Route path="integracoes" element={<Integracoes />} />
            <Route path="saude" element={<MasterSaude />} />
            <Route path="fornecedores" element={<MasterFornecedores />} />
            <Route path="configuracoes" element={<ConfiguracoesMaster />} />
            <Route path="atividade" element={<MasterAtividade />} />
            <Route path="pregao-ao-vivo" element={<MasterPregaoAoVivo />} />
            <Route path="cupons" element={<MasterCupons />} />
            <Route path="logs" element={<MasterLogs />} />
            <Route path="som-aviso" element={<MasterSomAviso />} />
            <Route path="notificacoes" element={<MasterNotificacoes />} />
            <Route path="mensagens-ia" element={<MasterMensagensIA />} />
            <Route path="engajamento" element={<MasterEngajamento />} />
            <Route path="whatsapp" element={<MasterWhatsappGrupos />} />
          </Route>

          <Route path="*" element={<NaoEncontrada />} />
        </Routes>
      </Suspense>
      </LimiteDeErroDaRota>
    </BrowserRouter>
  )
}
