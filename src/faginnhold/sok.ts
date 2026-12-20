/**
 * Søket i faginnholdet.
 *
 * Det finnes to søk (`docs/faginnhold.md`, «Søket»):
 * søket på den åpne siden, som finner og fremhever tekst der den står, og
 * søket i hele kunnskapsbasen, som finner sider og peker til riktig nivå,
 * f.eks. «Sertralin › Farmakokinetikk › Metabolisme».
 *
 * Begge bygger på det samme her:
 *
 * - {@link indekserSide} gjør én side om til søkedokumenter: ett per tekst,
 *   med stedet det står (siden, panelet, kortet) og hva slags felt det er.
 *   Det globale søket indekserer alle publiserte sider på samme måte og slår
 *   sammen dokumentene (`globaltSok.ts`).
 * - {@link sok} finner dokumentene der alle ordene i søket står, rangert, med
 *   et utdrag rundt treffet. {@link sokGlobalt} gjør det samme i en
 *   {@link Sokeindeks} over mange sider, og gir det beste treffet per sted.
 * - {@link treffIntervaller} finner ordene i en tekst, som fremhevingen
 *   på siden bruker.
 * - {@link sokeadresse} er adressen et treff peker på, og
 *   {@link treffgruppe} hvilken gruppe det står i på søkesiden.
 *
 * Sammenligningen ser bort fra store og små bokstaver og aksenter, og leser
 * æ, ø og å som a, o og a — som søket etter analytter i `src/domain/search.ts`.
 * Hvert tegn gjøres om til nøyaktig ett tegn, så treffene kan pekes tilbake
 * på den opprinnelige teksten. Navnene, kodene og aliasene til en side
 * sammenlignes i tillegg på navnenøkkelen (`src/domain/sokenavn.ts`), som ser
 * bort fra skilletegn og norsk og engelsk stavemåte: «quetiapine» finner
 * Kvetiapin, og «delta 9 thc» finner THC.
 */
import type { Sidemodell, Sideelement } from './stoffside'
import {
  DATAKORT,
  DOSEKOLONNER,
  ELEMENTTYPER,
  PANELREKKEFOLGE,
  datakortFor,
  erKortserie,
  formaterFormverdier,
  formaterIntervall,
  lesDosetabell,
  lesFormverdier,
  lesIntervallverdi,
  lesKinetikk,
  lesMekanismekort,
  lesRiktekst,
  panelFor,
} from './paneler'
import { mekanismeFor } from './mekanismer'
import { formaterReferanse } from './referanser'
import { klartekst, konsentrasjonstekst, type Konsentrasjonsskriver } from './riktekst'
import { stoffadresse } from '../domain/rute'
import { navnenokkel } from '../domain/sokenavn'

/* --- Sammenligningen ------------------------------------------------------ */

const ERSTATNINGER: Record<string, string> = { æ: 'a', ø: 'o', å: 'a' }

/** Tegnene som alt er foldet. Et søk folder hele kunnskapsbasen, men den har få ulike tegn. */
const FOLDET = new Map<string, string>()

function foldTegn(tegn: string): string {
  let foldet = FOLDET.get(tegn)
  if (foldet === undefined) FOLDET.set(tegn, (foldet = foldEttTegn(tegn)))
  return foldet
}

function foldEttTegn(tegn: string): string {
  const liten = tegn.toLowerCase()
  const erstattet = ERSTATNINGER[liten]
  if (erstattet) return erstattet
  const uten = liten.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  return uten.length === 1 ? uten : liten.length === 1 ? liten : tegn
}

/**
 * Det som kan bli noe annet når det foldes: store bokstaver i ASCII, i
 * strekk, og hvert tegn utenfor ASCII. Resten av en tekst — det aller meste
 * — står som det er.
 */
const FOLDES = /[A-Z]+|[^\x00-\x7f]/gu

const foldTreff = (treff: string): string =>
  treff.charCodeAt(0) < 0x80 ? treff.toLowerCase() : treff.length === 1 ? foldTegn(treff) : treff

/** Teksten slik søket sammenligner den. Like lang som originalen, tegn for tegn. */
export function fold(tekst: string): string {
  return tekst.replace(FOLDES, foldTreff)
}

/** Ordene i et søk, slik de sammenlignes. */
export function sokeord(sporring: string): string[] {
  return [...new Set(fold(sporring).split(/\s+/).filter(Boolean))]
}

/**
 * Ordene i et navn, eller i et søk på navn: foldet og delt på alt som ikke er
 * bokstaver eller tall, så «THC-COOH» og «3,4-metylendioksymetamfetamin» deles
 * likt i søket og i navnet.
 */
export function navneord(tekst: string): string[] {
  return [...new Set(fold(tekst).split(/[^\p{L}\p{N}]+/u).filter(Boolean))]
}

/**
 * Om hvert av ordene i et søk ({@link navneord}) er begynnelsen på et ord i
 * teksten, uansett store bokstaver og aksenter. Navnesøkene i verktøyene og i
 * menyen bruker det.
 */
export function begynnerOrd(ord: readonly string[], tekst: string): boolean {
  const ordene = navneord(tekst)
  return ord.every((o) => ordene.some((w) => w.startsWith(o)))
}

/**
 * Hvor ordene står i teksten, som [start, slutt) i originalen, sortert og
 * uten overlapp.
 */
export function treffIntervaller(tekst: string, ord: readonly string[]): [number, number][] {
  if (ord.length === 0 || !tekst) return []
  const foldet = fold(tekst)
  const intervaller: [number, number][] = []
  for (const o of ord) {
    let fra = foldet.indexOf(o)
    while (fra !== -1) {
      intervaller.push([fra, fra + o.length])
      fra = foldet.indexOf(o, fra + o.length)
    }
  }
  intervaller.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const samlet: [number, number][] = []
  for (const [start, slutt] of intervaller) {
    const siste = samlet[samlet.length - 1]
    if (siste && start <= siste[1]) siste[1] = Math.max(siste[1], slutt)
    else samlet.push([start, slutt])
  }
  return samlet
}

/* --- Dokumentene ---------------------------------------------------------- */

/** Hva slags tekst et dokument er. Avgjør hvor sterkt et treff teller. */
export type Sokefelt =
  | 'navn'
  | 'alias'
  | 'preparat'
  | 'overskrift'
  | 'verdi'
  | 'fritekst'
  | 'tabell'
  | 'referanse'

/**
 * Hvor sterkt et treff i feltet teller; lavere er bedre. Rekkefølgen står i
 * `docs/faginnhold.md` («Rangeringen»): stoffnavn, alias, preparatnavn,
 * overskrifter, strukturerte verdier og tabeller, fritekst og til sist
 * referanser. Analyttkodene er ikke med: de hører til fortolkningen.
 */
const VEKT: Record<Sokefelt, number> = {
  navn: 0,
  alias: 1,
  preparat: 2,
  overskrift: 3,
  verdi: 4,
  tabell: 4,
  fritekst: 5,
  referanse: 6,
}

/** Feltene som sier hva siden er, og ikke hva som står på den. */
const IDENTITETSFELT: ReadonlySet<Sokefelt> = new Set(['navn', 'alias'])

/**
 * Gruppene treffene i fagsøket vises i: stoffet selv, preparatene, teksten på
 * siden og referansene. De følger {@link VEKT}, så gruppene står i den samme
 * rekkefølgen som rangeringen.
 */
export type Treffgruppe = 'stoff' | 'preparat' | 'tekst' | 'referanse'

const GRUPPE: Record<Sokefelt, Treffgruppe> = {
  navn: 'stoff',
  alias: 'stoff',
  preparat: 'preparat',
  overskrift: 'tekst',
  verdi: 'tekst',
  tabell: 'tekst',
  fritekst: 'tekst',
  referanse: 'referanse',
}

/** Gruppene i rangeringens rekkefølge. */
export const TREFFGRUPPER: readonly Treffgruppe[] = ['stoff', 'preparat', 'tekst', 'referanse']

/** Gruppen et treff i feltet står i. */
export function treffgruppe(felt: Sokefelt): Treffgruppe {
  return GRUPPE[felt]
}

/** Sant når feltet sier hva siden er — navnet, koden, et annet navn eller en komponent. */
export function erIdentitetsfelt(felt: Sokefelt): boolean {
  return IDENTITETSFELT.has(felt)
}

/** Hvor en tekst står, fra siden og innover. */
export interface Sokested {
  /** Stoffsiden: stoffets nøkkel i stoffregisteret og navnet. */
  side: { stoff: string; navn: string }
  panel?: { nokkel: string; tittel: string }
  /** Kortet teksten står i, med overskriften når kortet har en. `id` er ankeret på siden. */
  element?: { id: string; tittel?: string }
  /**
   * Detaljkortet teksten står i, når den står i et: nøkkelen en direktelenke
   * åpner (`docs/seksjoner.md`). Ikke alltid det samme som ankeret.
   */
  detaljkort?: string
}

export interface Sokedokument {
  sted: Sokested
  felt: Sokefelt
  tekst: string
}

/** Stien til stedet, f.eks. «Sertralin › Farmakokinetikk › Metabolisme». */
export function sti(sted: Sokested): string[] {
  return [sted.side.navn, sted.panel?.tittel, sted.element?.tittel].filter((d): d is string => !!d)
}

/** Stedsleddene i adressen: seksjonen, og detaljkortet når teksten står i et. */
export function stedsledd(sted: Sokested): string[] {
  return sted.panel ? [sted.panel.nokkel, ...(sted.detaljkort ? [sted.detaljkort] : [])] : []
}

/** Adressen treffet peker på, f.eks. `#/stoff/amitriptylin/farmakokinetikk/<kort-ID>`. */
export function sokeadresse(sted: Sokested): string {
  return stoffadresse(sted.side.stoff, stedsledd(sted))
}

/** Nøkkelen til siden: stoffets. */
export function sidenokkel(side: Sokested['side']): string {
  return side.stoff
}

/** Nøkkelen til stedet, så flere treff på samme sted kan slås sammen. */
export function stedsnokkel(sted: Sokested): string {
  return [sidenokkel(sted.side), sted.panel?.nokkel ?? '', sted.element?.id ?? ''].join('\n')
}

/**
 * Det siden er, uavhengig av innholdet i panelene: stoffet, og navnene det
 * også kan finnes under. Laboratorienes analyttkoder hører til fortolkningen
 * og er ingen vei hit (`docs/domener.md`).
 */
export interface Sideidentitet {
  /** Stoffets nøkkel i stoffregisteret. */
  stoff: string
  navn: string
  /**
   * Andre navn stoffet er kjent under: aliasene i stoffregisteret. Et eksakt
   * alias rangeres som et eksakt navn.
   */
  aliaser?: readonly string[]
}

/** Identiteten til et stoff i søket, av registeret. */
export function stoffidentitet(stoff: { slug: string; navn: string; aliaser?: readonly string[] }): Sideidentitet {
  return { stoff: stoff.slug, navn: stoff.navn, aliaser: stoff.aliaser ?? [] }
}

/**
 * Én tekst i et innholdselement, med hva slags felt det er og kortets
 * overskrift. `navn` er det historikken kaller feltet, når det er et annet
 * enn felttypen sier («Mål», «Effekt»).
 */
export interface Elementtekst {
  felt: Sokefelt
  tekst: string
  tittel?: string
  navn?: string
}

/**
 * Tekstene i et innholdselement, slik de leses: fritekst uten formatering,
 * radene i tabellen og verdien i et datakort. Tomme tekster er utelatt.
 * Søket og historikken bruker de samme. Konsentrasjonene står som i kilden,
 * eller slik `konsentrasjon` skriver dem (søket på siden: i leserens måleenhet).
 */
export function elementtekster(
  elementtype: string,
  data: unknown,
  konsentrasjon: Konsentrasjonsskriver = konsentrasjonstekst,
): Elementtekst[] {
  const tekst = (felt: Sokefelt, t: string, tittel?: string, navn?: string): Elementtekst[] =>
    t.trim() ? [{ felt, tekst: t, ...(tittel && { tittel }), ...(navn && { navn }) }] : []

  switch (elementtype) {
    case ELEMENTTYPER.riktekst:
      return tekst('fritekst', klartekst(lesRiktekst(data).dokument, konsentrasjon))
    case ELEMENTTYPER.kinetikk: {
      const { tittel, dokument } = lesKinetikk(data)
      return [...tekst('overskrift', tittel, tittel), ...tekst('fritekst', klartekst(dokument, konsentrasjon), tittel)]
    }
    case ELEMENTTYPER.mekanisme: {
      const kort = lesMekanismekort(data)
      const t = kort.maal
      return [
        ...tekst('overskrift', kort.maal, t, 'Mål'),
        ...tekst('verdi', mekanismeFor(kort.mekanisme)?.effekt ?? '', t, 'Effekt'),
        ...tekst('fritekst', klartekst(kort.dokument, konsentrasjon), t, 'Utdypende tekst'),
      ]
    }
    case ELEMENTTYPER.dosetabell:
      return lesDosetabell(data).rader.flatMap((rad) =>
        tekst('tabell', DOSEKOLONNER.map(({ felt }) => rad[felt]).filter(Boolean).join(' · ')),
      )
    default: {
      const kort = datakortFor(elementtype)
      if (!kort) return []
      const verdi = kort.verdi === 'formvis' ? formaterFormverdier(lesFormverdier(data)) : formaterIntervall(lesIntervallverdi(data))
      // Et forbehold vises ikke lenger, men står i eldre revisjoner, og historikken skal vise dem som de var.
      return tekst('verdi', [verdi, lesIntervallverdi(data).forbehold].filter(Boolean).join(' — '), kort.tittel)
    }
  }
}

function elementdokumenter(side: Sokested['side'], element: Sideelement, konsentrasjon?: Konsentrasjonsskriver): Sokedokument[] {
  const panelDef = panelFor(element.panel)
  const panel = panelDef && { nokkel: panelDef.nokkel, tittel: panelDef.tittel }
  // I et panel av kort er hvert kort sitt eget detaljkort. En tekst som står
  // i farmakodynamikken fra før mekanismekortene, står under kortene.
  const detaljkort = erKortserie(panelDef?.form) && element.elementtype !== ELEMENTTYPER.riktekst ? element.id : undefined
  return elementtekster(element.elementtype, element.data, konsentrasjon).map(({ felt, tekst, tittel }) => ({
    sted: {
      side,
      ...(panel && { panel }),
      element: { id: element.id, ...(tittel && { tittel }) },
      ...(detaljkort && { detaljkort }),
    },
    felt,
    tekst,
  }))
}

/**
 * Tekst som står i et panel uten å være faginnhold på siden, som preparatene
 * fra legemiddeldataene. `element` er stedet teksten står, med ankeret
 * `elementAnker(id)` på siden.
 */
export interface Tilleggstekst {
  panel: string
  element: { id: string; tittel?: string }
  /** Detaljkortet teksten står i, når den står i et. */
  detaljkort?: string
  felt: Sokefelt
  tekst: string
}

/**
 * Søkedokumentene for én side: navnet, kodene, komponentene og aliasene, og
 * alt innholdet i panelene — overskrifter, verdier, tabeller og fritekst —
 * sammen med tilleggstekstene, panel for panel. Referansene siden bruker, er
 * med som egne dokumenter.
 */
export function indekserSide(
  identitet: Sideidentitet,
  modell: Sidemodell,
  tillegg: readonly Tilleggstekst[] = [],
  konsentrasjon?: Konsentrasjonsskriver,
): Sokedokument[] {
  const side = { stoff: identitet.stoff, navn: identitet.navn }
  // Hver tekst én gang, i det sterkeste feltet den står i.
  const sett = new Set<string>()
  const identitetsdokumenter = (felt: Sokefelt, tekster: readonly string[] = []): Sokedokument[] =>
    tekster.flatMap((tekst) => {
      const nokkel = fold(tekst.trim())
      if (!nokkel || sett.has(nokkel)) return []
      sett.add(nokkel)
      return [{ sted: { side }, felt, tekst }]
    })
  const dokumenter: Sokedokument[] = [
    ...identitetsdokumenter('navn', [identitet.navn]),
    ...identitetsdokumenter('alias', identitet.aliaser),
  ]

  const perPanel = new Map<string, Sokedokument[]>()
  const iPanel = (panel: string) => perPanel.get(panel) ?? perPanel.set(panel, []).get(panel)!

  // Datakortene står i fast rekkefølge, resten i den rekkefølgen panelet har.
  const datakortplass = new Map<string, number>(DATAKORT.map((k, i) => [k.type, i]))
  for (const [panel, elementer] of modell.paneler) {
    const ordnet = [...elementer].sort(
      (a, b) => (datakortplass.get(a.elementtype) ?? 0) - (datakortplass.get(b.elementtype) ?? 0),
    )
    for (const element of ordnet) iPanel(panel).push(...elementdokumenter(side, element, konsentrasjon))
  }
  for (const { panel, element, detaljkort, felt, tekst } of tillegg) {
    const definisjon = panelFor(panel)
    if (!definisjon || !tekst.trim()) continue
    const sted = { side, panel: { nokkel: panel, tittel: definisjon.tittel }, element, ...(detaljkort && { detaljkort }) }
    iPanel(panel).push({ sted, felt, tekst })
  }
  for (const [, panel] of [...perPanel].sort(([a], [b]) => panelplass(a) - panelplass(b))) dokumenter.push(...panel)

  for (const { referanse } of modell.referanseliste) {
    dokumenter.push({ sted: { side }, felt: 'referanse', tekst: formaterReferanse(referanse) })
  }
  return dokumenter
}

function panelplass(nokkel: string): number {
  const plass = PANELREKKEFOLGE.indexOf(nokkel)
  return plass === -1 ? Number.MAX_SAFE_INTEGER : plass
}

/* --- Søket ---------------------------------------------------------------- */

/** Tegn på hver side av treffet i utdraget. */
const UTDRAGSLENGDE = 60

export interface Utdrag {
  /** Teksten, med `…` der den er kuttet. */
  tekst: string
  /** Treffene i utdraget, som [start, slutt). */
  treff: [number, number][]
}

export interface Soketreff {
  dokument: Sokedokument
  utdrag: Utdrag
  poeng: number
}

/** Et kort utdrag rundt det første treffet. */
export function utdrag(tekst: string, ord: readonly string[]): Utdrag {
  const flat = tekst.replace(/\s+/g, ' ').trim()
  const alle = treffIntervaller(flat, ord)
  const forste = alle[0]
  if (!forste) return { tekst: flat.slice(0, UTDRAGSLENGDE * 2), treff: [] }
  const start = Math.max(0, forste[0] - UTDRAGSLENGDE)
  const slutt = Math.min(flat.length, forste[1] + UTDRAGSLENGDE)
  const foran = start > 0 ? '…' : ''
  const bak = slutt < flat.length ? '…' : ''
  const flytt = foran.length - start
  return {
    tekst: `${foran}${flat.slice(start, slutt)}${bak}`,
    treff: alle
      .filter(([a, b]) => a >= start && b <= slutt)
      .map(([a, b]): [number, number] => [a + flytt, b + flytt]),
  }
}

/**
 * Dokumentene ferdige til å søkes i: teksten i hvert, slik søket
 * sammenligner den, og navnene og kodene til hver side. Lages én gang for et
 * sett dokumenter, så et søk per tastetrykk bare sammenligner.
 */
export interface Sokeindeks {
  dokumenter: readonly Sokedokument[]
  /** Teksten i hvert dokument, foldet og med mellomrommene slått sammen. */
  foldet: readonly string[]
  /** Navnenøkkelen til hvert dokument som sier hva siden er; tom for de andre. */
  nokler: readonly string[]
  /**
   * Navnet, koden, aliasene og komponentene til hver side, etter
   * {@link sidenokkel}: foldet, og med navnenøkkelen til hver.
   */
  identitet: ReadonlyMap<string, string>
}

export function lagSokeindeks(dokumenter: readonly Sokedokument[]): Sokeindeks {
  const foldet = dokumenter.map((d) => fold(d.tekst).replace(/\s+/g, ' ').trim())
  const nokler = dokumenter.map((d) => (IDENTITETSFELT.has(d.felt) ? navnenokkel(d.tekst) : ''))
  const identitet = new Map<string, string>()
  dokumenter.forEach((d, i) => {
    if (!IDENTITETSFELT.has(d.felt)) return
    const nokkel = sidenokkel(d.sted.side)
    identitet.set(nokkel, [identitet.get(nokkel), foldet[i], nokler[i]].filter(Boolean).join('\n'))
  })
  return { dokumenter, foldet, nokler, identitet }
}

/**
 * Indeksen uten sidene `skjul` sier ja til — stoffene som er arkivert eller
 * slettet. Den samme indeksen når ingen skjules, så søket ikke må regne om.
 */
export function utenSider<T extends Sokeindeks>(indeks: T, skjul: (stoff: string) => boolean): T {
  const behold = indeks.dokumenter.map((d) => !skjul(sidenokkel(d.sted.side)))
  if (behold.every(Boolean)) return indeks
  const velg = <V,>(liste: readonly V[]) => liste.filter((_, i) => behold[i])
  return {
    ...indeks,
    dokumenter: velg(indeks.dokumenter),
    foldet: velg(indeks.foldet),
    nokler: velg(indeks.nokler),
    identitet: new Map([...indeks.identitet].filter(([side]) => !skjul(side))),
  }
}

export interface Sokevalg {
  /** Flest treff. */
  maks?: number
  /**
   * Om ord som ikke står i dokumentet, kan stå i navnet eller koden til siden
   * det står på. Da finner «sertralin metabolisme» kortet «Metabolisme» på
   * siden om sertralin. Minst ett av ordene må stå i selve dokumentet.
   */
  sidekontekst?: boolean
}

/**
 * Hvor godt ordene treffer teksten; lavere er bedre: teksten er søket eller
 * begynner med det, ordene begynner et ord i teksten, eller de står inne i et.
 */
function treffkvalitet(foldet: string, ord: readonly string[], ordstart: ReadonlyMap<string, RegExp>): number {
  if (foldet.startsWith(ord.join(' '))) return 1
  return ord.every((o) => ordstart.get(o)!.test(foldet)) ? 2 : 3
}

/** Plasser mellom feltene, så feltet alltid teller mer enn hvor godt ordene treffer. */
const KVALITETSTRINN = 4

/**
 * Feltene der et eksakt treff er det beste treffet som finnes, uansett felt:
 * et eksakt alias er like godt som et eksakt navn eller en eksakt kode.
 */
const EKSAKTE_FELT: ReadonlySet<Sokefelt> = new Set(['navn', 'alias'])

/**
 * Poengene for et navn, en kode eller et alias sammenlignet på navnenøkkelen:
 * 0 når de er like og feltet er et av {@link EKSAKTE_FELT}, ellers som et
 * treff som begynner teksten. `null` når nøkkelen ikke begynner med søket.
 */
function nokkelpoeng(nokkel: string, sok: string, felt: Sokefelt): number | null {
  if (!sok || !nokkel.startsWith(sok)) return null
  return nokkel === sok && EKSAKTE_FELT.has(felt) ? 0 : VEKT[felt] * KVALITETSTRINN + 1
}

function finn(indeks: Sokeindeks, sporring: string, { maks = 50, sidekontekst = false }: Sokevalg): Soketreff[] {
  const ord = sokeord(sporring)
  if (ord.length === 0) return []
  const nokkel = navnenokkel(sporring)
  // Et ord som ikke står i dokumentet, kan stå i sidens navn slik det er skrevet, eller skrevet på en annen måte.
  const ordnokler = new Map(ord.map((o) => [o, navnenokkel(o)]))
  const iSiden = (side: string, o: string) => {
    const k = ordnokler.get(o)
    return side.includes(o) || (!!k && side.includes(k))
  }
  const ordstart = new Map(ord.map((o) => [o, new RegExp(`(^|[^\\p{L}\\p{N}])${escape(o)}`, 'u')]))
  const treff: Soketreff[] = []
  indeks.dokumenter.forEach((dokument, i) => {
    const foldet = indeks.foldet[i]!
    const iTeksten = ord.filter((o) => foldet.includes(o))
    const somNavn = nokkelpoeng(indeks.nokler[i]!, nokkel, dokument.felt)
    let iOrdene = iTeksten.length > 0
    if (iOrdene && iTeksten.length < ord.length) {
      const side = sidekontekst ? (indeks.identitet.get(sidenokkel(dokument.sted.side)) ?? '') : ''
      iOrdene = ord.every((o) => iTeksten.includes(o) || iSiden(side, o))
    }
    if (!iOrdene && somNavn === null) return
    const somTekst = iOrdene
      ? foldet === ord.join(' ') && EKSAKTE_FELT.has(dokument.felt)
        ? 0
        : VEKT[dokument.felt] * KVALITETSTRINN + treffkvalitet(foldet, iTeksten, ordstart)
      : Infinity
    // Utdraget lages først når treffet vises: et kort ord treffer det meste,
    // og bare de øverste treffene vises.
    let lest: Utdrag | undefined
    treff.push({
      dokument,
      get utdrag() {
        return (lest ??= utdrag(dokument.tekst, iTeksten))
      },
      poeng: Math.min(somTekst, somNavn ?? Infinity),
    })
  })
  return treff.sort((a, b) => a.poeng - b.poeng).slice(0, maks)
}

/**
 * Dokumentene der alle ordene i søket står, best først: treff i navn og kode
 * foran treff i fritekst, og treff som begynner teksten eller et ord foran
 * treff inne i et. Like gode treff står i dokumentenes rekkefølge.
 */
export function sok(dokumenter: readonly Sokedokument[], sporring: string, maks = 50): Soketreff[] {
  return finn(lagSokeindeks(dokumenter), sporring, { maks })
}

/**
 * Søket i hele kunnskapsbasen: det beste treffet på hvert sted — siden,
 * panelet eller kortet — best først. Ord kan også treffe navnet på siden
 * stedet står på (se {@link Sokevalg}).
 */
export function sokGlobalt(indeks: Sokeindeks, sporring: string, maks = 50): Soketreff[] {
  const beste = new Map<string, Soketreff>()
  for (const t of finn(indeks, sporring, { maks: Infinity, sidekontekst: true })) {
    const nokkel = stedsnokkel(t.dokument.sted)
    if (!beste.has(nokkel)) beste.set(nokkel, t)
    if (beste.size === maks) break
  }
  return [...beste.values()]
}

function escape(tekst: string): string {
  return tekst.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
