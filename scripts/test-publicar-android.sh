#!/usr/bin/env bash
set -euo pipefail
script=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/publicar-android.sh
base=$(mktemp -d)
trap 'rm -rf -- "$base"' EXIT
mkdir -p "$base/bin" "$base/sdk/build-tools/35.0.0" "$base/sdk/build-tools/37.0.0" "$base/lote" "$base/release"
export ANDROID_HOME="$base/sdk" RELEASE_TESTE="$base/release" REGISTRO_TESTE="$base/eventos"
export PATH="$base/bin:$PATH"
cat > "$base/bin/gh" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ "$1" == release && "$3" == celular ]]
case "$2" in
  download) cp "$RELEASE_TESTE/$7" "$9/" ;;
  upload) echo "upload:$(basename "$4")" >> "$REGISTRO_TESTE"; cp "$4" "$RELEASE_TESTE/" ;;
  edit) echo edit >> "$REGISTRO_TESTE" ;;
  *) exit 3 ;;
esac
MOCK
cat > "$ANDROID_HOME/build-tools/35.0.0/aapt" <<'MOCK'
#!/usr/bin/env bash
head -1 "$3"
MOCK
cat > "$ANDROID_HOME/build-tools/35.0.0/apksigner" <<'MOCK'
#!/usr/bin/env bash
cert=$(tail -1 "$3")
if [[ "$cert" == sem-certificado ]]; then echo 'Verifies, certificado não listado'; exit 0; fi
if [[ "$3" == */lote/* ]]; then
  printf 'Signer (minSdkVersion=28, maxSdkVersion=35) certificate SHA-256 digest: %s\n' "$cert"
else
  printf 'Signer #1 certificate SHA-256 digest: %s\n' "$cert"
fi
MOCK
cat > "$ANDROID_HOME/build-tools/37.0.0/apksigner" <<'MOCK'
#!/usr/bin/env bash
printf 'V2 Signer: certificate SHA-256 digest: %s\n' "$(tail -1 "$3")"
MOCK
cp "$ANDROID_HOME/build-tools/35.0.0/aapt" "$ANDROID_HOME/build-tools/37.0.0/aapt"
chmod +x "$base/bin/gh" "$ANDROID_HOME/build-tools/"{35.0.0,37.0.0}/{aapt,apksigner}
chave=$(printf 'a%.0s' {1..64})
outra=$(printf 'b%.0s' {1..64})
voltar() {
  printf '%s\n' '{"sentinela":10,"licitaforce":8}' > "$RELEASE_TESTE/versoes.json"
  printf '%s\n' 'sentinela antigo' "$chave" > "$RELEASE_TESTE/LicitaForce-Celular.apk"
  printf '%s\n' 'licitaforce antigo' "$chave" > "$RELEASE_TESTE/LicitaForce-App.apk"
  : > "$REGISTRO_TESTE"
}
lote() {
  printf '{"sentinela":%s,"licitaforce":%s}\n' "$1" "$2" > "$base/lote/versoes.json"
  printf "package: name='br.com.licitaforce.celular' versionCode='%s' versionName='1.2.9'\n%s\n" "$1" "${3:-$chave}" > "$base/lote/LicitaForce-Celular.apk"
  printf "package: name='br.com.licitaforce.app' versionCode='%s' versionName='1.0.7'\n%s\n" "$2" "$chave" > "$base/lote/LicitaForce-App.apk"
}
rodar() { bash "$script" "$base/lote" dono/repositorio 1.2.9; }

voltar; lote 12 8; rodar
diff -u <(printf 'upload:LicitaForce-Celular.apk\nupload:versoes.json\nedit\n') "$REGISTRO_TESTE"
grep -q 'licitaforce antigo' "$RELEASE_TESTE/LicitaForce-App.apk"
cmp "$base/lote/versoes.json" "$RELEASE_TESTE/versoes.json"
voltar; lote 10 8; rodar; test ! -s "$REGISTRO_TESTE"
voltar; lote 9 9; if rodar; then exit 1; fi; test ! -s "$REGISTRO_TESTE"
voltar; lote 12 8 "$outra"; if rodar; then exit 1; fi; test ! -s "$REGISTRO_TESTE"
voltar; lote 12 8; sed -i "s/versionCode='12'/versionCode='11'/" "$base/lote/LicitaForce-Celular.apk"
if rodar; then exit 1; fi; test ! -s "$REGISTRO_TESTE"
voltar; lote 12 8 sem-certificado; if rodar; then exit 1; fi; test ! -s "$REGISTRO_TESTE"
echo '6 casos do pacote Android passaram.'
