import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Mellomlager } from '../../auth/mellomlager'
import { useProfil } from '../../auth/okt'
import { oktvakt } from '../../auth/oktskifte'
import { harFunksjon, useRettigheter, type Rettigheter } from '../../auth/rettigheter'
import { hentOppsett, lagreOppsett } from '../../forside/api'
import { erForsidemodul, lesOppsett, STANDARDOPPSETT, tilgangFor, type Forsideoppsett, type Tilgang } from '../../forside/moduler'
import { naarIkkeDrar } from '../../hooks/useSortering'
import { forsidelager, glemPanelerUtenTilgang, type Paneltilgang } from './usePanelhenting'

/** Det siste oppsettet appen kjenner for brukeren, så forsiden står som sist når brukeren kommer tilbake. */
let sistKjent: { bruker: string; oppsett: Forsideoppsett } | null = null

/** Nøkkelen oppsettet ligger under i nettleserens mellomlager, per bruker. */
const lagernokkel = (bruker: string) => `forside-oppsett:${bruker}`

/** Et nytt oppsett, eller hvordan det lages av det som gjelder når endringen tas i bruk. */
export type Oppsettendring = Forsideoppsett | ((naa: Forsideoppsett) => Forsideoppsett)

/**
 * Endrer oppsettet. Med `etterDrag` venter endringen mens noe dras
 * (`naarIkkeDrar`) — som et trykk på en knapp mens slippet gjøres ferdig —
 * men den teller som brukerens endring med en gang.
 */
export type Endreoppsett = (endring: Oppsettendring, valg?: { etterDrag?: boolean }) => void

/**
 * Brukerens oppsett av forsiden. Standarden (eller det siste kjente) tegnes
 * med en gang, så forsiden aldri venter på valget. Ved oppstart tas oppsettet
 * fra forrige gang i bruk fra nettleserens mellomlager (`lager`, bare når
 * økten huskes, `forsidelager`) når det er lest, til det lagrede er hentet;
 * da byttes oppsettet uten at fokus flyttes. En endring brukeren gjør før det er
 * hentet, vinner, også når den venter på et drag. Svarer ikke tjenesten, står
 * det som var. Det hentede venter mens noe dras (`naarIkkeDrar`), så lista i
 * «Tilpass forsiden» ikke tegnes om under draget; slippet er da brukerens
 * endring og vinner.
 *
 * En endring kan være en funksjon av oppsettet slik det er når den tas i bruk,
 * så en endring som venter på et drag, bygger på slippet og ikke overskriver det.
 * Det som venter, gjøres bare så lenge forsiden står og kontoen i fanen er den
 * samme (`oktvakt`): ingenting fra en avsluttet økt tegnes eller lagres.
 */
export function useForsideoppsett(
  hent: () => Promise<Forsideoppsett> = hentOppsett,
  lagre: (oppsett: Forsideoppsett) => Promise<void> = lagreOppsett,
  lager: Mellomlager | null = forsidelager(),
): [Forsideoppsett, Endreoppsett] {
  const bruker = useProfil().id
  const [oppsett, setOppsett] = useState<Forsideoppsett>(() => (sistKjent && sistKjent.bruker === bruker ? sistKjent.oppsett : STANDARDOPPSETT))
  const endret = useRef(false)
  /** Oppsettet som gjelder nå, også før React har tegnet det. */
  const naa = useRef(oppsett)
  /** Forsiden står; det som venter på et drag, gjøres bare da. */
  const montert = useRef(false)
  useEffect(() => {
    montert.current = true
    return () => {
      montert.current = false
    }
  }, [])

  useEffect(() => {
    let gjelder = true
    let hentet = false
    const sammeKonto = oktvakt()
    const ta = (nytt: Forsideoppsett, fraTjenesten: boolean) =>
      naarIkkeDrar(() => {
        if (!gjelder || !sammeKonto() || endret.current || (!fraTjenesten && hentet)) return
        if (fraTjenesten) sistKjent = { bruker, oppsett: nytt }
        naa.current = nytt
        setOppsett(nytt)
      })
    // Oppsettet fra forrige gang appen var åpen, mens det hentes; ikke over noe appen alt kjenner.
    if (lager && sistKjent?.bruker !== bruker)
      void lager.les(lagernokkel(bruker)).then((lagret) => {
        if (Array.isArray(lagret)) ta(lesOppsett(lagret), false)
      })
    hent().then(
      (lagret) => {
        hentet = true
        // Ikke over en endring brukeren har gjort imens, eller på en annen konto.
        if (lager && gjelder && sammeKonto() && !endret.current) void lager.skriv(lagernokkel(bruker), lagret)
        ta(lagret, true)
      },
      () => undefined,
    )
    return () => {
      gjelder = false
    }
  }, [hent, bruker, lager])

  const endre = useCallback<Endreoppsett>(
    (endring, { etterDrag = false } = {}) => {
      endret.current = true
      const sammeKonto = oktvakt()
      const bruk = () => {
        if (!montert.current || !sammeKonto()) return
        const nytt = typeof endring === 'function' ? endring(naa.current) : endring
        naa.current = nytt
        sistKjent = { bruker, oppsett: nytt }
        setOppsett(nytt)
        void lager?.skriv(lagernokkel(bruker), nytt)
        void lagre(nytt).catch(() => undefined)
      }
      if (etterDrag) naarIkkeDrar(bruk)
      else bruk()
    },
    [lagre, bruker, lager],
  )

  return [oppsett, endre]
}

/**
 * Panelene rettighetene `r` gir: de med en funksjon bare når den innloggede
 * har den i fagmiljøet hen arbeider i (`public.mine_funksjoner()`).
 */
export const modultilgang = (r: Rettigheter): Tilgang => tilgangFor(r.arbeidsfagmiljo, (funksjon, fagmiljo) => harFunksjon(r, funksjon, fagmiljo))

/** Det samme for hentingen, som kjenner panelene bare ved navn. */
export function paneltilgang(r: Rettigheter): Paneltilgang {
  const tilgang = modultilgang(r)
  return (modul) => erForsidemodul(modul) && tilgang(modul)
}

/**
 * Panelene den innloggede har nå. Følger rettighetene, så et panel forsvinner
 * og kommer tilbake med funksjonen og fagmiljøbyttet.
 */
export function useModultilgang(): Tilgang {
  const rettigheter = useRettigheter()
  return useMemo(() => modultilgang(rettigheter), [rettigheter])
}

/**
 * Glemmer det som er hentet til panelene rettighetene ikke lenger gir, hver
 * gang de endres, også når forsiden ikke vises (brukt i `App`). Et panel som
 * kommer tilbake, henter da på nytt i stedet for å vise det gamle.
 */
export function useGlemPanelerUtenTilgang(rettigheter: Rettigheter): void {
  useEffect(() => glemPanelerUtenTilgang(paneltilgang(rettigheter)), [rettigheter])
}
