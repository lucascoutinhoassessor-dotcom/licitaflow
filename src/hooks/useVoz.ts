import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import type { ProvedorIA } from '@/lib/minhaIA'

/** Depois de quanto silêncio a fala termina e a mensagem é enviada sozinha. */
export const SILENCIO_MS = 4200
const SEM_FALA_MS = 9000 // nada falado desde o início: desiste
const MAXIMO_MS = 120_000
const PAUSA_SEM_AUDIO_MS = 750
const LIMIAR_FALA = 0.02 // volume (RMS) a partir do qual conta como fala

type Estado = 'parado' | 'ligando' | 'ouvindo' | 'transcrevendo'

/** A fala terminou? (alguém já falou e o silêncio passou do limite). Separado para testar. */
export function falaTerminou({ agora, inicio, ultimaFala }: { agora: number; inicio: number; ultimaFala: number | null }) {
  if (agora - inicio >= MAXIMO_MS) return 'maximo'
  if (ultimaFala == null) return agora - inicio >= SEM_FALA_MS ? 'sem-fala' : null
  return agora - ultimaFala >= SILENCIO_MS ? 'silencio' : null
}

/** Sem medição confiável, exige parada manual e nunca envia no limite. */
export function decidirParadaGravacao(fim: ReturnType<typeof falaTerminou>, manual: boolean) {
  if (fim === 'maximo') return manual ? 'cancelar' : 'enviar'
  if (!manual && fim === 'sem-fala') return 'manual'
  if (!manual && fim === 'silencio') return 'enviar'
  return null
}

export function formatoGravacaoVoz(tipos: readonly string[]) {
  return tipos.find(t => /^audio\/(webm|ogg|mp4|mpeg|wav|x-m4a|aac)(;|$)/i.test(t))
}

const ERROS_VOZ: Record<string, string> = {
  'not-allowed': 'O microfone está bloqueado. Toque no cadeado ao lado do endereço do site, permita o microfone e tente de novo.',
  NotAllowedError: 'O microfone está bloqueado. Toque no cadeado ao lado do endereço do site, permita o microfone e tente de novo.',
  'audio-capture': 'Nenhum microfone encontrado.',
  NotFoundError: 'Nenhum microfone encontrado.',
  NotReadableError: 'Não consegui acessar o microfone. Confira se outro app está usando e tente de novo.',
  SecurityError: 'Este navegador bloqueou o acesso ao microfone nesta página. Você pode digitar a pergunta.',
  'no-speech': 'Não ouvi nada. Fale perto do microfone e tente de novo.',
  network: 'O reconhecimento de voz precisa de internet.',
}

type Reconhecimento = {
  lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void; abort: () => void
  onresult: (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void
  onend: () => void; onerror: (e: { error: string }) => void
}

const paraBase64 = (blob: Blob) => new Promise<string>((ok, falha) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).split(',')[1] ?? '')
  r.onerror = () => falha(new Error('Não foi possível ler o áudio.'))
  r.readAsDataURL(blob)
})

/**
 * Microfone da Minha IA.
 * - Gemini e ChatGPT: grava o áudio (sem o "bip" do celular) e a própria IA do cliente transcreve.
 * - Claude (não recebe áudio) ou navegador sem gravação: reconhecimento de voz do navegador.
 * Nos dois casos, depois de 4,2 s sem fala o texto é entregue em aoTexto (a conversa envia sozinha).
 */
export function useVoz({ org, provedor, somenteNavegador = false, aoTexto }: { org: string; provedor: ProvedorIA; somenteNavegador?: boolean; aoTexto: (texto: string) => void }) {
  const [estado, setEstado] = useState<Estado>('parado')
  const [erro, setErro] = useState('')
  const [provisorio, setProvisorio] = useState('')
  const [nivel, setNivel] = useState(0)
  const [segundos, setSegundos] = useState(0)
  const [envioManual, setEnvioManual] = useState(false)
  const ligando = useRef(false)
  const pausaSemAudio = useRef(0)
  const parar = useRef<(enviar: boolean) => void>(() => {})
  const entregar = useRef(aoTexto)
  entregar.current = aoTexto
  useEffect(() => () => parar.current(false), [])

  const w = typeof window !== 'undefined' ? (window as unknown as { SpeechRecognition?: new () => Reconhecimento; webkitSpeechRecognition?: new () => Reconhecimento; MediaRecorder?: typeof MediaRecorder }) : {}
  const Reconhecedor = w.SpeechRecognition ?? w.webkitSpeechRecognition
  const podeGravar = !somenteNavegador && provedor !== 'anthropic' && !!w.MediaRecorder && !!navigator.mediaDevices?.getUserMedia

  async function gravar() {
    ligando.current = true
    setEstado('ligando')
    let fluxo: MediaStream | undefined
    let ctx: AudioContext | undefined
    let gravador: MediaRecorder | undefined
    let relogio: number | undefined
    let cancelada = false
    let enviar = true
    let finalizada = false
    const corte = new AbortController()
    const liberar = () => {
      window.clearInterval(relogio)
      fluxo?.getTracks().forEach(t => t.stop())
      fluxo = undefined
      if (ctx) void ctx.close().catch(() => undefined)
      ctx = undefined
    }
    const reiniciar = () => {
      ligando.current = false
      parar.current = () => {}
      setNivel(0); setSegundos(0); setEnvioManual(false); setEstado('parado')
    }
    const erroSemAudio = (mensagem: string) => {
      pausaSemAudio.current = Date.now() + PAUSA_SEM_AUDIO_MS
      setErro(mensagem)
    }
    const cancelar = () => {
      cancelada = true; enviar = false; corte.abort()
      if (gravador?.state === 'recording' || gravador?.state === 'paused') {
        try { gravador.stop() } catch { /* libera o stream mesmo se o aparelho interrompeu a captura */ }
      }
      liberar()
    }
    parar.current = cancelar
    // Invocar dentro do clique, antes de pedir permissão: em alguns aparelhos o gesto
    // já não está disponível quando getUserMedia resolve. VAD é opcional, não é o gravador.
    try {
      const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Audio) {
        ctx = new Audio()
        if (ctx.state !== 'running') void ctx.resume().catch(() => undefined)
      }
    } catch { ctx = undefined }

    try {
      fluxo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      if (cancelada) { liberar(); return }
      const tipo = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported?.(t)) ?? ''
      gravador = new MediaRecorder(fluxo, tipo ? { mimeType: tipo } : undefined)
      const recorder = gravador
      const pedacos: Blob[] = []
      recorder.ondataavailable = e => { if (e.data.size) pedacos.push(e.data) }
      let analise: (() => number) | undefined
      try {
        if (ctx) {
          const analisador = ctx.createAnalyser()
          analisador.fftSize = 1024
          ctx.createMediaStreamSource(fluxo).connect(analisador)
          const amostras = new Float32Array(analisador.fftSize)
          if (typeof analisador.getFloatTimeDomainData === 'function') analise = () => {
            analisador.getFloatTimeDomainData(amostras)
            return Math.sqrt(amostras.reduce((s, v) => s + v * v, 0) / amostras.length)
          }
        }
      } catch { analise = undefined }
      const inicio = Date.now()
      let ultimaFala: number | null = null
      let manual = !analise || ctx?.state !== 'running'
      setEnvioManual(manual)
      const marcarManual = () => {
        if (!manual) { manual = true; setEnvioManual(true) }
        setNivel(0)
      }
      const pedirParada = (confirmada: boolean) => {
        enviar = confirmada
        if (recorder.state === 'inactive') return
        try { recorder.stop() } catch {
          finalizada = true; liberar()
          if (!cancelada) { erroSemAudio('Não foi possível terminar a gravação. Tente novamente ou digite a pergunta.'); reiniciar() }
        }
      }
      parar.current = (e) => { if (e) pedirParada(true); else cancelar() }
      recorder.onerror = () => {
        if (finalizada) return
        finalizada = true; cancelar()
        erroSemAudio('A gravação de áudio foi interrompida. Tente novamente ou digite a pergunta.')
        reiniciar()
      }
      recorder.onstop = async () => {
        if (finalizada) return
        finalizada = true; liberar()
        if (cancelada) return
        setNivel(0); setSegundos(0); setEnvioManual(false)
        if (!enviar || !pedacos.length) {
          if (enviar) erroSemAudio('A gravação não trouxe áudio. Confira o microfone e tente de novo, ou digite a pergunta.')
          reiniciar(); return
        }
        const formato = formatoGravacaoVoz([recorder.mimeType, ...pedacos.map(p => p.type), tipo])
        if (!formato) {
          erroSemAudio('Este navegador não informou um formato de áudio compatível. Você pode digitar a pergunta.')
          reiniciar(); return
        }
        setEstado('transcrevendo')
        parar.current = cancelar
        const limite = window.setTimeout(() => corte.abort(), 50_000)
        let interromper: (() => void) | undefined
        try {
          const transcrever = async () => {
            const blob = new Blob(pedacos, { type: formato })
            const { data } = await supabase.auth.getSession()
            corte.signal.throwIfAborted()
            if (!data.session) throw new Error('Entre na sua conta.')
            const audio = await paraBase64(blob)
            corte.signal.throwIfAborted()
            const r = await fetch(`/api/agentes?agente=chat&org=${org}`, {
              signal: corte.signal, method: 'POST',
              headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ acao: 'transcrever', audio, tipo: blob.type }),
            })
            const corpo = await r.json().catch(() => null)
            if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível transcrever o áudio.')
            return String(corpo?.texto ?? '').trim()
          }
          const prazo = new Promise<never>((_, reject) => {
            interromper = () => reject(corte.signal.reason)
            corte.signal.addEventListener('abort', interromper, { once: true })
          })
          const texto = await Promise.race([transcrever(), prazo])
          if (!cancelada) {
            if (texto) entregar.current(texto)
            else erroSemAudio('Não entendi o que foi falado. Tente de novo, mais perto do microfone.')
          }
        } catch (e) {
          if (!cancelada) setErro(corte.signal.aborted ? 'A transcrição demorou demais. Tente de novo ou digite a pergunta.' : e instanceof Error ? e.message : 'Não foi possível transcrever o áudio.')
        } finally {
          window.clearTimeout(limite)
          if (interromper) corte.signal.removeEventListener('abort', interromper)
          if (!cancelada) reiniciar()
        }
      }
      recorder.start(250)
      ligando.current = false
      setEstado('ouvindo')
      relogio = window.setInterval(() => {
        const agora = Date.now()
        setSegundos(Math.floor((agora - inicio) / 1000))
        if (!manual && (!analise || ctx?.state !== 'running')) marcarManual()
        if (!manual && analise) {
          try {
            const rms = analise()
            if (rms > LIMIAR_FALA) ultimaFala = agora
            setNivel(Math.min(1, rms * 12))
          } catch { marcarManual() }
        }
        const fim = decidirParadaGravacao(falaTerminou({ agora, inicio, ultimaFala }), manual)
        if (fim === 'manual') marcarManual() // o medidor não é condição para manter o áudio já capturado
        else if (fim === 'cancelar') {
          erroSemAudio('O tempo de gravação acabou. Tente novamente e toque no botão de parar para enviar.')
          pedirParada(false)
        } else if (fim === 'enviar') pedirParada(true)
      }, 100)
    } catch (e) {
      finalizada = true; liberar()
      if (cancelada) return
      erroSemAudio(ERROS_VOZ[(e as DOMException)?.name] ?? 'Não foi possível iniciar a gravação neste navegador. Tente novamente ou digite a pergunta.')
      reiniciar()
    }
  }

  function reconhecer() {
    if (!Reconhecedor) { setErro('Para falar, use o Chrome ou o Edge.'); return }
    const r = new Reconhecedor()
    r.lang = 'pt-BR'; r.interimResults = true; r.continuous = true
    let texto = ''
    let enviar = true
    let silencio = 0
    const agendar = () => { window.clearTimeout(silencio); silencio = window.setTimeout(() => r.stop(), SILENCIO_MS) }
    r.onresult = (e) => {
      let parcial = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) texto = (texto + ' ' + e.results[i][0].transcript).trim()
        else parcial += e.results[i][0].transcript
      }
      setProvisorio((texto + ' ' + parcial).trim())
      agendar()
    }
    r.onend = () => {
      window.clearTimeout(silencio); setEstado('parado'); setProvisorio(''); parar.current = () => {}
      if (enviar && texto.trim()) entregar.current(texto.trim())
    }
    r.onerror = (e) => { if (e.error !== 'aborted') setErro(ERROS_VOZ[e.error] ?? 'Não foi possível usar o microfone agora.') }
    parar.current = (e) => { enviar = e; r.stop() }
    try { r.start(); setEstado('ouvindo'); silencio = window.setTimeout(() => { enviar = false; r.stop() }, SEM_FALA_MS) } catch { setErro('Não foi possível ligar o microfone.') }
  }

  return {
    estado, erro, provisorio, nivel, segundos,
    gravandoAudio: podeGravar, envioManual,
    /** Liga o microfone; tocar de novo enquanto ouve termina na hora e envia. */
    alternar: () => {
      if (ligando.current || estado === 'ligando' || Date.now() < pausaSemAudio.current) return
      setErro('')
      if (estado === 'ouvindo') { parar.current(true); return }
      if (estado === 'transcrevendo') return
      if (podeGravar) void gravar(); else reconhecer()
    },
    cancelar: () => parar.current(false),
  }
}
