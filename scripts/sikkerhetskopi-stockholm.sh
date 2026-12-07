#!/usr/bin/env bash
# Kjøres på den midlertidige maskinen hos Vercel i Stockholm
# (src/drift/sikkerhetskopi/stockholm.ts): verktøyene, avhengighetene og så
# jobben i KOPI_JOBB: nattens kopi av produksjonen (natt), eller kontrollen av
# lageret uten produksjonsdata (kontroll), som prøver maskinen. Hemmelighetene ligger i KOPI_HEMMELIGHETER_FIL
# og leses først av kopijobben, etter oppsettet, som sletter fila.
#
# Oppsettet skriver bare til sin egen logg, som vises (de siste linjene) bare
# hvis det feiler; den inneholder ingen data. Kopijobbens egen logg er den
# trygge loggen (src/drift/sikkerhetskopi/logg.ts).
set -euo pipefail
cd "$(dirname "$0")/.."

: "${KOPI_PG_HOVEDVERSJON:?mangler}"
: "${KOPI_HEMMELIGHETER_FIL:?mangler}"
case "${KOPI_JOBB:-}" in natt | kontroll) ;; *) echo "Ukjent jobb." && exit 1 ;; esac
OPPSETT=/tmp/kopi-oppsett.logg
# Nøkkelen PostgreSQL signerer pakkearkivet sitt med (apt.postgresql.org).
PGDG_FINGERAVTRYKK=B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8

feilet() {
  echo "Oppsettet av maskinen feilet. De siste linjene fra oppsettet:"
  tail -n 30 "$OPPSETT" || true
  rm -f "$KOPI_HEMMELIGHETER_FIL"
  exit 1
}

oppsett() {
  sudo apt-get update -qq
  sudo apt-get install -y -qq ca-certificates curl gnupg age
  # pg_dump i samme hovedversjon som produksjonen, fra PostgreSQLs eget, signerte pakkearkiv.
  sudo install -d /usr/share/postgresql-common/pgdg
  nokkel=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
  sudo curl -fsSL -o "$nokkel" https://www.postgresql.org/media/keys/ACCC4CF8.asc
  gpg --show-keys --with-colons "$nokkel" | grep -q "^fpr:::::::::${PGDG_FINGERAVTRYKK}:"
  kodenavn=$(. /etc/os-release && echo "$VERSION_CODENAME")
  echo "deb [signed-by=$nokkel] https://apt.postgresql.org/pub/repos/apt ${kodenavn}-pgdg main" | sudo tee /etc/apt/sources.list.d/pgdg.list
  sudo apt-get update -qq
  sudo apt-get install -y -qq "postgresql-client-${KOPI_PG_HOVEDVERSJON}"
  sudo ln -sf "/usr/lib/postgresql/${KOPI_PG_HOVEDVERSJON}/bin/pg_dump" /usr/local/bin/pg_dump
  sudo ln -sf "/usr/lib/postgresql/${KOPI_PG_HOVEDVERSJON}/bin/psql" /usr/local/bin/psql
  # Uten installasjonsskript, og før hemmelighetene er lest.
  npm ci --ignore-scripts --no-audit --no-fund
}

# Oppsettet kjøres i en egen prosess, så `set -e` gjelder der: kalt direkte
# til venstre for `||` ville Bash sett bort fra `-e` i hele funksjonen, også i
# kontrollen av fingeravtrykket.
if [ "${1:-}" = "--oppsett" ]; then
  oppsett
  exit 0
fi

echo "Maskinen i Stockholm gjør klar verktøyene."
if ! bash "$0" --oppsett > "$OPPSETT" 2>&1; then feilet; fi
echo "Verktøyene er klare: $(age --version | head -n1) og $(pg_dump --version), Node $(node --version)."
exec npm run -s sikkerhetskopi -- "$KOPI_JOBB"
