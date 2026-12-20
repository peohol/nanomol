import { SearchStep } from '../SearchStep'
import { BandStep } from '../BandStep'
import { EtgPasteStep } from '../EtgPasteStep'
import { EtgStep } from '../EtgStep'
import { KontrollStep } from '../KontrollStep'
import { PasteStep } from '../PasteStep'
import { RusStep } from '../RusStep'
import { ThcStep } from '../ThcStep'
import { BeUrinStep } from '../BeUrinStep'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { CUTOFF_SPORSMAL } from '../../domain/valg'
import { reglerForModul } from '../../faginnhold/scenarioregler'
import { SKJULT_FORTOLKNING, VIST_FORTOLKNING } from '../../hooks/useKeyboard'
import type { Konto } from '../../Kontoflate'
import type { Fortolkning } from './useFortolkning'

const KOPIFEIL = 'Fikk ikke tilgang til utklippstavlen. Kopier teksten manuelt.'

/**
 * Fortolkningen på skjermen: steget som vises ({@link Fortolkning}`.vist`).
 * Står montert også når en annen side ligger over den (`fortolkningSkjult`),
 * så det brukeren har fylt inn, er der når hen kommer tilbake.
 */
export function Fortolkningsscene({
  fortolkning,
  fortolkningSkjult,
  tilForsiden,
  thcVisualisering,
}: {
  fortolkning: Fortolkning
  fortolkningSkjult: boolean
  tilForsiden: () => void
  thcVisualisering: Konto['thcVisualisering']
}) {
  const {
    state,
    vist,
    hits,
    failedCopy,
    regelfagmiljo,
    regelkontekst,
    regeloppslag,
    valgene,
    kontrollvalg,
    thcRegler,
    scenarioregler,
    etgtilfeller,
    etgAlternativ,
    etgValgUtenTilfelle,
    rusModul,
    valgtValg,
    bevisFra,
    copy,
    show,
    hentPaNytt,
    hentBeUrinModell,
    settMetodefilter,
    setQuery,
    velgAnalytt,
    velgValg,
    bekreftKontroll,
    pickEtg,
    back,
    reset,
  } = fortolkning
  return (
    <main
      className="scene"
      hidden={fortolkningSkjult}
      data-fortolkning={fortolkningSkjult ? SKJULT_FORTOLKNING : VIST_FORTOLKNING}
    >
      {/* Forsiden er ett klikk unna, men aldri ett Escape unna: søket er siste stopp. */}
      {vist === 'search' && (
        <Button variant="subtle" className="fortolkning__forsiden" icon={<Ikon navn="back" />} onClick={tilForsiden}>
          Til forsiden
        </Button>
      )}
      {vist === 'search' && (
        <SearchStep
          query={state.query}
          hits={hits}
          metodefilter={state.metodefilter}
          onFilter={settMetodefilter}
          onQueryChange={setQuery}
          onSelect={velgAnalytt}
          onReset={reset}
          synlig={!fortolkningSkjult}
        />
      )}

      {vist === 'band' && state.analyte && regeloppslag && (
        <BandStep
          analyte={state.analyte}
          regler={regeloppslag}
          valg={valgene}
          onPick={velgValg}
          onBack={back}
          onProvIgjen={hentPaNytt}
          failed={failedCopy ? { message: KOPIFEIL, comment: failedCopy } : null}
          fagmiljo={regelfagmiljo}
        />
      )}

      {vist === 'kontroll' && kontrollvalg && (
        <KontrollStep
          valg={kontrollvalg}
          sporsmal={CUTOFF_SPORSMAL}
          onJa={bekreftKontroll}
          onNei={back}
          failed={failedCopy ? { message: KOPIFEIL, comment: failedCopy } : null}
        />
      )}

      {vist === 'thc' && state.analyte && <ThcStep analyte={state.analyte} regler={thcRegler} onBack={back} copy={copy} flashAt={show} visualisering={thcVisualisering} />}
      {vist === 'be_urin' && state.analyte && (
        <BeUrinStep analyte={state.analyte} hentModell={hentBeUrinModell} kontekst={regelkontekst} onBack={back} />
      )}

      {vist === 'rus' && state.analyte && rusModul && (
        <RusStep
          // Modulen holder sine egne valg. Bytter analytten, skal de nulles,
          // og nøkkelen gir modulen en frisk tilstand i stedet for å måtte
          // rydde i den fra utsiden.
          key={rusModul.id}
          analyte={state.analyte}
          modul={rusModul}
          regler={reglerForModul(scenarioregler.tilstand, rusModul, scenarioregler.provIgjen, regelfagmiljo)}
          onBack={back}
          onFinish={reset}
          copy={copy}
          flashAt={show}
        />
      )}

      {(vist === 'etg' || (vist === 'etg-paste' && etgValgUtenTilfelle)) && state.analyte && etgtilfeller && (
        <EtgStep
          analyte={state.analyte}
          tilfeller={etgtilfeller}
          onPick={(alternativ) => void pickEtg(alternativ)}
          onBack={back}
          failed={failedCopy ? { message: KOPIFEIL, comment: failedCopy } : null}
        />
      )}

      {vist === 'etg-paste' && etgAlternativ && (
        <EtgPasteStep
          alternativ={etgAlternativ}
          fra={bevisFra}
          onBack={back}
          onFinish={reset}
          copy={copy}
          flashAt={show}
        />
      )}

      {vist === 'paste' && state.analyte && valgtValg && (
        <PasteStep
          analyte={state.analyte}
          valg={valgtValg}
          fra={bevisFra}
          onBack={back}
          onFinish={reset}
        />
      )}
    </main>
  )
}
