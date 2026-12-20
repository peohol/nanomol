import { useCallback, useEffect, useRef, useState } from 'react'
import type { Manglende } from '../faginnhold/globaltSok'
import type { Sokeindeks } from '../faginnhold/sok'

/** Indeksen fagsøket søker i, med kildene som ikke kunne leses. */
export type Lestsokeindeks = Sokeindeks & { mangler?: Manglende }

/** Hvor gammel indeksen kan bli før `krev` ser etter endringer. */
export const SJEKK_ENDRINGER_ETTER_MS = 10 * 60_000

/** Hvor lenge `krev` venter før den prøver igjen å lese kildene som manglet. */
export const PROV_MANGLENDE_ETTER_MS = 30_000

const harMangler = (indeks: Lestsokeindeks) => Object.keys(indeks.mangler ?? {}).length > 0

/**
 * Henter indeksen. `delvis` får indekser over det som alt er lest, før den
 * endelige. `provAlt` er sann når brukeren selv ber om et nytt forsøk: da
 * leses også kildene som ellers hviler etter en feil (`Sokekilder.hviler`).
 * `haster` sier om noen venter på indeksen nå (`krev`), og kan endre seg mens
 * hentingen pågår: den som bare forberedte indeksen, kan ha begynt å søke.
 */
export type Sokeindekshenter = (
  delvis: (indeks: Lestsokeindeks) => void,
  provAlt: boolean,
  haster: () => boolean,
) => Promise<Lestsokeindeks>

export type Sokeindekstilstand =
  | { status: 'uhentet' }
  | { status: 'laster' }
  /** `henterMer` mens indeksen bare har en del av fagstoffet, og resten er på vei. */
  | { status: 'klar'; indeks: Lestsokeindeks; henterMer?: boolean }
  | { status: 'feil'; melding: string }

/**
 * Indeksen over alt publisert fagstoff, hentet første gang noen trenger den:
 * når fagsøket får fokus eller søkesiden åpnes (`krev`), eller når appen har
 * tid til overs etter at den er åpnet (`forbered` fra `useNaarLedig`).
 * Fortolkningen venter aldri på den. Forskjellen på de to er bare hvor fort
 * det går: `krev` sier at noen venter, så indeksen bygges uten å vente på at
 * nettleseren blir ledig, også når hentingen alt var i gang.
 *
 * Mens den hentes, kan det søkes i det som alt er lest (`henterMer`). En
 * utdatert indeks som hentes på nytt, blir derimot stående hel til den nye er
 * ferdig; de delvise indeksene hoppes da over.
 *
 * `krev` henter den når den mangler, etter en feil, når `foreld` har sagt at
 * den kan være utdatert (en administrator kan ha publisert noe), når den er
 * eldre enn {@link SJEKK_ENDRINGER_ETTER_MS}, og når en kilde manglet og det er
 * gått {@link PROV_MANGLENDE_ETTER_MS}. Det som ikke er endret, hentes ikke på
 * nytt (`lesSokeindeks`), så det koster lite. En utdatert indeks blir stående
 * til den nye er hentet, så søket ikke blinker; en feil da beholder den gamle.
 * `foreld(true)` henter den nye med én gang, for det som alt viser indeksen og
 * ikke ber om den igjen (søkesiden), og `provIgjen` gjør det samme når
 * brukeren ber om det. Bare `provIgjen` prøver kildene som hviler fordi
 * databasen ikke rakk å svare (`provAlt` til `hent`).
 *
 * Byttes `hent` (det søket leser fra, endres med rettighetene: CYPinfo er med
 * bare for dem som ser det på fagsidene), gjelder verken indeksen eller en
 * henting som pågår, lenger: indeksen tas bort med én gang, svaret på den
 * gamle hentingen forkastes, og en ny hentes straks når den gamle var hentet
 * eller ble hentet. Søket viser aldri mer enn rettighetene nå gir.
 */
export function useSokeindeks(hent: Sokeindekshenter): {
  tilstand: Sokeindekstilstand
  krev: () => void
  forbered: () => void
  foreld: (hentNaa?: boolean) => void
  provIgjen: () => void
} {
  const [tilstand, setTilstand] = useState<Sokeindekstilstand>({ status: 'uhentet' })
  const status = useRef<Sokeindekstilstand['status']>('uhentet')
  const utdatert = useRef(false)
  // Når den siste indeksen kom, og om noe manglet i den.
  const hentet = useRef({ kl: 0, mangler: false })
  // Bare det siste svaret teller, om to hentinger skulle krysse hverandre.
  const siste = useRef(0)
  // Om noen venter på indeksen som hentes nå.
  const haster = useRef(false)

  const hentOmNodvendig = useCallback((provAlt: boolean, ventes = true) => {
    if (status.current === 'laster') {
      // Samme henting, men nå venter noen på den.
      if (ventes) haster.current = true
      return
    }
    if (status.current === 'klar' && !utdatert.current) {
      const alder = Date.now() - hentet.current.kl
      if (alder < SJEKK_ENDRINGER_ETTER_MS && !(hentet.current.mangler && alder >= PROV_MANGLENDE_ETTER_MS)) return
    }
    const denne = (siste.current += 1)
    const hadde = status.current === 'klar'
    // Gjelder hentingen som starter her: en `krev` som ikke hentet noe, teller ikke for den neste.
    haster.current = ventes
    status.current = 'laster'
    utdatert.current = false
    if (!hadde) setTilstand({ status: 'laster' })
    // Det som manglet, hentes på nytt mens resten står.
    else if (hentet.current.mangler) setTilstand((t) => (t.status === 'klar' ? { ...t, henterMer: true } : t))
    const delvis = (indeks: Lestsokeindeks) => {
      if (denne === siste.current && !hadde) setTilstand({ status: 'klar', indeks, henterMer: true })
    }
    hent(delvis, provAlt, () => denne === siste.current && haster.current).then(
      (indeks) => {
        if (denne !== siste.current) return
        haster.current = false
        status.current = 'klar'
        hentet.current = { kl: Date.now(), mangler: harMangler(indeks) }
        setTilstand({ status: 'klar', indeks })
      },
      (feil: unknown) => {
        if (denne !== siste.current) return
        haster.current = false
        if (hadde) {
          status.current = 'klar'
          utdatert.current = true
          setTilstand((t) => (t.status === 'klar' ? { status: 'klar', indeks: t.indeks } : t))
          return
        }
        status.current = 'feil'
        setTilstand({ status: 'feil', melding: feil instanceof Error ? feil.message : String(feil) })
      },
    )
  }, [hent])

  const krev = useCallback(() => hentOmNodvendig(false), [hentOmNodvendig])
  const forbered = useCallback(() => hentOmNodvendig(false, false), [hentOmNodvendig])

  const hentetMed = useRef(hent)
  useEffect(() => {
    if (hentetMed.current === hent) return
    hentetMed.current = hent
    const forrige = status.current
    // Alt som ble hentet med den gamle, også et svar som ennå ikke er kommet, forkastes.
    siste.current += 1
    haster.current = false
    status.current = 'uhentet'
    utdatert.current = false
    hentet.current = { kl: 0, mangler: false }
    setTilstand({ status: 'uhentet' })
    if (forrige !== 'uhentet') krev()
  }, [hent, krev])

  const foreld = useCallback(
    (hentNaa = false) => {
      utdatert.current = true
      if (hentNaa) krev()
    },
    [krev],
  )

  const provIgjen = useCallback(() => {
    utdatert.current = true
    hentOmNodvendig(true)
  }, [hentOmNodvendig])

  return { tilstand, krev, forbered, foreld, provIgjen }
}
