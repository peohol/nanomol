import { useCallback, useMemo, type ReactNode } from 'react'
import { useProfil } from './auth/okt'
import { RettigheterKilde, type OppdaterRettigheter, type Rettigheter } from './auth/rettigheter'
import { klient } from './auth/klient'
import { nettleserlager } from './auth/mellomlager'
import { useMineRedaktoransvar } from './redaktorer/useMineRedaktoransvar'
import { GruppekildeProvider, type Gruppekilde } from './grupper/kilde'
import { FavorittkildeProvider } from './favoritter/Favorittkilde'
import { AutoerstattProvider } from './autoerstatt/Autoerstattkilde'
import { MaleenhetKilde } from './enheter/Maleenhet'
import { lagAutoerstattlager } from './autoerstatt/lagring'
import { lagFavorittlager } from './favoritter/lagring'
import { BEVEGELSE, TEMA } from './domain/systemvalg'
import { lagFaginnholdslager, lagerFor } from './faginnhold/lagring'
import { lagFaginnholdsleser } from './faginnhold/lesing'
import { lagKurateringsklient } from './kuratering/klient'
import type { Endringskontekst } from './endringslogg/operasjon'
import type { Hvilende } from './faginnhold/globaltSok'
import { lagRegisterlager } from './stoffregister/api'
import { StoffregisterkildeProvider, useLagStoffregisterkilde } from './stoffregister/Stoffregisterkilde'
import { lagLegemiddelleser, lagLegemiddelsok } from './legemiddeldata/lesing'
import { lagCypinfoleserOmIBruk, lagCypinfosokOmIBruk } from './cypinfo/lesing'
import { cypinfoSynlig } from './cypinfo/stoffside'
import { lagBivirkningsleser } from './bivirkninger/lesing'
import { lagKjemileser } from './kjemi/lesing'
import { lagLableser, lagLabsokleser } from './farmakologiportalen/lesing'
import { useSokeindeks, type Sokeindekshenter } from './hooks/useSokeindeks'
import { useKontosynk, useKontovalg } from './hooks/useKontovalg'
import { useHusketValg } from './hooks/useSystemvalg'
import { lesThcVisning, THC_VISNING } from './domain/thcPlot'
import { Lastefeil } from './oppdatering/nylasting'

/**
 * Lesingen av fagsøkets kilder, hentet først når indeksen skal bygges (ved
 * ledig tid, eller første gang noen søker): den drar med seg lesingen av
 * fagsidene og forbindelsesdataene, som ikke trengs for å vise appen.
 */
const hentFagsok = () =>
  import('./faginnhold/globaltSok').catch((feil: unknown) => {
    throw new Lastefeil(feil)
  })

/**
 * Det som følger kontoen og ikke fagmiljøet fortolkningen gjelder:
 * preferansene, stoffregisteret og fagsøket, favorittene og autoerstatt.
 * Hentes én gang og står gjennom et bytte av fagmiljø.
 */
function useKonto(brukerId: string, rettigheter: Rettigheter) {
  const tema = useKontovalg(TEMA, brukerId)
  const bevegelse = useKontovalg(BEVEGELSE, brukerId)
  // Visualiseringen i THC-syremodulen, med den valgte eller alle
  // sikkerhetsmarginene, følger brukeren som de andre preferansene.
  const [thcVisning, settThcVisning] = useHusketValg(THC_VISNING.lagring, lesThcVisning, 'valgt')
  const velgThcVisning = useKontosynk(THC_VISNING.konto, lesThcVisning, thcVisning, settThcVisning, brukerId)
  const thcVisualisering = useMemo(() => ({ visning: thcVisning, onVelg: velgThcVisning }), [thcVisning, velgThcVisning])
  // Regelsettene den innloggede er redaktør for (P5), i alle fagmiljøer.
  const mineRedaktoransvar = useMineRedaktoransvar(brukerId, rettigheter.redaktor)
  const faginnholdsklienter = useMemo(
    () => ({
      leser: lagFaginnholdsleser(klient()),
      lager: lagFaginnholdslager(klient()),
      legemidler: lagLegemiddelleser(klient()),
      cypinfo: lagCypinfoleserOmIBruk(klient()),
      bivirkninger: lagBivirkningsleser(klient()),
      kjemi: lagKjemileser(klient()),
      laboratorier: lagLableser(klient()),
      kuratering: lagKurateringsklient(klient()),
    }),
    [],
  )

  // Stoffregisteret: datafilen, med navnene fagsidene i databasen har og
  // sidene registeret ikke kjenner, og inndelingen, arkivet og papirkurven.
  // Redaktørene ser også sidene som ikke er publisert, og lager nye.
  const registerlager = useMemo(() => lagRegisterlager(klient()), [])
  const opprettSide = useCallback(
    async (navn: string, slug: string, endring: Endringskontekst) => {
      await lagerFor(faginnholdsklienter.lager, endring).opprettUtkast('infoside', { navn, slug })
    },
    [faginnholdsklienter.lager],
  )
  // Utkastene og papirkurven er for systemarkitektene, inndelingen for dem
  // med rett til å endre registeret. En ny fagside krever begge deler og
  // retten til å redigere faginnholdet, som er systemarkitektenes.
  const stoffregister = useLagStoffregisterkilde({
    lager: registerlager,
    admin: rettigheter.systemarkitekt,
    kanEndre: rettigheter.stoffregister,
    ...(rettigheter.systemarkitekt && rettigheter.stoffregister && { opprettSide }),
  })
  const { register } = stoffregister
  // Favorittene står både på stoffsidene og i menyen, med stoffets egen
  // nøkkel også for en gammel adresse til det.
  const favorittlager = useMemo(() => lagFavorittlager(klient()), [])
  const autoerstattlager = useMemo(() => lagAutoerstattlager(klient()), [])
  const kanoniskStoff = useCallback((nokkel: string) => register.kanonisk(nokkel)?.slug ?? nokkel, [register])

  // Fagsøket: indeksen over alt publisert fagstoff, hentet når arbeidsflaten er
  // vist og appen har tid til overs, eller første gang noen søker før det. De
  // andre navnene et stoff er kjent under, står i stoffregisteret, og navnene
  // på de publiserte sidene leses derfra først, så et stoffnavn finnes før
  // innholdet er hentet. Søket viser selv at det henter.
  // CYPinfo er med bare for dem som ser det på fagsidene (`CYPINFO_VISES_FOR`).
  const cypinfoISoket = cypinfoSynlig(rettigheter)
  // Kildene databasen ikke rakk å svare for, hviler til brukeren ber om et nytt forsøk.
  const hvilendeSokekilder = useMemo<Hvilende>(() => new Map(), [])
  const hentSokeindeks = useCallback<Sokeindekshenter>(
    async (delvis, provAlt, haster) => {
      const { lagSideleser, lagVersjonsleser, lesSokeindeks } = await hentFagsok()
      const db = klient()
      if (provAlt) hvilendeSokekilder.clear()
      return lesSokeindeks(
        {
          sider: lagSideleser(db),
          stoffer: async () => (await lagRegisterlager(db).les('publisert')).sider,
          legemidler: lagLegemiddelsok(db),
          cypinfo: cypinfoISoket ? lagCypinfosokOmIBruk(db) : null,
          laboratorier: lagLabsokleser(db),
          versjoner: lagVersjonsleser(db),
          mellomlager: nettleserlager,
          hviler: hvilendeSokekilder,
        },
        { haster },
        delvis,
      )
    },
    [cypinfoISoket, hvilendeSokekilder],
  )
  const sokeindeks = useSokeindeks(hentSokeindeks)

  return {
    tema,
    bevegelse,
    thcVisualisering,
    mineRedaktoransvar,
    faginnholdsklienter,
    stoffregister,
    sokeindeks,
    favorittlager,
    autoerstattlager,
    kanoniskStoff,
  }
}

export type Konto = ReturnType<typeof useKonto>

/**
 * Kildene som følger kontoen ({@link useKonto}), med rettighetene, gruppene og
 * måleenheten, rundt arbeidsflaten. De står gjennom et bytte av fagmiljø.
 */
export function Kontoflate({
  rettigheter,
  oppdaterRettigheter,
  arbeidskontekst,
  grupper,
  children,
}: {
  rettigheter: Rettigheter
  oppdaterRettigheter: OppdaterRettigheter
  arbeidskontekst: string | null
  grupper: Gruppekilde
  children: (konto: Konto) => ReactNode
}) {
  const profil = useProfil()
  const konto = useKonto(profil.id, rettigheter)
  // Måleenheten konsentrasjonene vises i, fra preferansene, gjelder overalt,
  // og det samme gjør rettighetene og gruppene.
  return (
    <RettigheterKilde verdi={rettigheter} oppdater={oppdaterRettigheter} arbeidskontekst={arbeidskontekst}>
      <GruppekildeProvider verdi={grupper}>
        <MaleenhetKilde brukerId={profil.id}>
          <StoffregisterkildeProvider kilde={konto.stoffregister}>
            <FavorittkildeProvider lager={konto.favorittlager} brukerId={profil.id} kanonisk={konto.kanoniskStoff}>
              <AutoerstattProvider lager={konto.autoerstattlager} brukerId={profil.id}>
                {children(konto)}
              </AutoerstattProvider>
            </FavorittkildeProvider>
          </StoffregisterkildeProvider>
        </MaleenhetKilde>
      </GruppekildeProvider>
    </RettigheterKilde>
  )
}
