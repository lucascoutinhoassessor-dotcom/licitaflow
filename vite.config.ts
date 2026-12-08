import fs from 'node:fs'
import path from 'path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

/** Recursos PDF.js servidos pelo próprio site, sem CDN nem envio do documento a terceiros. */
function recursosPdf(): Plugin {
 const arquivos=new Map<string,Buffer>()
 for(const dir of ['cmaps','standard_fonts','wasm'])for(const nome of fs.readdirSync(path.resolve('node_modules/pdfjs-dist',dir))){
  const p=path.resolve('node_modules/pdfjs-dist',dir,nome)
  if(fs.statSync(p).isFile())arquivos.set(`${dir}/${nome}`,fs.readFileSync(p))
 }
 return {name:'pdf-recursos',generateBundle(){for(const[nome,source]of arquivos)this.emitFile({type:'asset',fileName:`pdfjs/${nome}`,source})},configureServer(s){s.middlewares.use('/pdfjs/',(req,res,next)=>{const nome=(req.url??'').split('?')[0].replace(/^\//,''),dados=arquivos.get(nome);if(!dados)return next();res.setHeader('Content-Type',nome.endsWith('.wasm')?'application/wasm':nome.endsWith('.js')?'application/javascript':'application/octet-stream');res.end(dados)})}}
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

export default defineConfig({
  plugins: [react(), recursosPdf(), apiLocal()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  // Porta 3100 (a 3000 costuma estar ocupada por outros projetos). Precisa estar nas Redirect URLs do Supabase Auth.
  // /pncp-arquivos repete o rewrite da Vercel (arquivos do edital pelo próprio domínio; o PNCP duplica o cabeçalho de CORS).
  server: { port: 3100, strictPort: true, proxy: { '/pncp-arquivos': { target: 'https://pncp.gov.br', changeOrigin: true, rewrite: (p) => p.replace(/^\/pncp-arquivos/, '/pncp-api/v1') } } },
  preview: { port: 3100 },
  build: {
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
