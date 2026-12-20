/**
 * Forløpssimulatoren: krymperen. Fjerner hendelser fra et forløp som bryter en
 * egenskap, så lenge den samme egenskapen fortsatt brytes: først halvdeler og
 * stadig mindre biter (delta-feilsøking), til slutt én og én hendelse.
 * Hendelsene er uten UUID-er og tolkes mot tilstanden når de utføres, så
 * resten av forløpet beholder meningen når noe tas bort.
 */
import { spillAv, type Valg } from './simulator'
import type { Brudd, Forlopsresultat, Hendelse } from './typer'

type Lesing = Pick<Valg, 'lesHver' | 'lesTilSlutt'>

export interface Krympet {
  hendelser: Hendelse[]
  resultat: Forlopsresultat
  avspillinger: number
}

/**
 * Krymper `hendelser` (som ga `brudd`) til et lite forløp som bryter den samme egenskapen. `maksAvspillinger`
 * begrenser arbeidet.
 *
 * Et brudd på en egenskap i tilstanden spilles av uten lesekontroller (raskest). Et brudd på en lesekontroll
 * (`brudd.runde`) spilles av med bare den avsluttende lesingen, i den samme runden, så antallet hendelser foran
 * ikke flytter lesingen. Gir ikke det bruddet igjen (lesingen sto mellom de to i en samtidig hendelse), leses det
 * underveis som i det opprinnelige forløpet (`valg.lesHver`).
 */
export async function krymp(hendelser: readonly Hendelse[], brudd: Pick<Brudd, 'egenskap' | 'runde'>, valg: Omit<Valg, 'fro' | 'antall' | 'lesTilSlutt'> = {}, maksAvspillinger = 400, logg: (tekst: string, hendelser: readonly Hendelse[]) => void = () => {}): Promise<Krympet> {
  const { egenskap } = brudd
  let avspillinger = 0
  const spill = async (h: readonly Hendelse[], lesing: Lesing): Promise<Forlopsresultat | null> => {
    avspillinger += 1
    const r = await spillAv(h, { ...valg, ...lesing })
    return r.brudd?.egenskap === egenskap ? r : null
  }
  // Lesemåtene, den raskeste først: den første som gir bruddet igjen, brukes i hele krympingen.
  const lesemater: Lesing[] = brudd.runde === undefined ? [{ lesHver: 0 }] : [{ lesTilSlutt: brudd.runde }, { lesHver: valg.lesHver }]
  let lesing = lesemater[0]!
  let beste: Forlopsresultat | null = null
  for (const m of lesemater) {
    beste = await spill(hendelser, m)
    if (!beste) continue
    lesing = m
    break
  }
  if (!beste) throw new Error(`Forløpet bryter ikke «${egenskap}» når det spilles av.`)
  const bryter = (h: readonly Hendelse[]) => spill(h, lesing)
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
