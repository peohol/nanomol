/**
 * Historikken for en felles aktivitet (#957 del 2, docs/personal-aktiviteter.md
 * §15): aktiviteten slik den står nå og slik den har stått, med hva hver
 * endring gjorde, hvem som gjorde den og når. Den nyeste står øverst. En
 * tidligere versjon, også av en aktivitet som er slettet, gjenopprettes
 * herfra (`Aktivitetsgjenoppretting`).
 *
 * Vinduet henter loggen for aktiviteten først når det åpnes
 * (`personal_aktivitetslogg`: eieren og den lokale administratoren, og eieren
 * av en del bare sine deler), og på nytt når dørklokken for aktivitetene
 * ringer. `@delt/personal/aktivitetshistorikk` gjør føringene om til
 * versjoner og slår sammen endringer gjort rett etter hverandre av den samme
 * personen; en hendelse som ender der den begynte, vises bare når brukeren
 * ber om det. Ingenting her endrer aktiviteten før brukeren har bekreftet
 * forhåndsvisningen.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { aktivitetshendelser, aktivitetsgjenoppretting, aktivitetsversjoner, type Aktivitetsbilde, type Aktivitetshendelse, type Aktivitetsversjon } from '@delt/personal/aktivitetshistorikk'
import type { IsoDate } from '@delt/personal/types'
import { useProfil } from '../../auth/okt'
import { Modallag } from '../../components/Modallag'
import { Ventefelt } from '../../components/venting/Ventefelt'
import { useHenting } from '../../hooks/useHenting'
import type { Personalgrunnlag } from '../grunnlag'
import { tidssoneFor } from '../kalender/data'
import { KIkon, Knapp } from '../kalender/deler'
import { opphavstid } from '../kalender/statusopphav'
import { Aktivitetsgjenoppretting, kanGjenopprettes } from './Aktivitetsgjenoppretting'
import { gjeldendeRegler } from './Aktivitetsstatusvalg'
import { aktivitetslabel, type Utfort } from './angring'
import { hentLogg, type Versjonsmaal } from './api'
import { useAktivitetsklokke } from './hent'
import {
  bildetekst,
  endringslinjer,
  gjeldendeRad,
  gjenopprettingsmelding,
  handlingstekst,
  hendelsestid,
  hendelsesverb,
  leddhendelse,
  verbtekst,
  type Aktivitetstekstgrunnlag,
  type Aktivitetsverb,
} from './historikktekst'
import { malgruppegrunnlag } from './Malgruppevalg'
import { kategoriikon } from './visning'
import '../historikk/historikk.css'

const UKJENT_STATUS = 'en status som ikke finnes lenger'

/** Det tekstene i historikken bygger på, fra grunnlaget for kalenderen i fagmiljøet. */
export function useAktivitetstekstgrunnlag(grunnlag: Personalgrunnlag, fagmiljo: string, iDag: IsoDate): Aktivitetstekstgrunnlag {
  const meg = useProfil().id
  return useMemo(() => {
    const statuser = gjeldendeRegler(grunnlag)?.statuses ?? []
    return {
      iDag,
      tidssone: tidssoneFor(grunnlag, fagmiljo),
      stillinger: malgruppegrunnlag(grunnlag).stillinger,
      statusnavn: (id) => statuser.find((s) => s.id === id)?.name ?? UKJENT_STATUS,
      meg: meg ?? null,
    }
  }, [grunnlag, fagmiljo, iDag, meg])
}

export interface AktivitetshistorikkProps {
  fagmiljo: string
  /** Aktiviteten (roten): alle delene og forekomstene hører til den. */
  rot: string
  /** Navnet i hodet, slik aktiviteten heter der vinduet ble åpnet. */
  tittel: string
  /** Revisjonen aktiviteten hadde da den ble vist; databasen avviser en gjenoppretting når den er endret (`PT409`). */
  revisjon: number
  g: Aktivitetstekstgrunnlag
  /** Det som vises utenfor vinduet, hentes på nytt (etter en gjenoppretting eller en avvisning). */
  onEndret: () => void
  /** En utført gjenoppretting, så den kan angres. */
  onUtfort?: Utfort | undefined
  /** Etter en gjenoppretting, før vinduet lukkes: for den som også vil lukke det vinduet ble åpnet fra. */
  onGjenopprettet?: (() => void) | undefined
  onLukk: () => void
}

const nokkel = (v: Pick<Aktivitetsversjon, 'logg' | 'foer'>): string => `${v.logg}${v.foer ? 'f' : ''}`

/** Tittelen på en versjon der aktiviteten ikke står: etter en sletting, eller for eieren av en del som er overført. */
const UTEN_AKTIVITET: Partial<Record<Aktivitetsverb, string>> = { overfort: 'Ikke lenger din del' }

export function Aktivitetshistorikk({ fagmiljo, rot, tittel, revisjon, g, onEndret, onUtfort, onGjenopprettet, onLukk }: AktivitetshistorikkProps) {
  const hent = useCallback(() => hentLogg(fagmiljo, rot), [fagmiljo, rot])
  const { tilstand, hentPaNytt } = useHenting(hent, `${fagmiljo}:${rot}`)
  const igjen = useCallback(() => void hentPaNytt(), [hentPaNytt])
  useAktivitetsklokke(fagmiljo, igjen)
  const [uendrede, settUendrede] = useState(false)
  const [valgt, settValgt] = useState<Versjonsmaal | null>(null)
  const [foreldet, settForeldet] = useState(false)

  const lest = useMemo(() => {
    if (tilstand.status !== 'klar') return null
    const versjoner = aktivitetsversjoner(tilstand.data)
    return { versjoner, hendelser: aktivitetshendelser(versjoner), naa: versjoner[0]?.bilde ?? [] }
  }, [tilstand])

  const valgtVersjon = valgt && lest ? lest.versjoner.find((v, i) => i > 0 && nokkel(v) === nokkel(valgt)) : undefined
  const fortsattMulig = !!valgtVersjon && !!lest && kanGjenopprettes(valgtVersjon.bilde, lest.naa)
  // Versjonen finnes ikke lenger slik (historikken er hentet på nytt): forhåndsvisningen lukkes.
  useEffect(() => {
    if (valgt && lest && !fortsattMulig) settValgt(null)
  }, [valgt, lest, fortsattMulig])

  const velg = (v: Aktivitetsversjon) => {
    settForeldet(false)
    settValgt({ logg: v.logg, foer: v.foer })
  }
  const synlige = lest?.hendelser.filter((x) => uendrede || !x.uendret) ?? []
  const skjulte = (lest?.hendelser.length ?? 0) - (lest?.hendelser.filter((x) => !x.uendret).length ?? 0)
  // Slik aktiviteten sto før den eldste føringen som er oppbevart. Fantes den ikke da, er det ingenting å vise.
  const eldste = lest?.versjoner.length ? lest.versjoner[lest.versjoner.length - 1]! : null

  return (
    <>
      <Modallag apen ark tittel="Historikk" meta={tittel} ikon="history" onLukk={onLukk}>
        <div className="kalenderhistorikk" data-historikk="aktivitet">
          {tilstand.status === 'feil' ? (
            <div className="kalenderhistorikk__feil" role="alert">
              <p>Historikken kunne ikke hentes. {tilstand.melding}</p>
              <Knapp variant="kant" onClick={igjen}>
                Prøv igjen
              </Knapp>
            </div>
          ) : !lest ? (
            <Ventefelt tekst="Henter historikken …" />
          ) : (
            <>
              <ol className="kalenderhistorikk__liste">
                {synlige.map((x, i) => (
                  <Rad key={`${nokkel(x.etter)}|${x.ledd.length}`} hendelse={x} gjeldende={i === 0} versjoner={lest.versjoner} naa={lest.naa} g={g} onGjenopprett={velg} />
                ))}
                {eldste && eldste.bilde.length ? <Eldst versjon={eldste} gjeldende={!synlige.length} naa={lest.naa} g={g} onGjenopprett={velg} /> : null}
              </ol>
              {!lest.versjoner.length ? <p className="kalenderhistorikk__tomt">Ingen endringer er ført i historikken som er oppbevart.</p> : null}
              {skjulte ? (
                <label className="kalenderhistorikk__uendrede">
                  <input type="checkbox" checked={uendrede} onChange={(e) => settUendrede(e.target.checked)} />
                  Vis også endringer som ble gjort om med en gang ({skjulte})
                </label>
              ) : null}
            </>
          )}
        </div>
      </Modallag>
      {lest && valgtVersjon && fortsattMulig ? (
        <Aktivitetsgjenoppretting
          fagmiljo={fagmiljo}
          versjon={valgtVersjon}
          naa={lest.naa}
          revisjon={revisjon}
          g={g}
          foreldet={foreldet}
          onAvbryt={() => settValgt(null)}
          onLagret={(svar, valg) => {
            const navn = gjeldendeRad(valgtVersjon.bilde, g.iDag)?.tittel ?? tittel
            onEndret()
            onUtfort?.(svar, aktivitetslabel('Gjenopprettet', navn), gjenopprettingsmelding(valg, navn, g))
            onGjenopprettet?.()
            onLukk()
          }}
          onForeldet={() => {
            settForeldet(true)
            onEndret()
            igjen()
          }}
          onAvvist={() => {
            onEndret()
            igjen()
          }}
        />
      ) : null}
    </>
  )
}

interface Felles {
  /** Aktiviteten slik den står nå, som versjonene sammenlignes med. */
  naa: Aktivitetsbilde
  g: Aktivitetstekstgrunnlag
  onGjenopprett: (v: Aktivitetsversjon) => void
}

/** Tegnet foran en versjon: kategorien aktiviteten hadde, eller en tom ring når den ikke sto. */
function Tegn({ bilde, g }: { bilde: Aktivitetsbilde; g: Aktivitetstekstgrunnlag }) {
  const rad = gjeldendeRad(bilde, g.iDag)
  return (
    <span className="kalenderhistorikk__tegn" aria-hidden="true">
      {rad ? <KIkon navn={kategoriikon(rad.kategori)} storrelse="ui" /> : null}
    </span>
  )
}

/** Hvorfor en tidligere versjon ikke kan gjenopprettes, når det ikke sier seg selv (#957 §11). */
function hindring(versjon: Aktivitetsbilde, naa: Aktivitetsbilde): string | null {
  return aktivitetsgjenoppretting(versjon, naa).hindring === 'eierskap' ? 'Kan ikke gjenopprettes: eierskapet er overført siden.' : null
}

/** Én hendelse i historikken: aktiviteten slik den sto etter den, hva den endret, og hvem og når. */
function Rad({ hendelse, gjeldende, versjoner, naa, g, onGjenopprett }: Felles & { hendelse: Aktivitetshendelse; gjeldende: boolean; versjoner: readonly Aktivitetsversjon[] }) {
  const v = hendelse.etter
  const verb = hendelsesverb(hendelse, versjoner)
  const finnes = v.bilde.length > 0
  const tekst = finnes ? bildetekst(v.bilde, g) : { tittel: UTEN_AKTIVITET[verb] ?? 'Slettet', detaljer: [] }
  const endret = endringslinjer(hendelse.foer.bilde, v.bilde, g)
  const kan = !gjeldende && kanGjenopprettes(v.bilde, naa)
  const sperret = !gjeldende && !kan ? hindring(v.bilde, naa) : null
  // Leddene i en sammenslått hendelse, nyest først. Det nyeste er tilstanden raden selv viser, så bare de
  // tidligere leddene kan gjenopprettes herfra.
  const ledd = hendelse.ledd.length > 1 ? [...hendelse.ledd].reverse() : []
  return (
    <li className="kalenderhistorikk__rad kalenderhistorikk__rad--tilstand" data-gjeldende={gjeldende ? '' : undefined} data-tom={finnes ? undefined : ''}>
      <Tegn bilde={v.bilde} g={g} />
      <div className="kalenderhistorikk__hva">
        <p className="kalenderhistorikk__tittel">
          <strong>{tekst.tittel}</strong>
          {gjeldende ? <span className="merke merke--aksent">Slik den står nå</span> : null}
        </p>
        {tekst.detaljer.length ? <p className="kalenderhistorikk__detaljer">{tekst.detaljer.join(' · ')}</p> : null}
        <p className="kalenderhistorikk__handling">
          <span>{handlingstekst(verb, v.rad, g)}</span>
          <span className="kalenderhistorikk__tid">{hendelsestid(hendelse, g)}</span>
        </p>
        {endret.length ? (
          <ul className="kalenderhistorikk__endret">
            {endret.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        ) : null}
        {sperret ? <p className="kalenderhistorikk__forbehold">{sperret}</p> : null}
        {ledd.length ? (
          <details className="kalenderhistorikk__ledd">
            <summary>Vis de {ledd.length} endringene</summary>
            <ol>
              {ledd.map((l, n) => {
                const foer = ledd[n + 1] ?? hendelse.foer
                const linjer = endringslinjer(foer.bilde, l.bilde, g)
                const navn = l.bilde.length ? bildetekst(l.bilde, g).tittel : 'Slettet'
                return (
                  <li key={nokkel(l)}>
                    <span>
                      <strong>{verbtekst(hendelsesverb(leddhendelse(l, foer), versjoner))}</strong>
                      {linjer.length ? ` · ${linjer.join(' ')}` : ''}
                      {l.rad ? (
                        <>
                          {' '}
                          <span className="kalenderhistorikk__tid">{opphavstid(l.rad.tid, g.tidssone)}</span>
                        </>
                      ) : null}
                    </span>
                    {n > 0 && kanGjenopprettes(l.bilde, naa) ? (
                      <Knapp variant="subtle" onClick={() => onGjenopprett(l)} aria-label={`Gjenopprett ${navn} slik den var ${l.rad ? opphavstid(l.rad.tid, g.tidssone) : ''}`.trim()}>
                        Gjenopprett
                      </Knapp>
                    ) : null}
                  </li>
                )
              })}
            </ol>
          </details>
        ) : null}
      </div>
      {kan ? (
        <Knapp variant="kant" onClick={() => onGjenopprett(v)} aria-label={`Gjenopprett ${tekst.tittel} slik den var ${hendelsestid(hendelse, g)}`} data-gjenopprett-versjon="">
          Gjenopprett
        </Knapp>
      ) : null}
    </li>
  )
}

/** Aktiviteten slik den sto før den eldste føringen som er oppbevart: ingen hendelse forteller hvem og når (#957 §11). */
function Eldst({ versjon, gjeldende, naa, g, onGjenopprett }: Felles & { versjon: Aktivitetsversjon; gjeldende: boolean }) {
  const tekst = bildetekst(versjon.bilde, g)
  const kan = !gjeldende && kanGjenopprettes(versjon.bilde, naa)
  const sperret = !gjeldende && !kan ? hindring(versjon.bilde, naa) : null
  return (
    <li className="kalenderhistorikk__rad kalenderhistorikk__rad--tilstand" data-gjeldende={gjeldende ? '' : undefined}>
      <Tegn bilde={versjon.bilde} g={g} />
      <div className="kalenderhistorikk__hva">
        <p className="kalenderhistorikk__tittel">
          <strong>{tekst.tittel}</strong>
          {gjeldende ? <span className="merke merke--aksent">Slik den står nå</span> : null}
        </p>
        {tekst.detaljer.length ? <p className="kalenderhistorikk__detaljer">{tekst.detaljer.join(' · ')}</p> : null}
        <p className="kalenderhistorikk__handling">{gjeldende ? 'Endringene som er gjort, ble gjort om med en gang.' : 'Slik den sto før den eldste endringen som er oppbevart.'}</p>
        {sperret ? <p className="kalenderhistorikk__forbehold">{sperret}</p> : null}
      </div>
      {kan ? (
        <Knapp variant="kant" onClick={() => onGjenopprett(versjon)} aria-label={`Gjenopprett ${tekst.tittel} slik den sto før den eldste endringen`} data-gjenopprett-versjon="">
          Gjenopprett
        </Knapp>
      ) : null}
    </li>
  )
}
