import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { extrairDecisoesOficiais } from '../server/decisoes-oficiais.js'

const [arquivo, idCompra, fonte, titulo, cnpj] = process.argv.slice(2)
try {
  if (!arquivo || !idCompra || !fonte || !titulo || (cnpj != null && !/^\d{14}$/.test(cnpj))) {
    throw new Error('Uso: node scripts/gerar-indice-decisoes-oficiais.mjs ARQUIVO.pdf ID_COMPRA URL_OFICIAL TITULO [CNPJ]')
  }
  const estado = statSync(arquivo)
  if (!estado.isFile() || estado.size < 5 || estado.size > 12 * 1024 * 1024) throw new Error('Informe um PDF local de até 12 MB.')
  const bytes = readFileSync(arquivo)
  if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('O arquivo não é um PDF.')
  const leitura = spawnSync('pdftotext', ['-layout', '-f', '1', '-l', '100', '-', '-'], {
    input: bytes, maxBuffer: 2 * 1024 * 1024, timeout: 25_000, encoding: 'utf8',
  })
  if (leitura.error || leitura.status !== 0) throw new Error('Não foi possível ler o PDF com pdftotext. Verifique Poppler e a camada de texto.')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const registros = extrairDecisoesOficiais(leitura.stdout, { idCompra, fonte, titulo, sha256 })
  process.stdout.write(JSON.stringify(cnpj ? registros.filter(r => r.cnpj === cnpj) : registros) + '\n')
} catch (e) {
  process.stderr.write(e.message + '\n')
  process.exitCode = 1
}
