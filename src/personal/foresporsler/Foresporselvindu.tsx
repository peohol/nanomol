/**
 * Vinduet med vaktforespørslene (#1242, docs/personal-design.md
 * «Vaktforespørsler»). Ett vindu i appen om gangen (`vinduet`), med én eller
 * flere forespørsler, hver for seg:
 *
 * - Av seg selv ved første inngang (forsiden eller Personal) for
 *   forespørsler mottakeren ikke har sett, og da bare én gang per forespørsel,
 *   på tvers av enhetene (`personal_vaktforesporsel_vist`). Kommer en ny mens
 *   appen står åpen, avbryter den ingenting: banneret og bjella sier fra, og
 *   vinduet kommer ved neste inngang.
 * - Fra lenken i e-posten, varselet eller bjella
 *   (`#/personal/foresporsel/<id>/<fagmiljø>`): den ene forespørselen, eller
 *   at den ikke lenger er aktiv, uten å si hvorfor. Lenken svarer aldri selv.
 * - Et bytte mottakeren kan svare på mens hen har fri (#1258), åpnes fra
 *   bjella eller statusboblen, aldri av seg selv.
 * - Escape, Lukk og «Bestem senere» lukker uten å svare. «Se i kalenderen»
 *   lukker vinduet og åpner dagen; nettleserens tilbake går dit en kom fra.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Modallag } from '../../components/Modallag'
import { lagDeltTilstand } from '../../hooks/deltTilstand'
import { FinnesIkke } from '../grunnlag'
import { Knapp } from '../kalender/deler'
import { hentForesporsel, merkVist } from './api'
import { Foresporselkort, Status, Utfallslinje } from './Foresporselkort'
import { hentPaNytt, useForesporsler } from './lager'
import { avsluttettekst, serverklokke, sporsmal, vakten, type Enkeltforesporsel } from './modell'
import { IKKE_AKTIV, useSvar, useTrekk } from './svar'
import { Riktekst, Sporsmal } from './Vaktpille'

/** Det vinduet viser: forespørslene i et fagmiljø, og om det kom fra en lenke (da hentes den ene for seg). */
export interface Vinduvalg {
  fagmiljo: string
  ider: readonly string[]
  fraLenke?: boolean
}

export const vinduet = lagDeltTilstand<Vinduvalg | null>(null)

/** Forespørslene som alt er vist av seg selv i denne økten, så de ikke åpnes igjen før databasen har fått det med seg. */
const alleredeVist = new Set<string>()

export const apneVindu = (v: Vinduvalg) => vinduet.sett(v)
const lukkVindu = () => vinduet.sett(null)

/**
 * Teller inngangene som ikke er en ny visning av flaten: et nytt valg i «Vis
 * som» er en ny medarbeider som kommer inn, og får vinduet for sine usette
 * forespørsler (#1242). Økes når forespørslene til den nye er hentet.
 */
const inngang = lagDeltTilstand(0)

/** En ny medarbeider vises (et valg i «Vis som»): hent forespørslene hens, og vurder vinduet på nytt for dem. */
export function nyInngang(fagmiljo: string): Promise<void> {
  return hentPaNytt(fagmiljo).then(() => inngang.sett(inngang.les() + 1))
}

/**
 * Åpner vinduet av seg selv ved inngangen til flaten (forsiden eller
 * Personal), én gang, for innkommende forespørsler mottakeren ikke har sett.
 * Det som kommer mens flaten står åpen, venter til neste inngang (`nyInngang`
 * er også en inngang).
 */
export function useVinduVedInngang(fagmiljo: string | null, ikkeNa = false): void {
  const t = useForesporsler(fagmiljo)
  const n = inngang.bruk()
  const vurdert = useRef<number | null>(null)
  useEffect(() => {
    if (vurdert.current === n || !fagmiljo || ikkeNa || t.status === 'laster') return
    vurdert.current = n
    if (t.status !== 'klar' || vinduet.les()) return
    const nye = t.data.innkommende.filter((f) => !f.vist && !alleredeVist.has(f.id)).map((f) => f.id)
    if (nye.length) apneVindu({ fagmiljo, ider: nye })
  }, [fagmiljo, ikkeNa, t, n])
}

/** Vinduet, når det er åpent. Står én gang på flaten (forsiden, Personal). */
export function Foresporselvinduet() {
  const v = vinduet.bruk()
  // Et nytt valg gir et nytt vindu, med svarene fra det forrige glemt.
  return v ? <Vindu key={`${v.fagmiljo}:${v.ider.join(',')}`} valg={v} /> : null
}

function Vindu({ valg }: { valg: Vinduvalg }) {
  const t = useForesporsler(valg.fagmiljo)
  const { svar, arbeider, utfall } = useSvar(valg.fagmiljo)
  const [lenke, settLenke] = useState<Enkeltforesporsel | 'laster' | 'feil' | null>(valg.fraLenke ? 'laster' : null)
  const trekking = useTrekk(valg.fagmiljo)
  const data = t.status === 'klar' ? t.data : null
  // Lageret slik det sto da lenkesvaret kom: til det er hentet på nytt, kan lenken vise noe lageret ikke har ennå.
  const naaData = useRef(data)
  useEffect(() => {
    naaData.current = data
  }, [data])
  const [lenkeMot, settLenkeMot] = useState<typeof data | undefined>(undefined)

  // Fra lenken: den ene forespørselen, som den innloggede får se den nå.
  useEffect(() => {
    if (!valg.fraLenke) return
    let aktiv = true
    const [id] = valg.ider
    if (!id) return
    hentForesporsel(valg.fagmiljo, id).then(
      (e) => {
        if (!aktiv) return
        settLenke(e)
        settLenkeMot(naaData.current)
        // Lageret hentes på nytt, og avgjør deretter alene (et svar på en annen enhet, en trukket forespørsel).
        void hentPaNytt(valg.fagmiljo)
      },
      (e: unknown) =>
        aktiv &&
        settLenke(
          e instanceof FinnesIkke
            ? {
                aktiv: false,
                tilstand: 'avsluttet',
                foresporsel: null,
                tidssone: 'Europe/Oslo',
              }
            : 'feil',
        ),
    )
    return () => {
      aktiv = false
    }
  }, [valg])

  // Forespørslene vinduet viser, fra det felles lageret, så et svar på en annen enhet slår gjennom her også.
  const innkommende = useMemo(() => new Map([...(data?.innkommende ?? []), ...(data?.ventende ?? [])].map((f) => [f.id, f])), [data])
  const viste = valg.ider.map((id) => ({
    id,
    f:
      innkommende.get(id) ??
      (data === lenkeMot && lenke && typeof lenke === 'object' && lenke.foresporsel?.id === id && lenke.foresporsel.rolle === 'mottaker' && lenke.aktiv
        ? lenke.foresporsel
        : null),
  }))

  // Sett: vinduet åpnes ikke av seg selv igjen for disse, på noen enhet. Et bytte som er åpnet mens mottakeren har fri,
  // regnes ikke som sett: vinduet kommer av seg selv når hen er tilbake og blir varslet (#1258).
  const usette = viste.flatMap((x) => (x.f && !x.f.varsling && !x.f.vist && !alleredeVist.has(x.id) ? [x.id] : []))
  const usetteNokkel = usette.join(',')
  useEffect(() => {
    if (!usetteNokkel) return
    const ider = usetteNokkel.split(',')
    for (const id of ider) alleredeVist.add(id)
    merkVist(valg.fagmiljo, ider).catch(() => {})
  }, [usetteNokkel, valg.fagmiljo])

  const tidssone = data?.tidssone ?? (lenke && typeof lenke === 'object' ? lenke.tidssone : 'Europe/Oslo')
  const naa = data ? serverklokke(data) : Date.now()
  const utgaende = lenke && typeof lenke === 'object' && lenke.foresporsel?.rolle === 'initiativtaker' ? lenke.foresporsel : null

  const flere = valg.ider.length > 1
  // Med én forespørsel å svare på er spørsmålet vinduets tittel, og kortet har ingen egen overskrift (Peder 22.12.2026).
  const [ene] = viste
  const sporsmalet = !flere && !utgaende && ene?.f && !utfall.has(ene.id) ? ene.f : null
  return (
    <Modallag
      apen
      tittel={flere ? `Vaktforespørsler (${valg.ider.length})` : sporsmalet ? sporsmal(sporsmalet) : 'Vaktforespørsel'}
      tittelinnhold={sporsmalet ? <Sporsmal f={sporsmalet} /> : undefined}
      ikon="minevakter"
      ark
      onLukk={lukkVindu}
      autofokus=".vfvindu__fot button"
      fot={
        <div className="vfvindu__fot">
          <Knapp variant="subtle" onClick={lukkVindu}>
            {viste.some((x) => x.f && !utfall.has(x.id)) ? 'Bestem senere' : 'Lukk'}
          </Knapp>
        </div>
      }
    >
      <div className="vfvindu">
        {lenke === 'laster' ? null : lenke === 'feil' ? (
          <p className="skjemafeil" role="alert">
            Forespørselen kunne ikke hentes. Prøv igjen.
          </p>
        ) : utgaende ? (
          <article className="vfkort">
            <h2 className="vfkort__sporsmal">
              <Riktekst t={vakten(utgaende, utgaende.dato)} />
            </h2>
            {lenke && typeof lenke === 'object' && lenke.aktiv && !trekking.melding.has(utgaende.id) ? (
              <>
                <Status f={utgaende} tidssone={tidssone} naa={naa} />
                <div className="vfkort__svar">
                  <Knapp variant="kant" disabled={trekking.arbeider === utgaende.id} onClick={() => void trekking.trekk(utgaende)}>
                    Trekk forespørselen
                  </Knapp>
                </div>
              </>
            ) : (
              <p role="status">
                <Riktekst t={trekking.melding.get(utgaende.id)?.tekst ?? (lenke && typeof lenke === 'object' && !lenke.aktiv ? avsluttettekst(lenke, naa) : '')} />
              </p>
            )}
          </article>
        ) : (
          viste.map(({ id, f }) =>
            f ? (
              <Foresporselkort
                key={id}
                f={f}
                tidssone={tidssone}
                naa={naa}
                onSvar={(x, s) => void svar(x, s)}
                arbeider={arbeider === id}
                utfall={utfall.get(id)}
                onSeKalender={lukkVindu}
                utenOverskrift={f === sporsmalet}
              />
            ) : (
              <article key={id} className="vfkort vfkort--besvart">
                <Utfallslinje
                  utfall={utfall.get(id) ?? { tone: 'info', tekst: lenke && typeof lenke === 'object' && !lenke.aktiv ? avsluttettekst(lenke, naa) : IKKE_AKTIV }}
                />
              </article>
            ),
          )
        )}
      </div>
    </Modallag>
  )
}
