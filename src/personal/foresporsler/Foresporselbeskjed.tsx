/**
 * Banneret om vaktforespørsler øverst på forsiden (#1242, docs/personal.md
 * §6.7, docs/personal-design.md «Vaktforespørsler»), registrert i
 * `src/forside/beskjeder.ts` med funksjonen `personal-vaktforesporsler`.
 *
 * Står så lenge den innloggede har minst én aktiv forespørsel å svare på, og
 * kan ikke skjules for godt: det forsvinner når forespørselen er besvart,
 * trukket eller utløpt. Bare innkommende, aldri det en selv har sendt. Den
 * med nærmeste frist står, og kan besvares rett her (Peder 22.12.2026):
 * spørsmålet med vakten som pille (i et bytte med profilbildet foran), det
 * mottakeren alt har den dagen, fristen, og Avslå, Godta og «Se i
 * kalenderen». Med flere står antallet over, og «Se alle» åpner vinduet.
 * Utfallet av et svar lukker seg selv etter ti sekunder, eller med «Lukk». Rolig farge; når fristen er nær,
 * får banneret markøren for det som krever oppfølging, aldri rødt. Her åpnes
 * også vinduet av seg selv ved inngangen til forsiden (`useVinduVedInngang`).
 */
import { useEffect } from 'react'
import { Markor } from '../../components/markor/Markor'
import type { Beskjedprops } from '../../forside/beskjeder'
import { KIkon, Knapp } from '../kalender/deler'
import { Dagen, SeKalenderen, Svarfrist, Svarknapper, Utfallslinje } from './Foresporselkort'
import { apneVindu, Foresporselvinduet, useVinduVedInngang } from './Foresporselvindu'
import { useForesporsler } from './lager'
import { overtakelsessporsmal, serverklokke, snart } from './modell'
import { useSvar } from './svar'
import { Byttesporsmal, Riktekst } from './Vaktpille'
import './foresporsler.css'

/** Hvor lenge utfallet av et svar står før det lukker seg selv (Peder 22.12.2026). */
export const UTFALL_I = 10_000

const TALL = ['null', 'en', 'to', 'tre', 'fire', 'fem', 'seks', 'sju', 'åtte', 'ni', 'ti']

/** «Du har en vaktforespørsel», «Du har tre vaktforespørsler». */
export const bannertittel = (n: number): string => (n === 1 ? 'Du har en vaktforespørsel' : `Du har ${TALL[n] ?? n} vaktforespørsler`)

export function Foresporselbeskjed({ fagmiljo }: Beskjedprops) {
  const t = useForesporsler(fagmiljo.id)
  useVinduVedInngang(fagmiljo.id)
  const { svar, arbeider, utfall, lukk } = useSvar(fagmiljo.id)
  const data = t.status === 'klar' ? t.data : null
  // Den med nærmeste frist først (databasen gir dem i den rekkefølgen).
  const liste = data?.innkommende ?? []
  const [forste] = liste
  // Det siste svaret her som gikk gjennom, til det lukkes; en feil står ved forespørselen.
  const besvart = [...utfall.values()].filter((u) => u.tone !== 'feil').at(-1)
  useEffect(() => {
    if (!besvart) return
    const frist = window.setTimeout(lukk, UTFALL_I)
    return () => window.clearTimeout(frist)
  }, [besvart, lukk])
  const feil = forste ? utfall.get(forste.id) : undefined
  const naa = data ? serverklokke(data) : 0
  const nar = !!forste && snart(forste.svarfrist, naa)
  // Vinduet står alltid på samme sted i treet, så et svar i det ikke glemmes når banneret forsvinner.
  return (
    <>
      {data && (forste || besvart) ? (
        <section className="vfbanner" aria-label="Vaktforespørsler" data-snart={nar ? '' : undefined}>
          <KIkon navn="minevakter" className="vfbanner__ikon" />
          <div className="vfbanner__tekst">
            {besvart ? (
              <div className="vfbanner__utfall">
                <Utfallslinje utfall={besvart} />
                <Knapp variant="subtle" onClick={lukk}>
                  Lukk
                </Knapp>
              </div>
            ) : null}
            {forste ? (
              <>
                {liste.length > 1 ? <p className="vfbanner__tittel">{bannertittel(liste.length)}</p> : null}
                <p className="vfbanner__sporsmal">
                  {forste.art === 'bytte' ? <Byttesporsmal f={forste} medBilde /> : <Riktekst t={overtakelsessporsmal(forste)} />}
                </p>
                <Dagen f={forste} />
                <div className="vfbanner__fristlinje">
                  <Svarfrist f={forste} tidssone={data.tidssone} naa={naa} className="vfbanner__frist" />
                  {nar ? <Markor art="oppfolging" etikett="Fristen er nær" /> : null}
                </div>
                {feil?.tone === 'feil' ? (
                  <p className="vfkort__feil" role="alert">
                    <Riktekst t={feil.tekst} />
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
          {forste ? (
            <div className="vfbanner__knapper">
              <Svarknapper f={forste} arbeider={arbeider === forste.id} onSvar={(x, s) => void svar(x, s)} />
              <SeKalenderen f={forste} />
              {liste.length > 1 ? (
                <Knapp variant="kant" onClick={() => apneVindu({ fagmiljo: fagmiljo.id, ider: liste.map((f) => f.id) })}>
                  Se alle ({liste.length})
                </Knapp>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
      <Foresporselvinduet />
    </>
  )
}
