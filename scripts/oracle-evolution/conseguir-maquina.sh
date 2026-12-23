#!/usr/bin/env bash
# Tenta criar a VM grátis da Oracle até haver vaga. Rode no Cloud Shell da Oracle (já vem autenticado):
#   bash conseguir-maquina.sh
# Pede só 1 OCPU e 6 GB, dentro do plano Always Free. Nunca cria uma segunda máquina.
set -uo pipefail
NOME=licitaforce-whatsapp
ESPERA="${ESPERA:-120}"
CONTA="${OCI_TENANCY:-}"
parar() { echo; echo "PAROU: $1"; exit 1; }
[ -n "$CONTA" ] || parar "abra pelo Cloud Shell da Oracle (ícone >_ no topo do site)."

existente() {
  oci compute instance list --compartment-id "$CONTA" --display-name "$NOME" --all \
    --query "data[?\"lifecycle-state\"!='TERMINATED' && \"lifecycle-state\"!='TERMINATING'] | [0].id" --raw-output
}
ID=$(existente) || parar "não consegui consultar suas máquinas."
if [ -z "$ID" ] || [ "$ID" = null ]; then
  SUBREDE=$(oci network subnet list --compartment-id "$CONTA" --all --query 'data[?"prohibit-public-ip-on-vnic"==`false`] | [0].id' --raw-output) || parar "não consegui consultar a rede."
  [ -n "$SUBREDE" ] && [ "$SUBREDE" != null ] || parar "falta a rede. No site: Rede → Redes virtuais na nuvem → Iniciar assistente de VCN → Criar VCN com conectividade com a internet. Depois rode de novo."
  IMAGEM=$(oci compute image list --compartment-id "$CONTA" --operating-system "Canonical Ubuntu" --operating-system-version 24.04 --shape VM.Standard.A1.Flex \
    --sort-by TIMECREATED --sort-order DESC --query 'data[0].id' --raw-output) || parar "não encontrei a imagem do Ubuntu 24.04."
  [ -n "$IMAGEM" ] && [ "$IMAGEM" != null ] || parar "não encontrei a imagem do Ubuntu 24.04."
  mapfile -t ZONAS < <(oci iam availability-domain list --compartment-id "$CONTA" --query 'join(`\n`, data[].name)' --raw-output)
  [ -n "${ZONAS[0]:-}" ] || parar "não consegui listar as zonas da região."
  CHAVE="$HOME/.ssh/licitaforce"
  mkdir -p "$HOME/.ssh"
  [ -f "$CHAVE" ] || ssh-keygen -q -t ed25519 -N '' -f "$CHAVE" || parar "não consegui gerar a chave de acesso."
  n=0
  while :; do
    n=$((n + 1)); pausa=$ESPERA
    for zona in "${ZONAS[@]}"; do
      if saida=$(oci --no-retry compute instance launch --compartment-id "$CONTA" --availability-domain "$zona" --display-name "$NOME" \
        --shape VM.Standard.A1.Flex --shape-config '{"ocpus":1,"memoryInGBs":6}' --image-id "$IMAGEM" --subnet-id "$SUBREDE" \
        --assign-public-ip true --ssh-authorized-keys-file "$CHAVE.pub" 2>&1); then break 2; fi
      case "$saida" in
        *"Out of host capacity"*|*"Out of capacity"*) echo "$(date '+%H:%M') tentativa $n: ainda sem vaga." ;;
        *TooManyRequests*) echo "$(date '+%H:%M') a Oracle pediu para ir mais devagar."; pausa=$((ESPERA * 5)); break ;;
        *LimitExceeded*|*QuotaExceeded*) parar "sua conta já usou a cota grátis ou não tem direito a esta máquina. Veja Computação → Instâncias." ;;
        *)
          # Resposta incerta (ex.: tempo esgotado): confira se a máquina nasceu antes de insistir.
          ID=$(existente) && [ -n "$ID" ] && [ "$ID" != null ] && break 2
          echo "$saida"; parar "a Oracle recusou por outro motivo. Copie a mensagem acima." ;;
      esac
    done
    sleep "$pausa"
  done
fi

echo "Máquina criada! Esperando o endereço..."
for _ in $(seq 1 30); do
  ID=$(existente)
  IP=$(oci compute instance list-vnics --instance-id "$ID" --query 'data[0]."public-ip"' --raw-output 2>/dev/null)
  [ -n "$IP" ] && [ "$IP" != null ] && break
  sleep "${ESPERA_IP:-10}"
done
[ -n "${IP:-}" ] && [ "$IP" != null ] || parar "a máquina existe, mas ainda sem endereço. Rode de novo em alguns minutos."
echo "PRONTO. Endereço: $IP"
echo "Para entrar: ssh -i ~/.ssh/licitaforce ubuntu@$IP"
