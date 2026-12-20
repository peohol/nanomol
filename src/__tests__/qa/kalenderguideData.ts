/**
 * Det syntetiske laboratoriet kalenderveiledningen viser (`kalenderguide.ts`):
 * et eget fagmiljø i det lokale testmiljøet, ikke et testmiljø, med de samme
 * innstillingene som piloten (pilotmigrasjonene kjøres på nytt med nøkkelen til
 * dette fagmiljøet), oppdiktede kolleger som er medlemmer og dermed
 * medarbeidere i kalenderen, noen registreringer rundt i dag og et par felles
 * aktiviteter. Ingenting er hentet fra produksjonen.
 *
 * Datoene følger i dag, men det veiledningen legger inn (statuser, ferie,
 * aktiviteter og gjentakelser), havner i eksempeluka (`eksempeluka()`): en
 * vanlig arbeidsuke uten helligdager, så veiledningen kan lages hele året,
 * også i jule- og påskeukene.
 *
 * Alt lages bare når det mangler, og registreringene, seriene og
 * aktivitetene i fagmiljøet, og visningsvalgene og varslene til den som viser
 * veiledningen, lages på nytt hver gang, så bildene blir de samme
 * fra kjøring til kjøring (bortsett fra datoene, som følger i dag).
 */
import { randomBytes } from 'node:crypto'
import { addDays, diffDays, holidayName, startOfWeek, todayIn } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { startportSql } from '../../faginnhold/migrasjonshistorikk'
import { lokalSql, sikreTestkonto, type Status } from './lokalmiljo'
import { kjorMigrasjon, kjorMigrasjonsblokk } from './personalhjelp'

export const LABORATORIET = { nokkel: 'kalenderveiledning', navn: 'Eksempellaboratoriet' } as const
const GRUNN = 'Lokal kjøring: kalenderveiledningen (syntetisk)'
const PILOTNOKKEL = "'ous-klinisk-farmakologi'"
const PILOTMIGRASJONENE = [
  'personal_pilot_klinisk_farmakologi',
  'personal_pilot_aktiviteter',
  'personal_pilot_trinn_b',
  'personal_kalenderabonnement_aktivering',
  'personal_pilot_referent',
  'personal_pilot_flere_statuser',
  'personal_ferie_aktivering',
]
/** Møte med vaktvalget (#878) kom i piloten etter de fire første migrasjonene over og før Referent. */
const MOTE_ETTER = 4

type Stilling = 'LIS' | 'Overlege'

interface Person {
  brukernavn: string
  navn: [string, string]
  stilling: Stilling
  /** Vaktene og oppgavene personen er kvalifisert for. */
  vakter: ('vakt1' | 'vakt2' | 'referent')[]
}

/** Den som logger inn og viser veiledningen, som i innloggingsguiden. */
export const DEG: Person = { brukernavn: 'testo', navn: ['Testo', 'Testesen'], stilling: 'LIS', vakter: ['vakt1'] }

/** Kollegene, oppdiktede. */
const KOLLEGER: Person[] = [
  { brukernavn: 'guide-alma', navn: ['Alma', 'Berg'], stilling: 'Overlege', vakter: ['vakt1', 'vakt2'] },
  { brukernavn: 'guide-jonas', navn: ['Jonas', 'Vik'], stilling: 'LIS', vakter: ['vakt1', 'referent'] },
  { brukernavn: 'guide-ingrid', navn: ['Ingrid', 'Dahl'], stilling: 'Overlege', vakter: ['vakt1', 'vakt2'] },
  { brukernavn: 'guide-henrik', navn: ['Henrik', 'Lund'], stilling: 'LIS', vakter: ['vakt1'] },
  { brukernavn: 'guide-sara', navn: ['Sara', 'Moe'], stilling: 'LIS', vakter: ['vakt1'] },
  { brukernavn: 'guide-erik', navn: ['Erik', 'Strand'], stilling: 'Overlege', vakter: ['vakt1', 'vakt2'] },
  { brukernavn: 'guide-nora', navn: ['Nora', 'Holm'], stilling: 'LIS', vakter: ['vakt1'] },
]

const ALLE = [DEG, ...KOLLEGER]
/** Lokal administrator i laboratoriet; legger også inn de felles aktivitetene og er ferieansvarlig. */
const ADMINISTRATOR = 'guide-alma'

type Andre = [string, number, string][]

/**
 * Fravær og arbeid andre steder, som `[brukernavn, ukedag (0 = mandag), status]`:
 * forrige uke, denne uka, eksempeluka og uka etter den. Ukene mellom denne og
 * eksempeluka har bare vakter.
 */
const ANDRE_STATUSER: [Andre, Andre, Andre, Andre] = [
  [['guide-alma', 2, 'forskning'], ['guide-nora', 0, 'borte'], ['guide-erik', 4, 'hjemmekontor']],
  [['guide-alma', 3, 'forskning'], ['guide-ingrid', 2, 'undervisning'], ['guide-sara', 4, 'opplaering'], ['guide-nora', 1, 'hjemmekontor'], ['guide-jonas', 0, 'referent']],
  [['guide-henrik', 0, 'ferie'], ['guide-henrik', 1, 'ferie'], ['guide-henrik', 2, 'ferie'], ['guide-henrik', 3, 'avspasering'], ['guide-henrik', 4, 'avspasering'], ['guide-erik', 1, 'hjemmekontor'], ['guide-alma', 0, 'forskning']],
  [['guide-ingrid', 0, 'ferie'], ['guide-ingrid', 1, 'ferie'], ['guide-sara', 2, 'onske-fri'], ['guide-jonas', 3, 'undervisning']],
]

/** Ønsket om fri du legger inn i veiledningen, og som blir godkjent: ukedagene (0 = mandag) i eksempeluka. */
export const FERIEN = [3, 4] as const
/**
 * Dagene du legger inn noe på i veiledningen (0 = mandag), i eksempeluka og
 * uka etter: de holdes fri for dine vakter, så mandagen er den eneste med vakt.
 */
const DINE_DAGER = [1, 2, 3, 4] as const
const LEDIG = 'ledig'

/** Fra mandag til fredag uten helligdager, som i pilotens arbeidskalender. */
const arbeidsuke = (mandag: IsoDate) => [0, 1, 2, 3, 4].every((d) => !holidayName(addDays(mandag, d), 'no'))

/**
 * Uka veiledningen legger inn statuser, ferie og aktiviteter i: den første
 * uka etter denne som, med de to neste, er vanlige arbeidsuker, og der den
 * første søndagen og den siste mandagen er i samme måned, så de tre onsdagene
 * i gjentakelsen står i samme månedsvisning. Som oftest neste uke; ellers
 * hoppes det over ukene med helligdager.
 */
export function eksempeluka(iDag: IsoDate): IsoDate {
  const neste = addDays(startOfWeek(iDag), 7)
  for (let m = neste; diffDays(neste, m) < 366; m = addDays(m, 7)) {
    const enManed = addDays(m, 6).slice(0, 7) === addDays(m, 14).slice(0, 7)
    if (enManed && [0, 7, 14].every((d) => arbeidsuke(addDays(m, d)))) return m
  }
  throw new Error(`Fant ingen eksempeluke etter ${iDag}.`)
}

/**
 * Planen for uka som begynner `mandag`, uke nummer `nr` i turen: for hver
 * person statusen mandag til fredag (`null`: til stede uten status). Først
 * fraværet og arbeidet andre steder (`andre`), så får hver arbeidsdag Vakt 1
 * og Vakt 2 etter tur blant dem som er kvalifisert og ledige. Helligdagene
 * står tomme, og `ledig` (ukedagene) er dine dager uten vakt.
 */
function ukeplan(mandag: IsoDate, nr: number, andre: Andre, ledig: readonly number[]): Record<string, (string | null)[]> {
  const plan: Record<string, (string | null)[]> = Object.fromEntries(ALLE.map((p) => [p.brukernavn, [null, null, null, null, null]]))
  const fri = [0, 1, 2, 3, 4].filter((d) => holidayName(addDays(mandag, d), 'no'))
  for (const [hvem, dag, status] of andre) plan[hvem]![dag] = status
  // Helligdagene, og dagene du legger inn noe i veiledningen, holdes fri for vakter.
  for (const d of fri) for (const p of ALLE) plan[p.brukernavn]![d] = LEDIG
  for (const d of ledig) plan[DEG.brukernavn]![d] = LEDIG
  const tur = { vakt1: nr * 5, vakt2: nr * 5 }
  for (let dag = 0; dag < 5; dag++)
    for (const vakt of ['vakt2', 'vakt1'] as const) {
      // Vakt 2 går til overlegene, Vakt 1 til LIS-ene.
      const kandidater = ALLE.filter((p) => p.vakter.includes(vakt) && (vakt === 'vakt2' || p.stilling === 'LIS'))
      for (let forsok = 0; forsok < kandidater.length; forsok++) {
        const p = kandidater[tur[vakt]++ % kandidater.length]!
        if (plan[p.brukernavn]![dag] === null) {
          plan[p.brukernavn]![dag] = vakt
          break
        }
      }
    }
  for (const d of ledig) plan[DEG.brukernavn]![d] = null
  for (const d of fri) for (const p of ALLE) plan[p.brukernavn]![d] = null
  return plan
}

const sql = (s: Status, q: string) => lokalSql(s, `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); ${q}; commit;`)
const verdi = (s: Status, q: string) => lokalSql(s, q).split('\n').find((l) => l.trim() !== '') ?? ''

/** Fagmiljøet, ikke testmiljø, åpent for medlemmer, med `admin` som medlem og lokal administrator. */
function sikreFagmiljoet(s: Status, admin: string): string {
  const finnes = verdi(s, `select id from public.fagmiljoer where nokkel = '${LABORATORIET.nokkel}'`)
  if (finnes) return finnes
  return lokalSql(
    s,
    `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true); ${startportSql(LABORATORIET.nokkel)}
     with f as (insert into public.fagmiljoer (nokkel, navn, apent_for_medlemmer) values ('${LABORATORIET.nokkel}', '${LABORATORIET.navn}', true) returning id),
          m as (insert into public.medlemskap (bruker_id, fagmiljo_id) select '${admin}', id from f),
          a as (insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id) select '${admin}', id from f)
     select id from f; commit;`,
  )
    .split('\n')
    .find((l) => /^[0-9a-f-]{36}$/.test(l))!
}

/** Kontoen med fagmiljøet som eneste, primære medlemskap, og med stillingen. */
function sikreMedlemskap(s: Status, fagmiljo: string, id: string, p: Person) {
  sql(
    s,
    `update public.profiles set stilling_id = (select id from public.stillinger where navn = '${p.stilling}') where id = '${id}';
     update public.medlemskap set primaer = false where bruker_id = '${id}' and fagmiljo_id <> '${fagmiljo}';
     update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = '${id}' and fagmiljo_id <> '${fagmiljo}' and status <> 'deaktivert';
     insert into public.medlemskap (bruker_id, fagmiljo_id, primaer) select '${id}', '${fagmiljo}', true
       where not exists (select 1 from public.medlemskap where bruker_id = '${id}' and fagmiljo_id = '${fagmiljo}' and status = 'aktiv');
     update public.medlemskap set primaer = true where bruker_id = '${id}' and fagmiljo_id = '${fagmiljo}' and status = 'aktiv'`,
  )
}

export interface Laboratoriet {
  fagmiljo: string
  /** Kontoen og passordet veiledningen logger inn med. */
  deg: { id: string; brukernavn: string; passord: string }
  iDag: IsoDate
  /** Mandagen i eksempeluka (`eksempeluka()`). */
  eksempeluka: IsoDate
  /** Kontoen til den lokale administratoren, som også er ferieansvarlig. */
  administrator: string
}

/** Bygger (eller frisker opp) laboratoriet og gir det veiledningen trenger. */
export async function byggLaboratoriet(s: Status): Promise<Laboratoriet> {
  const iDag = todayIn('Europe/Oslo')
  /** Planen begynner forrige uke og går til og med uka etter eksempeluka. */
  const forste = addDays(startOfWeek(iDag), -7)
  const eksempel = eksempeluka(iDag)
  const siste = addDays(eksempel, 7)
  /** Medarbeiderne og kvalifikasjonene gjelder fra årets begynnelse, eller fra forrige uke om den er i fjor. */
  const gjelderFra = [`${iDag.slice(0, 4)}-01-01`, forste].sort()[0]!
  const passord = randomBytes(18).toString('base64url')
  const ider: Record<string, string> = {}
  for (const p of ALLE) ider[p.brukernavn] = await sikreTestkonto(s, p.brukernavn, p === DEG ? passord : randomBytes(18).toString('base64url'), p.navn)
  const fagmiljo = sikreFagmiljoet(s, ider[ADMINISTRATOR]!)
  for (const p of ALLE) sikreMedlemskap(s, fagmiljo, ider[p.brukernavn]!, p)

  // Pilotens oppsett, statuser og brytere, i dette fagmiljøet og i samme rekkefølge som i piloten.
  const pilot = (m: string) => kjorMigrasjon(s, m, { [PILOTNOKKEL]: `'${LABORATORIET.nokkel}'` })
  for (const m of PILOTMIGRASJONENE.slice(0, MOTE_ETTER)) pilot(m)
  // Møte med «Kan du ha vakt denne dagen?» (#878) fikk bare fagmiljøene som fantes da migrasjonen ble kjørt, også piloten.
  // Den må stå før flere statuser per dag, som gir Møte kombinasjonene.
  kjorMigrasjonsblokk(s, 'personal_mote_vaktvalg', 'mote')
  for (const m of PILOTMIGRASJONENE.slice(MOTE_ETTER)) pilot(m)
  const tilstand = verdi(s, `select tilstand from public.funksjonsbrytere where funksjon = 'personal-aktiviteter' and fagmiljo_id = '${fagmiljo}'`)
  if (tilstand !== 'på') throw new Error(`Aktivitetene står på «${tilstand}» i ${LABORATORIET.navn}; pilotmigrasjonene virket ikke.`)
  // Veiledningen lager kalenderabonnementet selv; et fra en tidligere kjøring fjernes.
  sql(s, `delete from personal.kalenderabonnementer where fagmiljo_id = '${fagmiljo}'`)

  const medarbeider = (bruker: string) =>
    verdi(s, `select m.id from personal.medarbeidere m where m.fagmiljo_id = '${fagmiljo}' and m.bruker_id = '${bruker}'`)
  const mid: Record<string, string> = Object.fromEntries(ALLE.map((p) => [p.brukernavn, medarbeider(ider[p.brukernavn]!)]))
  for (const [b, m] of Object.entries(mid)) if (!m) throw new Error(`${b} ble ikke medarbeider i ${LABORATORIET.navn}.`)
  // Medlemmene ble medarbeidere i dag; i laboratoriet har de vært der hele året, så forrige uke også har en plan.
  // Utløseren som ellers holder tidligere dager fast, står av for akkurat dette.
  sql(
    s,
    `set local session_replication_role = replica;
     update personal.medarbeiderperioder set fra = '${gjelderFra}' where fra > '${gjelderFra}'
       and medarbeider_id in (select id from personal.medarbeidere where fagmiljo_id = '${fagmiljo}')`,
  )

  /** Oppsettet som gjelder datoen, eller det første om datoen er før det. */
  const versjon = (dato: IsoDate) =>
    `(select coalesce(max(versjon) filter (where gjelder_fra <= '${dato}'), min(versjon)) from personal.oppsett where fagmiljo_id = '${fagmiljo}')`
  const rader: string[] = []
  for (let nr = 0, mandag = forste; mandag <= siste; nr++, mandag = addDays(mandag, 7)) {
    // Eksempeluka og uka etter er alltid uke 2 og 3 i turen, så de har den samme planen hver gang.
    const mal = nr < 2 ? nr : mandag === eksempel ? 2 : mandag === siste ? 3 : undefined
    const plan = ukeplan(mandag, mal ?? nr, mal === undefined ? [] : ANDRE_STATUSER[mal]!, mandag >= eksempel ? DINE_DAGER : [])
    for (const [b, dager] of Object.entries(plan))
      dager.forEach((status, d) => {
        if (status) rader.push(`('${fagmiljo}', '${mid[b]}', '${addDays(mandag, d)}', '${status}', ${versjon(addDays(mandag, d))})`)
      })
  }
  const kvalifikasjoner = ALLE.flatMap((p) => p.vakter.map((v) => `('${mid[p.brukernavn]}', '${v}', '${gjelderFra}')`))
  sql(
    s,
    `set local personal.rydder_aktiviteter = 'ja';
     delete from personal.feriebeskjeder where fagmiljo_id = '${fagmiljo}';
     delete from personal.feriesaker where fagmiljo_id = '${fagmiljo}';
     delete from personal.ferievedtak where fagmiljo_id = '${fagmiljo}';
     delete from personal.ferievurderinger where fagmiljo_id = '${fagmiljo}';
     delete from personal.aktivitetslogg where fagmiljo_id = '${fagmiljo}';
     delete from personal.aktivitetsserier where fagmiljo_id = '${fagmiljo}';
     delete from personal.oppforinger where fagmiljo_id = '${fagmiljo}';
     delete from personal.statusserier where fagmiljo_id = '${fagmiljo}';
     delete from personal.paaminnelser where fagmiljo_id = '${fagmiljo}';
     delete from public.brukerinnstillinger where bruker_id = '${ider[DEG.brukernavn]}';
     delete from public.pushabonnementer where bruker_id = '${ider[DEG.brukernavn]}';
     delete from personal.kvalifikasjoner where medarbeider_id in (select id from personal.medarbeidere where fagmiljo_id = '${fagmiljo}');
     insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ${kvalifikasjoner.join(', ')};
     insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${fagmiljo}', '${addDays(siste, 6)}')
       on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til;
     insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ${rader.join(', ')}`,
  )

  // Felles aktiviteter, lagt inn av administratoren gjennom det samme kallet appen bruker.
  const tirsdag = addDays(startOfWeek(iDag), 1)
  const aktiviteter = [
    { tittel: 'Fagmøte', kategori: 'mote', start: tirsdag, fra: 8 * 60 + 30, til: 9 * 60 + 15, beskrivelse: 'Gjennomgang av ukens analyser.', regel: { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'aldri' } } },
    { tittel: 'Felleslunsj', kategori: 'sosialt', start: addDays(eksempel, 3), fra: 11 * 60 + 30, til: 13 * 60, beskrivelse: 'I kantina.' },
    { tittel: 'Levere timelister', kategori: 'paaminnelse', start: addDays(startOfWeek(iDag), 4) },
  ]
  for (const a of aktiviteter) {
    const aktivitet = { beskrivelse: null, dager: 1, fra: null, til: null, regel: null, malgruppe: { type: 'alle' }, ...a }
    sql(
      s,
      `select set_config('request.jwt.claims', '{"sub":"${ider[ADMINISTRATOR]}","role":"authenticated"}', true);
       select public.personal_opprett_aktivitet('${fagmiljo}', $j$${JSON.stringify(aktivitet)}$j$::jsonb)`,
    )
  }
  return { fagmiljo, deg: { id: ider[DEG.brukernavn]!, brukernavn: DEG.brukernavn, passord }, iDag, eksempeluka: eksempel, administrator: ider[ADMINISTRATOR]! }
}

/**
 * Den ferieansvarlige (administratoren) godkjenner ønsket om fri som begynner
 * `fra`, med de samme kallene som fanen Ferie: utpekingen, den foreløpige
 * vurderingen og den samlede bekreftelsen. Medarbeideren får beskjeden på
 * forsiden og haken i kalenderen, som når en ekte ferieansvarlig gjør det.
 */
export function godkjennOnsket(s: Status, lab: Laboratoriet, fra: IsoDate): void {
  const f = lab.fagmiljo
  const medarbeider = (bruker: string) => `(select id from personal.medarbeidere where fagmiljo_id = '${f}' and bruker_id = '${bruker}')`
  sql(
    s,
    `select set_config('request.jwt.claims', '{"sub":"${lab.administrator}","role":"authenticated"}', true);
     select public.personal_sett_ferieansvarlig('${f}', ${medarbeider(lab.administrator)}, true);
     create temp table guide_vurdering on commit drop as
       select public.personal_vurder_ferie('${f}', (o ->> 'medarbeider')::uuid, o ->> 'art', (o ->> 'fra')::date, (o ->> 'til')::date,
                jsonb_build_array(jsonb_build_object('fra', o ->> 'fra', 'til', o ->> 'til', 'vurdering', 'godkjenn')), null) as v
       from jsonb_array_elements(public.personal_ferie('${f}') -> 'onsker') o
       where o ->> 'medarbeider' = ${medarbeider(lab.deg.id)}::text and o ->> 'art' = 'onske' and o ->> 'fra' = '${fra}';
     select public.personal_bekreft_ferie('${f}', gen_random_uuid(),
       (select jsonb_agg(jsonb_build_object('id', v ->> 'id', 'revisjon', (v ->> 'revisjon')::int)) from guide_vurdering))`,
  )
  const godkjent = verdi(s, `select count(*) from personal.feriegodkjenninger where fagmiljo_id = '${f}' and medarbeider_id = ${medarbeider(lab.deg.id)}`)
  if (godkjent === '0') throw new Error(`Ønsket om fri fra ${fra} ble ikke godkjent.`)
}
