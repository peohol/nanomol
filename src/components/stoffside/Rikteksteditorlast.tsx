import { Suspense } from 'react'
import { senere } from '../../oppdatering/senere'
import type { RikteksteditorProps } from './Rikteksteditor'

/**
 * Rikteksteditoren, hentet først når et skjema med den vises.
 *
 * Editoren drar med seg TipTap og ProseMirror, som er mer kode enn resten av
 * en fagside til sammen, og bare skjemaene trenger den: lesevisningen
 * (`Riktekst.tsx`) gjør ikke det. Sidene med et skjema i seg (fagsiden,
 * diskusjonene, gruppene, idéene) importerer derfor denne i stedet for
 * editoren selv, så koden deres ikke venter på biblioteket
 * (`docs/ytelse-maling.md`, «Prinsipper»). Appen henter editoren når
 * nettleseren har tid til overs (`App.tsx`), så den som regel er der når et
 * skjema åpnes; ellers står {@link Editorplass} der til den er hentet.
 */
const Rikteksteditor = senere(() => import('./Rikteksteditor'), 'Rikteksteditor')

/**
 * Plassen editoren får, i samme form som den selv: raden med knappene og
 * tekstfeltet, tomme. Skjemaet rundt har da høyden sin med en gang, og
 * skriveflatene finner tekstfeltet de strekker (`.rikteksteditor__tekst`).
 */
function Editorplass({ kompakt }: Pick<RikteksteditorProps, 'kompakt'>) {
  return (
    <div className="rikteksteditor" aria-busy="true">
      <div className="verktoyrad" aria-hidden="true">
        <span className="verktoyrad__knapp verktoyrad__knapp--plass" />
      </div>
      <div className="rikteksteditor__tekst">
        <div className={kompakt ? 'riktekst riktekstfelt riktekstfelt--kompakt' : 'riktekst riktekstfelt'} />
      </div>
    </div>
  )
}

export function Rikteksteditorlast(props: RikteksteditorProps) {
  return (
    <Suspense fallback={<Editorplass kompakt={props.kompakt} />}>
      <Rikteksteditor {...props} />
    </Suspense>
  )
}

/** Henter editoren nå, uten å vise noe, så den er der når et skjema åpnes. */
Rikteksteditorlast.forhandslast = Rikteksteditor.forhandslast
