import { Node as Editornode } from '@tiptap/core'
import { EditorContent, useEditor, useEditorState, type Editor, type UseEditorOptions } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { useOverlag } from '../../hooks/useOverlag'
import { erNanolenke } from '../../nanomeldinger/modell'
import { enLinje, lenkeadresse, type Tekstnode } from '../../nanomeldinger/tekst'

/** Det skrivefeltet rundt kan be feltet om. */
export interface Nanofelthandtak {
  fokus: () => void
  /** Bytter ut alt som står i feltet. */
  sett: (dokument: Tekstnode) => void
}

export interface NanofeltProps {
  /**
   * Det feltet kan bes om. En vanlig egenskap, ikke `ref`: feltet hentes for
   * seg (`senere`), og den gir ikke `ref` videre.
   */
  handtak?: Ref<Nanofelthandtak>
  /** Det som står i feltet når det settes opp. */
  dokument: Tekstnode
  etikett: string
  beskrevetAv?: string
  ugyldig?: boolean
  /** Feltet får fokus når det er satt opp. */
  autofokus?: boolean
  /**
   * Der formateringsvalgene står når de ikke svever over markeringen (smal
   * skjerm og berøring): en egen rad over skrivefeltet, i hele bredden, så
   * feltet og sendeknappen står der de sto. Uten den står valgene i feltet.
   */
  formatplass?: HTMLElement | null
  onEndret: (dokument: Tekstnode) => void
  /** Enter. */
  onSend: () => void
  /** Escape. Gir `true` når det var noe å avbryte. */
  onAvbryt: () => boolean
}

/** Dokumentet er alltid ett avsnitt: en melding har ingen linjeskift. */
const Dokument = Editornode.create({ name: 'doc', topNode: true, content: 'paragraph' })

/**
 * Feltet står i dokumentet og kan brukes. Før det er satt opp og etter at det
 * er lukket, har TipTap ingen visning og kaster ved hver bruk av den; et kall
 * som kommer da (et sent fokus, en hendelse idet vinduet lukkes), gjør ingenting.
 */
const brukbar = (editor: Editor | null): editor is Editor => editor !== null && !editor.isDestroyed

/** Lukker dialogvinduet elementet står i, den samme veien som Escape ellers går (`Modallag`). */
function lukkVinduetRundt(element: Element): void {
  const vindu = element.closest('dialog') as (HTMLDialogElement & { requestClose?: () => void }) | null
  if (!vindu) return
  if (typeof vindu.requestClose === 'function') vindu.requestClose()
  else vindu.close()
}

/**
 * Der valgene står fast i feltet i stedet for over markeringen: på
 * berøringsskjerm, der nettleserens egen meny står over markeringen, og på
 * smale flater, der de ellers ville dekket meldingene (som i stilarket).
 */
const staarFast = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse), (max-width: 30em)').matches

/** Avstanden (px) mellom markeringen og valgene over den, og til vinduskanten. */
const LUFT = 8

/**
 * Skrivefeltet for en nanomelding (docs/nanomeldinger.md, «Skrivingen»): én
 * linje tekst som brytes av seg selv, med fet, kursiv, gjennomstreket og
 * lenker, og ikke noe annet. Bygget på TipTap, som rikteksteditoren, og
 * hentes for seg, så forsiden ikke venter på det.
 *
 * Enter sender (også på mobil: en melding har ingen linjeskift). Det som
 * limes inn, blir ren tekst på én linje; limes en adresse inn over markert
 * tekst, blir teksten en lenke. Formateringen har de vanlige tastene
 * (Ctrl + B, I, Shift + S og K), og valgene kommer fram når tekst er markert:
 * over markeringen med mus, og som en rad under teksten i skrivefeltet på
 * berøringsskjerm, der nettleserens egen meny står over markeringen.
 */
export function Nanofelt({ handtak, dokument, etikett, beskrevetAv, ugyldig, autofokus, formatplass, onEndret, onSend, onAvbryt }: NanofeltProps) {
  // De nyeste funksjonene, for tastene, som settes opp én gang.
  const na = useRef({ onEndret, onSend, onAvbryt })
  na.current = { onEndret, onSend, onAvbryt }
  const [lenker, setLenker] = useState(false)
  const apneLenke = useRef<() => void>(() => undefined)

  // Oppsettet lages én gang: feltet styrer innholdet sitt selv, og skal ikke settes opp på nytt for hvert tegn.
  const [oppsett] = useState((): UseEditorOptions => ({
    extensions: [
      Dokument,
      StarterKit.configure({
        document: false,
        blockquote: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        listKeymap: false,
        code: false,
        codeBlock: false,
        heading: false,
        horizontalRule: false,
        hardBreak: false,
        underline: false,
        dropcursor: false,
        gapcursor: false,
        trailingNode: false,
        link: {
          openOnClick: false,
          autolink: false,
          // Innlimingen tas hånd om her (`handlePaste`), så alt blir ren tekst.
          linkOnPaste: false,
          defaultProtocol: 'https',
          isAllowedUri: (url) => erNanolenke(url),
        },
      }),
    ],
    content: dokument,
    autofocus: autofokus ? 'end' : false,
    editorProps: {
      attributes: {
        class: 'nanofelt__tekst',
        role: 'textbox',
        'aria-multiline': 'false',
        enterkeyhint: 'send',
        autocapitalize: 'sentences',
      },
      handleKeyDown: (view, event) => {
        if (event.key === 'Enter') {
          // Ingen linjeskift, heller ikke med Shift; mens et tegn settes sammen (IME), er Enter en del av det.
          if (!event.shiftKey && !view.composing) na.current.onSend()
          return true
        }
        if (event.key === 'Escape') {
          // Redigeringsfeltet tar alltid Escape fra nettleseren. Var det ikke noe å avbryte her, går tasten derfor videre til vinduet feltet står i.
          if (!na.current.onAvbryt()) lukkVinduetRundt(view.dom)
          return true
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
          event.preventDefault()
          apneLenke.current()
          return true
        }
        return false
      },
      handlePaste: (view, event) => {
        const limt = enLinje(event.clipboardData?.getData('text/plain') ?? '')
        if (limt === '') return true
        const { state } = view
        const adresse = state.selection.empty ? null : lenkeadresse(limt)
        const lenke = state.schema.marks.link
        if (adresse && lenke && !/\s/.test(limt.trim())) {
          view.dispatch(state.tr.addMark(state.selection.from, state.selection.to, lenke.create({ href: adresse })))
        } else view.dispatch(state.tr.insertText(limt).scrollIntoView())
        return true
      },
      // Ingenting slippes i feltet: det som dras inn, kunne vært noe annet enn tekst.
      handleDrop: () => true,
    },
  }))
  const editor = useEditor({ ...oppsett, onUpdate: ({ editor: e }) => na.current.onEndret(e.getJSON() as Tekstnode) })

  // Navnet og beskrivelsen følger fanen og tilstanden uten at feltet settes opp på nytt.
  useEffect(() => {
    if (!brukbar(editor)) return
    const el = editor.view.dom
    el.setAttribute('aria-label', etikett)
    if (beskrevetAv) el.setAttribute('aria-describedby', beskrevetAv)
    else el.removeAttribute('aria-describedby')
    if (ugyldig) el.setAttribute('aria-invalid', 'true')
    else el.removeAttribute('aria-invalid')
  }, [editor, etikett, beskrevetAv, ugyldig])

  useImperativeHandle(
    handtak,
    () => ({
      fokus: () => {
        if (!brukbar(editor)) return
        // Med en gang, så det første tegnet etter «Svar» havner i feltet; TipTap flytter så markøren til slutten.
        editor.view.focus()
        editor.commands.focus('end')
      },
      sett: (nytt) => {
        if (brukbar(editor)) editor.commands.setContent(nytt, { emitUpdate: false })
      },
    }),
    [editor],
  )

  return (
    <>
      <EditorContent editor={editor} className="nanofelt__editor" />
      {editor && <Formatvalg editor={editor} lenker={lenker} setLenker={setLenker} apneLenke={apneLenke} fastPlass={formatplass ?? null} />}
    </>
  )
}

/**
 * Formateringsvalgene for det som er markert: fet, kursiv, gjennomstreket og
 * lenke. De står bare når noe er markert i feltet, eller mens en lenke
 * skrives inn.
 */
function Formatvalg({
  editor,
  lenker,
  setLenker,
  apneLenke,
  fastPlass,
}: {
  editor: Editor
  fastPlass: HTMLElement | null
  lenker: boolean
  setLenker: (lenker: boolean) => void
  apneLenke: { current: () => void }
}) {
  const valg = useRef<HTMLDivElement>(null)
  const adressefelt = useRef<HTMLInputElement>(null)
  const [adresse, setAdresse] = useState('')
  const [ugyldig, setUgyldig] = useState(false)
  const [plass, setPlass] = useState<CSSProperties | null>(null)
  const fast = staarFast()

  const tilstand = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      markert: !e.state.selection.empty,
      fokus: e.isFocused,
      fra: e.state.selection.from,
      til: e.state.selection.to,
      fet: e.isActive('bold'),
      kursiv: e.isActive('italic'),
      strek: e.isActive('strike'),
      lenke: (e.getAttributes('link').href as string | undefined) ?? null,
    }),
  })
  // Fast i feltet står valgene så lenge noe er markert, også uten fokus: ellers ville feltet
  // krympet og flyttet sendeknappen idet den trykkes.
  const apen = lenker || (tilstand.markert && (fast || tilstand.fokus))

  apneLenke.current = () => {
    // Uten markering gjelder lenken markøren står i; uten den er det ingenting å lenke.
    if (!brukbar(editor) || (!tilstand.markert && !tilstand.lenke)) return
    editor.chain().focus().extendMarkRange('link').run()
    setAdresse(tilstand.lenke ?? '')
    setUgyldig(false)
    setLenker(true)
  }

  useEffect(() => {
    if (lenker) adressefelt.current?.focus()
  }, [lenker])

  // Over markeringen, i det øverste laget, så valgene aldri klippes av panelet eller havner bak vinduet.
  useOverlag(valg, apen && !fast)
  useLayoutEffect(() => {
    if (!apen || fast) return setPlass(null)
    const plasser = () => {
      const el = valg.current
      if (!el || !brukbar(editor)) return
      const fra = editor.view.coordsAtPos(tilstand.fra)
      const til = editor.view.coordsAtPos(tilstand.til)
      const bredde = el.offsetWidth
      const hoyde = el.offsetHeight
      const midt = (Math.min(fra.left, til.left) + Math.max(fra.right, til.right)) / 2
      const venstre = Math.max(LUFT, Math.min(midt - bredde / 2, document.documentElement.clientWidth - bredde - LUFT))
      const over = Math.min(fra.top, til.top) - hoyde - LUFT
      // Uten plass over markeringen står valgene under den.
      setPlass({ left: `${venstre}px`, top: `${over >= LUFT ? over : Math.max(fra.bottom, til.bottom) + LUFT}px` })
    }
    plasser()
    window.addEventListener('scroll', plasser, true)
    window.addEventListener('resize', plasser)
    return () => {
      window.removeEventListener('scroll', plasser, true)
      window.removeEventListener('resize', plasser)
    }
  }, [apen, fast, editor, tilstand.fra, tilstand.til, lenker])

  if (!apen) return null

  const lukkLenke = () => {
    setLenker(false)
    editor.commands.focus()
  }
  const brukLenke = () => {
    const url = lenkeadresse(adresse)
    if (!url) return setUgyldig(true)
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run()
    setLenker(false)
  }
  const fjernLenke = () => {
    editor.chain().focus().extendMarkRange('link').unsetLink().run()
    setLenker(false)
  }

  /** Knappene tar ikke fokuset fra feltet, så markeringen står. */
  const behold = (event: { preventDefault: () => void }) => event.preventDefault()
  const knapp = (navn: string, tegn: string, klasse: string, aktiv: boolean, ved: () => void) => (
    <button
      type="button"
      className={`nanoformat__knapp ${klasse}`}
      aria-label={navn}
      title={navn}
      aria-pressed={aktiv}
      onPointerDown={behold}
      onMouseDown={behold}
      onClick={ved}
    >
      <span aria-hidden="true">{tegn}</span>
    </button>
  )

  const rad = (
    <div
      ref={valg}
      className="nanoformat"
      data-plass={fast ? 'fast' : 'over'}
      data-klar={fast || plass ? '' : undefined}
      role="toolbar"
      aria-label="Formatering"
      style={fast ? undefined : (plass ?? undefined)}
      onBlur={(event) => {
        // Fokuset går et annet sted enn til feltet eller valgene: lenken blir som den var.
        const mot = event.relatedTarget as Node | null
        if (lenker && !valg.current?.contains(mot) && !(brukbar(editor) && editor.view.dom.contains(mot))) setLenker(false)
      }}
    >
      {lenker ? (
        // Ikke et skjema: valgene står inne i skjemaet rundt skrivefeltet, og Enter her skal ikke sende meldingen.
        <div className="nanoformat__lenke" role="group" aria-label="Lenke">
          <input
            ref={adressefelt}
            className="nanoformat__adresse"
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-label="Adressen lenken går til"
            aria-invalid={ugyldig || undefined}
            placeholder="Lim inn en adresse"
            value={adresse}
            onChange={(e) => {
              setAdresse(e.target.value)
              setUgyldig(false)
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Escape' && e.key !== 'Enter') return
              e.preventDefault()
              e.stopPropagation()
              if (e.key === 'Enter') brukLenke()
              else lukkLenke()
            }}
          />
          <button type="button" className="nanoformat__tekstknapp" onClick={brukLenke}>
            Bruk
          </button>
          {tilstand.lenke && (
            <button type="button" className="nanoformat__tekstknapp" onClick={fjernLenke}>
              Fjern
            </button>
          )}
          {ugyldig && (
            <span className="nanoformat__feil" role="alert">
              Adressen kan ikke brukes.
            </span>
          )}
        </div>
      ) : (
        <>
          {knapp('Fet (Ctrl + B)', 'F', 'nanoformat__knapp--fet', tilstand.fet, () => editor.chain().focus().toggleBold().run())}
          {knapp('Kursiv (Ctrl + I)', 'K', 'nanoformat__knapp--kursiv', tilstand.kursiv, () => editor.chain().focus().toggleItalic().run())}
          {knapp('Gjennomstreket (Ctrl + Shift + S)', 'S', 'nanoformat__knapp--strek', tilstand.strek, () => editor.chain().focus().toggleStrike().run())}
          <span className="nanoformat__skille" aria-hidden="true" />
          <button
            type="button"
            className="nanoformat__tekstknapp"
            aria-pressed={tilstand.lenke !== null}
            title="Lenke (Ctrl + K)"
            onPointerDown={behold}
            onMouseDown={behold}
            onClick={() => apneLenke.current()}
          >
            Lenke
          </button>
        </>
      )}
    </div>
  )
  // Hendelsene går fortsatt gjennom feltet (React), så fokusreglene over gjelder også der raden står.
  return fast && fastPlass ? createPortal(rad, fastPlass) : rad
}
