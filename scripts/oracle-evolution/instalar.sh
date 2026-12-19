#!/usr/bin/env bash
# Instala a Evolution API (WhatsApp por QR Code) numa VM grátis da Oracle Cloud (Ubuntu 22.04/24.04, Ampere A1 ou AMD).
# Uso: copie para a VM (scp, ver docs/whatsapp-grupos.md) e rode lá:  sudo bash instalar.sh
# No fim mostra o ENDEREÇO e a CHAVE para colar em LicitaForce → Master → WhatsApp e grupos.
# HTTPS grátis e automático: Caddy + Let's Encrypt no nome <ip-com-traços>.sslip.io (não precisa de domínio).
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then echo "Rode com sudo: sudo bash instalar.sh"; exit 1; fi
PASTA=/opt/evolution
mkdir -p "$PASTA"
cd "$PASTA"

echo "==> Atualizando o sistema e instalando o Docker"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl openssl iptables-persistent
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

echo "==> Liberando as portas 80 e 443 no firewall da VM"
# As imagens Ubuntu da Oracle trazem regras de iptables que recusam tudo além do SSH.
for p in 80 443; do
  iptables -C INPUT -p tcp -m state --state NEW --dport "$p" -j ACCEPT 2>/dev/null || iptables -I INPUT 6 -p tcp -m state --state NEW --dport "$p" -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp -m state --state NEW --dport "$p" -j ACCEPT
done
netfilter-persistent save || true

IP=$(curl -fsS https://api.ipify.org || curl -fsS https://ifconfig.me)
DOMINIO="${DOMINIO:-$(echo "$IP" | tr '.' '-').sslip.io}"

if [ ! -f .env ]; then
  echo "==> Gerando chave e senha"
  cat > .env <<EOF
DOMINIO=$DOMINIO
CHAVE=$(openssl rand -hex 24)
SENHA_BANCO=$(openssl rand -hex 16)
EOF
  chmod 600 .env
fi
# shellcheck disable=SC1091
. ./.env

cat > docker-compose.yml <<'EOF'
services:
  evolution:
    image: evoapicloud/evolution-api:latest
    restart: always
    environment:
      SERVER_URL: https://${DOMINIO}
      AUTHENTICATION_API_KEY: ${CHAVE}
      AUTHENTICATION_EXPOSE_IN_FETCH_INSTANCES: "false"
      DEL_INSTANCE: "false"
      DATABASE_ENABLED: "true"
      DATABASE_PROVIDER: postgresql
      DATABASE_CONNECTION_URI: postgresql://evolution:${SENHA_BANCO}@postgres:5432/evolution?schema=public
      DATABASE_CONNECTION_CLIENT_NAME: licitaforce
      DATABASE_SAVE_DATA_INSTANCE: "true"
      DATABASE_SAVE_DATA_NEW_MESSAGE: "false"
      DATABASE_SAVE_MESSAGE_UPDATE: "false"
      DATABASE_SAVE_DATA_CONTACTS: "false"
      DATABASE_SAVE_DATA_CHATS: "false"
      DATABASE_SAVE_DATA_LABELS: "false"
      DATABASE_SAVE_DATA_HISTORIC: "false"
      CACHE_REDIS_ENABLED: "false"
      CACHE_LOCAL_ENABLED: "true"
      CONFIG_SESSION_PHONE_CLIENT: LicitaForce
      CONFIG_SESSION_PHONE_NAME: Chrome
      QRCODE_LIMIT: "30"
      LOG_LEVEL: ERROR,WARN
    volumes:
      - instancias:/evolution/instances
    depends_on:
      - postgres
  postgres:
    image: postgres:16-alpine
    restart: always
    environment:
      POSTGRES_USER: evolution
      POSTGRES_PASSWORD: ${SENHA_BANCO}
      POSTGRES_DB: evolution
    volumes:
      - banco:/var/lib/postgresql/data
  caddy:
    image: caddy:2-alpine
    restart: always
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_dados:/data
    depends_on:
      - evolution
volumes:
  instancias:
  banco:
  caddy_dados:
EOF

cat > Caddyfile <<EOF
$DOMINIO {
  reverse_proxy evolution:8080
}
EOF

echo "==> Subindo Evolution, banco e HTTPS"
docker compose pull
docker compose up -d

echo "==> Esperando o HTTPS ficar pronto (até 3 minutos)"
for _ in $(seq 1 36); do
  if curl -fsS -o /dev/null "https://$DOMINIO/"; then OK=1; break; fi
  sleep 5
done

echo
if [ "${OK:-0}" = 1 ]; then echo "Pronto! A Evolution responde em https://$DOMINIO"; else
  echo "A Evolution subiu, mas o HTTPS ainda não respondeu."
  echo "Confira na Oracle: Rede virtual → Sub-rede → Lista de segurança → regras de entrada TCP 80 e 443 de 0.0.0.0/0."
  echo "Depois rode: cd $PASTA && docker compose restart caddy"
fi
echo
echo "Cole no LicitaForce → Master → WhatsApp e grupos:"
echo "  Endereço da Evolution: https://$DOMINIO"
echo "  Chave:                 $CHAVE"
echo
echo "Guarde a chave. Para ver de novo: sudo cat $PASTA/.env"
echo "Atualizar a Evolution depois: cd $PASTA && sudo docker compose pull && sudo docker compose up -d"
