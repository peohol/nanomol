import { Suspense, useState } from 'react'
import { senere } from '../../oppdatering/senere'
import { Editorplass, type RikteksteditorProps } from './Editorramme'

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
 * skjema åpnes.
 */
const Rikteksteditor = senere(() => import('./Rikteksteditor'), 'Rikteksteditor')

/**
 * Mens editoren hentes, står {@link Editorplass} der: like høy som editoren
 * blir, og med et felt fokuset kan stå i. Har feltet fokuset når editoren
 * kommer, tar editoren det over – sist i teksten når skjemaet ba om det
 * (`autofokus`), ellers først, som om fokuset var satt i editoren selv. Har
 * brukeren flyttet seg til et annet felt, får fokuset stå der.
 */
export function Rikteksteditorlast(props: RikteksteditorProps) {
  const [fokusert, setFokusert] = useState(Boolean(props.autofokus))
  return (
    <Suspense fallback={<Editorplass {...props} onFokus={setFokusert} />}>
      <Rikteksteditor {...props} autofokus={fokusert && (props.autofokus || 'forst')} />
    </Suspense>
  )
}

/** Henter editoren nå, uten å vise noe, så den er der når et skjema åpnes. */
Rikteksteditorlast.forhandslast = Rikteksteditor.forhandslast
