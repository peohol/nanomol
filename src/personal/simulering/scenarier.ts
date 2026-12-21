/**
 * Scenariene simuleringen kjører (docs/personal-simulering.md): hvert er et
 * fagmiljø med oppdiktede medarbeidere, en måte å planlegge på og en kalender,
 * laget for å prøve én side av fordelingen. Alle bygger på tilfeldige tall
 * med fast frø.
 */
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import type { AllocationSettings, IsoDate } from '@delt/personal/types'
import type { Planvalg } from './forlop'
import type { Tilfeldig } from './tilfeldig'
import { kalenderFor, regelsett, VANLIG_KALENDER, VANLIGE_VANER, type Kalendervalg, type Medarbeider, type Oppsett, type Vaner, type Verden } from './verden'

/** Simuleringen begynner en mandag. Tre år herfra inneholder skuddåret 2028 og tre årsskifter. */
export const START: IsoDate = '2027-01-04'
/** Ansatt «fra gammelt av»: lenge før simuleringen begynner. */
const FORTID: IsoDate = '2020-01-01'

export interface Scenario {
  id: string
  navn: string
  /** Hva scenariet prøver. */
  hva: string
  oppsett: Oppsett
  aar: number
  plan: Omit<Planvalg, 'rekkefolge'>
  folk: (rng: Tilfeldig, start: IsoDate, slutt: IsoDate) => Medarbeider[]
  kalender?: Partial<Kalendervalg>
  /** Avvik fra standardvektene i fordelingen. */
  fordeling?: Partial<AllocationSettings>
}

const BEGGE = [S.duty1, S.duty2]
const ALT = [S.duty1, S.duty2, S.referent]

function ny(id: string, kategori: string, kval: string[] = ALT, ekstra: Partial<Medarbeider> = {}, vaner: Partial<Vaner> = {}): Medarbeider {
  return {
    id,
    navn: `${kategori === 'lis' ? 'LIS' : 'Overlege'} ${id.slice(1)}`,
    ansatt: [{ fra: FORTID }],
    stilling: [{ fra: FORTID, kategori }],
    kvalifikasjoner: kval.map((statusId) => ({ statusId, fra: FORTID })),
    vaktandel: [],
    vaner: { ...VANLIGE_VANER, ...vaner },
    lange: [],
    ...ekstra,
  }
}

/** `nLis` LIS og `nOverleger` overleger, alle kvalifisert for alt, med litt ulike vaner. */
function gruppe(rng: Tilfeldig, nLis: number, nOverleger: number, vaner: Partial<Vaner> = {}): Medarbeider[] {
  const en = (id: string, kategori: string) => {
    const r = rng.gren(`vaner:${id}`)
    return ny(id, kategori, ALT, {}, { sommerferie: r.velg([3, 3, 4]), smaferie: 0.2 + 0.4 * r.tall(), mote: 0.06 + 0.08 * r.tall(), ...vaner })
  }
  return [...Array.from({ length: nLis }, (_, i) => en(`l${i + 1}`, 'lis')), ...Array.from({ length: nOverleger }, (_, i) => en(`o${i + 1}`, 'overlege'))]
}

const endre = (folk: Medarbeider[], id: string, f: (m: Medarbeider) => Partial<Medarbeider>): Medarbeider[] => folk.map((m) => (m.id === id ? { ...m, ...f(m) } : m))

/** Et realistisk, sammensatt fagmiljø: ulike vaktandeler, deltid, fast forskningsdag og ulike kvalifikasjoner. */
function blandet(rng: Tilfeldig): Medarbeider[] {
  let folk = gruppe(rng, 6, 6)
  folk = endre(folk, 'l2', () => ({ vaktandel: [{ fra: FORTID, prosent: 80 }] }))
  folk = endre(folk, 'l5', (m) => ({ vaktandel: [{ fra: FORTID, prosent: 80 }], vaner: { ...m.vaner, fasteDager: [{ ukedag: 4, statusId: S.away, andel: 0.95 }] } }))
  folk = endre(folk, 'l6', () => ({ kvalifikasjoner: [S.duty1, S.referent].map((statusId) => ({ statusId, fra: FORTID })) }))
  folk = endre(folk, 'o2', (m) => ({ vaner: { ...m.vaner, fasteDager: [{ ukedag: 2, statusId: S.research, andel: 0.9 }] } }))
  folk = endre(folk, 'o4', () => ({ vaktandel: [{ fra: FORTID, prosent: 60 }] }))
  folk = endre(folk, 'o6', () => ({ kvalifikasjoner: [S.duty2].map((statusId) => ({ statusId, fra: FORTID })) }))
  return folk
}

const VANLIG_PLAN: Scenario['plan'] = { periodeUker: 4, ledetidUker: 2, seneEndringer: true }

const dag = (start: IsoDate, uker: number) => addDays(start, uker * 7)

export const SCENARIER: Scenario[] = [
  {
    id: 'like',
    navn: 'Like medarbeidere',
    hva: 'Åtte LIS med samme vaktandel og like vaner. Alle skal ende på samme antall; avvikene viser fordelingens egen støy.',
    oppsett: 'standard',
    aar: 3,
    plan: VANLIG_PLAN,
    folk: (rng) => gruppe(rng, 8, 0),
  },
  {
    id: 'blandet',
    navn: 'Sammensatt fagmiljø',
    hva: 'Seks LIS og seks overleger med ulike vaktandeler (100, 80 og 60 %), deltid med fast fridag, fast forskningsdag og to som bare har én av vaktene. Grunnscenariet de andre sammenlignes med.',
    oppsett: 'standard',
    aar: 3,
    plan: VANLIG_PLAN,
    folk: blandet,
  },
  {
    id: 'pilot',
    navn: 'Pilotens oppsett med Referent',
    hva: 'Som det sammensatte fagmiljøet, men med flere statuser samme dag og Referent hver torsdag (§6.4–6.5), slik OUS Klinisk farmakologi har det.',
    oppsett: 'pilot',
    aar: 3,
    plan: VANLIG_PLAN,
    folk: (rng) => endre(blandet(rng), 'o1', () => ({ kvalifikasjoner: BEGGE.map((statusId) => ({ statusId, fra: FORTID })) })),
  },
  {
    id: 'ujevn',
    navn: 'Ujevn tilgjengelighet',
    hva: 'Fire av tolv har mye hjemmekontor og avspasering uten vaktfritak og er ledige under halvparten av dagene. De skal likevel ha like mange vakter som de andre over tid (§6.2).',
    oppsett: 'standard',
    aar: 3,
    plan: VANLIG_PLAN,
    folk: (rng) => {
      let folk = gruppe(rng, 6, 6)
      for (const id of ['l1', 'l2', 'o1', 'o2']) folk = endre(folk, id, (m) => ({ vaner: { ...m.vaner, hjemmekontor: 0.35, avspasering: 0.15 } }))
      return folk
    },
  },
  {
    id: 'moter',
    navn: 'Mange møter og undervisning',
    hva: 'Alle har møte eller undervisning nesten annenhver dag, med svarene Ja, Bare vakt 2 og Nei (§6.3). Prøver vaktvalget og dekningen når få er helt ledige.',
    oppsett: 'pilot',
    aar: 2,
    plan: VANLIG_PLAN,
    folk: (rng) => gruppe(rng, 5, 5, { mote: 0.3, undervisning: 0.12 }),
  },
  {
    id: 'fravaer',
    navn: 'Lange fravær og tilbakekomst',
    hva: 'Én har permisjon med vaktfritak i åtte måneder, én har hjemmekontor på heltid i fem måneder uten fritak, og én er borte tre måneder uten fritak. Den første skal ikke ta igjen noe, de to andre skal ta igjen gradvis.',
    oppsett: 'standard',
    aar: 3,
    plan: VANLIG_PLAN,
    folk: (rng, start) => {
      let folk = gruppe(rng, 6, 6)
      folk = endre(folk, 'l1', () => ({ lange: [{ fra: dag(start, 20), til: addDays(dag(start, 55), -1), statusId: S.away, fritak: true }] }))
      folk = endre(folk, 'l3', () => ({ lange: [{ fra: dag(start, 30), til: addDays(dag(start, 52), -1), statusId: S.homeOffice }] }))
      folk = endre(folk, 'o2', () => ({ lange: [{ fra: dag(start, 60), til: addDays(dag(start, 73), -1), statusId: S.away }] }))
      return folk
    },
  },
  {
    id: 'utskifting',
    navn: 'Nyansatte, sluttede og nye stillinger',
    hva: 'To slutter, tre begynner (én midt i en planperiode og først uten vaktkvalifikasjon), én går fra LIS til overlege, og én mister en kvalifikasjon. Nyansatte skal ikke ta igjen noe fra før de begynte.',
    oppsett: 'pilot',
    aar: 3,
    plan: VANLIG_PLAN,
    folk: (rng, start) => {
      let folk = gruppe(rng, 6, 5)
      folk = endre(folk, 'l1', () => ({ ansatt: [{ fra: FORTID, til: addDays(dag(start, 30), 2) }] }))
      folk = endre(folk, 'o1', () => ({ ansatt: [{ fra: FORTID, til: addDays(dag(start, 80), -1) }] }))
      folk = endre(folk, 'l2', () => ({ stilling: [{ fra: FORTID, kategori: 'lis' }, { fra: dag(start, 60), kategori: 'overlege' }] }))
      folk = endre(folk, 'o3', () => ({ kvalifikasjoner: [{ statusId: S.duty1, fra: FORTID, til: addDays(dag(start, 45), 1) }, { statusId: S.duty2, fra: FORTID }, { statusId: S.referent, fra: FORTID }] }))
      const nyansatt = (id: string, uke: number, vaktFraUke: number) =>
        ny(id, 'lis', [], {
          ansatt: [{ fra: addDays(dag(start, uke), 2) }],
          stilling: [{ fra: FORTID, kategori: 'lis' }],
          kvalifikasjoner: [{ statusId: S.referent, fra: addDays(dag(start, uke), 2) }, ...BEGGE.map((statusId) => ({ statusId, fra: dag(start, vaktFraUke) }))],
        })
      return [...folk, nyansatt('l7', 26, 34), nyansatt('l8', 40, 40), nyansatt('l9', 90, 98)]
    },
  },
  {
    id: 'underbemannet',
    navn: 'Underbemanning',
    hva: 'Bare fem medarbeidere til to vakter hver dag, med ferie og fravær. Prøver at dekningen er høyest mulig og at belastningen fordeles jevnt når alle må ta mye.',
    oppsett: 'standard',
    aar: 2,
    plan: VANLIG_PLAN,
    folk: (rng) => gruppe(rng, 3, 2),
  },
  {
    id: 'overstyring',
    navn: 'Tilfeldige manuelle overstyringer',
    hva: 'Planleggeren gir hver åttende vakt til en annen etter at forslaget er godtatt. Skjevhetene overstyringene gir, skal jevnes ut i senere planer.',
    oppsett: 'standard',
    aar: 3,
    plan: { ...VANLIG_PLAN, overstyring: { andel: 0.125 } },
    folk: blandet,
  },
  {
    id: 'systematisk',
    navn: 'Systematisk overstyring',
    hva: 'Én medarbeider (L1) får gitt bort halvparten av vaktene sine hver gang. Fordelingen skal kompensere, innenfor grensen for ekstra utjevning i én plan.',
    oppsett: 'standard',
    aar: 3,
    plan: { ...VANLIG_PLAN, overstyring: { andel: 0.5, fra: 'l1' } },
    folk: (rng) => gruppe(rng, 6, 6),
  },
  ...[1, 2, 8, 13, 26].map(
    (uker): Scenario => ({
      id: `periode${uker}`,
      navn: `Planperioder på ${uker} ${uker === 1 ? 'uke' : 'uker'}`,
      hva: `Det sammensatte fagmiljøet planlagt i perioder på ${uker} ${uker === 1 ? 'uke' : 'uker'} i stedet for 4. Viser om mange korte perioder gir samme rettferdighet som få lange.`,
      oppsett: 'standard',
      aar: 3,
      plan: { periodeUker: uker, ledetidUker: Math.min(2, uker), seneEndringer: true },
      folk: blandet,
    }),
  ),
  {
    id: 'kjent',
    navn: 'Alt kjent på forhånd',
    hva: 'Det sammensatte fagmiljøet uten sene endringer: hele kalenderen er kjent når planene lages. Skiller virkningen av sene endringer fra fordelingen selv.',
    oppsett: 'standard',
    aar: 3,
    plan: { ...VANLIG_PLAN, seneEndringer: false },
    folk: blandet,
  },
  {
    id: 'liten',
    navn: 'Lite fagmiljø',
    hva: 'To LIS og to overleger. Små tall gjør avrunding og ferieavvikling merkbar.',
    oppsett: 'pilot',
    aar: 3,
    plan: VANLIG_PLAN,
    folk: (rng) => gruppe(rng, 2, 2),
  },
  {
    id: 'stor',
    navn: 'Stort fagmiljø',
    hva: 'Ti LIS og ti overleger. Prøver tidsbruk og om fordelingen holder seg jevn når hver har få vakter.',
    oppsett: 'pilot',
    aar: 2,
    plan: VANLIG_PLAN,
    folk: (rng) => gruppe(rng, 10, 10),
  },
]

export const scenario = (id: string): Scenario => {
  const s = SCENARIER.find((x) => x.id === id)
  if (!s) throw new Error(`Ukjent scenario: ${id}. Kjente: ${SCENARIER.map((x) => x.id).join(', ')}`)
  return s
}

/** Verdenen for scenariet og frøet: medarbeiderne og hele kalenderen deres. */
export function lagVerden(s: Scenario, rng: Tilfeldig): Verden {
  const start = START
  const slutt = addDays(start, s.aar * 364 - 1)
  const medarbeidere = s.folk(rng.gren('folk'), start, slutt)
  const valg = { ...VANLIG_KALENDER, ...s.kalender }
  const kalender = rng.gren('kalender')
  return {
    oppsett: s.oppsett,
    regler: regelsett(s.oppsett, s.fordeling),
    start,
    slutt,
    medarbeidere,
    registreringer: medarbeidere.flatMap((m) => kalenderFor(m, start, slutt, kalender, valg, s.oppsett)),
  }
}
