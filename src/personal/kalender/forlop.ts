/**
 * Sammenhengende statuser i appen (#843, `@delt/personal/forlop`): databasens
 * forløp for tidsrommet en visning viser (`personal_forlop`), så slutten på et
 * fravær og «inntil videre» er kjent også utenfor det som er hentet, og
 * oppslaget visningene og forsiden bruker. Innenfor tidsrommet regnes
 * forløpet av registreringene slik de vises (også en endring som venter på
 * svar); databasen gir bare det som ligger utenfor.
 */
import { useEffect, useMemo, useState } from 'react'
import { broDag, forlopRundt, type Forlop } from '@delt/personal/forlop'
import { cellKey, entryIndex, rulesForDate } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState } from '@delt/personal/types'
import { kall } from './api'
import { liste, objekt, tekst } from './data'

/** Forløpene som berører tidsrommet (høyst 400 dager), med start og slutt også utenfor det. */
export const hentForlop = (fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Forlop[]> =>
  kall('personal_forlop', { fagmiljo, fra, til }, (svar) =>
    liste(svar).flatMap((x) => {
      const o = objekt(x)
      const medarbeider = tekst(o.medarbeider)
      const status = tekst(o.status)
      const f = tekst(o.fra)
      const t = tekst(o.til)
      return medarbeider && status && f && t ? [{ medarbeider, status, fra: f, til: t, ...(o.apen === true ? { apen: true } : {}) }] : []
    }),
  )

/** Forløpet for en medarbeider og dag, eller `undefined` uten status. */
export type Forlopsoppslag = (personId: string, dato: IsoDate) => Omit<Forlop, 'medarbeider'> | undefined

/**
 * Oppslaget for tidsrommet `fra`–`til`: registreringene (det som vises) og
 * databasens forløp, hentet på nytt når tidsrommet eller `klokke` endres (en
 * ringing i kalenderen, en ny plan på forsiden). Feiler hentingen, regnes
 * forløpene bare av det som er hentet. Forløpene går over tomme fridager der
 * periodene går over fridagene (`broDag`, #849).
 */
export function useForlop(fagmiljo: string, state: PlannerState, today: IsoDate, fra: IsoDate, til: IsoDate, klokke: unknown): Forlopsoppslag {
  const { entries } = state
  const [kjente, settKjente] = useState<{ nokkel: string; forlop: Forlop[] }>({ nokkel: '', forlop: [] })
  const nokkel = `${fagmiljo}|${fra}|${til}`
  useEffect(() => {
    let aktiv = true
    hentForlop(fagmiljo, fra, til)
      .then((forlop) => aktiv && settKjente({ nokkel, forlop }))
      .catch(() => aktiv && settKjente({ nokkel, forlop: [] }))
    return () => {
      aktiv = false
    }
  }, [fagmiljo, fra, til, klokke]) // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => {
    const idx = entryIndex(entries as CalendarEntry[])
    const perPerson = new Map<string, Forlop[]>()
    for (const f of kjente.nokkel === nokkel ? kjente.forlop : []) perPerson.set(f.medarbeider, [...(perPerson.get(f.medarbeider) ?? []), f])
    const husket = new Map<string, ReturnType<Forlopsoppslag>>()
    const broer = new Map<IsoDate, boolean>()
    const bro = (d: IsoDate) => {
      let b = broer.get(d)
      if (b === undefined) broer.set(d, (b = broDag(rulesForDate(state, d, today), d)))
      return b
    }
    return (personId, dato) => {
      const k = cellKey(personId, dato)
      if (husket.has(k)) return husket.get(k)
      const f = forlopRundt({ status: (d) => (d >= fra && d <= til ? idx.get(cellKey(personId, d))?.statusId : undefined), fra, til, bro }, dato, perPerson.get(personId))
      husket.set(k, f)
      return f
    }
  }, [state, today, entries, kjente, nokkel, fra, til])
}
