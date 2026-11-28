import { useEffect, useRef } from 'react'
import { motion, useMotionValue } from 'framer-motion'
import { cn } from '@/lib/utils'

const POSICAO = 'licitaforce:robo-posicao'
const VALIDADE_POSICAO = 60 * 60_000 // depois de 1 hora, o robô volta ao canto padrão

/** Posição do robô arrastado pelo usuário, guardada neste navegador por 1 hora. */
function usePosicaoRobo() {
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const area = useRef<HTMLDivElement>(null)
  const arrastando = useRef(false)
  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem(POSICAO) ?? 'null')
      if (p && Date.now() - p.em < VALIDADE_POSICAO && Math.abs(p.x) < window.innerWidth && Math.abs(p.y) < window.innerHeight) { x.set(p.x); y.set(p.y) }
    } catch { /* sem posição guardada */ }
    // Passada a validade com a tela aberta, volta ao canto.
    const t = window.setInterval(() => {
      try {
        const p = JSON.parse(localStorage.getItem(POSICAO) ?? 'null')
        if (p && Date.now() - p.em >= VALIDADE_POSICAO) { localStorage.removeItem(POSICAO); x.set(0); y.set(0) }
      } catch { /* ignora */ }
    }, 60_000)
    return () => window.clearInterval(t)
  }, [x, y])
  return {
    x, y, area,
    comecou: () => { arrastando.current = true },
    terminou: () => {
      try { localStorage.setItem(POSICAO, JSON.stringify({ x: x.get(), y: y.get(), em: Date.now() })) } catch { /* navegador sem espaço */ }
      // O clique que vem logo depois de soltar não abre o painel.
      window.setTimeout(() => { arrastando.current = false }, 120)
    },
    arrastou: () => arrastando.current,
  }
}

/**
 * Robô flutuante: arrastar só muda de lugar (a posição fica guardada por 1 hora); clicar sem arrastar abre.
 * A figura sobe e desce numa camada própria, para a animação não mexer na posição escolhida.
 */
export function RoboFlutuante({ ligado, escondido, aoAbrir, rotulo }: { ligado: boolean; escondido: boolean; aoAbrir: () => void; rotulo: string }) {
  const posicao = usePosicaoRobo()
  return (
    <>
      {/* Área onde o robô pode ser arrastado (a tela toda). */}
      <div ref={posicao.area} className="pointer-events-none fixed inset-2 z-0" aria-hidden="true" />
      <motion.div
        drag
        dragMomentum={false}
        dragElastic={0}
        dragConstraints={posicao.area}
        onDragStart={posicao.comecou}
        onDragEnd={posicao.terminou}
        style={{ x: posicao.x, y: posicao.y }}
        animate={{ opacity: escondido ? 0 : 1, scale: escondido ? 0.6 : 1 }}
        transition={{ duration: 0.2 }}
        data-robo-flutuante=""
        className={cn('fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-30 touch-none lg:bottom-6 lg:right-6', escondido ? 'pointer-events-none' : 'cursor-grab active:cursor-grabbing')}
      >
        <button
          type="button"
          onClick={() => { if (!posicao.arrastou()) aoAbrir() }}
          aria-label={rotulo}
          title={`${rotulo} · arraste para mudar de lugar`}
          className="relative block rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <motion.span className="relative block" animate={{ y: [0, -8, 0] }} transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }} whileHover={{ scale: 1.08 }}>
            {ligado && <motion.span className="absolute inset-1 rounded-full bg-emerald-400/40" animate={{ scale: [1, 1.35], opacity: [0.6, 0] }} transition={{ duration: 2, repeat: Infinity }} />}
            <span className="relative block drop-shadow-[0_8px_16px_rgba(14,165,233,0.35)]"><RoboIA tamanho={60} ligado={ligado} /></span>
          </motion.span>
        </button>
      </motion.div>
    </>
  )
}

/** Robozinho do "Minha IA": cabeça com antena que pisca, olhos que piscam e sorriso. `ligado` = IA do cliente conectada. */
export function RoboIA({ tamanho = 56, ligado = false, animado = true }: { tamanho?: number; ligado?: boolean; animado?: boolean }) {
  const cor = ligado ? '#10b981' : '#38bdf8'
  return (
    <svg width={tamanho} height={tamanho} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="robo-cabeca" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1e293b" />
          <stop offset="1" stopColor="#0f172a" />
        </linearGradient>
      </defs>
      {/* antena */}
      <line x1="32" y1="9" x2="32" y2="17" stroke={cor} strokeWidth="2.5" strokeLinecap="round" />
      <motion.circle cx="32" cy="7" r="4" fill={cor}
        animate={animado ? { opacity: [1, 0.35, 1], scale: [1, 1.25, 1] } : undefined}
        transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }} style={{ transformOrigin: '32px 7px' }} />
      {/* orelhas */}
      <rect x="5" y="30" width="6" height="12" rx="3" fill={cor} opacity="0.85" />
      <rect x="53" y="30" width="6" height="12" rx="3" fill={cor} opacity="0.85" />
      {/* cabeça */}
      <rect x="10" y="17" width="44" height="38" rx="13" fill="url(#robo-cabeca)" stroke={cor} strokeWidth="2.5" />
      {/* tela do rosto */}
      <rect x="16" y="24" width="32" height="22" rx="8" fill="#020617" opacity="0.9" />
      {/* olhos que piscam */}
      {[25, 39].map((x) => (
        <motion.ellipse key={x} cx={x} cy="33" rx="3.6" ry="4" fill={cor}
          animate={animado ? { scaleY: [1, 1, 0.1, 1, 1] } : undefined}
          transition={{ duration: 4, repeat: Infinity, times: [0, 0.45, 0.5, 0.55, 1] }} style={{ transformOrigin: `${x}px 33px` }} />
      ))}
      {/* sorriso */}
      <path d="M25 40 Q32 45 39 40" fill="none" stroke={cor} strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  )
}
