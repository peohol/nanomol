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
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import type { Profil } from '@delt/profil'
import { brukernavnFraAuthAdresse } from '@delt/brukernavn'
import { innloggingsmetode } from '@delt/engangskode'
import { avsluttVarslerVedUtlogging, bindTilInnlogget } from '../chatvarsler/api'
import { tilgangFor, type Tilgang } from '../domain/tilgang'
import * as api from './api'
import { erKonfigurert, glemOktenPaEnheten, klient, lagretBruker, oktenErUtlopt, tidTilGrensen } from './klient'
import { innenfor, UTLOGGING_MAKS_MS } from './oktlagring'
import { tokenpastander } from './kontobundet'
import { tomMellomlageret } from './mellomlager'
import { meldOktskifte } from './oktskifte'
import { vedAvsluttetTilgang } from './tilgangsstans'
import { useJevnligSjekk } from '../hooks/useJevnligSjekk'
import { taVareVedUtlogging } from '../oppdatering/bevaring'

interface Oktverdi {
  /** Hva som skal vises nå. Se `domain/tilgang.ts`. */
  tilgang: Tilgang
  /** Sant når det finnes en økt, også før profilen er hentet. */
  harOkt: boolean
  profil: Profil | null
  /** Adressen engangskoden sendes til; `null` når kontoen bare har den interne. */
  epost: string | null
  /** Hvordan økten ble startet (`password`, `otp`), fra tilgangstokenet; `null` uten økt. */
  metode: string | null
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
  const tilgangstoken = okt?.access_token ?? null
  const metode = useMemo(() => (tilgangstoken ? innloggingsmetode(tokenpastander(tilgangstoken)) : null), [tilgangstoken])

  /** Sant mens en utlogging gjør seg ferdig: appen er låst, og innloggingen venter (`avslutter`). */
  const [utlogging, setUtlogging] = useState(false)

  /**
   * Logger ut på enheten: varslene først, mens kontoen fortsatt er logget inn
   * (`avsluttVarslerVedUtlogging`), så økten, som slettes fra enheten også
   * når nettet ikke svarer. Appen låses med én gang og viser «Logger ut»;
   * innloggingen kommer først når alt er ryddet, så en ny innlogging ikke kan
   * slettes av den gamle utloggingen. Ventingen på nettet har en grense
   * (`UTLOGGING_MAKS_MS`); deretter glemmes økten på enheten uansett.
   */
  const avslutter = useRef(false)
  const loggUtKonto = useCallback(async (bruker: string | null) => {
    if (avslutter.current) return
    avslutter.current = true
    setUtlogging(true)
    try {
      await innenfor(
        2 * UTLOGGING_MAKS_MS,
        (async () => {
          await avsluttVarslerVedUtlogging(bruker).catch(() => undefined)
          await api.loggUt()
        })(),
      )
    } finally {
      glemOktenPaEnheten()
      // Som ved `SIGNED_OUT`, som ikke kommer når Auth ikke kunne nås.
      await innenfor(UTLOGGING_MAKS_MS, tomMellomlageret())
      meldOktskifte()
      setOkt(null)
      avslutter.current = false
      setUtlogging(false)
    }
  }, [])

  /**
   * En økt uten «Hold meg innlogget» som har nådd grensen (`oktlagring.ts`):
   * appen låses før noe annet, og utloggingen går som en vanlig. Kontoen
   * leses fra kapslene når økten ikke er lastet ennå, så varslene på enheten
   * avsluttes også da. Det brukeren holdt på med, tas vare på til den samme
   * brukeren logger inn igjen (`taVareVedUtlogging`).
   */
  const avsluttUtlopt = useCallback(
    async (bruker: string | null) => {
      taVareVedUtlogging()
      // Låst med én gang, også mens kontoen leses fra kapslene.
      setUtlogging(true)
      setOkt(null)
      try {
        await loggUtKonto(bruker ?? (await lagretBruker().catch(() => null)))
      } finally {
        if (!avslutter.current) setUtlogging(false)
      }
    },
    [loggUtKonto],
  )

  useEffect(() => {
    if (mangler) return
    /** Kontoen som sist var logget inn i fanen. */
    let forrige: string | null = null
    const { data } = klient().auth.onAuthStateChange((hendelse, ny) => {
      // En økt forbi grensen slippes ikke inn igjen, heller ikke av en
      // hendelse som kommer sent (en fornyelse som var på vei).
      if (ny && oktenErUtlopt()) {
        void avsluttUtlopt(ny.user.id)
        return
      }
      // Logget ut fra en annen fane, eller av Auth: det brukeren holdt på
      // med, tas vare på før appen låses. Ikke når brukeren logget ut her.
      if (hendelse === 'SIGNED_OUT' && !avslutter.current) taVareVedUtlogging()
      // Det som er lagret i nettleseren, hører til den som var logget inn.
      if (hendelse === 'SIGNED_OUT') void tomMellomlageret()
      // Det som er husket i minnet, også, når en annen konto tar over.
      const naa = ny?.user.id ?? null
      if (hendelse === 'SIGNED_OUT' || naa !== forrige) meldOktskifte()
      forrige = naa
      setOkt(ny)
    })

    // En økt som ikke skulle huskes, og som har nådd grensen sin, avsluttes
    // før appen vises.
    void (async () => {
      if (oktenErUtlopt()) await avsluttUtlopt(null)
      const {
        data: { session },
      } = await klient().auth.getSession()
      const gyldig = session && !oktenErUtlopt() ? session : null
      // Uten økt hører ingenting i nettleserens lager til noen: det som ble
      // lagret under en økt som sluttet uten utlogging (nettleseren lukket en
      // økt som ikke skulle huskes), slettes.
      if (!gyldig) void tomMellomlageret()
      setOkt(gyldig)
    })()
      .catch(() => setOkt(null))
      .finally(() => setOktAvklart(true))

    return () => data.subscription.unsubscribe()
  }, [mangler, avsluttUtlopt])

  // Enheten er bundet til kontoen som er logget inn, så varslene til den sier
  // hva de gjelder (#805, `chatvarsler/binding.ts`); uten innlogget konto
  // fjernes bindingen.
  useEffect(() => {
    if (!oktAvklart) return
    void bindTilInnlogget(brukerId).catch(() => undefined)
  }, [oktAvklart, brukerId])

  // Og mens appen står åpen: akkurat ved grensen, og når fanen kommer fram
  // igjen og jevnlig, siden nettleseren kan utsette tidtakeren i en fane som
  // ligger i bakgrunnen.
  const sjekkGrensen = useCallback(() => {
    if (brukerId !== null && oktenErUtlopt()) void avsluttUtlopt(brukerId)
  }, [brukerId, avsluttUtlopt])
  useJevnligSjekk(sjekkGrensen)
  useEffect(() => {
    if (brukerId === null) return
    const igjen = tidTilGrensen()
    if (igjen === null) return
    // setTimeout tåler høyst 2^31 − 1 ms; grensen er tolv timer.
    const tidtaker = window.setTimeout(sjekkGrensen, Math.min(igjen + 1000, 2 ** 31 - 1))
    return () => window.clearTimeout(tidtaker)
  }, [brukerId, sjekkGrensen])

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
          await loggUtKonto(brukerId)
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
  }, [brukerId, forsok, stengUte, loggUtKonto])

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

  const loggUt = useCallback(() => loggUtKonto(brukerId), [brukerId, loggUtKonto])

  const verdi = useMemo<Oktverdi>(() => {
    const klar = oktAvklart && (brukerId === null || profilFor === brukerId)
    return {
      tilgang: tilgangFor({ klar, harOkt: brukerId !== null, profil, profilfeil, avsluttet, avslutter: utlogging }),
      harOkt: oktAvklart && brukerId !== null,
      profil,
      epost,
      metode,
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
    metode,
    brukerId,
    profilFor,
    profil,
    profilfeil,
    avsluttet,
    utlogging,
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
