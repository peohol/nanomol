/**
 * Den nattlige nettleserkontrollen (`docs/testing.md`, «Nattlig
 * nettleserkontroll»): noen få av nettleserkontrollene i `src/__tests__/qa/`
 * kjørt i det lokale testmiljøet (`docs/qa-testmiljo.md`), så de holdes i live
 * og fanger det enhetstestene ikke ser: den bygde appen mot en ekte database,
 * i en ekte nettleser.
 *
 * Ren logikk; `scripts/nettleserkontroll.ts` kjører forløpene. Kontrollen går
 * aldri mot produksjonen: forløpene starter det lokale miljøet selv, og
 * {@link barnemiljo} tar bort det som kunne valgt noe annet.
 */

export interface Forlop {
  /** Skriptet, relativt til roten av repoet. */
  fil: string
  /** Hva forløpet prøver, til sammendraget. */
  hva: string
}

/**
 * Forløpene som kjøres hver natt. Få og stabile: et forløp tas inn når det har
 * gått grønt lokalt og i Actions, og ut igjen (med et Issue) når det ikke
 * holder seg stabilt. Lista utvides først når disse har stått grønne i noen
 * uker.
 */
export const NATTLIGE_FORLOP: readonly Forlop[] = [
  { fil: 'src/__tests__/qa/gruppechatsanntid.ts', hva: 'Gruppechatten i sanntid mellom to medlemmer, og utestengingen av den som fjernes (uten nettleser)' },
  { fil: 'src/__tests__/qa/innloggingnettleser.ts', hva: 'Innloggingen med engangskode, «Hold meg innlogget», tolvtimersgrensen og utloggingen, på PC og mobil' },
  { fil: 'src/__tests__/qa/editorplassnettleser.ts', hva: 'Tekstskjemaet på en fagside og kommentarfeltet i en diskusjon, på PC og mobil' },
  { fil: 'src/__tests__/qa/personalnettleser.ts', hva: 'Inngangen til personalkalenderen: hvem som ser den, og siden med fanene' },
  { fil: 'src/__tests__/qa/forsidekolonnenettleser.ts', hva: 'Forsidens to kolonner og én kolonne på nettbrett og mobil, med rekkefølgen og fokuset' },
  { fil: 'src/__tests__/qa/helhetnettleser.ts', hva: 'Forsiden, navigasjonen og gruppene i sammenheng: panelene, tilpasningen, fagmiljøbytte, Escape og tilbake, tilgangen, på PC, nettbrett og mobil' },
]

/** Hvor mange ganger et forløp kjøres før det regnes som feilet. */
export const FORSOK = 2

/** Det lengste ett forsøk får ta, i millisekunder. */
export const FRIST_MS = 10 * 60_000

export interface Forsok {
  ok: boolean
  sekunder: number
  /** De siste linjene forløpet skrev, når det feilet. */
  slutt?: string
}

export interface Forlopsresultat {
  forlop: Forlop
  forsok: Forsok[]
}

/**
 * `ok` på første forsøk, `ustabil` når det feilet og så gikk grønt, `feilet`
 * når det siste forsøket også feilet. Bare `feilet` gjør natten rød: et
 * ustabilt forløp står i sammendraget, men gir ikke noe Issue.
 */
export type Utfall = 'ok' | 'ustabil' | 'feilet'

export function utfall(resultat: Forlopsresultat): Utfall {
  if (!resultat.forsok.at(-1)?.ok) return 'feilet'
  return resultat.forsok.length > 1 ? 'ustabil' : 'ok'
}

/** Om et forløp skal prøves en gang til. */
export const skalProvesIgjen = (forsok: readonly Forsok[]): boolean => forsok.length < FORSOK && !forsok.at(-1)?.ok

/** Om kontrollen som helhet feilet. Ingen forløp er også en feil: da er ingenting prøvd. */
export const feilet = (resultater: readonly Forlopsresultat[]): boolean => resultater.length === 0 || resultater.some((r) => utfall(r) === 'feilet')

/**
 * Det som velger noe annet enn det lokale testmiljøet, eller gir tilgang til
 * produksjonen (`testmiljo.ts`, `docs/qa-testmiljo.md`). Forløpene får aldri
 * disse, uansett hva som står i miljøet kontrollen startes i.
 */
const ALDRI_VIDERE = /^(QA_PRODUKSJON|APP_URL|BOOTSTRAP_ADMIN_.*|SUPABASE_.*|VITE_SUPABASE_.*)$/

/** Miljøet forløpene kjøres i: det kontrollen selv har, uten {@link ALDRI_VIDERE}. */
export function barnemiljo(miljo: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return Object.fromEntries(Object.entries(miljo).filter((par): par is [string, string] => par[1] !== undefined && !ALDRI_VIDERE.test(par[0])))
}

const UTFALLSTEKST: Readonly<Record<Utfall, string>> = { ok: 'grønt', ustabil: 'ustabilt (rødt, så grønt)', feilet: '**feilet**' }

/** Sammendraget i Markdown, til kjøringen i Actions. */
export function sammendrag(resultater: readonly Forlopsresultat[]): string {
  const tid = (r: Forlopsresultat) => r.forsok.map((f) => `${Math.round(f.sekunder)} s`).join(' + ')
  const feil = resultater.filter((r) => utfall(r) !== 'ok')
  return [
    '## Nettleserkontroll i testmiljøet',
    '',
    resultater.length === 0
      ? 'Ingen forløp ble kjørt.'
      : feilet(resultater)
        ? 'Minst ett forløp feilet i begge forsøkene.'
        : feil.length > 0
          ? 'Alle forløpene gikk grønt, men ikke alle på første forsøk.'
          : 'Alle forløpene gikk grønt på første forsøk.',
    '',
    '| Forløp | Prøver | Utfall | Tid |',
    '| --- | --- | --- | --- |',
    ...resultater.map((r) => `| \`${r.forlop.fil.split('/').at(-1)}\` | ${r.forlop.hva} | ${UTFALLSTEKST[utfall(r)]} | ${tid(r)} |`),
    ...feil.flatMap((r) =>
      r.forsok
        .map((f, i) => ({ f, i }))
        .filter(({ f }) => !f.ok && f.slutt)
        .map(({ f, i }) => ['', `<details><summary><code>${r.forlop.fil.split('/').at(-1)}</code>, forsøk ${i + 1}: det siste det skrev</summary>`, '', '```', f.slutt!, '```', '', '</details>'].join('\n')),
    ),
    '',
    'Kjørt i det lokale testmiljøet, med syntetiske kontoer og egen database. Ingenting går mot produksjonen.',
  ].join('\n')
}
