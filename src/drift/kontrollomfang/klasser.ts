/**
 * Risikoklassene for en PR (`docs/testing.md`): hver endret fil får en klasse
 * etter hva den kan påvirke, og PR-en får den høyeste. Klassen avgjør hvor
 * bredt CI tester.
 *
 * Reglene gjelder stier, ikke filendelser alene, og første regel som treffer,
 * vinner. En fil ingen regel kjenner, gir full kontroll: ved usikkerhet
 * utvides omfanget.
 */
import { DOKUMENTASJON } from './dokumentasjon.mjs'

/** Klassene i stigende risiko; indeksen er rangen. */
export const KLASSER = ['dokumentasjon', 'design', 'funksjonell', 'felles', 'klinisk', 'sikkerhet'] as const
export type Risikoklasse = (typeof KLASSER)[number]

/** Det en klasse krever av CI. */
export interface Klassekrav {
  /** `utvalg`: bare testene endringene kan påvirke; `alle`: hele testbatteriet. */
  tester: 'utvalg' | 'alle'
  /** Typekontroll og bygg av appen. */
  bygg: boolean
  /** Kort forklaring til sammendraget i CI. */
  hvorfor: string
}

export const KRAV: Readonly<Record<Risikoklasse, Klassekrav>> = {
  dokumentasjon: { tester: 'utvalg', bygg: false, hvorfor: 'bare dokumentasjon: kontrollene som leser de endrede dokumentene, ikke bygg' },
  design: { tester: 'utvalg', bygg: true, hvorfor: 'utseende: bygg og testene som bruker de endrede filene' },
  funksjonell: { tester: 'utvalg', bygg: true, hvorfor: 'avgrenset funksjon: bygg og testene som bruker de endrede filene' },
  felles: { tester: 'alle', bygg: true, hvorfor: 'felleskode eller infrastruktur: bred regresjon' },
  klinisk: { tester: 'alle', bygg: true, hvorfor: 'klinisk innhold eller regler: alle tester' },
  sikkerhet: { tester: 'alle', bygg: true, hvorfor: 'database, tilgang eller sikkerhet: alle tester, også mot ekte Postgres' },
}

interface Regel {
  monster: RegExp
  klasse: Risikoklasse
  regel: string
}

/**
 * Reglene, i den rekkefølgen de prøves. Etter dokumentasjonen står de
 * bredeste klassene først, så en fil som både er klinisk og felles, får den
 * høyeste.
 */
export const REGLER: readonly Regel[] = [
  // Dokumentasjon uten driftseffekt; appen importerer ingen Markdown.
  { monster: DOKUMENTASJON, klasse: 'dokumentasjon', regel: 'dokumentasjon' },
  // Database, tilgang og sikkerhet, også arbeidsflytene og kontrollene selv.
  { monster: /^supabase\//, klasse: 'sikkerhet', regel: 'database, migrasjoner og edge-funksjoner' },
  { monster: /^(api\/|middleware\.ts$|vercel\.json$|src\/server\/|src\/auth\/)/, klasse: 'sikkerhet', regel: 'server, innlogging og kanten' },
  { monster: /^\.github\/(workflows|prosjektansvar)/, klasse: 'sikkerhet', regel: 'arbeidsflytene og de påkrevde kontrollene' },
  {
    monster: /(tilgang|sikkerhet|personvern|innlogging|rettighet|passord|vegg)[^/]*\.(ts|tsx|js|mjs|sql)$/i,
    klasse: 'sikkerhet',
    regel: 'kode med tilgang eller sikkerhet i navnet',
  },
  { monster: /^src\/drift\/kontrollomfang\/|^scripts\/(kontrollomfang|testspor|kontroller-testvalg)/, klasse: 'sikkerhet', regel: 'testvalget selv' },
  // Klinisk innhold og regler.
  { monster: /^src\/data\/endringer\//, klasse: 'funksjonell', regel: 'endringsloggføring' },
  {
    monster: /^(originaldata\/|src\/(regler|domain|enheter|forslag|verktoy|data|faginnhold|legemiddeldata|cypinfo|farmakologiportalen|bivirkninger|kjemi|katalog|kuratering|kurateringsko|kuratorjobb|kuratorprotokoll|stoffregister|datakilder)\/|scripts\/(build_|importer-|lag-|verktoy-|rus-|etg-|analyttkatalog|kurer-))/,
    klasse: 'klinisk',
    regel: 'klinisk innhold, regler eller kildedata',
  },
  // Felleskode og infrastruktur.
  {
    monster: /(^|\/)(package(-lock)?\.json|tsconfig[^/]*\.json)$|(^|\/)node_modules\/|^(vendor\/|vite[^/]*\.ts$|index\.html$|scripts\/|src\/(components|hooks|oppdatering|drift|github|__tests__\/hjelp)\/|src\/[^/]+\.(ts|tsx)$|public\/[^/]+\.(js|webmanifest)$)/,
    klasse: 'felles',
    regel: 'felleskode, avhengigheter, oppsett eller testhjelpere',
  },
  // Utseende.
  { monster: /\.css$|^public\/[^/]+\.(png|svg|ico|woff2?)$/, klasse: 'design', regel: 'stilark og bilder' },
  // Øvrig kode i appen.
  { monster: /^src\/.+\.(ts|tsx|json)$/, klasse: 'funksjonell', regel: 'kode i en avgrenset del av appen' },
]

export interface Klassifisering {
  fil: string
  klasse: Risikoklasse
  regel: string
}

/** Klassen til én endret fil. En ukjent fil gir den høyeste. */
export function klassifiser(fil: string): Klassifisering {
  const treff = REGLER.find((r) => r.monster.test(fil))
  return treff ? { fil, klasse: treff.klasse, regel: treff.regel } : { fil, klasse: 'sikkerhet', regel: 'ukjent filtype: full kontroll ved usikkerhet' }
}

/** Den høyeste klassen blant filene; ingen filer gir full kontroll. */
export function hoyesteKlasse(filer: readonly Klassifisering[]): Risikoklasse {
  if (filer.length === 0) return 'sikkerhet'
  return KLASSER[Math.max(...filer.map((f) => KLASSER.indexOf(f.klasse)))]!
}
