import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import type { ProvedorIA } from '@/lib/minhaIA'

/** Depois de quanto silêncio a fala termina e a mensagem é enviada sozinha. */
export const SILENCIO_MS = 4200
const SEM_FALA_MS = 9000 // nada falado desde o início: desiste
const MAXIMO_MS = 120_000
const LIMIAR_FALA = 0.02 // volume (RMS) a partir do qual conta como fala

type Estado = 'parado' | 'ouvindo' | 'transcrevendo'

/** A fala terminou? (alguém já falou e o silêncio passou do limite). Separado para testar. */
export function falaTerminou({ agora, inicio, ultimaFala }: { agora: number; inicio: number; ultimaFala: number | null }) {
  if (agora - inicio >= MAXIMO_MS) return 'maximo'
  if (ultimaFala == null) return agora - inicio >= SEM_FALA_MS ? 'sem-fala' : null
  return agora - ultimaFala >= SILENCIO_MS ? 'silencio' : null
}

const ERROS_VOZ: Record<string, string> = {
  'not-allowed': 'O microfone está bloqueado. Toque no cadeado ao lado do endereço do site, permita o microfone e tente de novo.',
  NotAllowedError: 'O microfone está bloqueado. Toque no cadeado ao lado do endereço do site, permita o microfone e tente de novo.',
  'audio-capture': 'Nenhum microfone encontrado.',
  NotFoundError: 'Nenhum microfone encontrado.',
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
  const parar = useRef<(enviar: boolean) => void>(() => {})
  const entregar = useRef(aoTexto)
  entregar.current = aoTexto
  useEffect(() => () => parar.current(false), [])

  const w = typeof window !== 'undefined' ? (window as unknown as { SpeechRecognition?: new () => Reconhecimento; webkitSpeechRecognition?: new () => Reconhecimento; MediaRecorder?: typeof MediaRecorder }) : {}
  const Reconhecedor = w.SpeechRecognition ?? w.webkitSpeechRecognition
  const podeGravar = !somenteNavegador && provedor !== 'anthropic' && !!w.MediaRecorder && !!navigator.mediaDevices?.getUserMedia

  async function gravar() {
    let fluxo: MediaStream
    try { fluxo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }) } catch (e) {
      setErro(ERROS_VOZ[(e as DOMException)?.name] ?? 'Não foi possível ligar o microfone.'); return
    }
    const tipo = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported?.(t)) ?? ''
    const gravador = new MediaRecorder(fluxo, tipo ? { mimeType: tipo } : undefined)
    const pedacos: Blob[] = []
    gravador.ondataavailable = (e) => { if (e.data.size) pedacos.push(e.data) }
    // Volume do microfone para saber quando a pessoa parou de falar.
    const ctx = new AudioContext()
    const analisador = ctx.createAnalyser()
    analisador.fftSize = 1024
    ctx.createMediaStreamSource(fluxo).connect(analisador)
    const amostras = new Float32Array(analisador.fftSize)
    const inicio = Date.now()
    let ultimaFala: number | null = null
    let enviar = true
    const relogio = window.setInterval(() => {
      analisador.getFloatTimeDomainData(amostras)
      const rms = Math.sqrt(amostras.reduce((t, v) => t + v * v, 0) / amostras.length)
      if (rms > LIMIAR_FALA) ultimaFala = Date.now()
      setNivel(Math.min(1, rms * 12))
      setSegundos(Math.floor((Date.now() - inicio) / 1000))
      const fim = falaTerminou({ agora: Date.now(), inicio, ultimaFala })
      if (fim === 'sem-fala') { enviar = false; setErro('Não ouvi nada. Fale perto do microfone e tente de novo.'); gravador.stop() }
      else if (fim) gravador.stop()
    }, 100)
    parar.current = (e) => { enviar = e; if (gravador.state !== 'inactive') gravador.stop() }
    gravador.onstop = async () => {
      window.clearInterval(relogio)
      setNivel(0); setSegundos(0)
      fluxo.getTracks().forEach((t) => t.stop())
      void ctx.close()
      parar.current = () => {}
      if (!enviar || !pedacos.length) { setEstado('parado'); return }
      setEstado('transcrevendo')
      try {
        const blob = new Blob(pedacos, { type: gravador.mimeType || tipo || 'audio/webm' })
        const { data } = await supabase.auth.getSession()
        if (!data.session) throw new Error('Entre na sua conta.')
        // Transcrição não pode prender a tela: desiste em 50 s.
        const corte = new AbortController()
        const limite = window.setTimeout(() => corte.abort(), 50_000)
        const r = await fetch(`/api/agentes?agente=chat&org=${org}`, {
          signal: corte.signal,
          method: 'POST',
          headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ acao: 'transcrever', audio: await paraBase64(blob), tipo: blob.type }),
        })
        window.clearTimeout(limite)
        const corpo = await r.json().catch(() => null)
        if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível transcrever o áudio.')
        const texto = String(corpo?.texto ?? '').trim()
        if (texto) entregar.current(texto)
        else setErro('Não entendi o que foi falado. Tente de novo, mais perto do microfone.')
      } catch (e) {
        setErro((e as Error)?.name === 'AbortError' ? 'A transcrição demorou demais. Tente de novo ou digite a pergunta.' : e instanceof Error ? e.message : 'Não foi possível transcrever o áudio.')
      } finally { setEstado('parado') }
    }
    gravador.start(250)
    setEstado('ouvindo')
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
    gravandoAudio: podeGravar,
    /** Liga o microfone; tocar de novo enquanto ouve termina na hora e envia. */
    alternar: () => {
      setErro('')
      if (estado === 'ouvindo') { parar.current(true); return }
      if (estado === 'transcrevendo') return
      if (podeGravar) void gravar(); else reconhecer()
    },
    cancelar: () => parar.current(false),
  }
}
