/**
 * Historikken for én registrering (#957 §3, docs/personal.md §8.7): det
 * medarbeideren har, eller ikke har, på datoen, slik det står nå og slik det
 * har stått, med hvem som endret det og når. Den nyeste står øverst. En
 * tidligere tilstand, også «ingen registrering», gjenopprettes herfra
 * (`Gjenoppretting`).
 *
 * Vinduet henter radene først når det åpnes (`personal_registreringshistorikk`),
 * og på nytt når kalenderen endres. `@delt/personal/historikk` gjør radene om
 * til versjoner og slår sammen endringer gjort rett etter hverandre av den
 * samme personen; en hendelse som ender der den begynte, vises bare når
 * brukeren ber om det. Ingenting her endrer kalenderen før brukeren har
 * bekreftet forhåndsvisningen.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { aktuelleOmfang, erEldste, hendelser, lesHistorikk, sporFor, type Hendelse, type Registreringsdata, type Versjon } from '@delt/personal/historikk'
import type { IsoDate } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { Ventefelt } from '../../components/venting/Ventefelt'
import { Knapp, StatusIkon } from '../kalender/deler'
import { useKalender } from '../kalender/Kalenderdata'
import { opphavstid } from '../kalender/statusopphav'
import { dato as datotekst } from '../kalender/visning'
import { hentRegistreringshistorikk } from './api'
import { Gjenoppretting } from './Gjenoppretting'
import { useHistorikkgrunnlag, useVedKalenderendring, type Historikkgrunnlag } from './historikkgrunnlag'
import { handlingstekst, hendelsesmerke, hendelsestid, hendelsesverb, registreringstekst } from './historikktekst'
import './historikk.css'

export interface RegistreringshistorikkProps {
  medarbeider: string
  dato: IsoDate
  /** Registreringen historikken gjelder, når dagen har flere (#1028); uten: den første. */
  oppforing?: string | undefined
  /** Vinduet er åpnet fra den samlede oversikten: knappen øverst går tilbake dit. */
  tilbake?: (() => void) | undefined
  onLukk: () => void
  /** En gjenoppretting er lagret: kalenderen viser resultatet, med meldingen og «Angre». */
  onGjenopprettet: () => void
}

/** Versjonen brukeren vil gjenopprette, holdt på tidspunktet for handlingen (`null`: den eldste), så den står når historikken hentes på nytt. */
interface Valgt {
  kl: string | null
}

const nokkelAv = (v: Versjon): string | null => v.handling?.kl ?? null

export function Registreringshistorikk({ medarbeider, dato, oppforing, tilbake, onLukk, onGjenopprettet }: RegistreringshistorikkProps) {
  const k = useKalender()
  const { fagmiljo, today } = k
  const g = useHistorikkgrunnlag()
  const [data, settData] = useState<Registreringsdata | null>(null)
  const [feil, settFeil] = useState<string | null>(null)
  const [uendrede, settUendrede] = useState(false)
  const [valgt, settValgt] = useState<Valgt | null>(null)
  const [foreldet, settForeldet] = useState(false)

  const hent = useCallback(() => {
    let aktuell = true
    hentRegistreringshistorikk(fagmiljo, medarbeider, dato, dato).then(
      (d) => {
        if (!aktuell) return
        settData(d)
        settFeil(null)
      },
      (e: unknown) => aktuell && settFeil(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      aktuell = false
    }
  }, [fagmiljo, medarbeider, dato])
  useEffect(hent, [hent])
  useVedKalenderendring(hent)

  const lest = useMemo(() => {
    if (!data) return null
    const h = lesHistorikk(sporFor(data, { dato, oppforing }, g.kombinerbar), { fridag: g.fridag, flere: (s) => g.kombinerbar(s, s, dato) })
    const versjoner = h.versjoner(dato)
    return { h, versjoner, hendelser: hendelser(versjoner) }
  }, [data, g.fridag, g.kombinerbar, dato, oppforing])

  const kanGjenopprettes = useCallback((v: Versjon) => !!lest && aktuelleOmfang(lest.h, lest.versjoner, lest.versjoner.indexOf(v), dato, today).length > 0, [lest, dato, today])
  const valgtK = valgt && lest ? lest.versjoner.findIndex((v, i) => i > 0 && nokkelAv(v) === valgt.kl) : -1
  // Versjonen finnes ikke lenger slik (historikken er hentet på nytt): forhåndsvisningen lukkes.
  useEffect(() => {
    if (valgt && lest && (valgtK < 0 || !kanGjenopprettes(lest.versjoner[valgtK]!))) settValgt(null)
  }, [valgt, lest, valgtK, kanGjenopprettes])

  const synlige = lest?.hendelser.filter((x) => uendrede || !x.uendret) ?? []
  const skjulte = (lest?.hendelser.length ?? 0) - (lest?.hendelser.filter((x) => !x.uendret).length ?? 0)
  const eldste = lest ? lest.versjoner[lest.versjoner.length - 1]! : null

  return (
    <>
      <Modallag
        apen
        ark
        tittel="Historikk"
        ikon="history"
        onLukk={onLukk}
        {...(tilbake ? { tilbake: { etikett: 'Tilbake til endringshistorikken', onTilbake: tilbake } } : {})}
      >
        <div className="kalenderhistorikk" data-historikk="registrering">
          <p className="kalenderhistorikk__hvem">
            {g.navn(medarbeider)} · {datotekst.langAar(dato)}
          </p>
          {feil ? (
            <div className="kalenderhistorikk__feil" role="alert">
              <p>Historikken kunne ikke hentes. {feil}</p>
              <Knapp variant="kant" onClick={hent}>
                Prøv igjen
              </Knapp>
            </div>
          ) : !lest || !eldste ? (
            <Ventefelt tekst="Henter historikken …" />
          ) : (
            <>
              <ol className="kalenderhistorikk__liste">
                {synlige.map((x, i) => (
                  <Rad
                    key={`${nokkelAv(x.etter)}|${x.ledd.length}`}
                    versjon={x.etter}
                    hendelse={x}
                    gjeldende={i === 0}
                    medarbeider={medarbeider}
                    aktorer={lest.h.data.aktorer}
                    g={g}
                    kanGjenopprettes={kanGjenopprettes}
                    onGjenopprett={(v) => (settForeldet(false), settValgt({ kl: nokkelAv(v) }))}
                  />
                ))}
                <Rad
                  versjon={eldste}
                  gjeldende={!synlige.length}
                  uendrede={skjulte}
                  medarbeider={medarbeider}
                  aktorer={lest.h.data.aktorer}
                  g={g}
                  kanGjenopprettes={kanGjenopprettes}
                  onGjenopprett={(v) => (settForeldet(false), settValgt({ kl: nokkelAv(v) }))}
                />
              </ol>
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
      {lest && valgt && valgtK > 0 ? (
        <Gjenoppretting
          h={lest.h}
          versjoner={lest.versjoner}
          k={valgtK}
          dato={dato}
          foreldet={foreldet}
          onAvbryt={() => settValgt(null)}
          onLagret={onGjenopprettet}
          onForeldet={() => {
            settForeldet(true)
            hent()
          }}
        />
      ) : null}
    </>
  )
}

interface Radegenskaper {
  versjon: Versjon
  /** Hendelsen som ga tilstanden; uten: den eldste, før endringene som er oppbevart. */
  hendelse?: Hendelse
  gjeldende: boolean
  /** Den eldste raden: så mange hendelser er skjult fordi de endte der de begynte. */
  uendrede?: number
  medarbeider: string
  aktorer: Registreringsdata['aktorer']
  g: Historikkgrunnlag
  kanGjenopprettes: (v: Versjon) => boolean
  onGjenopprett: (v: Versjon) => void
}

/**
 * Det som står om den eldste tilstanden, der ingen hendelse forteller hvem og
 * når (#957 §11). En registrering som er eldre enn det som er oppbevart, vises
 * som den sto, men uten det loggen ikke lenger kan si sikkert.
 */
function eldstetekst(versjon: Versjon, gjeldende: boolean, uendrede: number): { tekst: string; forbehold?: string } {
  const finnes = !!versjon.registrering
  if (gjeldende) {
    if (uendrede) return { tekst: 'Endringene som er gjort, ble gjort om med en gang.' }
    return { tekst: finnes ? 'Ingen endringer er ført i historikken som er oppbevart.' : 'Ingen endringer er ført for denne dagen.' }
  }
  if (!finnes) return { tekst: 'Før den første endringen.' }
  return {
    tekst: 'Slik det sto før den eldste endringen som er oppbevart.',
    ...(erEldste(versjon) ? { forbehold: 'Hvem som la det inn, og om det hørte til en periode eller en gjentakelse, er ikke kjent så langt tilbake. Bare dagen kan gjenopprettes.' } : {}),
  }
}

/** Én tilstand i historikken: registreringen slik den sto, og hendelsen som ga den. */
function Rad({ versjon, hendelse, gjeldende, uendrede = 0, medarbeider, aktorer, g, kanGjenopprettes, onGjenopprett }: Radegenskaper) {
  const r = versjon.registrering
  const tekst = registreringstekst(r, g)
  const def = r ? g.def(r.status, r.fra) : undefined
  const siste = hendelse?.etter.handling
  const merke = siste ? hendelsesmerke(siste) : null
  const kan = !gjeldende && kanGjenopprettes(versjon)
  // Leddene i en sammenslått hendelse, nyest først. Det nyeste er tilstanden raden selv viser, så bare de
  // tidligere leddene kan gjenopprettes herfra.
  const ledd = hendelse && hendelse.ledd.length > 1 ? [...hendelse.ledd].reverse() : []
  const eldst = hendelse && siste ? null : eldstetekst(versjon, gjeldende, uendrede)
  return (
    <li className="kalenderhistorikk__rad kalenderhistorikk__rad--tilstand" data-gjeldende={gjeldende ? '' : undefined} data-tom={r ? undefined : ''}>
      <span className="kalenderhistorikk__tegn" aria-hidden="true">
        {def ? <StatusIkon def={def} /> : null}
      </span>
      <div className="kalenderhistorikk__hva">
        <p className="kalenderhistorikk__tittel">
          <strong>{tekst.tittel}</strong>
          {gjeldende ? <span className="merke merke--aksent">Slik det står nå</span> : null}
        </p>
        {tekst.detaljer.length ? <p className="kalenderhistorikk__detaljer">{tekst.detaljer.join(' · ')}</p> : null}
        {hendelse && siste ? (
          <p className="kalenderhistorikk__handling">
            <span>{handlingstekst(siste, hendelsesverb(hendelse.foer, hendelse.etter), aktorer, medarbeider, g)}</span>
            <span className="kalenderhistorikk__tid">{hendelsestid(hendelse, g.tidssone)}</span>
            {merke ? <span className="merke">{merke}</span> : null}
          </p>
        ) : null}
        {eldst ? <p className="kalenderhistorikk__handling">{eldst.tekst}</p> : null}
        {eldst?.forbehold ? <p className="kalenderhistorikk__forbehold">{eldst.forbehold}</p> : null}
        {ledd.length ? (
          <details className="kalenderhistorikk__ledd">
            <summary>Vis de {ledd.length} endringene</summary>
            <ol>
              {ledd.map((v, n) => {
                const t = registreringstekst(v.registrering, g)
                return (
                  <li key={nokkelAv(v)}>
                    <span>
                      <strong>{t.tittel}</strong>
                      {t.detaljer.length ? ` · ${t.detaljer.join(' · ')}` : ''}
                      {v.handling ? (
                        <>
                          {' '}
                          <span className="kalenderhistorikk__tid">{opphavstid(v.handling.kl, g.tidssone)}</span>
                        </>
                      ) : null}
                    </span>
                    {n > 0 && kanGjenopprettes(v) ? (
                      <Knapp variant="subtle" onClick={() => onGjenopprett(v)} aria-label={`Gjenopprett ${t.tittel}`}>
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
        <Knapp variant="kant" onClick={() => onGjenopprett(versjon)} aria-label={`Gjenopprett ${tekst.tittel}`} data-gjenopprett-versjon="">
          Gjenopprett
        </Knapp>
      ) : null}
    </li>
  )
}
