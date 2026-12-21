/**
 * Ferieønskene i fanen Ferie, ferske med dørklokken, og vurderingene som
 * lagres fortløpende (#1041, docs/personal.md §6.6).
 *
 * - **Ferskt:** hentes på nytt når dørklokken ringer for ferien (en annen
 *   ferieansvarlig vurderte, bekreftet eller ble utpekt), for kalenderen
 *   (ønskene er registreringene) og når den er koblet til (igjen). Ringingene
 *   samles.
 * - **Vurderingene** vises med en gang og lagres i bakgrunnen, én om gangen
 *   per ønske, mot revisjonen som sist ble sett. Til databasen har gitt den
 *   lagrede tilbake i en ny henting, står det som ble valgt; en eldre henting
 *   overskriver det aldri. Er vurderingen endret av en annen imens (PT409),
 *   vises den nyeste med en melding; feiler lagringen ellers, står valget med
 *   «Ikke lagret» og kan prøves igjen.
 * - **Uten ferieansvar** (utpekingen er tatt bort, eller funksjonen er slått
 *   av) hentes grunnlaget på nytt, så fanen forsvinner (`onBortfalt`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Onskedel } from '@delt/personal/ferie'
import { useSkjemavakt } from '../../hooks/navigasjonsvakt'
import { useHenting, type Henting } from '../../hooks/useHenting'
import { FinnesIkke } from '../grunnlag'
import { Kalenderfeil } from '../kalender/api'
import { abonnerKalender, ringingen } from '../kalender/klokke'
import { hentFerie, vurderFerie, type Ferieonske, type Feriesvar, type Ferievurdering } from './api'
import { onskenokkel } from './modell'

/** Hvor lenge ringingene samles før en ny henting. */
export const RINGEPAUSE_MS = 250

/** Et valg som ikke er bekreftet av en ny henting ennå. */
export interface Lokalvurdering {
  deler: Onskedel[]
  /** `lagrer`: underveis; `lagret`: databasen har svart, venter på en henting som viser det; `feil`: ble ikke lagret. */
  tilstand: 'lagrer' | 'lagret' | 'feil'
  /** Det databasen ga tilbake (`null`: ikke vurdert), når tilstanden er `lagret`. */
  svar?: Ferievurdering | null
}

/** Om databasen har det som ble lagret: samme vurdering i minst den revisjonen, eller ingen når ingen ble lagret. */
const vist = (server: Ferievurdering | null, svar: Ferievurdering | null): boolean =>
  svar === null ? server === null : !!server && server.id === svar.id && server.revisjon >= svar.revisjon

/** Ønsket med det lokale valget i stedet for det som er hentet. */
function medLokal(o: Ferieonske, l: Lokalvurdering | undefined, meg: string | null): Ferieonske {
  if (!l) return o
  // Lagret: det databasen ga tilbake. Ellers står valget som den innloggedes, uten tidspunkt, til det er lagret.
  const lagret = l.tilstand === 'lagret' ? l.svar : undefined
  return {
    ...o,
    vurdering: {
      id: lagret?.id ?? o.vurdering?.id ?? '',
      revisjon: lagret?.revisjon ?? o.vurdering?.revisjon ?? 0,
      deler: l.deler,
      vurdertSom: lagret ? lagret.vurdertSom : meg,
      vurdertKl: lagret?.vurdertKl ?? '',
    },
  }
}

export interface Ferietilstand {
  tilstand: Henting<Feriesvar>
  /** Ønskene med valgene som ikke er bekreftet av en ny henting. */
  onsker: Ferieonske[]
  lokale: ReadonlyMap<string, Lokalvurdering>
  /** Noe lagres eller er ikke lagret: bekreftelsen må vente. */
  ulagret: boolean
  /** En melding om at en annen har endret noe imens. */
  melding: string | null
  lukkMelding: () => void
  vurder: (o: Ferieonske, deler: Onskedel[]) => void
  hentPaNytt: () => Promise<boolean>
}

/** Ferieansvaret eller funksjonen er borte (42501, `FinnesIkke`): fanen må hente grunnlaget på nytt. */
export const erBortfalt = (feil: unknown): boolean => feil instanceof FinnesIkke || (feil instanceof Kalenderfeil && feil.kode === '42501')

/**
 * Noe fra ferieplanleggingen som holdes ferskt (ønskene, sakene, arkivet): hentet med `hent`, på nytt når
 * dørklokken ringer for ferien eller kalenderen og når den er koblet til igjen, med ringingene samlet. `kontekst` er
 * det svaret gjelder (fagmiljøet, eller også tidsrommet i arkivet): byttes den, vises ikke det forrige imens. Er
 * ferieansvaret eller funksjonen borte, sier `onBortfalt` fra.
 */
export function useFerieoppslag<T>(fagmiljo: string, kontekst: string, hent: () => Promise<T>, onBortfalt: () => void): { tilstand: Henting<T>; hentPaNytt: () => Promise<boolean> } {
  const bortfalt = useRef(onBortfalt)
  bortfalt.current = onBortfalt
  // Er ferieansvaret eller funksjonen borte, sier også en henting fra, ikke bare neste lagring.
  const hentMedVakt = useCallback(
    () =>
      hent().catch((feil: unknown) => {
        if (erBortfalt(feil)) bortfalt.current()
        throw feil
      }),
    [hent],
  )
  const svar = useHenting(hentMedVakt, kontekst)
  const { hentPaNytt } = svar

  // Dørklokken: ferien, kalenderen og grunnlaget, samlet.
  useEffect(() => {
    let tidtaker: ReturnType<typeof setTimeout> | null = null
    const senere = () => {
      tidtaker ??= setTimeout(() => {
        tidtaker = null
        void hentPaNytt()
      }, RINGEPAUSE_MS)
    }
    const stopp = abonnerKalender(fagmiljo, {
      vedRinging: (_n, rad) => {
        const r = ringingen(rad)
        if (r.slag !== 'kladd' && r.slag !== 'aktiviteter') senere()
      },
      vedStatus: (status) => {
        if (status === 'tilkoblet') senere()
      },
    })
    return () => {
      if (tidtaker) clearTimeout(tidtaker)
      stopp()
    }
  }, [fagmiljo, hentPaNytt])
  return svar
}

export function useFerie(fagmiljo: string, meg: string | null, onBortfalt: () => void): Ferietilstand {
  const bortfalt = useRef(onBortfalt)
  bortfalt.current = onBortfalt
  const { tilstand, hentPaNytt } = useFerieoppslag(
    fagmiljo,
    fagmiljo,
    useCallback(() => hentFerie(fagmiljo), [fagmiljo]),
    onBortfalt,
  )
  const [lokale, settLokale] = useState<ReadonlyMap<string, Lokalvurdering>>(new Map())
  const [melding, settMelding] = useState<string | null>(null)
  // Det siste valget per ønske som venter på å bli lagret, og om en lagring alt går.
  const ko = useRef(new Map<string, { deler: Onskedel[]; o: Ferieonske }>())
  const gaar = useRef(new Set<string>())
  // Revisjonen databasen sist ga per ønske, så neste lagring går mot den.
  const kjent = useRef(new Map<string, Ferievurdering | null>())
  const lokaleNaa = useRef(lokale)
  lokaleNaa.current = lokale

  const settLokal = useCallback((k: string, l: Lokalvurdering | null) => {
    settLokale((m) => {
      const ny = new Map(m)
      if (l) ny.set(k, l)
      else ny.delete(k)
      return ny
    })
  }, [])

  // Et lagret valg går bort når en henting viser det; et valg for et ønske som ikke finnes lenger, likeså.
  const svar = tilstand.status === 'klar' ? tilstand.data : null
  useEffect(() => {
    if (!svar) return
    const iSvaret = new Map(svar.onsker.map((o) => [onskenokkel(o), o]))
    // En eldre henting enn den siste lagringen gir ikke revisjonen neste lagring går mot.
    for (const [k, o] of iSvaret) if (!gaar.current.has(k) && !lokaleNaa.current.has(k)) kjent.current.set(k, o.vurdering)
    settLokale((m) => {
      let endret = false
      const ny = new Map(m)
      for (const [k, l] of m) {
        const o = iSvaret.get(k)
        if (!o || (l.tilstand === 'lagret' && vist(o.vurdering, l.svar ?? null))) {
          if (!gaar.current.has(k)) {
            ny.delete(k)
            endret = true
          }
        }
      }
      return endret ? ny : m
    })
  }, [svar])

  const lagre = useCallback(
    async (k: string) => {
      if (gaar.current.has(k)) return
      gaar.current.add(k)
      try {
        for (let neste = ko.current.get(k); neste; neste = ko.current.get(k)) {
          ko.current.delete(k)
          const forrige = kjent.current.has(k) ? kjent.current.get(k)! : neste.o.vurdering
          try {
            const v = await vurderFerie(fagmiljo, neste.o, neste.deler, forrige?.revisjon ?? null)
            kjent.current.set(k, v)
            if (!ko.current.has(k)) settLokal(k, { deler: neste.deler, tilstand: 'lagret', svar: v })
          } catch (feil) {
            // Det siste valget, også ett som kom til mens denne lagringen gikk, er det som ikke ble lagret.
            const siste = ko.current.get(k) ?? neste
            ko.current.delete(k)
            if (erBortfalt(feil)) {
              settLokal(k, null)
              bortfalt.current()
            } else if (feil instanceof Kalenderfeil && feil.konflikt) {
              settLokal(k, null)
              kjent.current.delete(k)
              settMelding('Et ønske eller en vurdering ble endret av en annen imens. Det som står nå, vises.')
            } else {
              settLokal(k, { deler: siste.deler, tilstand: 'feil' })
            }
            break
          }
        }
      } finally {
        gaar.current.delete(k)
        void hentPaNytt()
      }
    },
    [fagmiljo, hentPaNytt, settLokal],
  )

  const vurder = useCallback(
    (o: Ferieonske, deler: Onskedel[]) => {
      const k = onskenokkel(o)
      ko.current.set(k, { deler, o })
      settLokal(k, { deler, tilstand: 'lagrer' })
      void lagre(k)
    },
    [lagre, settLokal],
  )

  const onsker = useMemo(() => (svar ? svar.onsker.map((o) => medLokal(o, lokale.get(onskenokkel(o)), meg)) : []), [svar, lokale, meg])
  const ulagret = useMemo(() => [...lokale.values()].some((l) => l.tilstand !== 'lagret'), [lokale])
  // Fanen spør før den lukkes mens en vurdering lagres, eller ikke ble lagret (#941).
  useSkjemavakt(() => {
    const t = [...lokale.values()].map((l) => l.tilstand)
    return t.includes('lagrer') ? 'lagrer' : t.includes('feil') ? 'ulagret' : 'uendret'
  })
  const lukkMelding = useCallback(() => settMelding(null), [])
  return { tilstand, onsker, lokale, ulagret, melding, lukkMelding, vurder, hentPaNytt }
}
