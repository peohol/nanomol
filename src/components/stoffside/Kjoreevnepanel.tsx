import { useId } from 'react'
import { FORSKRIFT, PROVEMATERIALE } from '../../data/faste-grenser'
import { useMaleenhet } from '../../enheter/Maleenhet'
import { ramsOpp } from '../../faginnhold/oppsummering'
import { fasteKort, lesKinetikk, type Paneldefinisjon } from '../../faginnhold/paneler'
import { useFaarPlass } from '../../hooks/useFaarPlass'
import {
  GRENSEKORT,
  GRENSEKORT_ID,
  GRENSENIVAER,
  IKKE_FASTSATT,
  IKKE_FASTSATT_FORKLARING,
  grensekonsentrasjon,
  grensekontroll,
  grenseoppsummering,
  omregningstekster,
  utenEgenGrense,
  type Grensefelt,
  type Sidegrense,
} from '../../kjoreevne/fasteGrenser'
import {
  VARSELKORT,
  VARSELKORT_ID,
  merketnavn,
  varseltrekantoppsummering,
  type Varseltrekantvisning,
} from '../../kjoreevne/varseltrekant'
import { Uthev } from '../Uthev'
import { Kildelenke } from './Farmakogenetikkdeler'
import { Konsentrasjon, konsentrasjonIEnhet, useKonsentrasjonskilde } from './Konsentrasjon'
import { Panel, Redaksjonskort, kortelementer, type Automatiskkort, type Panelkontekst } from './Paneler'
import '../../styles/kjoreevne.css'

/**
 * Seksjonen «Påvirkning av kjøreevne»: de faste grensene fra forskriften med
 * den redaksjonelle teksten under, førerkortvurderingen, og varseltrekanten
 * fra FEST, i den rekkefølgen. Et kort uten innhold vises ikke, og en side uten
 * noen av dem har ikke seksjonen (`src/kjoreevne/`, `docs/faginnhold.md`).
 */
export function Kjoreevnepanel({
  definisjon,
  kontekst,
  stoffnavn,
  grenser,
  varseltrekant,
}: {
  definisjon: Paneldefinisjon
  kontekst: Panelkontekst
  stoffnavn: string
  grenser: readonly Sidegrense[]
  /** `null` mens preparatene hentes, og når ingen av dem er merket. */
  varseltrekant: Varseltrekantvisning | null
}) {
  const elementer = kortelementer(kontekst, definisjon.nokkel)
  const automatiske: Automatiskkort[] = [
    ...(grenser.length > 0
      ? [
          {
            id: GRENSEKORT_ID,
            tittel: GRENSEKORT,
            oppsummering: grenseoppsummering(grenser, kontekst.konsentrasjon),
            innhold: <Grenser grenser={grenser} stoffnavn={stoffnavn} />,
          },
        ]
      : []),
    ...(varseltrekant
      ? [
          {
            id: VARSELKORT_ID,
            tittel: VARSELKORT,
            oppsummering: varseltrekantoppsummering(varseltrekant),
            innhold: <Varseltrekant visning={varseltrekant} />,
          },
        ]
      : []),
  ]
  const titler = [...elementer.map((e) => lesKinetikk(e.data).tittel), ...automatiske.map((a) => a.tittel)]
  return (
    <Panel
      definisjon={definisjon}
      kontekst={kontekst}
      tomt={elementer.length === 0 && automatiske.length === 0}
      // De faste kortene i sin rekkefølge først, som i seksjonen; gjentakelsene faller bort.
      oppsummering={ramsOpp([...(fasteKort(definisjon) ?? []).filter((t) => titler.includes(t)), ...titler])}
    >
      <Redaksjonskort definisjon={definisjon} kontekst={kontekst} elementer={elementer} automatiske={automatiske} />
    </Panel>
  )
}

/**
 * Grensene i leserens måleenhet, én rad per forbindelse, med forskriftens eget
 * tall under når det er regnet om. Får ikke tabellen plass i bredden, står
 * grensene under hverandre med nivået foran tallet (`data-stablet`).
 */
function Grenser({ grenser, stoffnavn }: { grenser: readonly Sidegrense[]; stoffnavn: string }) {
  const overskrift = useId()
  const { enhet } = useMaleenhet()
  const [boks, valgt] = useFaarPlass(2, `${enhet} ${grenser.map((g) => g.forbindelse).join(' ')}`)
  const annen = utenEgenGrense(grenser, stoffnavn)
  const ikkeFastsatt = grenser.some((g) => GRENSENIVAER.some(({ felt }) => g[felt] === null))
  return (
    <div className="kjoreevne">
      {annen && <p className="kjoreevne__tekst">{annen}</p>}
      <p id={overskrift} className="kjoreevne__prove">
        Konsentrasjon i <strong>{PROVEMATERIALE}</strong>, ikke serum
      </p>
      <div ref={boks} className="serumtabell__ramme kjoreevne__ramme" data-stablet={valgt === 1 || undefined}>
        <table className="serumtabell__tabell kjoreevne__grenser" aria-labelledby={overskrift}>
          <thead>
            <tr>
              <th scope="col">Stoff</th>
              {GRENSENIVAER.map((n) => (
                <th key={n.felt} scope="col">
                  {n.tittel}
                  <span className="kjoreevne__promille">svarer til {n.promille}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grenser.map((g) => (
              <tr key={g.forbindelse}>
                <th scope="row">
                  <Uthev tekst={g.navn} />
                  {g.relasjon === 'metabolitt' && <span className="kjoreevne__relasjon">Metabolitt</span>}
                </th>
                {GRENSENIVAER.map((n) => (
                  // Nivået foran tallet når grensene står under hverandre (kjoreevne.css).
                  <td key={n.felt} data-niva={`${n.tittel}\n${n.promille}`}>
                    <Grense grense={g} felt={n.felt} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ikkeFastsatt && (
        <p className="kjoreevne__merknad">
          {IKKE_FASTSATT}: {IKKE_FASTSATT_FORKLARING}
        </p>
      )}
      {omregningstekster(grenser).map((t) => (
        <p key={t} className="kjoreevne__merknad">
          {t}
        </p>
      ))}
      <p className="kjoreevne__merknad">
        <Kildelenke lenke={FORSKRIFT.lenke}>Forskriften om faste grenser</Kildelenke> Sist kontrollert {grensekontroll()}.
      </p>
    </div>
  )
}

function Grense({ grense, felt }: { grense: Sidegrense; felt: Grensefelt }) {
  const { enhet } = useMaleenhet()
  const { molvekter } = useKonsentrasjonskilde()
  const k = grensekonsentrasjon(grense, felt)
  if (!k) return <span className="kjoreevne__mangler">{IKKE_FASTSATT}</span>
  return (
    <>
      <Konsentrasjon attrs={{ ...k }} />
      {konsentrasjonIEnhet(k, enhet, molvekter).omregnet && (
        <span className="kjoreevne__kilde">
          {k.verdi} {k.enhet}
        </span>
      )}
    </>
  )
}

/** Preparatene FEST oppgir at er merket, og hva FEST sier om de andre: uten merke, eller ingen opplysning. */
function Varseltrekant({ visning: { merket, umerket, ukjent } }: { visning: Varseltrekantvisning }) {
  return (
    <div className="kjoreevne">
      <p className="kjoreevne__tekst">
        Varseltrekanten på pakningen skal minne brukeren på å vurdere kjøreevnen. FEST oppgir at disse preparatene har den:
      </p>
      <ul className="kjoreevne__preparater">
        {merket.map((p) => (
          <li key={p.navn}>
            <Uthev tekst={merketnavn(p)} />
          </li>
        ))}
      </ul>
      {umerket.length > 0 && <p className="kjoreevne__merknad">Uten varseltrekant i FEST: {umerket.join(', ')}.</p>}
      {ukjent > 0 && (
        <p className="kjoreevne__merknad">
          For {ukjent} {ukjent === 1 ? 'annet preparat' : 'andre preparater'} har FEST ingen opplysning om varseltrekant. Det betyr ikke at{' '}
          {ukjent === 1 ? 'det' : 'de'} er uten.
        </p>
      )}
    </div>
  )
}
