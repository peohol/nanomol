/**
 * Prøvekalenderen (#993): et abonnement med bare oppdiktede hendelser, for å
 * prøve om en kalenderapp (først Outlook i OUS) kan abonnere på Nanomol, og
 * hvordan den viser heldagshendelser, klokkeslett, flere dager, gjentakelser,
 * norske tegn, sommertid og endringer. Ingen personopplysninger, ingen
 * database: alt regnes ut fra klokka.
 *
 * Noen hendelser endrer seg med vilje, så det kan sees at endringer når fram:
 *
 * - «Sist hentet …» i dag har tidspunktet for siste henting i tittelen;
 * - «Flyttes hver dag» står alltid tre dager fram, og flytter seg en dag hvert døgn;
 * - «Bare på partallsdatoer» finnes når dagens dato er et partall, og
 *   forsvinner ellers.
 */
import { addDays, todayIn, weekdayIndex } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { personaladresse } from '../../domain/rute'
import type { Kalenderhendelse, Kalenderinnhold } from './ics'

export const PROVEKALENDER_TIDSSONE = 'Europe/Oslo'

const klokke = (t: number, m = 0) => t * 60 + m

/** Siste søndag i mars etter `dag`: overgangen til sommertid i Norge. */
function nesteSommertid(dag: IsoDate): IsoDate {
  for (let aar = Number(dag.slice(0, 4)); ; aar++) {
    let s = `${aar}-03-31` as IsoDate
    while (weekdayIndex(s) !== 6) s = addDays(s, -1)
    if (s > dag) return s
  }
}

/** Første onsdag etter `dag`. */
function nesteOnsdag(dag: IsoDate): IsoDate {
  let d = addDays(dag, 1)
  while (weekdayIndex(d) !== 2) d = addDays(d, 1)
  return d
}

const datoNo = (d: IsoDate) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`

/** Prøvekalenderen slik den ser ut i øyeblikket `naa`, med lenker til appen på adressen `opphav`. */
export function provekalender(naa: Date, opphav: string): Kalenderinnhold {
  const iDag = todayIn(PROVEKALENDER_TIDSSONE, naa)
  const dag = (n: number) => addDays(iDag, n)
  const klokkeslett = new Intl.DateTimeFormat('nb-NO', { timeZone: PROVEKALENDER_TIDSSONE, hour: '2-digit', minute: '2-digit' }).format(naa)
  const status = (uid: string, tittel: string, fra: IsoDate, til = fra): Kalenderhendelse => ({ uid: `prove-${uid}@nanomol.no`, tittel, fra, til, kategori: 'Status' })

  const hendelser: Kalenderhendelse[] = [
    { ...status('sist-hentet', `Prøve: Sist hentet ${datoNo(iDag)} kl. ${klokkeslett}`, iDag), endret: naa.toISOString() },
    { ...status('hjemmekontor', 'Prøve: Hjemmekontor', dag(1)), url: `${opphav}/${personaladresse('kalender', dag(1))}` },
    { ...status('mote', 'Prøve: Møte kl. 09.00–10.30', dag(2)), tid: { start: klokke(9), slutt: klokke(10, 30) }, kategori: 'Aktivitet' },
    { ...status('vakt', 'Prøve: Vakt 1', dag(2)), kategori: 'Vakt' },
    { ...status('kveld', 'Prøve: Kveld kl. 16.00–24.00', dag(3)), tid: { start: klokke(16), slutt: klokke(24) } },
    status('flyttes', 'Prøve: Flyttes hver dag', dag(3)),
    ...(Number(iDag.slice(8, 10)) % 2 === 0 ? [status('partall', 'Prøve: Bare på partallsdatoer', dag(4))] : []),
    status('tegn', 'Prøve: Æ Ø Å æ ø å – «sitat», komma, semikolon; og \\ skråstrek', dag(5)),
    status(
      'lang',
      'Prøve: En lang tittel som må brettes over flere linjer i kalenderfilen, med æøå og ÆØÅ midt i ordene for å prøve tegnkodingen',
      dag(6),
    ),
    status('ferie', 'Prøve: Ferie (tre dager)', dag(7), dag(9)),
  ]

  // En gjentakende aktivitet, regnet ut som enkeltforekomster: åtte onsdager,
  // der den tredje er tatt bort (unntak) og den fjerde er flyttet til torsdag.
  let onsdag = nesteOnsdag(iDag)
  for (let i = 0; i < 8; i++, onsdag = addDays(onsdag, 7)) {
    if (i === 2) continue
    const flyttet = i === 3
    hendelser.push({
      uid: `prove-fagmote-${onsdag}@nanomol.no`,
      tittel: flyttet ? 'Prøve: Fagmøte (denne gangen torsdag)' : 'Prøve: Fagmøte hver onsdag',
      fra: flyttet ? addDays(onsdag, 1) : onsdag,
      til: flyttet ? addDays(onsdag, 1) : onsdag,
      tid: { start: klokke(8, 15), slutt: klokke(9) },
      kategori: 'Aktivitet',
    })
  }

  // Samme klokkeslett på hver side av overgangen til sommertid.
  const sommertid = nesteSommertid(iDag)
  hendelser.push(
    { ...status('vintertid', 'Prøve: Kl. 08.00 (vintertid)', addDays(sommertid, -2)), tid: { start: klokke(8), slutt: klokke(9) } },
    { ...status('sommertid', 'Prøve: Kl. 08.00 (sommertid)', addDays(sommertid, 1)), tid: { start: klokke(8), slutt: klokke(9) } },
  )

  return { navn: 'Nanomol – prøvekalender', tidssone: PROVEKALENDER_TIDSSONE, hendelser }
}
