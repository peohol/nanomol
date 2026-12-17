import { ELEMENTTYPER, type Festvurdering, type Paneldefinisjon } from '../../faginnhold/paneler'
import type { Tilleggstekst } from '../../faginnhold/sok'
import { oppsummerPreparatvisning } from '../../legemiddeldata/preparatmodell'
import { festForeldet } from '../../legemiddeldata/referanser'
import { finnKobling, preparatformer, preparattekster } from '../../legemiddeldata/stoffside'
import { Legemiddelformer } from '../preparater/Legemiddelformer'
import { elementAnker, Panel, Redigerbar, type Panelkontekst } from './Paneler'
import { LegemiddelkoblingSkjema } from './Skjemaer'
import { seksjonsikon } from './panelvisning'
import type { Legemiddeltilstand } from './useLegemidler'
import '../../styles/preparater.css'
import { Ventefelt } from '../venting/Ventefelt'

export { finnKobling, PREPARATPANEL } from '../../legemiddeldata/stoffside'

/** Preparatnavnene, slik søket på siden finner dem, med detaljkortet de står i. */
export function preparatsoketekster(tilstand: Legemiddeltilstand): Tilleggstekst[] {
  return tilstand.status === 'klar' ? preparattekster(preparatformer(tilstand.visning)) : []
}

/**
 * Seksjonen «Preparater»: preparatene i legemiddeldataene fra FEST for
 * virkestoffene siden er koblet til, som
 * `legemiddelform → styrke → preparat → preparatvindu` (se
 * `src/components/preparater/`).
 *
 * Koblingen er det eneste som redigeres her. Den lagres med FESTs ID og
 * publiseres som annet innhold på siden; preparatene selv kommer rett fra
 * kopien av FEST og endres aldri i OUSFAR.
 */
export function Preparatpanel({
  definisjon,
  kontekst,
  sidenavn,
  legemidler,
}: {
  definisjon: Paneldefinisjon
  kontekst: Panelkontekst
  sidenavn: string
  legemidler: Legemiddeltilstand
}) {
  const { modell, redigerer, handlinger } = kontekst
  const { element, kobling } = finnKobling(modell)
  const koblet = kobling.virkestoff.length > 0

  return (
    <Panel
      definisjon={definisjon}
      kontekst={kontekst}
      tomt={!koblet}
      oppsummering={oppsummering(legemidler)}
    >
      <div className="preparater" {...(element && { id: elementAnker(element.id) })}>
        <Redigerbar
          navn="Koblingen til legemiddeldataene"
          element={element}
          redigerer={redigerer}
          leggTilTekst="Koble til legemiddeldataene"
          visning={
            <>
              {redigerer && (
                <p className="preparater__kobling">
                  {koblet
                    ? `Koblet til ${kobling.virkestoff.map((v) => v.navn || v.fest_id).join(', ')} i FEST.`
                    : kobling.vurdering
                      ? `${VURDERINGSTEKST[kobling.vurdering.status]} ${kobling.vurdering.begrunnelse}`
                      : 'Ikke koblet til legemiddeldataene ennå.'}
                </p>
              )}
              {koblet && <Preparatvisning tilstand={legemidler} sidenavn={sidenavn} />}
            </>
          }
          skjema={(lukk) => (
            <LegemiddelkoblingSkjema
              tittel="Koblingen til legemiddeldataene"
              ikon={seksjonsikon(definisjon.nokkel)}
              sidenavn={sidenavn}
              start={kobling}
              referanser={element?.referanser ?? []}
              onAvbryt={lukk}
              onLagre={async ({ data, referanser, oppsummering }) => {
                await handlinger.lagreElement(element, {
                  panel: definisjon.nokkel,
                  elementtype: ELEMENTTYPER.legemiddelkobling,
                  posisjon: 0,
                  data: { ...data },
                  referanser,
                }, oppsummering)
                lukk()
              }}
            />
          )}
        />
      </div>
    </Panel>
  )
}

/** Hva en vurdering uten kobling betyr, foran begrunnelsen. */
const VURDERINGSTEKST: Record<Festvurdering['status'], string> = {
  ingen_i_fest: 'Ikke koblet: stoffet finnes ikke i FEST.',
  trenger_vurdering: 'Ikke koblet ennå: koblingen til FEST må vurderes faglig.',
}

function oppsummering(tilstand: Legemiddeltilstand): string {
  switch (tilstand.status) {
    case 'ingen':
      return ''
    case 'laster':
      return 'Henter preparatene …'
    case 'feil':
      return 'Fikk ikke hentet preparatene'
    case 'klar':
      return oppsummerPreparatvisning(tilstand.visning) || 'Ingen preparater i FEST'
  }
}

function Preparatvisning({ tilstand, sidenavn }: { tilstand: Legemiddeltilstand; sidenavn: string }) {
  if (tilstand.status === 'ingen') return null
  if (tilstand.status === 'laster') {
    return (
      <Ventefelt tekst="Henter preparatene …" />
    )
  }
  if (tilstand.status === 'feil') {
    return (
      <p className="preparater__melding" role="alert">
        Fikk ikke hentet preparatene. {tilstand.feil}
      </p>
    )
  }

  const { utvalg, visning } = tilstand
  const utgatte = utvalg.virkestoff.filter((v) => v.utgatt)
  const foreldet = festForeldet(utvalg)

  return (
    <>
      {foreldet && (
        <p className="preparater__melding" role="note">
          {foreldet}
        </p>
      )}
      {utgatte.length > 0 && (
        <p className="preparater__melding" role="note">
          {utgatte.map((v) => v.navn).join(', ')} står ikke lenger i FEST. Koblingen bør kontrolleres.
        </p>
      )}
      {visning.former.length === 0 ? (
        <p className="preparater__melding">Det er ingen preparater med dette virkestoffet i FEST.</p>
      ) : (
        <Legemiddelformer visning={visning} sidenavn={sidenavn} />
      )}
    </>
  )
}
