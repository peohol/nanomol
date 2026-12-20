/**
 * Forløpssimulatoren: krymperen. Fjerner hendelser fra et forløp som bryter en
 * egenskap, så lenge den samme egenskapen fortsatt brytes: først halvdeler og
 * stadig mindre biter (delta-feilsøking), til slutt én og én hendelse.
 * Hendelsene er uten UUID-er og tolkes mot tilstanden når de utføres, så
 * resten av forløpet beholder meningen når noe tas bort.
 */
import { spillAv, type Valg } from './simulator'
import type { Forlopsresultat, Hendelse } from './typer'

export interface Krympet {
  hendelser: Hendelse[]
  resultat: Forlopsresultat
  avspillinger: number
}

/**
 * Krymper `hendelser` (som bryter `egenskap`) til et lite forløp som bryter
 * den samme egenskapen. `maksAvspillinger` begrenser arbeidet.
 */
export async function krymp(hendelser: readonly Hendelse[], egenskap: string, valg: Omit<Valg, 'fro' | 'antall'> = {}, maksAvspillinger = 400, logg: (tekst: string, hendelser: readonly Hendelse[]) => void = () => {}): Promise<Krympet> {
  let avspillinger = 0
  const bryter = async (h: readonly Hendelse[]): Promise<Forlopsresultat | null> => {
    avspillinger += 1
    const r = await spillAv(h, { ...valg, lesHver: valg.lesHver ?? 0 })
    return r.brudd?.egenskap === egenskap ? r : null
  }
  let beste = await bryter(hendelser)
  if (!beste) throw new Error(`Forløpet bryter ikke «${egenskap}» når det spilles av.`)
  // Alt etter bruddet er uten betydning.
  let naa = hendelser.slice(0, beste.brudd!.steg)
  let n = 2
  while (naa.length >= 2 && avspillinger < maksAvspillinger) {
    const bit = Math.ceil(naa.length / n)
    let krympet = false
    for (let i = 0; i < naa.length && avspillinger < maksAvspillinger; i += bit) {
      // Den siste hendelsen er den som utløser bruddet, og tas ikke bort alene.
      const uten = [...naa.slice(0, i), ...naa.slice(i + bit)]
      if (!uten.length) continue
      const r = await bryter(uten)
      if (r) {
        naa = uten.slice(0, r.brudd!.steg)
        beste = r
        n = Math.max(n - 1, 2)
        krympet = true
        logg(`${naa.length} hendelser igjen (${avspillinger} avspillinger)`, naa)
        break
      }
    }
    if (!krympet) {
      if (bit <= 1) break
      n = Math.min(naa.length, n * 2)
    }
  }
  return { hendelser: naa, resultat: beste, avspillinger }
}
