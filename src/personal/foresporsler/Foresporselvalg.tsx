/**
 * Vaktforespørselen i statusboblen for en egen vakt (#1242,
 * docs/personal-design.md «Vaktforespørsler»):
 *
 * - en vakt som kan gis bort eller byttes: «Gi bort vakten» og «Bytt vakt»;
 * - en vakt med en forespørsel den innloggede har sendt: hva som skjer nå,
 *   at hen fortsatt har ansvaret, og «Trekk forespørselen»;
 * - en vakt en kollega har foreslått å bytte til seg: «Se forespørselen»;
 *   mens hen selv har fri (#1258), er vakten ikke bundet, så «Gi bort vakten»
 *   og «Bytt vakt» står der også.
 *
 * Andre ser ingenting av det: boblen for en kollegas vakt viser det samme som før.
 */
import type { CalendarEntry } from '@delt/personal/types'
import { KIkon, Knapp } from '../kalender/deler'
import { Status } from './Foresporselkort'
import { apneVindu } from './Foresporselvindu'
import { useForesporsler } from './lager'
import { kolleger, serverklokke } from './modell'
import { useTrekk } from './svar'
import { Riktekst } from './Vaktpille'
import { useVaktbytte } from './Vaktbytte'
import './foresporsler.css'

export function Foresporselvalg({ alle, fagmiljo, onLukk }: { alle: readonly CalendarEntry[]; fagmiljo: string; onLukk: () => void }) {
  const vb = useVaktbytte()
  const t = useForesporsler(vb?.tilgjengelig ? fagmiljo : null)
  const trekk = useTrekk(fagmiljo)
  if (!vb?.tilgjengelig || t.status !== 'klar') return null
  // Den egne vakten den dagen som har en forespørsel, eller kan få en (en dag har høyst én vakt).
  const vakt = alle.find((e) => vb.sendt(e.id) || vb.mottatt(e.id).length || !vb.sperre(e))
  if (!vakt) return null
  const sendt = vb.sendt(vakt.id)
  const mottatte = vb.mottatt(vakt.id)
  const [mottatt] = mottatte
  const kanSendes = !vb.sperre(vakt)
  const melding = trekk.melding.get(sendt?.id ?? '')
  if (melding && melding.tone !== 'feil') {
    return (
      <div className="vfboble">
        <p className="vfboble__status" role="status">
          <Riktekst t={melding.tekst} />
        </p>
      </div>
    )
  }
  if (sendt) {
    return (
      <div className="vfboble">
        <div className="vfboble__status">
          <KIkon navn={sendt.art === 'bytte' ? 'bytt' : 'giBort'} className="vfboble__statusikon" />
          <Status f={sendt} tidssone={t.data.tidssone} naa={serverklokke(t.data)} />
        </div>
        {melding ? (
          <p role="alert">
            <Riktekst t={melding.tekst} />
          </p>
        ) : null}
        <div className="vfboble__handlinger">
          <Knapp variant="kant" disabled={trekk.arbeider === sendt.id} onClick={() => void trekk.trekk(sendt)}>
            Trekk forespørselen
          </Knapp>
        </div>
      </div>
    )
  }
  const innkommende = mottatt ? (
      <>
        <div className="vfboble__status">
          <KIkon navn="bytt" className="vfboble__statusikon" />
          <div>
            <p>
              {mottatte.length > 1 ? kolleger(mottatte.length) : mottatt.initiativtaker} foreslår å bytte denne vakten med deg.
            </p>
            {mottatt.varsling ? <p className="vfboble__dempet">Du kan svare allerede nå hvis du ønsker det.</p> : null}
          </div>
        </div>
        <div className="vfboble__handlinger">
          <Knapp
            variant="kant"
            onClick={() => {
              onLukk()
              apneVindu({ fagmiljo, ider: mottatte.map((f) => f.id) })
            }}
          >
            {mottatte.length > 1 ? 'Se forespørslene' : 'Se forespørselen'}
          </Knapp>
        </div>
      </>
    ) : null
  if (!kanSendes) return innkommende ? <div className="vfboble">{innkommende}</div> : null
  return (
    <div className="vfboble">
      {innkommende}
      <div className="vfboble__handlinger" role="group" aria-label="Vaktforespørsel">
        <Knapp
          variant="kant"
          ikon="giBort"
          onClick={() => {
            onLukk()
            vb.giBort(vakt)
          }}
        >
          Gi bort vakten
        </Knapp>
        <Knapp
          variant="kant"
          ikon="bytt"
          onClick={() => {
            onLukk()
            vb.start(vakt.id)
          }}
        >
          Bytt vakt
        </Knapp>
      </div>
    </div>
  )
}
