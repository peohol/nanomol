import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { Profilkort } from '@delt/profil'
import { useAvatarlenker } from '../../auth/avatarer'
import { useProfil } from '../../auth/okt'
import type { Nanomeldinger } from '../../nanomeldinger/kontroller'
import { useUtkast } from '../../nanomeldinger/minne'
import { tilDokument } from '../../nanomeldinger/tekst'
import type { Nanosamtale, Nanoventende } from '../../nanomeldinger/tilstand'
import { Button } from '../Button'
import { dagsnavn, dagsnokkel, nyeMeldingerTekst } from '../grupper/gruppechatvisning'
import { Ikon } from '../ikon/Ikon'
import type { Ikonnavn } from '../ikon/register'
import { Nanomeldingsrad, Ventenderad, type Radhandlinger } from './Nanomeldingsrad'
import { Nanoskriving, type Nanoskrivinghandtak } from './Nanoskriving'
import { Nanolenkekilder } from './Nanotekst'
import { eldsteUleste, hengerSammen, navnene, samtalenavn, ulesteOver, ulestetekst, ulesteUnder, type Nanofane } from './nanovisning'
import { sitatnavn } from '../meldinger/meldingsvisning'
import { useMeldingslogg, type Kanter, type Rulleplass } from '../meldinger/useMeldingslogg'
import { useRadvalg } from '../meldinger/useRadvalg'
import { useLesevakt } from './useLesevakt'

export interface NanosamtalevisningProps {
  nano: Nanomeldinger
  samtale: Nanosamtale
  fane: Nanofane
  /** Navnet på fagmiljøet den lokale samtalen hører til. */
  fagmiljo: string | null
  ikon: Ikonnavn
  /** Hvor samtalene sto sist, så hver av dem kommer tilbake der den var (fanebytte, det store vinduet). */
  rulleminne: Map<string, Rulleplass>
}

/**
 * Én samtale i nanomeldingene (docs/nanomeldinger.md, «Brukerflaten»):
 * meldingene etter dag med de nyeste nederst, og skrivefeltet under.
 *
 * Samtalen åpner ved de nyeste. Står brukeren nederst, følger lista nye
 * meldinger; har hen rullet opp, står den stille, og «N nye meldinger» tar hen
 * ned. Er det uleste over det som vises, står «N uleste» øverst og tar hen til
 * den eldste av dem. Eldre meldinger hentes ved toppen uten at det man leser,
 * flytter seg. Rullingen er felles med chatten (`useMeldingslogg`). En melding
 * er lest når den har stått synlig en kort stund (`useLesevakt`). Knappene er
 * et grensesnitt, ikke en tilgangskontroll: databasen avgjør hver handling.
 */
export function Nanosamtalevisning({ nano, samtale, fane, fagmiljo, ikon, rulleminne }: NanosamtalevisningProps) {
  const meg = useProfil()
  const skriving = useRef<Nanoskrivinghandtak>(null)
  const { meldinger, ventende } = samtale
  const navn = samtalenavn(fane, fagmiljo)

  const [utkast, setUtkast] = useUtkast(meg.id, samtale.id)
  const [endrer, setEndrer] = useState<string | null>(null)
  const endres = endrer ? (meldinger.find((m) => m.id === endrer) ?? null) : null

  /** Raden handlingsmenyen står ved: pekeren, tastaturet eller et trykk. */
  const radvalg = useRadvalg(() => {
    skriving.current?.fokus()
    return true
  })
  const { valgt } = radvalg
  const [kanter, setKanter] = useState<Kanter>({ topp: null, bunn: null })
  /** Der «Nye meldinger» står: den eldste uleste da samtalen ble vist. Settes én gang, så skillet ikke flytter seg mens man leser. */
  const [skille] = useState(() => eldsteUleste(samtale))

  // Den nyeste tilstanden for det som ikke skal lages på nytt for hver endring.
  const na = useRef({ nano, samtale })
  na.current = { nano, samtale }

  const forfattere = useMemo(() => {
    const unike = new Map<string, Profilkort>()
    for (const m of meldinger) if (m.forfatter) unike.set(m.forfatter.id, m.forfatter)
    return [...unike.values()]
  }, [meldinger])
  const lenker = useAvatarlenker(useMemo(() => [...forfattere, meg], [forfattere, meg]))
  const navnPa = useMemo(() => navnene(meldinger, fane), [meldinger, fane])
  const bildelenke = (sti: string | null | undefined) => (sti ? (lenker.get(sti) ?? null) : null)

  /** Rullingen: lista følger bunnen, holder plassen når eldre hentes, og kommer tilbake der samtalen sto (fanebytte, det store vinduet). */
  const { logg, nederst, uthevet, paaRulling, hentEldre, hoppTil, tilDeNyeste, vedSending } = useMeldingslogg({
    samtale: samtale.id,
    meldinger,
    ventende,
    flereEldre: samtale.flereEldre,
    henterEldre: samtale.henterEldre,
    hentEldre: () => nano.hentEldre(samtale.id),
    rulleminne,
    vedLesing: (nye) => setKanter((forrige) => (forrige.topp === nye.topp && forrige.bunn === nye.bunn ? forrige : nye)),
  })

  // Meldingen som endres, er borte (slettet eller utløpt): endringen avbrytes.
  useEffect(() => {
    if (endrer && !endres) setEndrer(null)
  }, [endrer, endres])

  useLesevakt(logg, samtale.uleste, meldinger, (nr) => nano.merkLest(samtale.id, nr))

  /** Teksten i en melding som ikke ble sendt, tilbake i skrivefeltet, så den kan rettes. */
  const hentTilbake = (v: Nanoventende) => {
    const dokument = tilDokument(v)
    setUtkast({ dokument, svarTil: v.svar_til })
    nano.forkast(samtale.id, v.klient_id)
    skriving.current?.sett(dokument)
    skriving.current?.fokus()
  }

  const utkastNa = useRef(utkast)
  utkastNa.current = utkast
  const handlinger = useMemo<Radhandlinger>(
    () => ({
      reager: (melding, emoji) => na.current.nano.reager(melding, emoji),
      svar: (melding) => {
        setEndrer(null)
        setUtkast({
          dokument: utkastNa.current?.dokument ?? { type: 'doc', content: [{ type: 'paragraph' }] },
          svarTil: { id: melding.id, nr: melding.nr, forfatter: melding.forfatter, tekst: [...melding.tekst].slice(0, 140).join(''), skrevet_kl: melding.skrevet_kl },
        })
        skriving.current?.fokus()
      },
      endre: (melding) => setEndrer(melding.id),
      slett: (melding) => na.current.nano.slett(melding),
      hopp: (nr) => hoppTil(nr),
      kanEndres: (melding) => melding.kan_endre_til !== null && Date.parse(melding.kan_endre_til) > na.current.nano.na(),
    }),
    [hoppTil, setUtkast],
  )
  const over = ulesteOver(samtale, kanter.topp)
  const under = nederst ? 0 : ulesteUnder(samtale, kanter.bunn)
  const tom = meldinger.length === 0 && ventende.length === 0 && !samtale.flereEldre
  const sisteId = meldinger.at(-1)?.id ?? null
  const svarTil = utkast?.svarTil ?? null

  return (
    <Nanolenkekilder>
      <div className="nanosamtale">
        <div className="nanosamtale__ramme">
          <div
            ref={logg}
            className="nanologg"
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            aria-busy={samtale.henterEldre || undefined}
            aria-label={`Meldinger i ${navn}`}
            onScroll={paaRulling}
          >
            {samtale.flereEldre && (
              <div className="nanologg__eldre">
                <Button variant="kant" icon={<Ikon navn="opp" />} disabled={samtale.henterEldre} onClick={hentEldre}>
                  {samtale.henterEldre ? 'Henter eldre …' : 'Vis eldre meldinger'}
                </Button>
              </div>
            )}
            {tom ? (
              <p className="nanologg__tom">Ingen meldinger de siste sju dagene. Skriv den første.</p>
            ) : (
              <ol
                className="nanologg__liste"
                {...radvalg.listeprops}
              >
                {meldinger.map((melding, i) => {
                  const forrige = meldinger[i - 1]
                  const nyDag = !forrige || dagsnokkel(forrige.skrevet_kl) !== dagsnokkel(melding.skrevet_kl)
                  // Skillet står over den første meldingen fra og med den eldste uleste (den kan selv være slettet siden).
                  const nyeHer = skille !== null && melding.nr >= skille && (!forrige || forrige.nr < skille)
                  return (
                    <Fragment key={melding.id}>
                      {nyDag && (
                        <li className="nanologg__dag">
                          <h3 className="nanologg__dagnavn">{dagsnavn(melding.skrevet_kl)}</h3>
                        </li>
                      )}
                      {nyeHer && (
                        <li className="nanologg__nye">
                          <span>Nye meldinger</span>
                        </li>
                      )}
                      <Nanomeldingsrad
                        melding={melding}
                        navn={navnPa(melding)}
                        sitatnavn={melding.svar_til ? sitatnavn(melding.svar_til, meg.id) : null}
                        sammen={!nyDag && !nyeHer && hengerSammen(forrige, melding)}
                        bildelenke={bildelenke(melding.forfatter?.avatar_path)}
                        ulest={samtale.uleste.has(melding.nr)}
                        aktiv={radvalg.aktiv(melding.id)}
                        valgt={valgt === melding.id}
                        itab={valgt ? valgt === melding.id : melding.id === sisteId}
                        uthevet={uthevet === melding.nr}
                        reaksjonsvalg={nano.grenser.reaksjoner}
                        handlinger={handlinger}
                      />
                    </Fragment>
                  )
                })}
                {ventende.map((v, i) => (
                  <Ventenderad
                    key={v.klient_id}
                    ventende={v}
                    sammen={i > 0 || (meldinger.at(-1)?.egen === true && dagsnokkel(meldinger.at(-1)!.skrevet_kl) === dagsnokkel(v.sendt_kl))}
                    profil={meg}
                    bildelenke={bildelenke(meg.avatar_path)}
                    onProvIgjen={() => nano.provIgjen(samtale.id, v.klient_id)}
                    onEndre={utkast || endres ? null : () => hentTilbake(v)}
                    onForkast={() => nano.forkast(samtale.id, v.klient_id)}
                  />
                ))}
              </ol>
            )}
          </div>
          {over > 0 && (
            <button type="button" className="nanohopp nanohopp--opp" onClick={() => hoppTil(eldsteUleste(samtale) ?? meldinger[0]?.nr ?? 0, true)}>
              <span aria-hidden="true">↑</span>
              {ulestetekst(over)}
            </button>
          )}
          {!nederst &&
            (under > 0 ? (
              <button type="button" className="nanohopp nanohopp--ned" onClick={tilDeNyeste}>
                <span aria-hidden="true">↓</span>
                {nyeMeldingerTekst(under)}
              </button>
            ) : (
              <button type="button" className="nanohopp nanohopp--ned nanohopp--stille" aria-label="Gå til de nyeste meldingene" onClick={tilDeNyeste}>
                <span aria-hidden="true">↓</span>
              </button>
            ))}
        </div>

        <Nanoskriving
          ref={skriving}
          fane={fane}
          fagmiljo={fagmiljo}
          ikon={ikon}
          grenser={nano.grenser}
          utkast={utkast}
          onUtkast={setUtkast}
          svarnavn={svarTil ? sitatnavn(svarTil, meg.id) : null}
          endrer={endres}
          onSend={(nytt) => {
            vedSending()
            nano.send(samtale.id, nytt)
          }}
          onEndre={nano.endre}
          onEndreFerdig={() => setEndrer(null)}
        />
      </div>
    </Nanolenkekilder>
  )
}
