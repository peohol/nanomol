/**
 * Økten appen kjører i: hvem som er logget inn, og profilen vedkommende har.
 *
 * Tilstanden ligger ett sted, slik at portvakten foran appen, verktøylinja og
 * kontopanelet aldri kan se ulike ting. Profilen hentes rett etter økten, og
 * `klar` slås ikke på før begge deler er avklart — ellers ville den kliniske
 * appen rukket å blinke fram for en som egentlig skal til oppsettet.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import type { Profil } from '@delt/profil'
import { brukernavnFraAuthAdresse } from '@delt/brukernavn'
import { avsluttVarslerVedUtlogging } from '../chatvarsler/api'
import { tilgangFor, type Tilgang } from '../domain/tilgang'
import * as api from './api'
import { erKonfigurert, klient, oktenErUtlopt } from './klient'
import { tomMellomlageret } from './mellomlager'
import { meldOktskifte } from './oktskifte'
import { vedAvsluttetTilgang } from './tilgangsstans'
import { useJevnligSjekk } from '../hooks/useJevnligSjekk'

interface Oktverdi {
  /** Hva som skal vises nå. Se `domain/tilgang.ts`. */
  tilgang: Tilgang
  /** Sant når det finnes en økt, også før profilen er hentet. */
  harOkt: boolean
  profil: Profil | null
  /** Adressen engangskoden sendes til; `null` når kontoen bare har den interne. */
  epost: string | null
  /** Sant når appen ikke er koblet mot brukerdatabasen i det hele tatt. */
  mangler: boolean
  /** Henter profilen på nytt etter at oppslaget gikk galt. */
  forsokPaaNytt: () => void
  loggInn: (brukernavnEllerEpost: string, passord: string, husk: boolean) => Promise<string | null>
  sendEngangskode: (epost: string) => Promise<string | null>
  loggInnMedKode: (epost: string, kode: string, husk: boolean) => Promise<string | null>
  loggUt: () => Promise<void>
  /** Legger en nyskrevet profil til grunn uten å hente den på nytt. */
  settProfil: (profil: Profil) => void
  oppfriskProfil: () => Promise<void>
}

const Sammenheng = createContext<Oktverdi | null>(null)

export function OktProvider({ children }: { children: ReactNode }) {
  const mangler = !erKonfigurert()
  const [okt, setOkt] = useState<Session | null>(null)
  const [oktAvklart, setOktAvklart] = useState(mangler)
  const [profil, setProfil] = useState<Profil | null>(null)
  /** Brukeren profilen i tilstanden hører til. Holder de to i takt. */
  const [profilFor, setProfilFor] = useState<string | null>(null)
  const [profilfeil, setProfilfeil] = useState(false)
  /** Sant når kontoen ikke har et aktivt medlemskap (P2.0). */
  const [avsluttet, setAvsluttet] = useState(false)
  /** Økes for å hente profilen på nytt etter en feil. */
  const [forsok, setForsok] = useState(0)

  const brukerId = okt?.user.id ?? null
  const adresse = okt?.user.email ?? null
  const epost = adresse !== null && brukernavnFraAuthAdresse(adresse) === null ? adresse : null

  useEffect(() => {
    if (mangler) return
    /** Kontoen som sist var logget inn i fanen. */
    let forrige: string | null = null
    const { data } = klient().auth.onAuthStateChange((hendelse, ny) => {
      // Det som er lagret i nettleseren, hører til den som var logget inn.
      if (hendelse === 'SIGNED_OUT') void tomMellomlageret()
      // Det som er husket i minnet, også, når en annen konto tar over.
      const naa = ny?.user.id ?? null
      if (hendelse === 'SIGNED_OUT' || naa !== forrige) meldOktskifte()
      forrige = naa
      setOkt(ny)
    })

    // En økt som ikke skulle huskes, og som har nådd grensen sin, avsluttes
    // før appen vises (`oktlagring.ts`).
    void (oktenErUtlopt() ? api.loggUt().catch(() => undefined) : Promise.resolve())
      .then(() => klient().auth.getSession())
      .then(({ data: { session } }) => setOkt(session))
      .catch(() => setOkt(null))
      .finally(() => setOktAvklart(true))

    return () => data.subscription.unsubscribe()
  }, [mangler])

  // Og mens appen står åpen: når fanen kommer fram igjen, og jevnlig.
  const sjekkGrensen = useCallback(() => {
    if (brukerId !== null && oktenErUtlopt()) void api.loggUt().catch(() => undefined)
  }, [brukerId])
  useJevnligSjekk(sjekkGrensen)

  /**
   * Kontoen står uten aktivt medlemskap: appen viser hvorfor (porten), og det
   * som er lagret i nettleseren og husket i minnet om kontoen, glemmes. Økten
   * står til den går ut eller brukeren logger ut; databasen gir den
   * ingenting i mellomtiden.
   */
  const stengUte = useCallback(async (bruker: string) => {
    await tomMellomlageret()
    meldOktskifte()
    setProfil(null)
    setProfilfeil(false)
    setAvsluttet(true)
    setProfilFor(bruker)
  }, [])

  // Medlemskapet kan avsluttes mens fanen står åpen (P3). Sier et svar fra
  // databasen det, spørres databasen om det gjelder denne kontoen nå, før
  // appen stenges; et svar som feiler, endrer ingenting.
  useEffect(() => {
    if (brukerId === null || avsluttet) return
    let sjekker = false
    let gjelder = true
    const avmeld = vedAvsluttetTilgang(() => {
      if (sjekker) return
      sjekker = true
      api
        .hentMedlemskapsstatus()
        .then(async (status) => {
          if (gjelder && status === 'avsluttet') await stengUte(brukerId)
        })
        .catch(() => undefined)
        .finally(() => {
          sjekker = false
        })
    })
    return () => {
      gjelder = false
      avmeld()
    }
  }, [brukerId, avsluttet, stengUte])

  useEffect(() => {
    if (brukerId === null) {
      setProfil(null)
      setProfilFor(null)
      setProfilfeil(false)
      setAvsluttet(false)
      return
    }
    let gjelder = true

    void (async () => {
      try {
        const hentet = await api.hentProfil()
        if (!gjelder) return
        if (!hentet) {
          // Økten står, men profilen er ikke synlig. Enten er medlemskapet
          // avsluttet, og da gir databasen ingenting (P2.0): brukeren skal få
          // vite det, ikke se tomme sider. Det som er lagret i nettleseren,
          // tømmes. Ellers er kontoen fjernet mens fanen sto åpen, og
          // brukeren hører hjemme på innloggingssiden.
          if ((await api.hentMedlemskapsstatus()) === 'avsluttet') {
            if (gjelder) await stengUte(brukerId)
            return
          }
          await api.loggUt()
          return
        }
        setProfil(hentet)
        setProfilfeil(false)
        setAvsluttet(false)
        setProfilFor(brukerId)
      } catch {
        if (!gjelder) return
        // Nettet eller tjenesten svarte ikke. Uten dette ville brukeren blitt
        // stående på en tom skjerm til noen lastet siden på nytt: økten er
        // avklart, og oppslaget prøves ikke om igjen av seg selv.
        setProfil(null)
        setProfilfeil(true)
        setProfilFor(brukerId)
      }
    })()

    return () => {
      gjelder = false
    }
  }, [brukerId, forsok, stengUte])

  const forsokPaaNytt = useCallback(() => {
    setProfilfeil(false)
    setAvsluttet(false)
    setProfilFor(null)
    setForsok((runde) => runde + 1)
  }, [])

  const oppfriskProfil = useCallback(async () => {
    if (brukerId === null) return
    const hentet = await api.hentProfil()
    setProfil(hentet)
    setProfilfeil(false)
    setProfilFor(brukerId)
  }, [brukerId])

  const loggUt = useCallback(async () => {
    await avsluttVarslerVedUtlogging(brukerId)
    await api.loggUt()
  }, [brukerId])

  const verdi = useMemo<Oktverdi>(() => {
    const klar = oktAvklart && (brukerId === null || profilFor === brukerId)
    return {
      tilgang: tilgangFor({ klar, harOkt: brukerId !== null, profil, profilfeil, avsluttet }),
      harOkt: oktAvklart && brukerId !== null,
      profil,
      epost,
      mangler,
      forsokPaaNytt,
      loggInn: api.loggInn,
      sendEngangskode: api.sendEngangskode,
      loggInnMedKode: api.loggInnMedKode,
      loggUt,
      settProfil: (ny) => {
        setProfil(ny)
        setProfilFor(ny.id)
      },
      oppfriskProfil,
    }
  }, [
    oktAvklart,
    epost,
    brukerId,
    profilFor,
    profil,
    profilfeil,
    avsluttet,
    mangler,
    loggUt,
    forsokPaaNytt,
    oppfriskProfil,
  ])

  return <Sammenheng.Provider value={verdi}>{children}</Sammenheng.Provider>
}

export function useOkt(): Oktverdi {
  const verdi = useContext(Sammenheng)
  if (!verdi) throw new Error('useOkt må stå innenfor <OktProvider>')
  return verdi
}

/**
 * Profilen til den innloggede brukeren, der det er gitt at noen er inne —
 * altså overalt inne i appen og i kontopanelet.
 */
export function useProfil(): Profil {
  const { profil } = useOkt()
  if (!profil) throw new Error('Ingen profil i økten')
  return profil
}
