import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { byggStoffregister, STOFFREGISTERDATA, stoffslug, type Registerstruktur, type Stoffregister } from '../domain/stoffregister'
import { erTomt, type Riktekstdokument } from '../faginnhold/riktekst'
import { nyEndring, type Endringskontekst } from '../endringslogg/operasjon'
import { useHenting } from '../hooks/useHenting'
import { useErLedig } from '../hooks/useNaarLedig'
import type { Registerlager } from './api'
import { endreStruktur, type Registerdatabase, type Registerendring } from './modell'

/**
 * Stoffregisteret i appen: datafilen, fagsidene og inndelingen i databasen,
 * og handlingene som endrer inndelingen, arkivet og papirkurven.
 *
 * Sidemenyen, helsiden (`#/stoffregister`) og fagsidene deler denne ene
 * kilden, så en endring ett sted vises de andre stedene med en gang. En
 * endring i inndelingen vises før databasen har svart; kallene går ett og ett
 * i den rekkefølgen de ble gjort, og når køen er tom, hentes det databasen
 * faktisk har. Sa databasen nei, avviser handlingen med meldingen, og det som
 * vises, rettes av hentingen. Blir fanen synlig igjen og det er lenge siden
 * registeret ble hentet ({@link REGISTERET_ER_GAMMELT_MS}), hentes det på
 * nytt, så endringer fra andre kommer med.
 *
 * Når appen er vist og nettleseren har tid til overs, ryddes papirkurven
 * for det som har ligget der i mer enn 30 dager (`rydd_stoffpapirkurven`),
 * for den som kan endre registeret.
 */
/**
 * `oppsummering` er det brukeren skrev om endringen til endringsloggen, der
 * handlingen har et skjema; uten den beskriver loggen endringen selv.
 */
export interface Registerhandlinger {
  opprettKategori: (navn: string, forelder: string | null, oppsummering?: string) => Promise<string>
  endreKategori: (kategori: string, navn: string, oppsummering?: string) => Promise<void>
  flyttKategori: (kategori: string, forelder: string | null, indeks: number) => Promise<void>
  arkiverKategori: (kategori: string, arkivert: boolean) => Promise<void>
  slettKategori: (kategori: string) => Promise<void>
  plasserStoff: (stoff: string, fra: string | null, til: string | null) => Promise<void>
  arkiverStoff: (stoff: string, arkivert: boolean) => Promise<void>
  slettStoff: (stoff: string) => Promise<void>
  gjenopprettStoff: (stoff: string) => Promise<void>
  slettStoffForGodt: (stoff: string) => Promise<void>
  tomPapirkurven: () => Promise<number>
  /**
   * En ny fagside, lagt i kategorien når den er gitt, som én endring i loggen.
   * Gir nøkkelen. `undefined` for andre enn administratorer.
   */
  opprettStoffside?: (navn: string, kategori: string | null, oppsummering?: string) => Promise<string>
}

export interface Stoffregisterkilde {
  register: Stoffregister
  /** Den korte oppsummeringen av stoffet, fra fagsiden. `null` når den ikke er skrevet. */
  oppsummering: (slug: string) => Riktekstdokument | null
  handlinger: Registerhandlinger
  /** Om den innloggede er systemarkitekt: ser utkastene og papirkurven, og kan slette det som har innhold. */
  admin: boolean
  /** Om den innloggede kan endre inndelingen og arkivet (`mine_rettigheter().stoffregister`). Ellers bare lesing. */
  kanEndre: boolean
  /** Meldingen når registeret ikke kunne hentes, ellers `null`. */
  feil: string | null
  hentPaNytt: () => void
}

interface Valg {
  lager: Registerlager
  admin: boolean
  kanEndre: boolean
  /** Lager utkastet til en ny fagside, som en del av handlingen. Bare for administratorer. */
  opprettSide?: (navn: string, slug: string, endring: Endringskontekst) => Promise<void>
}

/** Det som vises: inndelingen databasen har, med endringene som er på vei. */
interface Lokal {
  grunnlag: Registerdatabase
  struktur: Registerstruktur
}

/**
 * Så gammelt må det hentede registeret være før et fanebytte henter det på
 * nytt. Registeret endres sjelden og av få, og lesingen er blant de tyngste
 * appen gjør (#1076). Egne endringer henter det uansett med en gang, og
 * databasen kontrollerer hver endring mot det den selv har.
 */
export const REGISTERET_ER_GAMMELT_MS = 10 * 60_000

export function useLagStoffregisterkilde({ lager, admin, kanEndre, opprettSide }: Valg): Stoffregisterkilde {
  const henting = useHenting(useCallback(() => lager.les(admin ? 'utkast' : 'publisert'), [lager, admin]))
  const { hentPaNytt } = henting
  const data = henting.tilstand.status === 'klar' ? henting.tilstand.data : null
  // Når det som vises, ble hentet. Uten noe hentet, og etter en henting som feilet, prøver neste fanebytte igjen.
  const hentet = useRef(0)
  useEffect(() => {
    hentet.current = data ? Date.now() : 0
  }, [data])
  const [lokal, setLokal] = useState<Lokal | null>(null)
  // Et nytt svar fra databasen gjelder foran det som ble vist før det.
  const struktur = data && (lokal?.grunnlag === data ? lokal.struktur : data.struktur)

  const gjeldende = useRef<Lokal | null>(null)
  gjeldende.current = data && struktur ? { grunnlag: data, struktur } : null
  const underveis = useRef(0)
  const ko = useRef<Promise<unknown>>(Promise.resolve())

  const utfor = useCallback(
    <T,>(kall: () => Promise<T>, endring?: Registerendring): Promise<T> => {
      const naa = gjeldende.current
      if (endring && naa) {
        const neste = { grunnlag: naa.grunnlag, struktur: endreStruktur(naa.struktur, endring) }
        gjeldende.current = neste
        setLokal(neste)
      }
      underveis.current += 1
      const svar = ko.current.then(kall)
      ko.current = svar.catch(() => undefined)
      return svar.finally(() => {
        underveis.current -= 1
        if (underveis.current === 0) hentPaNytt()
      })
    },
    [hentPaNytt],
  )

  // Ryddingen er skriving i bakgrunnen og venter til nettleseren har tid til overs.
  const ledig = useErLedig()
  useEffect(() => {
    if (!kanEndre || !ledig) return
    let aktuell = true
    lager.rydd().then(
      (antall) => {
        if (aktuell && antall > 0) hentPaNytt()
      },
      () => undefined,
    )
    return () => {
      aktuell = false
    }
  }, [lager, hentPaNytt, kanEndre, ledig])

  useEffect(() => {
    const naarSynlig = () => {
      if (document.visibilityState !== 'visible' || underveis.current > 0) return
      if (Date.now() - hentet.current >= REGISTERET_ER_GAMMELT_MS) void hentPaNytt()
    }
    document.addEventListener('visibilitychange', naarSynlig)
    return () => document.removeEventListener('visibilitychange', naarSynlig)
  }, [hentPaNytt])

  const handlinger = useMemo<Registerhandlinger>(
    () => ({
      opprettKategori: (navn, forelder, oppsummering) =>
        utfor(() => lagerFor(lager, nyEndring(oppsummering)).opprettKategori(navn, forelder)),
      endreKategori: (kategori, navn, oppsummering) =>
        utfor(() => lagerFor(lager, nyEndring(oppsummering)).endreKategori(kategori, navn), {
          type: 'endre-kategori',
          kategori,
          navn: navn.trim(),
        }),
      flyttKategori: (kategori, forelder, indeks) =>
        utfor(() => lager.flyttKategori(kategori, forelder, indeks), { type: 'flytt-kategori', kategori, forelder, indeks }),
      arkiverKategori: (kategori, arkivert) =>
        utfor(() => lager.arkiverKategori(kategori, arkivert), { type: 'arkiver-kategori', kategori, arkivert }),
      slettKategori: (kategori) => utfor(() => lager.slettKategori(kategori), { type: 'slett-kategori', kategori }),
      plasserStoff: (stoff, fra, til) =>
        utfor(() => lager.plasserStoff(stoff, fra, til), { type: 'plasser-stoff', stoff, fra, til }),
      arkiverStoff: (stoff, arkivert) =>
        utfor(() => lager.arkiverStoff(stoff, arkivert), { type: 'sett-status', stoff, status: arkivert ? 'arkivert' : null }),
      slettStoff: (stoff) => utfor(() => lager.slettStoff(stoff), { type: 'sett-status', stoff, status: 'papirkurv' }),
      gjenopprettStoff: (stoff) => utfor(() => lager.gjenopprettStoff(stoff), { type: 'sett-status', stoff, status: null }),
      slettStoffForGodt: (stoff) =>
        utfor(() => lager.slettStoffForGodt(stoff), { type: 'sett-status', stoff, status: 'fjernet' }),
      tomPapirkurven: () => utfor(() => lager.tomPapirkurven()),
      ...(opprettSide && {
        opprettStoffside: (navn: string, kategori: string | null, oppsummering?: string) =>
          utfor(async () => {
            const slug = stoffslug(navn)
            if (!slug) throw new Error('Navnet må ha minst én bokstav eller ett tall.')
            // Siden og plasseringen er én handling i endringsloggen.
            const endring = nyEndring(oppsummering)
            await opprettSide(navn.trim(), slug, endring)
            if (kategori) {
              // Siden er laget selv om plasseringen feiler: si det som det er.
              // Prøver man igjen, åpnes siden som alt finnes.
              try {
                await lagerFor(lager, endring).plasserStoff(slug, null, kategori)
              } catch (e) {
                const grunn = e instanceof Error ? e.message : String(e)
                throw new Error(`Fagsiden «${navn.trim()}» er laget, men ble ikke lagt i kategorien: ${grunn} Den står under «Andre stoffer».`)
              }
            }
            return slug
          }),
      }),
    }),
    [lager, utfor, opprettSide],
  )

  const sider = data?.sider
  const register = useMemo(
    () => byggStoffregister(sider, STOFFREGISTERDATA, struktur),
    [sider, struktur],
  )
  const oppsummering = useMemo(() => {
    const perSlug = new Map((sider ?? []).map((s) => [s.slug, s.oppsummering]))
    return (slug: string) => {
      const dokument = perSlug.get(slug)
      return dokument && !erTomt(dokument) ? dokument : null
    }
  }, [sider])

  const feil = henting.tilstand.status === 'feil' ? henting.tilstand.melding : null
  return useMemo(
    () => ({ register, oppsummering, handlinger, admin, kanEndre, feil, hentPaNytt }),
    [register, oppsummering, handlinger, admin, kanEndre, feil, hentPaNytt],
  )
}

/** Lageret for handlingen, når lageret kan føre handlinger; ellers lageret selv. */
const lagerFor = (lager: Registerlager, endring: Endringskontekst): Registerlager => lager.medEndring?.(endring) ?? lager

const Kontekst = createContext<Stoffregisterkilde | null>(null)

export function StoffregisterkildeProvider({ kilde, children }: { kilde: Stoffregisterkilde; children: ReactNode }) {
  return <Kontekst.Provider value={kilde}>{children}</Kontekst.Provider>
}

/** Registeret med handlingene, eller `null` utenfor en {@link StoffregisterkildeProvider} — da kan ingenting endres. */
export function useStoffregisterkilde(): Stoffregisterkilde | null {
  return useContext(Kontekst)
}
