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

buildtools=$(find "${ANDROID_HOME:?}/build-tools" -mindepth 2 -maxdepth 2 -type f -name apksigner | sort -V | tail -1)
test -x "$buildtools"
aapt="$(dirname "$buildtools")/aapt"
assinatura() { "$buildtools" verify --print-certs "$1" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p'; }
for i in "${mudancas[@]}"; do
  nome=${arquivos[i]}
  novo=$(codigo "$dir/versoes.json" "${apps[i]}")
  metadados=$("$aapt" dump badging "$dir/$nome" | sed -n '1p')
  [[ "$metadados" == "package: name='${pacotes[i]}' versionCode='$novo' "* ]]
  gh release download celular --repo "$repo" --pattern "$nome" --dir "$antigo"
  publicado=$(assinatura "$antigo/$nome")
  compilado=$(assinatura "$dir/$nome")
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
