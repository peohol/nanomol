/**
 * Kallene for vaktforespørslene (#1242, docs/personal.md §6.7). Å lese, se
 * og trekke går rett til databasen; å sende en ny, finne vaktene en kan bytte
 * med og svare går til serverendepunktet (`/api/personal-vaktforesporsler`),
 * som regner med vaktfritaket og kvalifikasjonene nettleseren ikke ser.
 */
import type { IsoDate } from '@delt/personal/types'
import { kall, tilServeren } from '../kalender/api'
import { liste, objekt, tekst } from '../kalender/data'
import { lesEnkeltforesporsel, lesForesporsel, lesForesporsler, type Enkeltforesporsel, type Foresporsler, type Vaktforesporsel } from './modell'

/** Adressen til serverendepunktet (`api/personal-vaktforesporsler.js`). */
export const FORESPORSELADRESSE = '/api/personal-vaktforesporsler'

export const hentForesporsler = (fagmiljo: string): Promise<Foresporsler> => kall('personal_vaktforesporsler', { fagmiljo }, (svar) => lesForesporsler(svar))

export const hentForesporsel = (fagmiljo: string, foresporsel: string): Promise<Enkeltforesporsel> =>
  kall('personal_vaktforesporsel', { fagmiljo, foresporsel }, (svar) => lesEnkeltforesporsel(svar))

/** Mottakeren har sett forespørslene i vinduet: det åpnes ikke av seg selv igjen, på noen enhet. */
export const merkVist = (fagmiljo: string, foresporsler: readonly string[]): Promise<number> =>
  kall('personal_vaktforesporsel_vist', { fagmiljo, foresporsler }, (svar) => (typeof svar === 'number' ? svar : 0))

/** Den som sendte forespørselen, trekker den. Planen endres ikke. */
export const trekkForesporsel = (fagmiljo: string, foresporsel: string): Promise<void> =>
  kall('personal_trekk_vaktforesporsel', { fagmiljo, foresporsel }, () => undefined)

const tilForesporslene = (kropp: Record<string, unknown>) => tilServeren(FORESPORSELADRESSE, kropp)

/** «Gi bort vakten». Svarer med forespørselen, eller kaster beskjeden om at ingen kan ta den eller at det er for sent. */
export const giBort = async (fagmiljo: string, oppforing: string, dato: IsoDate): Promise<Vaktforesporsel | null> =>
  lesForesporsel(
    (
      await tilForesporslene({
        handling: 'ny',
        fagmiljo,
        art: 'overtakelse',
        oppforing,
        dato,
      })
    ).foresporsel,
  )

/** «Bytt vakt»: foreslår byttet til kollegaen. */
export const foreslaBytte = async (
  fagmiljo: string,
  oppforing: string,
  dato: IsoDate,
  motpart: string,
  motpartDato: IsoDate,
): Promise<Vaktforesporsel | null> =>
  lesForesporsel(
    (
      await tilForesporslene({
        handling: 'ny',
        fagmiljo,
        art: 'bytte',
        oppforing,
        dato,
        motpart,
        motpartDato,
      })
    ).foresporsel,
  )

/** En vakt den egne kan byttes mot, slik serveren vurderer den nå. */
export interface Byttemal {
  oppforing: string
  dato: IsoDate
  medarbeider: string
  /** Byttet er lovlig og kollegaen kan få forespørselen nå. */
  gyldig: boolean
  /** Kollegaen kan ikke få forespørsler nå: beskjeden, uten grunnen. */
  utilgjengelig: string | null
  /** Myke advarsler som ikke stopper byttet (flere arbeidsdager på rad, fredag og mandag). */
  advarsler: string[]
}

/** Vaktene den egne vakten kan byttes mot, i datoorden: gyldige, de som er utilgjengelige nå, og de som ikke går etter reglene. */
export async function hentByttemal(fagmiljo: string, oppforing: string, dato: IsoDate): Promise<Byttemal[]> {
  const svar = await tilForesporslene({
    handling: 'byttemal',
    fagmiljo,
    oppforing,
    dato,
  })
  return liste(svar.mal)
    .flatMap((x): Byttemal[] => {
      const o = objekt(x)
      const id = tekst(o.oppforing)
      const d = tekst(o.dato) as IsoDate | null
      const m = tekst(o.medarbeider)
      if (!id || !d || !m) return []
      return [
        {
          oppforing: id,
          dato: d,
          medarbeider: m,
          gyldig: o.gyldig === true,
          utilgjengelig: tekst(o.utilgjengelig),
          advarsler: liste(o.advarsler).flatMap((a) => tekst(a) ?? []),
        },
      ]
    })
    .sort((a, b) => a.dato.localeCompare(b.dato) || a.oppforing.localeCompare(b.oppforing))
}

/** Mottakerens svar. Å godta vurderer alt på nytt på serveren og flytter vakten; å avslå går videre til neste. */
export const svar = async (fagmiljo: string, foresporsel: string, svar: 'godta' | 'avsla'): Promise<void> => {
  await tilForesporslene({ handling: 'svar', fagmiljo, foresporsel, svar })
}

/** Prøvehjelpen i et testmiljø (bare systemarkitekter): tiden går frem til fristen, og klokken går med en gang. */
export const hoppTilFristen = async (fagmiljo: string, foresporsel: string, til: 'svarfrist' | 'sluttfrist'): Promise<void> => {
  await tilForesporslene({ handling: 'hopp', fagmiljo, foresporsel, til })
}
