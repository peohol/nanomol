import { Fragment, useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type Ref } from 'react'
import type { Editor } from '@tiptap/core'
import { lengdeinnstilling } from '../../auth/innstillinger'
import { MERKER, NODER, OVERSKRIFTSNIVAER, rensDokument, type Riktekstdokument } from '../../faginnhold/riktekst'
import { Ikon } from '../ikon/Ikon'
import { Kanthandtak, maalLengde, useDrattLengde } from '../Kanthandtak'
import { Riktekst } from './Riktekst'

/**
 * Formen på rikteksteditoren: rammen, verktøyraden og tekstfeltet slik de
 * står i siden, uten redigeringsbiblioteket.
 *
 * Editoren (`Rikteksteditor.tsx`) bygger seg av dette, og det samme står på
 * plassen dens mens den hentes ({@link Editorplass}, `Rikteksteditorlast.tsx`).
 * Skjemaet er da like høyt før og etter, med de samme knappene på de samme
 * linjene, og fokuset har et felt å stå i fra første stund.
 */

/** Hvor markøren settes når editoren får fokus idet den åpnes. */
export type Fokusplass = 'forst' | 'sist'

export interface RikteksteditorProps {
  dokument: Riktekstdokument
  onEndre: (dokument: Riktekstdokument) => void
  /** Navnet på feltet for skjermlesere, f.eks. «Farmakodynamikk». */
  etikett: string
  /**
   * Med referansesystemet (standard): siteringer kan settes inn, og
   * konsentrasjoner merkes. Uten, som i idéene, er verktøyraden bare
   * formateringen.
   */
  referanser?: boolean
  /**
   * Knappen som setter inn en direktelenke til en diskusjon, en idé eller en
   * kommentar som en brikke, som i diskusjonene og idéene.
   */
  direktelenker?: boolean
  /**
   * Knappen som setter inn en SVG-figur med bildetekst. Som standard der
   * referansene er slått på, altså på fagsidene.
   */
  figurer?: boolean
  /**
   * Markøren står i teksten når editoren åpnes: sist i teksten (`true`), eller
   * der en av {@link Fokusplass} sier.
   */
  autofokus?: boolean | Fokusplass
  /** Lavere tekstfelt, til korte tekster som kommentarer. */
  kompakt?: boolean
  /**
   * Feltet kan dras høyere eller lavere i nedre kant, som i fagsidenes
   * redigering. Høyden følger brukeren til neste felt og neste maskin.
   */
  justerbar?: boolean
  /** En kort tekst under feltet, som skjermlesere leser med feltet. */
  hjelp?: string
}

/** Valgene med standardene sine, like for editoren og for plassen dens. */
export function editorvalg({
  referanser = true,
  direktelenker = false,
  figurer = referanser,
  autofokus = false,
  kompakt = false,
  justerbar = false,
  ...resten
}: RikteksteditorProps) {
  return { referanser, direktelenker, figurer, autofokus, kompakt, justerbar, ...resten }
}

/** Teksten slik feltet viser den: uten figurene der de ikke hører hjemme. */
export const felttekst = (dokument: Riktekstdokument, figurer: boolean) => (figurer ? dokument : rensDokument(dokument, { figurer }))

/**
 * Det tekstfeltet er for nettleseren og skjermleserne: utseendet, navnet og
 * rollen. `beskrevetAv` er ID-en til hjelpeteksten, om feltet har en.
 */
export const feltattributter = (etikett: string, kompakt: boolean, beskrevetAv: string) =>
  ({
    class: kompakt ? 'riktekst riktekstfelt riktekstfelt--kompakt' : 'riktekst riktekstfelt',
    'aria-label': etikett,
    'aria-multiline': 'true',
    role: 'textbox',
    ...(beskrevetAv ? { 'aria-describedby': beskrevetAv } : {}),
  }) as const

/** Høyden brukeren har dratt et justerbart felt til (`justerbar`). */
const TEKSTHOYDE = lengdeinnstilling('redigering.teksthoyde')

/**
 * Rammen rundt verktøyraden og teksten, med kanten et justerbart felt dras i
 * og hjelpeteksten under. `opptatt` mens editoren hentes.
 */
export function Editorramme({
  justerbar,
  hjelp,
  hjelpId,
  opptatt = false,
  children,
}: Pick<RikteksteditorProps, 'hjelp'> & { justerbar: boolean; hjelpId: string; opptatt?: boolean; children: ReactNode }) {
  const valgt = useDrattLengde('teksthoyde', justerbar ? TEKSTHOYDE : null)
  // Høyden mens kanten dras; den lagres når draget er ferdig.
  const [underveis, setUnderveis] = useState<number | null>(null)
  const hoyde = underveis ?? valgt.lengde
  return (
    <>
      <div
        className="rikteksteditor"
        aria-busy={opptatt || undefined}
        data-hoyde={hoyde !== null || undefined}
        style={hoyde !== null ? ({ '--tekstfelt-valgt': `${hoyde}px` } as CSSProperties) : undefined}
      >
        {children}
        {justerbar && (
          <Kanthandtak
            etikett="Høyden på tekstfeltet"
            kant="bunn"
            maal={(handtak) => {
              const felt = handtak.parentElement!
              return {
                lengde: felt.querySelector('.rikteksteditor__tekst')!.getBoundingClientRect().height,
                minst: maalLengde(felt, 'var(--tekstfelt-min)', 'hoyde'),
                mest: maalLengde(felt, 'var(--tekstfelt-dratt-mest)', 'hoyde'),
              }
            }}
            onEndre={(ny) => {
              valgt.endrer()
              setUnderveis(ny)
            }}
            onFerdig={(ny) => {
              valgt.sett(ny)
              setUnderveis(null)
            }}
            onNullstill={() => {
              valgt.sett(null)
              setUnderveis(null)
            }}
          />
        )}
      </div>
      {hjelp && (
        <p id={hjelpId} className="felt__hjelp rikteksteditor__hjelp">
          {hjelp}
        </p>
      )}
    </>
  )
}

/** Panelet som står åpent under verktøyraden. */
export type Verktoypanel = 'lenke' | 'referanse' | 'direktelenke' | 'konsentrasjon' | null

/** Det editoren gir verktøyraden når den er hentet. */
export interface Verktoyradbruk {
  editor: Editor
  /**
   * Hva som står på der markøren er: ett svar per knapp i
   * {@link FORMATKNAPPER}, så lenken og konsentrasjonen.
   */
  aktive: readonly (boolean | undefined)[]
  panel: Verktoypanel
  onPanel: (p: Verktoypanel) => void
  tegnmenyApen: boolean
  tegnknapp: Ref<HTMLButtonElement>
  /** Åpner eller lukker tegnmenyen; `medTastatur` når knappen ble trykket med tastaturet. */
  onTegnmeny: (medTastatur: boolean) => void
  onFigur: () => void
}

/**
 * Verktøyraden. Med `bruk` virker knappene på editoren; uten står de samme
 * knappene der, like store og på de samme linjene, men utenfor rekkevidde
 * (`inert`) til editoren er hentet.
 */
export function Verktoyrad({
  etikett,
  referanser,
  direktelenker,
  figurer,
  bruk,
}: {
  etikett: string
  referanser: boolean
  direktelenker: boolean
  figurer: boolean
  bruk?: Verktoyradbruk
}) {
  const panel = bruk?.panel ?? null
  const aktiv = (nr: number, ellers?: boolean) => (bruk ? (bruk.aktive[nr] ?? ellers) : undefined)
  const veksle = (p: Exclude<Verktoypanel, null>) => bruk?.onPanel(panel === p ? null : p)

  return (
    <div
      // Satt på elementet: React 18 kjenner ikke attributtet.
      ref={(rad) => void (rad && (rad.inert = !bruk))}
      className="verktoyrad"
      role="toolbar"
      aria-label={`Formatering – ${etikett}`}
    >
      {FORMATGRUPPER.map((gruppe) => (
        <Fragment key={gruppe[0]?.navn}>
          {gruppe.map((knapp) => (
            <Verktoyknapp
              key={knapp.navn}
              navn={knapp.navn}
              tast={knapp.tast}
              stil={knapp.stil}
              aktiv={aktiv(FORMATKNAPPER.indexOf(knapp))}
              onClick={() => bruk && knapp.utfor(bruk.editor)}
            >
              {knapp.merke}
            </Verktoyknapp>
          ))}
          <span className="verktoyrad__skille" aria-hidden="true" />
        </Fragment>
      ))}
      <Verktoyknapp navn="Lenke" aktiv={aktiv(FORMATKNAPPER.length, false)} apner={panel === 'lenke'} onClick={() => veksle('lenke')}>
        Lenke
      </Verktoyknapp>
      <Verktoyknapp
        navn="Sett inn spesialtegn"
        knappRef={bruk?.tegnknapp}
        meny
        apner={bruk?.tegnmenyApen ?? false}
        // Et tastetrykk gir et klikk uten detalj (0); da går fokus inn i menyen.
        onClick={(e) => bruk?.onTegnmeny(e.detail === 0)}
      >
        Ω
      </Verktoyknapp>
      {direktelenker && (
        <Verktoyknapp
          navn="Sett inn direktelenke til en diskusjon, en idé eller en kommentar"
          stil="referanse"
          apner={panel === 'direktelenke'}
          onClick={() => veksle('direktelenke')}
        >
          <Ikon navn="lenke" storrelse="ui" />
          Direktelenke
        </Verktoyknapp>
      )}
      {figurer && (
        <Verktoyknapp navn="Sett inn figur (SVG)" stil="referanse" meny onClick={() => bruk?.onFigur()}>
          <Ikon navn="image" storrelse="ui" />
          Figur
        </Verktoyknapp>
      )}
      {referanser && (
        <Verktoyknapp
          navn="Merk en konsentrasjon som kan vises i andre enheter"
          stil="referanse"
          aktiv={aktiv(FORMATKNAPPER.length + 1, false)}
          apner={panel === 'konsentrasjon'}
          onClick={() => veksle('konsentrasjon')}
        >
          <Ikon navn="serum" storrelse="ui" />
          Konsentrasjon
        </Verktoyknapp>
      )}
      {referanser && (
        <Verktoyknapp navn="Sett inn referanse" stil="referanse" apner={panel === 'referanse'} onClick={() => veksle('referanse')}>
          <Ikon navn="refs" storrelse="ui" />
          Referanse
        </Verktoyknapp>
      )}
    </div>
  )
}

export interface Formatknapp {
  navn: string
  merke: string
  /** Merket vises med formateringen det setter, som «B» i fet. */
  stil?: 'fet' | 'kursiv' | 'understreket' | 'kode' | 'sitat'
  tast?: string
  /** Om formateringen står på der markøren er. Mangler for knapper som setter inn noe. */
  aktiv?: (e: Editor) => boolean
  utfor: (e: Editor) => void
}

/** Knappene i verktøyraden, i grupper med en skillestrek mellom. */
export const FORMATGRUPPER: Formatknapp[][] = [
  [
    { navn: 'Fet', merke: 'B', stil: 'fet', tast: 'Control+B', aktiv: (e) => e.isActive(MERKER.fet), utfor: (e) => e.chain().focus().toggleBold().run() },
    { navn: 'Kursiv', merke: 'I', stil: 'kursiv', tast: 'Control+I', aktiv: (e) => e.isActive(MERKER.kursiv), utfor: (e) => e.chain().focus().toggleItalic().run() },
    { navn: 'Understreket', merke: 'U', stil: 'understreket', tast: 'Control+U', aktiv: (e) => e.isActive(MERKER.understreket), utfor: (e) => e.chain().focus().toggleUnderline().run() },
    { navn: 'Senket skrift', merke: 'x₂', tast: 'Control+,', aktiv: (e) => e.isActive(MERKER.senket), utfor: (e) => e.chain().focus().toggleSubscript().run() },
    { navn: 'Hevet skrift', merke: 'x²', tast: 'Control+.', aktiv: (e) => e.isActive(MERKER.hevet), utfor: (e) => e.chain().focus().toggleSuperscript().run() },
    { navn: 'Kode', merke: '</>', stil: 'kode', tast: 'Control+E', aktiv: (e) => e.isActive(MERKER.kode), utfor: (e) => e.chain().focus().toggleCode().run() },
  ],
  OVERSKRIFTSNIVAER.map((level) => ({
    navn: `Overskrift ${level}`,
    merke: `H${level}`,
    tast: `Control+Alt+${level}`,
    aktiv: (e: Editor) => e.isActive(NODER.overskrift, { level }),
    utfor: (e: Editor) => e.chain().focus().toggleHeading({ level }).run(),
  })),
  [
    { navn: 'Punktliste', merke: '•', aktiv: (e) => e.isActive(NODER.punktliste), utfor: (e) => e.chain().focus().toggleBulletList().run() },
    { navn: 'Nummerert liste', merke: '1.', aktiv: (e) => e.isActive(NODER.nummerertListe), utfor: (e) => e.chain().focus().toggleOrderedList().run() },
    { navn: 'Sitat', merke: '“', stil: 'sitat', tast: 'Control+Shift+B', aktiv: (e) => e.isActive(NODER.sitat), utfor: (e) => e.chain().focus().toggleBlockquote().run() },
    { navn: 'Sett inn skillelinje', merke: '―', utfor: (e) => e.chain().focus().setHorizontalRule().run() },
  ],
]

export const FORMATKNAPPER = FORMATGRUPPER.flat()

function Verktoyknapp({
  navn,
  tast,
  stil,
  aktiv,
  apner,
  meny = false,
  knappRef,
  onClick,
  children,
}: {
  navn: string
  tast?: string | undefined
  stil?: Formatknapp['stil'] | 'referanse' | undefined
  aktiv?: boolean | undefined
  /** Satt for knappene som åpner et panel under raden. */
  apner?: boolean
  /** Knappen åpner en meny ved seg selv, ikke et panel under raden. */
  meny?: boolean
  knappRef?: Ref<HTMLButtonElement>
  onClick: (e: MouseEvent<HTMLButtonElement>) => void
  children: ReactNode
}) {
  return (
    <button
      ref={knappRef}
      type="button"
      className={stil ? `verktoyrad__knapp verktoyrad__knapp--${stil}` : 'verktoyrad__knapp'}
      aria-label={navn}
      title={navn}
      {...(aktiv !== undefined && { 'aria-pressed': aktiv })}
      {...(apner !== undefined && { 'aria-expanded': apner })}
      {...(meny && { 'aria-haspopup': 'dialog' as const })}
      {...(tast && { 'aria-keyshortcuts': tast })}
      // Markeringen i teksten skal ikke forsvinne av at knappen trykkes.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/**
 * Plassen editoren får mens den hentes: den samme rammen og verktøyraden, og
 * teksten slik den er, i et felt som tar fokuset og markøren som editoren
 * (`contenteditable`), men der det som tastes, ikke blir stående ennå.
 *
 * Skjemaet rundt har da høyden sin med en gang, og alt som spør om fokuset
 * står i et skrivefelt – vinduet som setter det i det første feltet, tastene
 * til siden bak, menyen som holder seg åpen – får samme svar som med
 * editoren. `onFokus` sier om feltet har fokuset, så editoren kan ta det over
 * når den kommer, og la det være om brukeren har gått videre til et annet
 * felt i mellomtiden.
 */
export function Editorplass({ onFokus, ...props }: RikteksteditorProps & { onFokus: (fokusert: boolean) => void }) {
  const { dokument, etikett, referanser, direktelenker, figurer, autofokus, kompakt, justerbar, hjelp } = editorvalg(props)
  const hjelpId = useId()
  const tekst = useRef<HTMLDivElement>(null)
  const { class: klasse, ...felt } = feltattributter(etikett, kompakt, hjelp ? hjelpId : '')
  const fokusVedStart = useRef(Boolean(autofokus))
  useEffect(() => {
    const feltet = tekst.current?.firstElementChild
    if (!(feltet instanceof HTMLElement)) return
    // Teksten er ikke editorens ennå: ingenting av det som tastes, limes inn
    // eller slippes, endrer den.
    const stopp = (e: Event) => e.preventDefault()
    feltet.addEventListener('beforeinput', stopp)
    if (fokusVedStart.current) feltet.focus()
    return () => feltet.removeEventListener('beforeinput', stopp)
  }, [])

  return (
    <Editorramme justerbar={justerbar} hjelp={hjelp} hjelpId={hjelpId} opptatt>
      <Verktoyrad etikett={etikett} referanser={referanser} direktelenker={direktelenker} figurer={figurer} />
      <div ref={tekst} className="rikteksteditor__tekst">
        <Riktekst
          dokument={felttekst(dokument, figurer)}
          felt={{
            ...felt,
            className: klasse,
            'aria-readonly': true,
            contentEditable: true,
            suppressContentEditableWarning: true,
            onFocus: (e) => e.target === e.currentTarget && onFokus(true),
            // Mister vinduet fokuset, står feltet fortsatt som det aktive.
            onBlur: (e) => e.target === e.currentTarget && document.activeElement !== e.currentTarget && onFokus(false),
          }}
        />
      </div>
    </Editorramme>
  )
}
