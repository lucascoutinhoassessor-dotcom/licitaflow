// node:fs no app do celular: o vigia do celular guarda o estado no próprio WebView (localStorage), não em arquivo.
module.exports = { readFileSync() { throw new Error('sem arquivo') }, writeFileSync() {}, existsSync: () => false }
