/**
 * Banneret om vaktforespørsler øverst på forsiden (#1242, docs/personal.md
 * §6.7, docs/personal-design.md «Vaktforespørsler»), registrert i
 * `src/forside/beskjeder.ts` med funksjonen `personal-vaktforesporsler`.
 *
 * Står så lenge den innloggede har minst én aktiv forespørsel å svare på, og
 * kan ikke skjules for godt: det forsvinner når forespørselen er besvart,
 * trukket eller utløpt. Bare innkommende, aldri det en selv har sendt. Med
 * flere står antallet, og den med nærmeste frist først. Rolig farge; når
 * fristen er nær, får banneret markøren for det som krever oppfølging, aldri
 * rødt. I et bytte står profilbildet til kollegaen foran spørsmålet. Her
 * åpnes også vinduet av seg selv ved inngangen til forsiden
 * (`useVinduVedInngang`).
 */
import { Knappelenke } from '../../components/Button'
import { Markor } from '../../components/markor/Markor'
import { personaladresse } from '../../domain/rute'
import type { Beskjedprops } from '../../forside/beskjeder'
import { KIkon, Knapp } from '../kalender/deler'
import { apneVindu, Foresporselvinduet, useVinduVedInngang } from './Foresporselvindu'
import { useForesporsler } from './lager'
import { frist, serverklokke, snart, sporsmal } from './modell'
import { Personmerke } from './Vaktpille'
import './foresporsler.css'

const TALL = ['null', 'en', 'to', 'tre', 'fire', 'fem', 'seks', 'sju', 'åtte', 'ni', 'ti']

/** «Du har en vaktforespørsel», «Du har tre vaktforespørsler». */
export const bannertittel = (n: number): string => (n === 1 ? 'Du har en vaktforespørsel' : `Du har ${TALL[n] ?? n} vaktforespørsler`)

export function Foresporselbeskjed({ fagmiljo }: Beskjedprops) {
  const t = useForesporsler(fagmiljo.id)
  useVinduVedInngang(fagmiljo.id)
  const data = t.status === 'klar' ? t.data : null
  // Den med nærmeste frist først (databasen gir dem i den rekkefølgen).
  const liste = data?.innkommende ?? []
  const [forste] = liste
  return (
    <>
      {data && forste ? (
        <section className="vfbanner" aria-label="Vaktforespørsler" data-snart={snart(forste.svarfrist, serverklokke(data)) ? '' : undefined}>
          <KIkon navn="minevakter" className="vfbanner__ikon" />
          <div className="vfbanner__tekst">
            <p className="vfbanner__tittel">
              {bannertittel(liste.length)}
              {snart(forste.svarfrist, serverklokke(data)) ? <Markor art="oppfolging" etikett="Fristen er nær" /> : null}
            </p>
            <p className="vfbanner__sporsmal">
              {forste.art === 'bytte' ? (
                <Personmerke part={{ navn: forste.initiativtaker ?? 'En kollega', bilde: forste.initiativtakerbilde }} navn={sporsmal(forste)} />
              ) : (
                sporsmal(forste)
              )}
            </p>
            {forste.svarfrist ? <p className="vfbanner__frist">Svar innen {frist(data.tidssone, forste.svarfrist)}</p> : null}
          </div>
          <div className="vfbanner__knapper">
            <Knapp
              variant="primary"
              onClick={() =>
                apneVindu({
                  fagmiljo: fagmiljo.id,
                  ider: liste.map((f) => f.id),
                })
              }
            >
              {liste.length === 1 ? 'Se forespørselen' : 'Se forespørslene'}
            </Knapp>
            <Knappelenke variant="kant" href={personaladresse('kalender', forste.dato, fagmiljo.id)} icon={<KIkon navn="kalender" storrelse="ui" />}>
              Se i kalenderen
            </Knappelenke>
          </div>
        </section>
      ) : null}
      <Foresporselvinduet />
    </>
  )
}
