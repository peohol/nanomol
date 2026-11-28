/**
 * Kallene kalenderen gjør mot databasen (docs/personal-database.md,
 * «Kalenderen»): hente et tidsrom, endre celler samlet, og innvilge eller
 * trekke tilbake vaktfritak. Databasen kontrollerer rollen, reglene og
 * revisjonene ved hvert kall, og feilene kommer tilbake med meldingen derfra.
 */
import type { IsoDate } from '@delt/personal/types'
import { klient } from '../../auth/klient'
import { uventetFeil, type Databasefeil } from '../../auth/databasefeil'
import { FinnesIkke } from '../grunnlag'
import { lesOppforing, lesOppforinger, type Endring, type Fritaksendring, type Lestoppforing } from './data'

/** En feil fra kalenderkallene. `konflikt`: en celle er endret av en annen siden den ble hentet (`PT409`). */
export class Kalenderfeil extends Error {
  constructor(
    message: string,
    readonly konflikt: boolean,
  ) {
    super(message)
    this.name = 'Kalenderfeil'
  }
}

/**
 * Meldingen fra databasen når den er skrevet for brukeren (stor forbokstav):
 * regelbruddene, revisjonskonflikten, egne statuser og bemanningen. Ellers den
 * generelle meldingen med koden. «Finnes ikke.» er funksjonen slått av siden.
 */
export function tilKalenderfeil(feil: Databasefeil): Error {
  if (feil.code === 'P0002') return new FinnesIkke()
  const melding = feil.message?.trim() ?? ''
  return new Kalenderfeil(/^\p{Lu}/u.test(melding) ? melding : uventetFeil(feil), feil.code === 'PT409')
}

async function kall<T>(funksjon: string, argumenter: Record<string, unknown>, les: (svar: unknown) => T): Promise<T> {
  const { data, error } = await klient().rpc(funksjon, argumenter)
  if (error) throw tilKalenderfeil(error)
  return les(data)
}

const objekt = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** Oppføringene i tidsrommet (høyst 400 dager), slik rollen får se dem. */
export const hentKalender = (fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Lestoppforing[]> =>
  kall('personal_kalender', { fagmiljo, fra, til }, (svar) => lesOppforinger(objekt(svar).oppforinger))

/** En celle etter en endring: oppføringen, eller `null` når den er tom. */
export interface Endretcelle {
  personId: string
  date: IsoDate
  oppforing: Lestoppforing | null
}

/** Endringene, lagret samlet eller ikke i det hele tatt; svaret er cellene etterpå. */
export const endreKalender = (fagmiljo: string, endringer: readonly Endring[]): Promise<Endretcelle[]> =>
  kall('personal_endre_kalender', { fagmiljo, endringer }, (svar) =>
    (Array.isArray(objekt(svar).oppforinger) ? (objekt(svar).oppforinger as unknown[]) : []).flatMap((c) => {
      const o = objekt(c)
      return typeof o.medarbeider === 'string' && typeof o.dato === 'string' ? [{ personId: o.medarbeider, date: o.dato, oppforing: lesOppforing(o.oppforing) }] : []
    }),
  )

/** Innvilger eller trekker tilbake administrativt vaktfritak (lokal administrator). */
export const settFritak = (fagmiljo: string, f: Fritaksendring): Promise<Lestoppforing | null> =>
  kall(
    'personal_sett_fritak',
    { fagmiljo, medarbeider: f.medarbeider, dato: f.dato, fritak: f.fritak, forventet_revisjon: f.revisjon, forventet_fritak_revisjon: f.fritakRevisjon },
    lesOppforing,
  )
