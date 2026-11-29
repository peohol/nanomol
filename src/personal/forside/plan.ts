/**
 * Den publiserte planen for en flate som bare leser den: «Dagen i dag» og
 * «Mine vakter» på forsiden, og fanen «Mine vakter» (P5, A-NY-09, A-NY-10,
 * K-UI-4). Grunnlaget og registreringene hentes slik rollen får se dem
 * (`personal_grunnlag`, `personal_kalender`), og planen bygges som i
 * kalenderen (`byggTilstand`), uten kladden: den hentes aldri her, heller ikke
 * for vaktplanansvarlige.
 *
 * Planen hentes på nytt når tidsrommet endres, og når siden blir synlig igjen
 * (en ny dag, eller endringer gjort et annet sted imens).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { addDays } from '@delt/personal/dates'
import type { IsoDate, PlannerState } from '@delt/personal/types'
import { FinnesIkke, hentGrunnlag, type Personalgrunnlag } from '../grunnlag'
import { hentKalender } from '../kalender/api'
import { aktivPaa as erAktivPaa, byggTilstand, lesKalendergrunnlag, type Kalendergrunnlag } from '../kalender/data'
import type { AktivPaa } from '../kalender/visning'

export interface Tidsrom {
  fra: IsoDate
  til: IsoDate
}

export interface Lesbarplan {
  grunnlag: Kalendergrunnlag
  /** Den operative planen i tidsrommet. */
  state: PlannerState
  today: IsoDate
  aktivPaa: AktivPaa
  tidsrom: Tidsrom
}

export type Plantilstand =
  | { status: 'laster' }
  | { status: 'feil'; provIgjen: () => void }
  /** Databasen svarer som om kalenderen ikke fantes: flaten viser ingenting (K-SKJ-2). */
  | { status: 'finnesIkke' }
  | { status: 'klar'; plan: Lesbarplan }

/** Planen bygget fra grunnlaget og registreringene i tidsrommet. */
export function lesbarplan(g: Kalendergrunnlag, entries: Parameters<typeof byggTilstand>[1], tidsrom: Tidsrom): Lesbarplan {
  const medarbeidere = new Map(g.medarbeidere.map((m) => [m.id, m]))
  return {
    grunnlag: g,
    state: byggTilstand(g, entries),
    today: g.iDag,
    aktivPaa: (id, dag) => {
      const m = medarbeidere.get(id)
      return !!m && erAktivPaa(m, dag)
    },
    tidsrom,
  }
}

/**
 * Grunnlaget for fagmiljøet. To flater som henter samtidig (forsidens to
 * paneler), deler kallet; et ferdig svar holdes ikke, så neste henting spør
 * databasen på nytt.
 */
const grunnlagUnderveis = new Map<string, Promise<Personalgrunnlag>>()
function hentGrunnlagDelt(fagmiljo: string): Promise<Personalgrunnlag> {
  const pagaende = grunnlagUnderveis.get(fagmiljo)
  if (pagaende) return pagaende
  const henting = hentGrunnlag(fagmiljo)
  grunnlagUnderveis.set(fagmiljo, henting)
  const ferdig = () => {
    if (grunnlagUnderveis.get(fagmiljo) === henting) grunnlagUnderveis.delete(fagmiljo)
  }
  henting.then(ferdig, ferdig)
  return henting
}

/** Den publiserte planen i tidsrommet `tidsrom` gir for grunnlaget, eller `null` når kalenderen ikke finnes for den innloggede. */
export async function hentLesbarplan(fagmiljo: string, tidsrom: (g: Kalendergrunnlag) => Tidsrom, grunnlag?: Personalgrunnlag): Promise<Lesbarplan | null> {
  let g: Personalgrunnlag
  try {
    g = grunnlag ?? (await hentGrunnlagDelt(fagmiljo))
  } catch (feil) {
    if (feil instanceof FinnesIkke) return null
    throw feil
  }
  const lest = lesKalendergrunnlag(g, fagmiljo)
  const t = tidsrom(lest)
  const deler = await Promise.all(delerAv(t).map((d) => hentKalender(fagmiljo, d.fra, d.til)))
  return lesbarplan(lest, deler.flat().map((o) => o.entry), t)
}

/** Lengste tidsrom i ett kall (`personal_kalender` tar høyst 400 dager). */
const DAGER_PER_KALL = 366

/** Tidsrommet delt i sammenhengende deler på høyst {@link DAGER_PER_KALL} dager. */
export function delerAv({ fra, til }: Tidsrom): Tidsrom[] {
  const ut: Tidsrom[] = []
  for (let f = fra; f <= til; ) {
    const slutt = addDays(f, DAGER_PER_KALL - 1)
    const t = slutt < til ? slutt : til
    ut.push({ fra: f, til: t })
    f = addDays(t, 1)
  }
  return ut
}

/**
 * Planen for fagmiljøet i tidsrommet `tidsrom` gir for grunnlaget. `nokkel`
 * sier hvilket tidsrom det er (som måneden som vises): et svar for en annen
 * nøkkel vises aldri, så en feil eller et sent svar aldri gir en annen dags
 * plan. Uten `grunnlag` hentes grunnlaget også (forsiden); med det brukes det
 * som er hentet (fanen i kalenderen, som henter det selv).
 *
 * Feiler en ny henting, vises feilen og ikke det som var hentet før: svaret
 * kan være at tilgangen er borte (som forsidens egne paneler, docs/forside.md).
 * Uten `tidsrom` hentes ingenting (som et ugyldig selvvalgt tidsrom).
 */
export function useLesbarplan(fagmiljo: string, nokkel: string, tidsrom: ((g: Kalendergrunnlag) => Tidsrom) | null, grunnlag?: Personalgrunnlag): Plantilstand {
  const [svar, settSvar] = useState<{ nokkel: string; plan: Lesbarplan | null } | { nokkel: string; feil: true } | null>(null)
  const kall = useRef(0)
  const gjeldende = `${fagmiljo}|${nokkel}`
  const rom = useRef(tidsrom)
  rom.current = tidsrom

  const aktiv = tidsrom !== null
  const hent = useCallback(async () => {
    const n = (kall.current += 1)
    if (!rom.current) return
    const svarFor = (s: NonNullable<typeof svar>) => {
      if (n === kall.current) settSvar(s)
    }
    try {
      const t = rom.current
      svarFor({ nokkel: gjeldende, plan: await hentLesbarplan(fagmiljo, (g) => t(g), grunnlag) })
    } catch {
      svarFor({ nokkel: gjeldende, feil: true })
    }
  }, [fagmiljo, gjeldende, grunnlag, aktiv])

  useEffect(() => {
    void hent()
    const synlig = () => {
      if (document.visibilityState === 'visible') void hent()
    }
    document.addEventListener('visibilitychange', synlig)
    return () => {
      // Et svar som kommer etter at flaten er tatt bort eller har byttet tidsrom, tas ikke i bruk.
      kall.current += 1
      document.removeEventListener('visibilitychange', synlig)
    }
  }, [hent])

  if (!svar || svar.nokkel !== gjeldende) return { status: 'laster' }
  if ('feil' in svar)
    return {
      status: 'feil',
      provIgjen: () => {
        settSvar(null)
        void hent()
      },
    }
  return svar.plan ? { status: 'klar', plan: svar.plan } : { status: 'finnesIkke' }
}
