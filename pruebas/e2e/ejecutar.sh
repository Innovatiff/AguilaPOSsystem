#!/usr/bin/env bash
# Pruebas de extremo a extremo (Playwright + emuladores de Firebase).
#   npm run test:e2e                # todos los escenarios
#   npm run test:e2e -- movil       # solo uno (nombre del archivo sin .cjs)
# Requisitos: npm install (trae playwright) y `npx playwright install chromium`.
# El sitio se sirve desde una copia temporal con js/config.js apuntando a los
# emuladores: el config.js real del equipo no se toca.
set -euo pipefail
cd "$(dirname "$0")/../.."
SITIO="$(mktemp -d)"
trap 'rm -rf "$SITIO"' EXIT
tar --exclude=./node_modules --exclude=./.git --exclude=./pruebas --exclude='*.log' -cf - . | tar -xf - -C "$SITIO"
cp pruebas/e2e/config.emulador.js "$SITIO/js/config.js"
export SITIO_E2E="$SITIO"
# Zona horaria de Node y de Chromium (ver zona-pruebas.cjs): la de Toronto si allá ya es tarde;
# si no, una fija donde sean las 20:00, que la copia del sitio toma como zona de la tienda.
ZONA_TIENDA_E2E="${ZONA_TIENDA_E2E:-$(node pruebas/e2e/zona-pruebas.cjs)}"
export ZONA_TIENDA_E2E TZ="$ZONA_TIENDA_E2E"
sed -i "s|^export const ZONA_TIENDA = 'America/Toronto';$|export const ZONA_TIENDA = '${ZONA_TIENDA_E2E}';|" "$SITIO/js/zona-horaria.js"
grep -q "^export const ZONA_TIENDA = '${ZONA_TIENDA_E2E}';$" "$SITIO/js/zona-horaria.js" || { echo "No se pudo fijar la zona de la tienda en la copia del sitio." >&2; exit 1; }
echo "Zona horaria de las pruebas: ${ZONA_TIENDA_E2E} ($(date '+%Y-%m-%d %H:%M'))"
npx firebase emulators:exec --only auth,firestore --project demo-aguilapos "bash pruebas/e2e/dentro.sh $*"
