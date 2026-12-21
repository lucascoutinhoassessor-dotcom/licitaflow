import zlib from 'node:zlib'
import fs from 'node:fs'
import path from 'path'
import react from '@vitejs/plugin-react'
import { metadadosPainel } from './scripts/versoes-android.mjs'
import { defineConfig, loadEnv, type Plugin } from 'vite'

/** Marca secreta no HTML publicado (src/lib/marcaDagua.ts): prova de que um clone veio daqui. */
function marcaDagua(): Plugin {
  const id = fs.readFileSync(path.resolve('src/lib/marcaDagua.ts'), 'utf8').match(/MARCA_ID = '([^']+)'/)![1]
  return { name: 'licitaflow-marca', apply: 'build', transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <!-- LicitaForce ${id} -->`) }
}

/** Recursos PDF.js servidos pelo próprio site, sem CDN nem envio do documento a terceiros. */
function recursosPdf(): Plugin {
 const arquivos=new Map<string,Buffer>()
 for(const dir of ['cmaps','standard_fonts','wasm'])for(const nome of fs.readdirSync(path.resolve('node_modules/pdfjs-dist',dir))){
  const p=path.resolve('node_modules/pdfjs-dist',dir,nome)
  if(fs.statSync(p).isFile())arquivos.set(`${dir}/${nome}`,fs.readFileSync(p))
 }
 return {name:'pdf-recursos',generateBundle(){for(const[nome,source]of arquivos)this.emitFile({type:'asset',fileName:`pdfjs/${nome}`,source})},configureServer(s){s.middlewares.use('/pdfjs/',(req,res,next)=>{const nome=(req.url??'').split('?')[0].replace(/^\//,''),dados=arquivos.get(nome);if(!dados)return next();res.setHeader('Content-Type',nome.endsWith('.wasm')?'application/wasm':nome.endsWith('.js')?'application/javascript':'application/octet-stream');res.end(dados)})}}
}

/** A variante LSTM é escolhida pelo próprio Tesseract de acordo com o aparelho. Sem CDN. */
function recursosOcr(): Plugin {
 const pasta='assets/ocr-por-7.0.0-1'
 const arquivos=new Map<string,Buffer>()
 const pares=[
  ['worker.min.js','tesseract.js/dist/worker.min.js'],
  ['worker.min.js.LICENSE.txt','tesseract.js/dist/worker.min.js.LICENSE.txt'],
  ['LICENSE-tesseract-js','tesseract.js/LICENSE.md'],
  ['LICENSE-tesseract-core','tesseract.js-core/LICENSE'],
  ['por.traineddata.gz','@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz'],
  ...['','-simd','-relaxedsimd'].map(s=>[`tesseract-core${s}-lstm.wasm.js`,`tesseract.js-core/tesseract-core${s}-lstm.wasm.js`]),
 ]
 for(const[nome,origem]of pares)arquivos.set(nome,fs.readFileSync(path.resolve('node_modules',origem)))
 arquivos.set('NOTICE-OCR.txt',Buffer.from(
  'Tesseract.js 7.0.0: https://github.com/naptha/tesseract.js (Apache-2.0).\n'+
  'Tesseract.js-core 7.0.0: https://github.com/naptha/tesseract.js-core (Apache-2.0).\n'+
  'Modelo por LSTM 4.0.0_best_int, Tessdata Best integerizado: https://github.com/naptha/tessdata (Apache-2.0).\n'+
  'Pacote npm @tesseract.js-data/por 1.0.0 (metadados do pacote: MIT).\n'+
  'Licenças Apache-2.0 fornecidas em LICENSE-tesseract-js e LICENSE-tesseract-core.\n'
 ))
 return {name:'pdf-ocr-recursos',generateBundle(){for(const[nome,source]of arquivos)this.emitFile({type:'asset',fileName:`${pasta}/${nome}`,source})},configureServer(s){
  s.middlewares.use(`/${pasta}/`,(req,res,next)=>{
   const nome=(req.url??'').split('?')[0].replace(/^\//,''),dados=arquivos.get(nome);if(!dados)return next()
   res.setHeader('Content-Type',nome.endsWith('.js')?'application/javascript':'application/octet-stream');res.end(dados)
  })
 }}
}

/** Em desenvolvimento, atende /api/resultados, /api/precos, /api/compra, /api/atas, /api/mercado e /api/juridico com as mesmas funções usadas na Vercel. */
function apiLocal(): Plugin {
  return {
    name: 'licitaflow-api-local',
    configureServer(server) {
      Object.assign(process.env, loadEnv('development', process.cwd(), ''))
      server.middlewares.use('/api/pagamentos', async (req, res) => {
        const resposta = {
          setHeader: (k: string, v: string) => res.setHeader(k, v),
          status(c: number) { res.statusCode = c; return resposta },
          json(o: unknown) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)) },
        }
        try {
          let texto = ''
          for await (const parte of req) {
            texto += parte.toString()
            if (Buffer.byteLength(texto) > 32_768) return resposta.status(413).json({ error: 'Requisição grande demais' })
          }
          let body: unknown = {}
          try { body = texto ? JSON.parse(texto) : {} } catch { return resposta.status(400).json({ error: 'JSON inválido' }) }
          const mod = await server.ssrLoadModule('/api/pagamentos.js')
          await mod.default({ method: req.method, headers: req.headers, socket: req.socket, body }, resposta)
        } catch { resposta.status(500).json({ error: 'Falha na API local de pagamentos' }) }
      })
      for (const nome of ['resultados', 'precos', 'compra', 'atas', 'mercado', 'juridico']) server.middlewares.use(`/api/${nome}`, async (req, res) => {
        const mod = await server.ssrLoadModule(`/server/${nome}.js`)
        const url = new URL(req.url ?? '', 'http://localhost')
        const resposta = {
          setHeader: (k: string, v: string) => res.setHeader(k, v),
          status(c: number) { res.statusCode = c; return resposta },
          json(o: unknown) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)) },
        }
        let body: string | undefined
        if (nome === 'atas' && req.method === 'POST') {
          body = ''
          for await (const parte of req) {
            body += parte.toString()
            if (Buffer.byteLength(body) > 4_500_000) return resposta.status(413).json({ error: 'Requisição grande demais' })
          }
        }
        await mod.default({ method: req.method, headers: req.headers, query: Object.fromEntries(url.searchParams), body }, resposta)
      })
    },
  }
}

/**
 * Datas das bases que vão junto com o site (Análise de mercado, Contratações futuras e histórico de empresas), lidas
 * dos próprios arquivos no build: o painel do master mostra a idade de cada uma sem baixar os arquivos.
 */
function basesEstaticas() {
  const ler = (arq: string) => { try { return JSON.parse(fs.readFileSync(path.resolve(arq), 'utf8')) } catch { return null } }
  // Histórico da Análise de mercado: um arquivo por mês no servidor (server/dados-mercado-historico/AAAA-MM.json.gz).
  const pastaMercado = path.resolve('server/dados-mercado-historico')
  const mesesMercado = (() => { try { return fs.readdirSync(pastaMercado).filter((n) => /^\d{4}-\d{2}\.json\.gz$/.test(n)).sort() } catch { return [] } })()
  const totais = mesesMercado.map(arq => {
    const dias = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(pastaMercado, arq))).toString('utf8')).dias as {day:string;outcomes:number}[]
    return {mes:arq.slice(0,7), resultados:dias.reduce((s,d)=>s+d.outcomes,0), dias:new Set(dias.map(d=>d.day)).size, ate:dias.reduce((m,d)=>d.day>m?d.day:m,'')}
  })
  const ultimo = totais.at(-1)
  const anuais = fs.readdirSync(path.resolve('server/dados-pca/anos')).filter(n=>/^ano-20\d{2}\.json$/.test(n)).sort().map(n=>{
    const dados = ler('server/dados-pca/anos/'+n)
    return {ano:n.slice(4,8), itens:dados?.itens?.length ?? null, planos:dados?.planos?.length ?? null}
  })
  const mesesPublicados = mesesMercado.map((n) => n.slice(0, 7))
  const pca = ler('server/dados-pca/indice.json')
  const empresas = ler('server/dados-empresas-historico/cobertura.json')
  return {
    mercado: ultimo?.ate ? { ate: ultimo.ate, meses: mesesPublicados, totais } : null,
    pca: pca ? { anuais, coletado_em: pca.dataColeta ?? null, planos: Array.isArray(pca.planos) ? pca.planos.length : 0, itens: Array.isArray(pca.itens) ? pca.itens.length : 0 } : null,
    empresas: empresas?.cobertura?.length ? { de: empresas.cobertura[0].de, ate: empresas.cobertura.at(-1).ate, meses: empresas.cobertura.length } : null,
  }
}

/** Publica as datas das bases como arquivo: o Master relê sem depender do build da aba aberta. */
function basesEstaticasArquivo(): Plugin {
  return {
    name: 'licitaflow-bases-estaticas',
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'bases-estaticas.json', source: JSON.stringify(basesEstaticas()) }) },
    configureServer(s) { s.middlewares.use('/bases-estaticas.json', (_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(basesEstaticas())) }) },
  }
}

export default defineConfig({
  plugins: [react(), recursosPdf(), recursosOcr(), apiLocal(), basesEstaticasArquivo(), marcaDagua()],
  define: { __BASES_ESTATICAS__: JSON.stringify(basesEstaticas()), __REVISAO_PAINEL__: JSON.stringify(metadadosPainel('').revisao) },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  // Porta 3100 (a 3000 costuma estar ocupada por outros projetos). Precisa estar nas Redirect URLs do Supabase Auth.
  // /pncp-arquivos repete o rewrite da Vercel (arquivos do edital pelo próprio domínio; o PNCP duplica o cabeçalho de CORS).
  // /sb repete o repasse do Supabase da Vercel: o navegador só vê o próprio domínio (src/lib/supabase.ts).
  server: { port: 3100, strictPort: true, proxy: { '/sb': { target: 'https://tbsjasyvnuylnjrqrtba.supabase.co', changeOrigin: true, rewrite: (p) => p.replace(/^\/sb/, '') }, '/pncp-arquivos': { target: 'https://www.pncp.gov.br', changeOrigin: true, rewrite: (p) => p.replace(/^\/pncp-arquivos/, '/pncp-api/v1') } } },
  preview: { port: 3100 },
  // Produção sem source map (o código original não fica legível no navegador), minificada,
  // sem comentários de licença no meio do código e sem `debugger` (as licenças de terceiros seguem nos arquivos próprios).
  esbuild: { legalComments: 'none', drop: process.env.NODE_ENV === 'production' ? ['debugger'] : [] },
  build: {
    sourcemap: false,
    minify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          supabase: ['@supabase/supabase-js'],
          query: ['@tanstack/react-query'],
        },
      },
    },
  },
})
