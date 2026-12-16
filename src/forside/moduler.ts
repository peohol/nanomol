/**
 * Panelene på den personlige forsiden og brukerens oppsett av dem
 * (docs/forside.md). Rene funksjoner: hvilke paneler som finnes, hva som er
 * standard, hvem som har dem, og hvordan et lagret oppsett leses og endres.
 *
 * Oppsettet er én ordnet liste `{ modul, synlig, kolonne }` per bruker,
 * lagret i brukerinnstillingene (`forside.moduler`). Det er det samme på alle
 * maskiner og i alle fagmiljøer; innholdet i panelene følger fagmiljøet.
 *
 * Et panel kan høre til en funksjon (funksjonsbryterne, docs/fagmiljoer.md).
 * Det finnes da bare for den som har funksjonen i fagmiljøet hen arbeider i:
 * for andre er det verken på forsiden eller blant det som kan legges til, og valget
 * brukeren har lagret for det, står urørt til det kommer tilbake. Funksjonene
 * her tar derfor hvilke paneler brukeren har ({@link Tilgang}); uten den har
 * brukeren alle.
 */
import type { ComponentType } from 'react'
import type { Fagmiljoreferanse } from '../auth/rettigheter'
import type { Ikonnavn } from '../components/ikon/register'
import { REGISTRERTE_MODULER } from './registrerte'

/** Kolonnene panelene står i, venstre og høyre (under hverandre på smal skjerm). */
export const KOLONNER = ['venstre', 'hoyre'] as const

export type Kolonne = (typeof KOLONNER)[number]

export const erKolonne = (verdi: unknown): verdi is Kolonne => (KOLONNER as readonly unknown[]).includes(verdi)

/** Det et panel fra et eierprosjekt får å vise innholdet med. */
export interface Modulinnholdprops {
  /**
   * Fagmiljøet brukeren arbeider i, som innholdet gjelder. Byttes det, settes
   * innholdet opp på nytt, så det aldri viser det forrige fagmiljøets.
   */
  fagmiljo: Fagmiljoreferanse
  tittel: string
  ikon: Ikonnavn
}

export interface Moduldefinisjon {
  tittel: string
  ikon: Ikonnavn
  /** Vises når brukeren ikke har valgt noe. */
  standard: boolean
  /**
   * Funksjonen panelet hører til (`public.funksjoner`). Panelet finnes da bare
   * for den som har funksjonen i fagmiljøet hen arbeider i. Uten den finnes
   * det for alle.
   */
  funksjon?: string
  /**
   * Står først: øverst til venstre i standarden, og i et oppsett som er
   * lagret før panelene fikk kolonner, som «Dagen i dag», som før hadde et
   * eget felt øverst ({@link lesOppsett}).
   */
  forst?: boolean
  /**
   * Innholdet har sin egen overskrift i stedet for panelets navn, som datoen
   * i «Dagen i dag»: forsiden gir panelet navnet for skjermlesere. Innholdet
   * tegner uansett hele kortet, gjerne med `Oppsummeringskort`.
   */
  egenOverskrift?: boolean
  /** Kan ikke skjules: står alltid der når brukeren har det. */
  fast?: boolean
  /**
   * Innført for alle: i et oppsett som er lagret før panelet kom, vises det,
   * høyt blant panelene ({@link lesOppsett}), i stedet for å stå skjult
   * nederst. Valget brukeren gjør etterpå, står som for andre paneler.
   */
  innfort?: boolean
  /**
   * Eldre paneler panelet erstatter (nøklene deres, som ikke lenger finnes).
   * I et oppsett som er lagret før panelet kom, tar det plassen og kolonnen
   * til det første av dem som var framme, og er skjult når alle var tatt bort
   * ({@link lesOppsett}). Står panelet alt i oppsettet, er de gamle uten
   * betydning, så det aldri står to ganger.
   */
  erstatter?: readonly string[]
  /**
   * Innholdet til et panel et eierprosjekt har registrert
   * (`src/forside/registrerte.ts`), som regel `senere(() => import(…))`, så koden
   * hentes først når panelet vises. Uten det er panelet et av forsidens egne.
   */
  innhold?: ComponentType<Modulinnholdprops>
}

/**
 * Forsidens egne paneler, i standardrekkefølgen. De fem første er på som
 * standard; de valgfrie er av (docs/forside.md). «Nylig besøkt» er utsatt: den
 * krever ny lagring av hva brukeren ser på.
 */
export const INNEBYGDE_MODULER = {
  viktig_nytt: { tittel: 'Viktig nytt', ikon: 'bell', standard: true },
  /** Den løpende samtalen i fagmiljøet og i hele Nanomol (docs/nanomeldinger.md). */
  nanomeldinger: { tittel: 'Nanomeldinger', ikon: 'nanomeldinger', standard: true, innfort: true },
  aktuelt: { tittel: 'Aktuelt for deg', ikon: 'done', standard: true },
  grupper: { tittel: 'Mine grupper', ikon: 'grupper', standard: true },
  fagsider: { tittel: 'Oppdaterte fagsider', ikon: 'stoffregister', standard: true },
  ideer: { tittel: 'Nytt i idébanken', ikon: 'idea', standard: false },
  oppgaver: { tittel: 'Mine oppgaver', ikon: 'oppgaver', standard: false },
  diskusjoner: { tittel: 'Diskusjoner jeg følger', ikon: 'diskusjon', standard: false },
  favoritter: { tittel: 'Favorittfagsider', ikon: 'star', standard: false },
} as const satisfies Record<string, Moduldefinisjon>

export type Innebygdmodul = keyof typeof INNEBYGDE_MODULER

const MODULENE = { ...INNEBYGDE_MODULER, ...REGISTRERTE_MODULER }

export type Forsidemodul = keyof typeof MODULENE

/** Alle panelene: forsidens egne, så de eierprosjektene har registrert. */
export const FORSIDEMODULER: Readonly<Record<Forsidemodul, Moduldefinisjon>> = MODULENE

/** Panelene i standardrekkefølgen: de som står først (`forst`), så de andre slik de er ført opp. */
export const MODULREKKEFOLGE = (Object.keys(FORSIDEMODULER) as Forsidemodul[]).sort((a, b) => Number(!!FORSIDEMODULER[b].forst) - Number(!!FORSIDEMODULER[a].forst))

export const erForsidemodul = (verdi: unknown): verdi is Forsidemodul =>
  typeof verdi === 'string' && Object.hasOwn(FORSIDEMODULER, verdi)

/** Om panelet er et av forsidens egne, som forsiden selv viser innholdet til. */
export const erInnebygd = (modul: Forsidemodul): modul is Innebygdmodul => Object.hasOwn(INNEBYGDE_MODULER, modul)

export interface Modulvalg {
  modul: Forsidemodul
  synlig: boolean
  /**
   * Kolonnen panelet står i. Uten den (standarden, og et oppsett fra før
   * panelene fikk kolonner) får panelet kolonnen med færrest paneler foran
   * det, så panelene står annethvert til venstre og høyre ({@link kolonnene}).
   */
  kolonne?: Kolonne
}

export type Forsideoppsett = readonly Modulvalg[]

/** Hvilke paneler brukeren har nå. */
export type Tilgang = (modul: Forsidemodul) => boolean

/** Alle panelene, som for et oppsett uten tilgangsstyrte paneler. */
export const ALLE: Tilgang = () => true

/**
 * Panelene brukeren har: de uten funksjon, og de med en funksjon hen har i
 * fagmiljøet hen arbeider i. Innholdet fra et eierprosjekt gjelder et
 * fagmiljø, så uten noe å arbeide i finnes det ikke. Et grensesnitt, ikke en
 * kontroll: det eierprosjektet henter, kontrollerer tilgangen på nytt på
 * serveren.
 */
export function tilgangFor(fagmiljo: Fagmiljoreferanse | null, harFunksjon: (funksjon: string, fagmiljo: string) => boolean): Tilgang {
  return (modul) => {
    const { funksjon, innhold } = FORSIDEMODULER[modul]
    if (funksjon === undefined && innhold === undefined) return true
    return fagmiljo !== null && (funksjon === undefined || harFunksjon(funksjon, fagmiljo.id))
  }
}

/** Nøkkelen oppsettet lagres under i brukerinnstillingene. */
export const OPPSETTNOKKEL = 'forside.moduler'

/** Alle panelene i standardrekkefølgen, med standardvalget. */
export const STANDARDOPPSETT: Forsideoppsett = MODULREKKEFOLGE.map((modul) => ({ modul, synlig: FORSIDEMODULER[modul].standard }))

/**
 * Valget for et panel som ikke står i det lagrede. Et panel som er kommet til
 * siden brukeren lagret, er skjult, så brukerens egne valg står. Et panel som
 * hører til en funksjon, er nytt for brukeren fordi funksjonen er det, og får
 * standardvalget sitt.
 */
const nyttValg = (modul: Forsidemodul): boolean => FORSIDEMODULER[modul].funksjon !== undefined && FORSIDEMODULER[modul].standard

/**
 * Et lagret oppsett slik appen bruker det. Moduler appen ikke kjenner (fra en
 * nyere eller eldre versjon), og dobbeltføringer, hoppes over. Moduler som
 * mangler, legges nederst ({@link nyttValg}); et panel som er innført for alle
 * (`innfort`), vises i stedet høyt oppe. Er oppsettet lagret før panelene fikk
 * kolonner, står panelene som skal stå først (`forst`), først. Uten noe
 * lagret, eller med feil form, gjelder standarden. Panelene brukeren ikke har
 * nå, står med i oppsettet, så valget for dem tåler at tilgangen forsvinner og
 * kommer tilbake.
 */
export function lesOppsett(lagret: unknown): Forsideoppsett {
  if (!Array.isArray(lagret)) return STANDARDOPPSETT
  const valgene = lagret.flatMap((valg) => {
    if (typeof valg !== 'object' || valg === null) return []
    const { modul, synlig, kolonne } = valg as Record<string, unknown>
    return typeof modul === 'string' && typeof synlig === 'boolean' ? [{ modul, synlig, kolonne }] : []
  })
  const etterfolgere = etterfolgereI(valgene)
  const sett = new Set<Forsidemodul>()
  const kjente: Modulvalg[] = []
  for (const v of valgene) {
    const erstattet = etterfolgere.get(v)
    const modul = erstattet?.modul ?? v.modul
    if (!erForsidemodul(modul) || sett.has(modul)) continue
    sett.add(modul)
    const synlig = erstattet?.synlig ?? v.synlig
    kjente.push(erKolonne(v.kolonne) ? { modul, synlig, kolonne: v.kolonne } : { modul, synlig })
  }
  // Fra før kolonnene: det som skal stå først, står først, i rekkefølgen det hadde.
  const oppsett = kjente.some((v) => v.kolonne) ? kjente : [...kjente.filter((v) => FORSIDEMODULER[v.modul].forst), ...kjente.filter((v) => !FORSIDEMODULER[v.modul].forst)]
  const nye = MODULREKKEFOLGE.filter((m) => !sett.has(m))
  // Et panel som er innført for alle, vises rett etter det første panelet brukeren selv har framme,
  // og øverst når hen ikke har noen framme.
  for (const modul of nye.filter((m) => FORSIDEMODULER[m].innfort)) {
    oppsett.splice(oppsett.findIndex((v) => v.synlig) + 1, 0, { modul, synlig: true })
  }
  oppsett.push(...nye.filter((m) => !FORSIDEMODULER[m].innfort).map((modul) => ({ modul, synlig: nyttValg(modul) })))
  return oppsett
}

/**
 * Panelene som erstatter eldre paneler (`erstatter`) og ikke står i det
 * lagrede: valget for det gamle panelet som gir plassen (det første som var
 * framme, ellers det første), med panelet og om det vises. Et gammelt panel
 * som mangler i det lagrede, hadde aldri et valg, og regnes som framme når
 * panelet er det som standard.
 */
function etterfolgereI(valgene: readonly { modul: string; synlig: boolean }[]): Map<object, { modul: Forsidemodul; synlig: boolean }> {
  const ut = new Map<object, { modul: Forsidemodul; synlig: boolean }>()
  const lagret = new Set(valgene.map((v) => v.modul))
  for (const modul of MODULREKKEFOLGE) {
    const gamle = FORSIDEMODULER[modul].erstatter
    if (!gamle?.length || lagret.has(modul)) continue
    const deres = valgene.filter((v) => gamle.includes(v.modul))
    if (!deres.length) continue
    const plass = deres.find((v) => v.synlig) ?? deres[0]!
    const synlig = deres.some((v) => v.synlig) || (gamle.some((g) => !lagret.has(g)) && FORSIDEMODULER[modul].standard)
    ut.set(plass, { modul, synlig })
  }
  return ut
}

/** Valgene for panelene brukeren har, i rekkefølgen. */
const tilgjengeligeValg = (oppsett: Forsideoppsett, tilgang: Tilgang = ALLE): Modulvalg[] => oppsett.filter((v) => tilgang(v.modul))

/** Om panelet vises: brukeren har det, og har valgt det, eller det kan ikke skjules. */
const vises = (v: Modulvalg, tilgang: Tilgang) => tilgang(v.modul) && (v.synlig || FORSIDEMODULER[v.modul].fast === true)

/**
 * Oppsettet med kolonnen skrevet inn for hvert panel som vises. Et panel uten
 * kolonne får den med færrest paneler foran det, venstre når de er like, så
 * standarden og et oppsett fra før kolonnene står annethvert til venstre og
 * høyre, slik forsiden så ut da. Brukerens endringer bygger på dette, så de
 * andre panelene står der de stod.
 */
function medKolonner(oppsett: Forsideoppsett, tilgang: Tilgang): Modulvalg[] {
  const antall: Record<Kolonne, number> = { venstre: 0, hoyre: 0 }
  return oppsett.map((v) => {
    if (!vises(v, tilgang)) return v
    const kolonne = v.kolonne ?? (antall.hoyre < antall.venstre ? 'hoyre' : 'venstre')
    antall[kolonne]++
    return v.kolonne === kolonne ? v : { ...v, kolonne }
  })
}

/** Panelene som vises, per kolonne, i brukerens rekkefølge ovenfra og ned. */
export function kolonnene(oppsett: Forsideoppsett, tilgang: Tilgang = ALLE): Record<Kolonne, Forsidemodul[]> {
  const kolonner: Record<Kolonne, Forsidemodul[]> = { venstre: [], hoyre: [] }
  for (const v of medKolonner(oppsett, tilgang)) if (vises(v, tilgang)) kolonner[v.kolonne!].push(v.modul)
  return kolonner
}

/** Panelene som vises, kolonne for kolonne: rekkefølgen for tastatur og skjermleser. */
export const synligeModuler = (oppsett: Forsideoppsett, tilgang: Tilgang = ALLE): Forsidemodul[] => KOLONNER.flatMap((k) => kolonnene(oppsett, tilgang)[k])

/** Panelene brukeren har, men ikke viser, i standardrekkefølgen: det som kan legges til. */
export const skjulteModuler = (oppsett: Forsideoppsett, tilgang: Tilgang = ALLE): Forsidemodul[] => {
  const skjult = new Set(oppsett.filter((v) => tilgang(v.modul) && !vises(v, tilgang)).map((v) => v.modul))
  return MODULREKKEFOLGE.filter((m) => skjult.has(m))
}

/**
 * Oppsettet med `modul` på plass `indeks` i `kolonne`, blant panelene som
 * vises der. De andre panelene i kolonnen flytter seg ett steg for å gi
 * plass; panelene i den andre kolonnen, de skjulte og dem brukeren ikke har,
 * står der de sto. En plass utenfor kolonnen gir den ytterste. Er plassen den
 * samme som før, er oppsettet uendret.
 */
export function flyttTil(oppsett: Forsideoppsett, modul: Forsidemodul, kolonne: Kolonne, indeks: number, tilgang: Tilgang = ALLE): Forsideoppsett {
  const fast = medKolonner(oppsett, tilgang)
  const fra = fast.findIndex((v) => v.modul === modul)
  if (fra < 0 || !vises(fast[fra]!, tilgang)) return oppsett
  const iKolonnen = (o: readonly Modulvalg[]) => o.flatMap((v, i) => (vises(v, tilgang) && v.kolonne === kolonne ? [i] : []))
  const uten = fast.filter((_, i) => i !== fra)
  const plasser = iKolonnen(uten)
  const til = Math.max(0, Math.min(plasser.length, Math.trunc(indeks)))
  if (fast[fra]!.kolonne === kolonne && iKolonnen(fast).indexOf(fra) === til) return oppsett
  const plass = til < plasser.length ? plasser[til]! : plasser.length > 0 ? plasser.at(-1)! + 1 : uten.length
  uten.splice(plass, 0, { ...fast[fra]!, kolonne })
  return uten
}

/** Oppsettet med `modul` vist eller skjult, uten mer. */
export function settSynlig(oppsett: Forsideoppsett, modul: Forsidemodul, synlig: boolean): Forsideoppsett {
  return oppsett.map((v) => (v.modul === modul ? { ...v, synlig } : v))
}

/** Oppsettet med `modul` skjult. De andre panelene står der de sto, og panelet får plassen sin igjen om det legges til. */
export const skjul = (oppsett: Forsideoppsett, modul: Forsidemodul, tilgang: Tilgang = ALLE): Forsideoppsett =>
  FORSIDEMODULER[modul].fast ? oppsett : medKolonner(oppsett, tilgang).map((v) => (v.modul === modul ? { ...v, synlig: false } : v))

/** Oppsettet med `modul` vist nederst i `kolonne`. De andre panelene står der de sto. */
export function leggTil(oppsett: Forsideoppsett, modul: Forsidemodul, kolonne: Kolonne, tilgang: Tilgang = ALLE): Forsideoppsett {
  if (!tilgang(modul)) return oppsett
  const vist = medKolonner(oppsett, tilgang).map((v) => (v.modul === modul ? { modul, synlig: true, kolonne } : v))
  return flyttTil(vist, modul, kolonne, Infinity, tilgang)
}

/**
 * Om oppsettet er standarden for panelene brukeren har, så «Gjenopprett
 * standard» ikke har noe å gjøre: de samme panelene i de samme kolonnene, i
 * samme rekkefølge. Panelene hen ikke har, teller ikke: det skal ikke merkes
 * at de finnes.
 */
export function erStandard(oppsett: Forsideoppsett, tilgang: Tilgang = ALLE): boolean {
  const mine = kolonnene(oppsett, tilgang)
  const standard = kolonnene(STANDARDOPPSETT, tilgang)
  return KOLONNER.every((k) => mine[k].length === standard[k].length && mine[k].every((m, i) => m === standard[k][i]))
}

/**
 * Standarden for panelene brukeren har, i plassene de har i oppsettet. Panelene
 * hen ikke har, står der de sto, med valget hen hadde, så rekkefølgen er den
 * samme når de kommer tilbake.
 */
export function gjenopprettStandard(oppsett: Forsideoppsett, tilgang: Tilgang = ALLE): Forsideoppsett {
  const standard = tilgjengeligeValg(STANDARDOPPSETT, tilgang)
  let neste = 0
  const nytt = oppsett.map((v) => (tilgang(v.modul) && neste < standard.length ? standard[neste++]! : v))
  nytt.push(...standard.slice(neste))
  return nytt.length === STANDARDOPPSETT.length && nytt.every((v, i) => v === STANDARDOPPSETT[i]) ? STANDARDOPPSETT : nytt
}
