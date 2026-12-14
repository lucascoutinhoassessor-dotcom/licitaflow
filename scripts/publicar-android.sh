#!/usr/bin/env bash
# Publicação da release Android existente: novos APKs primeiro, manifesto por último.
set -euo pipefail
dir=${1:?Pasta dos APKs}; repo=${2:?Repositório}; versao=${3:?Versão}
antigo=$(mktemp -d)
trap 'rm -rf -- "$antigo"' EXIT

gh release download celular --repo "$repo" --pattern versoes.json --dir "$antigo"
codigo() { jq -er --arg app "$2" '.[$app] | select(type == "number" and . > 0 and . == floor)' "$1"; }
apps=(sentinela licitaforce)
arquivos=(LicitaForce-Celular.apk LicitaForce-App.apk)
pacotes=(br.com.licitaforce.celular br.com.licitaforce.app)
mudancas=()

# Valide todo o lote antes de tocar nos arquivos publicados.
for i in "${!apps[@]}"; do
  antes=$(codigo "$antigo/versoes.json" "${apps[i]}")
  novo=$(codigo "$dir/versoes.json" "${apps[i]}")
  if (( novo < antes )); then
    echo "::error::${apps[i]}: versão inferior à publicada ($novo < $antes)."
    exit 1
  fi
  if (( novo > antes )); then mudancas+=("$i"); fi
done
if (( ${#mudancas[@]} == 0 )); then echo 'Nenhuma versão aumentou. APKs publicados preservados.'; exit 0; fi

# Use a versão conhecida: o SDK 37 mudou o formato de saída de --print-certs.
buildtools="${ANDROID_HOME:?}/build-tools/35.0.0"
if [[ ! -x "$buildtools/apksigner" || ! -x "$buildtools/aapt" ]]; then
  echo '::error::Instale as ferramentas Android SDK build-tools;35.0.0 para verificar a publicação.'
  exit 1
fi
assinatura() {
  local saida digests
  saida=$("$buildtools/apksigner" verify --print-certs "$1") || return 1
  # Ferramentas recentes podem identificar o signer por faixa de SDK, não apenas por “#1”.
  digests=$(printf '%s\n' "$saida" | sed -nE 's/^[[:space:]]*Signer .+ certificate SHA-256 digest:[[:space:]]*([0-9A-Fa-f]{64})[[:space:]]*$/\1/p' | tr 'A-F' 'a-f' | sort -u)
  [[ "$digests" =~ ^[0-9a-f]{64}$ ]] || return 1
  printf '%s\n' "$digests"
}
for i in "${mudancas[@]}"; do
  nome=${arquivos[i]}
  novo=$(codigo "$dir/versoes.json" "${apps[i]}")
  metadados=$("$buildtools/aapt" dump badging "$dir/$nome" | sed -n '1p')
  [[ "$metadados" == "package: name='${pacotes[i]}' versionCode='$novo' "* ]]
  gh release download celular --repo "$repo" --pattern "$nome" --dir "$antigo"
  publicado=$(assinatura "$antigo/$nome") || { echo "::error::$nome: não foi possível verificar um único certificado no APK publicado."; exit 1; }
  compilado=$(assinatura "$dir/$nome") || { echo "::error::$nome: não foi possível verificar um único certificado no APK compilado."; exit 1; }
  [[ -n "$publicado" && "$publicado" == "$compilado" ]] || { echo "::error::$nome: assinatura diferente do APK publicado."; exit 1; }
done

mkdir "$antigo/conferencia"
for i in "${mudancas[@]}"; do
  nome=${arquivos[i]}
  gh release upload celular "$dir/$nome" --repo "$repo" --clobber
  gh release download celular --repo "$repo" --pattern "$nome" --dir "$antigo/conferencia"
  cmp "$dir/$nome" "$antigo/conferencia/$nome"
done
gh release upload celular "$dir/versoes.json" --repo "$repo" --clobber
gh release download celular --repo "$repo" --pattern versoes.json --dir "$antigo/conferencia"
cmp "$dir/versoes.json" "$antigo/conferencia/versoes.json"
gh release edit celular --repo "$repo" --prerelease --latest=false --title "LicitaForce no celular (Android) $versao"
