/**
 * Setningene i en migrasjon som validerer radene en tabell alt har
 * (`docs/migrasjoner.md`, «Begrensninger på tabeller med rader»).
 *
 * Testdatabasen bygges tom fra migrasjonene, så en ny begrensning møter aldri
 * de eldre radene produksjonen har. Bryter én av dem regelen, stopper
 * utrullingen (som 18.12.2026, `23514` på `personal.oppsett`). Kontrollen kan
 * ikke se radene; den krever at den som skriver migrasjonen, har vurdert dem
 * og sier hvorfor det er trygt.
 *
 * Listen er snever med vilje, som for de destruktive setningene: den skal
 * treffe begrensningene Postgres prøver mot alle rader når setningen kjøres,
 * ikke alt som kan feile. En utløser som avviser gamle rader, eller en
 * `update` som bryter en eldre begrensning, ses ikke her.
 */
import { utenKommentarer } from './sqlsetninger'

/**
 * Merket i en migrasjon der eksisterende rader er vurdert: en kommentarlinje
 * med hvorfor de består, for eksempel
 * `-- validerer-eksisterende-rader: kolonnen er ny, alle rader får standardverdien`.
 */
export const RADER_VURDERT = /^--[ \t]*validerer-eksisterende-rader:[ \t]*\S/m

const NAVN = String.raw`(?:"[^"]+"|[\p{L}_][\p{L}\p{Nd}_$]*)`
const TABELLNAVN = String.raw`(${NAVN}(?:\s*\.\s*${NAVN})?)`
const flagg = 'giu'

const OPPRETTER = new RegExp(
  String.raw`\bcreate\s+(?:(?:global|local)\s+)?(?:temp(?:orary)?\s+|unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?${TABELLNAVN}`,
  flagg,
)
const ENDRER = new RegExp(String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${TABELLNAVN}([^;]*)`, flagg)
const UNIK_INDEKS = new RegExp(
  String.raw`\bcreate\s+unique\s+index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?(?:${NAVN}\s+)?on\s+(?:only\s+)?${TABELLNAVN}`,
  flagg,
)

/** Navnet uten anførselstegn og blanke tegn, med små bokstaver og uten `public.` foran. */
const normalisert = (navn: string) =>
  navn
    .replace(/\s+/g, '')
    .replace(/"/g, '')
    .toLowerCase()
    .replace(/^public\./, '')

/** Tabellene migrasjonen selv oppretter; de har ingen rader fra før. */
export function opprettedeTabeller(innhold: string): string[] {
  return [...utenKommentarer(innhold).matchAll(OPPRETTER)].map((m) => normalisert(m[1]!))
}

/** Leddene i en `alter table`, delt ved komma utenfor parenteser og strenger. */
function ledd(tekst: string): string[] {
  const ut: string[] = []
  let dybde = 0
  let start = 0
  for (let i = 0; i < tekst.length; i += 1) {
    const tegn = tekst[i]!
    if (tegn === "'" || tegn === '"') {
      i += 1
      while (i < tekst.length && !(tekst[i] === tegn && tekst[i + 1] !== tegn)) i += tekst[i] === tegn ? 2 : 1
    } else if (tegn === '(') dybde += 1
    else if (tegn === ')') dybde -= 1
    else if (tegn === ',' && dybde === 0) {
      ut.push(tekst.slice(start, i))
      start = i + 1
    }
  }
  ut.push(tekst.slice(start))
  return ut.map((l) => l.trim()).filter(Boolean)
}

const BEGRENSNING = /^add\s+(?:constraint\s+\S+\s+)?(check|unique|primary\s+key|foreign\s+key|exclude)\b/iu
const KOLONNE = /^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(?!constraint\b|check\b|unique\b|primary\b|foreign\b|exclude\b)/iu

/** Det ett ledd i en `alter table` validerer mot eksisterende rader, eller `null`. */
function validerer(leddet: string): string | null {
  const begrensning = BEGRENSNING.exec(leddet)
  if (begrensning) {
    const type = begrensning[1]!.toLowerCase().replace(/\s+/g, ' ')
    // `not valid` utsetter valideringen (check og foreign key), og en unik
    // begrensning på en ferdig indeks validerer ingenting selv: indeksen gjorde det.
    if (/\bnot\s+valid\b/iu.test(leddet) || /\busing\s+index\b/iu.test(leddet)) return null
    return `add constraint … ${type}`
  }
  if (/^validate\s+constraint\b/iu.test(leddet)) return 'validate constraint'
  if (/^alter\s+(?:column\s+)?\S+\s+set\s+not\s+null\b/iu.test(leddet)) return 'set not null'
  if (/^alter\s+(?:column\s+)?\S+\s+(?:set\s+data\s+)?type\b/iu.test(leddet)) return 'alter column … type'
  // En ny kolonne som ikke kan være tom, og som ikke får noen verdi i radene som finnes.
  if (KOLONNE.test(leddet) && /\bnot\s+null\b/iu.test(leddet) && !/\b(default|generated)\b/iu.test(leddet)) return 'add column … not null uten default'
  return null
}

/**
 * Setningstypene i migrasjonen som validerer rader i tabeller den ikke selv
 * oppretter. `nyeTabeller` er tabellene andre nye migrasjoner i samme PR
 * oppretter. Innholdet i `do`-blokker og funksjoner leses som SQL.
 */
export function validerendeSetninger(innhold: string, nyeTabeller: readonly string[] = []): string[] {
  const tekst = utenKommentarer(innhold)
  const nye = new Set([...nyeTabeller, ...opprettedeTabeller(innhold)])
  const funnet = new Set<string>()
  for (const [, tabell, resten] of tekst.matchAll(ENDRER)) {
    if (nye.has(normalisert(tabell!))) continue
    for (const leddet of ledd(resten!)) {
      const hva = validerer(leddet)
      if (hva) funnet.add(hva)
    }
  }
  for (const [, tabell] of tekst.matchAll(UNIK_INDEKS)) if (!nye.has(normalisert(tabell!))) funnet.add('create unique index')
  return [...funnet].sort()
}

/** Feilmeldingene for nye migrasjoner som validerer eksisterende rader uten å si at de er vurdert. */
export function radvalideringsfeil(filer: readonly { filnavn: string; innhold: string }[]): string[] {
  const nye = filer.flatMap((f) => opprettedeTabeller(f.innhold))
  return filer.flatMap((f) => {
    const funnet = validerendeSetninger(f.innhold, nye)
    if (!funnet.length || RADER_VURDERT.test(f.innhold)) return []
    return [
      `${f.filnavn}: inneholder ${funnet.join(', ')} på en tabell som finnes fra før. Testdatabasen er tom, ` +
        'så testene viser ikke om radene produksjonen alt har, består. Vurder dem (bruk «not valid» der eldre rader ' +
        'kan bryte regelen), og skriv «-- validerer-eksisterende-rader: <hvorfor radene består>» i fila (docs/migrasjoner.md).',
    ]
  })
}
