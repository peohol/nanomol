/**
 * Det syntetiske laboratoriet kalenderveiledningen viser (`kalenderguide.ts`):
 * et eget fagmiljø i det lokale testmiljøet, ikke et testmiljø, med de samme
 * innstillingene som piloten (pilotmigrasjonene kjøres på nytt med nøkkelen til
 * dette fagmiljøet), oppdiktede kolleger som er medlemmer og dermed
 * medarbeidere i kalenderen, noen registreringer rundt i dag og et par felles
 * aktiviteter. Ingenting er hentet fra produksjonen.
 *
 * Alt lages bare når det mangler, og registreringene, seriene og
 * aktivitetene i fagmiljøet, og visningsvalgene og varslene til den som viser
 * veiledningen, lages på nytt hver gang, så bildene blir de samme
 * fra kjøring til kjøring (bortsett fra datoene, som følger i dag).
 */
import { randomBytes } from 'node:crypto'
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { startportSql } from '../../faginnhold/migrasjonshistorikk'
import { lokalSql, sikreTestkonto, type Status } from './lokalmiljo'
import { kjorMigrasjon } from './personalhjelp'

export const LABORATORIET = { nokkel: 'kalenderveiledning', navn: 'Eksempellaboratoriet' } as const
const GRUNN = 'Lokal kjøring: kalenderveiledningen (syntetisk)'
const PILOTNOKKEL = "'ous-klinisk-farmakologi'"
const PILOTMIGRASJONENE = ['personal_pilot_klinisk_farmakologi', 'personal_pilot_aktiviteter', 'personal_pilot_trinn_b', 'personal_kalenderabonnement_aktivering']

type Stilling = 'LIS' | 'Overlege'

interface Person {
  brukernavn: string
  navn: [string, string]
  stilling: Stilling
  /** Vaktene personen er kvalifisert for. */
  vakter: ('vakt1' | 'vakt2')[]
}

/** Den som logger inn og viser veiledningen, som i innloggingsguiden. */
export const DEG: Person = { brukernavn: 'testo', navn: ['Testo', 'Testesen'], stilling: 'LIS', vakter: ['vakt1'] }

/** Kollegene, oppdiktede. */
const KOLLEGER: Person[] = [
  { brukernavn: 'guide-alma', navn: ['Alma', 'Berg'], stilling: 'Overlege', vakter: ['vakt1', 'vakt2'] },
  { brukernavn: 'guide-jonas', navn: ['Jonas', 'Vik'], stilling: 'LIS', vakter: ['vakt1'] },
  { brukernavn: 'guide-ingrid', navn: ['Ingrid', 'Dahl'], stilling: 'Overlege', vakter: ['vakt1', 'vakt2'] },
  { brukernavn: 'guide-henrik', navn: ['Henrik', 'Lund'], stilling: 'LIS', vakter: ['vakt1'] },
  { brukernavn: 'guide-sara', navn: ['Sara', 'Moe'], stilling: 'LIS', vakter: ['vakt1'] },
  { brukernavn: 'guide-erik', navn: ['Erik', 'Strand'], stilling: 'Overlege', vakter: ['vakt1', 'vakt2'] },
  { brukernavn: 'guide-nora', navn: ['Nora', 'Holm'], stilling: 'LIS', vakter: ['vakt1'] },
]

const ALLE = [DEG, ...KOLLEGER]
/** Lokal administrator i laboratoriet; legger også inn de felles aktivitetene. */
const ADMINISTRATOR = 'guide-alma'

/** Fravær og arbeid andre steder, som `[brukernavn, ukedag (0 = mandag), status]` per uke i planen. */
const ANDRE_STATUSER: [string, number, string][][] = [
  [['guide-alma', 2, 'forskning'], ['guide-nora', 0, 'borte'], ['guide-erik', 4, 'hjemmekontor']],
  [['guide-alma', 3, 'forskning'], ['guide-ingrid', 2, 'undervisning'], ['guide-sara', 4, 'opplaering'], ['guide-nora', 1, 'hjemmekontor'], ['guide-jonas', 0, 'referent']],
  [['guide-henrik', 0, 'ferie'], ['guide-henrik', 1, 'ferie'], ['guide-henrik', 2, 'ferie'], ['guide-henrik', 3, 'avspasering'], ['guide-henrik', 4, 'avspasering'], ['guide-erik', 1, 'hjemmekontor'], ['guide-alma', 0, 'forskning']],
  [['guide-ingrid', 0, 'ferie'], ['guide-ingrid', 1, 'ferie'], ['guide-sara', 2, 'onske-fri'], ['guide-jonas', 3, 'undervisning']],
]

/** Ferien du legger inn i veiledningen: dagene i uke `uke` av planen (0 er forrige uke). */
export const FERIEN = { uke: 2, dager: [3, 4] } as const
const LEDIG = 'ledig'

/** Ukene med plan, fra forrige uke: forrige, denne og de to neste. Planen er publisert til og med den siste. */
const UKER = ANDRE_STATUSER.length

/**
 * Ukeplanen rundt i dag: for hver person statusen mandag til fredag i uke
 * `uke` av planen (`null`: til stede uten status). Først fraværet og arbeidet
 * andre steder, så får hver dag Vakt 1 og Vakt 2 etter tur blant dem som er
 * kvalifisert og ledige.
 */
function ukeplan(uke: number): Record<string, (string | null)[]> {
  const plan: Record<string, (string | null)[]> = Object.fromEntries(ALLE.map((p) => [p.brukernavn, [null, null, null, null, null]]))
  for (const [hvem, dag, status] of ANDRE_STATUSER[uke]!) plan[hvem]![dag] = status
  // Dagene du legger inn ferie i veiledningen, holdes fri for vakter.
  const ledig = uke === FERIEN.uke ? FERIEN.dager : []
  for (const d of ledig) plan[DEG.brukernavn]![d] = LEDIG
  const tur = { vakt1: uke * 5, vakt2: uke * 5 }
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
}

/** Bygger (eller frisker opp) laboratoriet og gir det veiledningen trenger. */
export async function byggLaboratoriet(s: Status): Promise<Laboratoriet> {
  const iDag = todayIn('Europe/Oslo')
  /** Medarbeiderne og kvalifikasjonene gjelder fra årets begynnelse. */
  const aaretsStart = `${iDag.slice(0, 4)}-01-01`
  const passord = randomBytes(18).toString('base64url')
  const ider: Record<string, string> = {}
  for (const p of ALLE) ider[p.brukernavn] = await sikreTestkonto(s, p.brukernavn, p === DEG ? passord : randomBytes(18).toString('base64url'), p.navn)
  const fagmiljo = sikreFagmiljoet(s, ider[ADMINISTRATOR]!)
  for (const p of ALLE) sikreMedlemskap(s, fagmiljo, ider[p.brukernavn]!, p)

  // Pilotens oppsett, statuser og brytere (til og med trinn B), i dette fagmiljøet.
  for (const m of PILOTMIGRASJONENE) kjorMigrasjon(s, m, { [PILOTNOKKEL]: `'${LABORATORIET.nokkel}'` })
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
     update personal.medarbeiderperioder set fra = '${aaretsStart}' where fra > '${aaretsStart}'
       and medarbeider_id in (select id from personal.medarbeidere where fagmiljo_id = '${fagmiljo}')`,
  )

  const forste = addDays(startOfWeek(iDag), -7)
  const versjon = verdi(s, `select max(versjon) from personal.oppsett where fagmiljo_id = '${fagmiljo}'`)
  const rader: string[] = []
  for (let uke = 0; uke < UKER; uke++) {
    const plan = ukeplan(uke)
    for (const [b, dager] of Object.entries(plan))
      dager.forEach((status, d) => {
        if (status) rader.push(`('${fagmiljo}', '${mid[b]}', '${addDays(forste, uke * 7 + d)}', '${status}', ${versjon})`)
      })
  }
  const kvalifikasjoner = ALLE.flatMap((p) => p.vakter.map((v) => `('${mid[p.brukernavn]}', '${v}', '${aaretsStart}')`))
  sql(
    s,
    `set local personal.rydder_aktiviteter = 'ja';
     delete from personal.aktivitetslogg where fagmiljo_id = '${fagmiljo}';
     delete from personal.aktivitetsserier where fagmiljo_id = '${fagmiljo}';
     delete from personal.oppforinger where fagmiljo_id = '${fagmiljo}';
     delete from personal.statusserier where fagmiljo_id = '${fagmiljo}';
     delete from personal.paaminnelser where fagmiljo_id = '${fagmiljo}';
     delete from public.brukerinnstillinger where bruker_id = '${ider[DEG.brukernavn]}';
     delete from public.pushabonnementer where bruker_id = '${ider[DEG.brukernavn]}';
     delete from personal.kvalifikasjoner where medarbeider_id in (select id from personal.medarbeidere where fagmiljo_id = '${fagmiljo}');
     insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ${kvalifikasjoner.join(', ')};
     insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${fagmiljo}', '${addDays(forste, UKER * 7 - 1)}')
       on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til;
     insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ${rader.join(', ')}`,
  )

  // Felles aktiviteter, lagt inn av administratoren gjennom det samme kallet appen bruker.
  const tirsdag = addDays(startOfWeek(iDag), 1)
  const aktiviteter = [
    { tittel: 'Fagmøte', kategori: 'mote', start: tirsdag, fra: 8 * 60 + 30, til: 9 * 60 + 15, beskrivelse: 'Gjennomgang av ukens analyser.', regel: { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'aldri' } } },
    { tittel: 'Julelunsj', kategori: 'sosialt', start: addDays(startOfWeek(iDag), 10), fra: 11 * 60 + 30, til: 13 * 60, beskrivelse: 'I kantina.' },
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
  return { fagmiljo, deg: { id: ider[DEG.brukernavn]!, brukernavn: DEG.brukernavn, passord }, iDag }
}
