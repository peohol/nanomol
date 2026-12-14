/**
 * Datoer som øyeblikk i fagmiljøets tidssone (#957): søket i den samlede
 * endringshistorikken gjelder når endringene ble gjort, og brukeren velger
 * det som datoer. Databasen fører tidspunktene i UTC.
 */
import type { IsoDate } from '@delt/personal/types'

/** Tidssonens forskyvning fra UTC i millisekunder på tidspunktet, lest av klokken der. */
function forskyvning(t: number, tidssone: string): number {
  const deler = new Intl.DateTimeFormat('en-CA', { timeZone: tidssone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t))
  const v = (type: Intl.DateTimeFormatPartTypes) => Number(deler.find((p) => p.type === type)?.value)
  return Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute'), v('second')) - t
}

/** Øyeblikket datoen begynner (kl. 00:00) i tidssonen. */
export function dagstart(dato: IsoDate, tidssone: string): Date {
  const [aar, maned, dag] = dato.split('-').map(Number) as [number, number, number]
  const utc = Date.UTC(aar, maned - 1, dag)
  // To runder: forskyvningen ved midnatt kan være en annen enn ved det første anslaget (sommer- og vintertid).
  const anslag = utc - forskyvning(utc, tidssone)
  return new Date(utc - forskyvning(anslag, tidssone))
}
