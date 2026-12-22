import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Ikon } from './ikon/Ikon'
import type { Ikonnavn } from './ikon/register'
import { Ikonknapp } from './Ikonknapp'
import { useTrykkUtenfor } from '../hooks/useTrykkUtenfor'
import { overstLagInni } from '../hooks/lagstakk'
import '../styles/modallag.css'

/**
 * Et modalt lag over appen — endringsloggen, idéene, kontopanelet, brukerlista,
 * historikken, publiseringen, preparatvinduet og redigeringsskjemaene på
 * stoffsiden.
 *
 * Bygget på `<dialog>` med `showModal()`. Nettleseren gir da fokusfelle,
 * lukking med Escape, bakgrunn som ikke kan klikkes, og fokuset tilbake dit
 * det kom fra — alt sammen uten egen kode, og mer robust enn en håndskrevet
 * variant ville blitt. Appens egne taster holder seg i ro så lenge laget
 * står åpent — vakten mot det ligger i `lagLiggerOver()`.
 *
 * Hodet er enkelt (ikon, tittel og knapper på én rad) eller, med `meta`,
 * `undertittel` eller `merker`, et hevet hode med identiteten til det som
 * vises, som i preparatvinduet.
 *
 * Med `fot` står en rad nederst i panelet som ikke ruller med kroppen, som
 * knappene i redigeringsskjemaene. Med `vedLukking` kan det som vises, holde
 * laget åpent — som et skjema med endringer som ikke er lagret.
 */
/** Velgeren for lagets tittel, til `autofokus`: et trygt sted for fokuset som leser opp trinnet. */
export const MODALLAGTITTEL = '.modallag__tittel'

export interface ModallagProps {
  apen: boolean
  tittel: string
  /**
   * Tittelen slik den står, når den har mer enn tekst (et profilbilde, en
   * farget pille). `tittel` er den samme som ren tekst, til lukkeknappen.
   */
  tittelinnhold?: ReactNode
  onLukk: () => void
  /** Ikonet i sirkelen foran tittelen. */
  ikon?: Ikonnavn
  /**
   * En side inni laget, som en idé i idélista: en tilbakeknapp står der
   * ikonet ellers står, med dette navnet.
   */
  tilbake?: { etikett: string; onTilbake: () => void }
  /** Ekstra innhold øverst til høyre, ved siden av lukkeknappen. */
  handling?: ReactNode
  /** Bredere panel, for innhold som står side om side. */
  bred?: boolean
  /**
   * Stor arbeidsflate med liste og detalj, som idéene og oppgavene i en
   * gruppe: inntil 82rem bred og full høyde, hele skjermen på mobil.
   */
  arbeidsflate?: boolean
  /** Den lille linjen i versaler over tittelen, f.eks. «Kvetiapin · Depottablett». */
  meta?: ReactNode
  /** Linjen under tittelen, f.eks. produsenten. */
  undertittel?: ReactNode
  /** Merkene under tittelen. */
  merker?: ReactNode
  /** Navnet på lukkeknappen. Ellers «Lukk» og tittelen. */
  lukketekst?: string
  /** Blir et ark nedenfra på smale flater. */
  ark?: boolean
  /**
   * Hvor fokus skal stå når laget åpnes (en CSS-velger i laget). Uten den
   * lander fokus der nettleseren finner det første fokuserbare.
   */
  autofokus?: string
  /**
   * Trinnet laget viser (en dialog i flere trinn). Byttes det mens laget er
   * åpent, flyttes fokuset på nytt til `autofokus`, så det aldri faller ut
   * av laget når innholdet byttes. Med `autofokus={MODALLAGTITTEL}` leses
   * tittelen opp for hvert trinn.
   */
  trinn?: string
  /** Innholdet står rett i panelet, uten den vanlige luften rundt. */
  tettKropp?: boolean
  /** En rad nederst i panelet som står fast mens kroppen ruller. */
  fot?: ReactNode
  /**
   * Spørres før laget lukkes med Escape, lukkeknappen eller et klikk utenfor.
   * Gir den `false`, blir laget stående.
   */
  vedLukking?: () => boolean
  children: ReactNode
}

export function Modallag({
  apen,
  tittel,
  tittelinnhold,
  onLukk,
  ikon,
  tilbake,
  handling,
  bred,
  arbeidsflate,
  meta,
  undertittel,
  merker,
  lukketekst,
  ark,
  autofokus,
  trinn,
  tettKropp,
  fot,
  vedLukking,
  children,
}: ModallagProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const tittelId = useId()
  const rik = meta != null || undertittel != null || merker != null

  // Et lag som forsvinner mens det står åpent — et skjema som er lagret eller
  // avbrutt — gir fokuset tilbake dit det kom fra, slik nettleseren gjør når
  // laget lukkes. Står fokuset alt et annet sted, får det stå.
  // (Fokus som alt står i laget, er ikke der det kom fra: effekten kan kjøres
  // to ganger i utviklingsmodus.)
  const fra = useRef<Element | null>(null)
  useEffect(() => {
    if (!apen) return
    const aktivt = document.activeElement
    if (!dialog.current?.contains(aktivt)) fra.current = aktivt
    return () => {
      const tapt = document.activeElement === null || document.activeElement === document.body
      const tilbake = fra.current
      if (tapt && tilbake instanceof HTMLElement && tilbake.isConnected) tilbake.focus()
    }
  }, [apen])

  useEffect(() => {
    const el = dialog.current
    if (!el) return
    if (apen && !el.open) {
      el.showModal()
      if (autofokus) el.querySelector<HTMLElement>(autofokus)?.focus()
    } else if (!apen && el.open) {
      el.close()
    }
  }, [apen, autofokus])

  // Et nytt trinn i et lag som alt er åpent: fokuset følger med (første trinn tar effekten over).
  const forrigeTrinn = useRef(trinn)
  useEffect(() => {
    if (forrigeTrinn.current === trinn) return
    forrigeTrinn.current = trinn
    if (apen && autofokus) dialog.current?.querySelector<HTMLElement>(autofokus)?.focus()
  }, [apen, autofokus, trinn])

  // Alle veier ut — Escape, klikk på bakgrunnen, lukkeknappen — ender i
  // nettleserens egen `close`, så tilstanden utenfor holdes i takt ett sted.
  useEffect(() => {
    const el = dialog.current
    if (!el) return
    el.addEventListener('close', onLukk)
    return () => el.removeEventListener('close', onLukk)
  }, [onLukk])

  const kanLukkes = () => vedLukking?.() !== false
  const lukk = () => {
    if (kanLukkes()) dialog.current?.close()
  }

  // Et trykk utenfor panelet treffer selve `<dialog>`, som fyller hele
  // vinduet. Det lukker bare når det både begynner og slutter der, så en
  // tekstmarkering som slippes utenfor panelet lar laget stå.
  const trykkUtenfor = useTrykkUtenfor<HTMLDialogElement>(lukk)

  // Escape går gjennom nettleserens `cancel`, som kan stanses før laget lukkes.
  const paaAvbryt = (hendelse: React.SyntheticEvent<HTMLDialogElement>) => {
    if (!kanLukkes()) hendelse.preventDefault()
  }

  // Men nettleseren lar ikke `cancel` stanses to ganger på rad uten et klikk
  // imellom, og lukker da laget uansett. Når laget kan ville bli stående, tar
  // det derfor Escape selv, før nettleseren gjør det. Et felt inni som alt har
  // brukt tasten, går foran, og det gjør også et lag inni, som et nedtrekk:
  // det lukkes alene gjennom lagstakken, og neste trykk går hit.
  const paaTast = (hendelse: React.KeyboardEvent<HTMLDialogElement>) => {
    if (!vedLukking || hendelse.key !== 'Escape' || hendelse.defaultPrevented) return
    if (overstLagInni(dialog.current)) return
    hendelse.preventDefault()
    lukk()
  }

  const ikonsirkel = tilbake ? (
    <Ikonknapp ikon="back" etikett={tilbake.etikett} variant="stille" utenTips onClick={tilbake.onTilbake} />
  ) : (
    ikon && (
      <span className="modallag__ikon">
        <Ikon navn={ikon} storrelse="underpunkt" />
      </span>
    )
  )
  const overskrift = (
    <h2 id={tittelId} className="modallag__tittel" tabIndex={-1}>
      {tittelinnhold ?? tittel}
    </h2>
  )
  // På smale flater får den ekstra handlingen en egen rad under tittelen,
  // så tittelen ikke blir presset sammen.
  const handlinger = (
    <>
      {handling && <div className="modallag__handling">{handling}</div>}
      <Ikonknapp
        ikon="close"
        etikett={lukketekst ?? `Lukk ${tittel.charAt(0).toLowerCase()}${tittel.slice(1)}`}
        utenTips
        onClick={lukk}
      />
    </>
  )

  return (
    <dialog
      ref={dialog}
      className={['modallag', ark && 'modallag--ark', arbeidsflate && 'modallag--arbeidsflate'].filter(Boolean).join(' ')}
      aria-labelledby={tittelId}
      {...trykkUtenfor}
      onCancel={paaAvbryt}
      onKeyDown={paaTast}
    >
      <div
        className={['modallag__panel', bred && 'modallag__panel--bred', arbeidsflate && 'modallag__panel--arbeidsflate'].filter(Boolean).join(' ')}
      >
        {rik ? (
          <div className="modallag__hode">
            <div className="modallag__metarad">
              <p className="modallag__meta">{meta}</p>
              {handlinger}
            </div>
            <div className="modallag__identitet">
              {ikonsirkel}
              <div className="modallag__navn">
                {overskrift}
                {undertittel && <p className="modallag__undertittel">{undertittel}</p>}
              </div>
            </div>
            {merker && <div className="modallag__merker">{merker}</div>}
          </div>
        ) : (
          <div className="modallag__topp">
            {ikonsirkel}
            {overskrift}
            {handlinger}
          </div>
        )}

        <div className={tettKropp ? 'modallag__kropp modallag__kropp--tett' : 'modallag__kropp'}>
          {children}
        </div>
        {fot && <div className="modallag__fot">{fot}</div>}
      </div>
    </dialog>
  )
}
