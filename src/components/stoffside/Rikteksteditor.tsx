import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import Heading from '@tiptap/extension-heading'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import {
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  useEditorState,
  type NodeViewProps,
} from '@tiptap/react'
import { NodeSelection } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useAutoerstattregler } from '../../autoerstatt/Autoerstattkilde'
import { Autoerstatt } from '../../autoerstatt/editor'
import { UTEN_AUTOERSTATT } from '../../autoerstatt/felt'
import {
  finnKonsentrasjoner,
  KONSENTRASJONSENHETER,
  lesKonsentrasjonsenhet,
  lesKonsentrasjonstall,
  visKonsentrasjon,
  type Tekstkonsentrasjon,
} from '../../enheter/konsentrasjon'
import { useMaleenhet } from '../../enheter/Maleenhet'
import { kortnavn } from '../../faginnhold/referanser'
import { FORBINDELSER } from '../../kjemi/forbindelser'
import {
  MERKER,
  NODER,
  OVERSKRIFTSATTRIBUTT,
  OVERSKRIFTSNIVAER,
  erTrygLenke,
  konsentrasjonstekst,
  overskriftselement,
  overskriftsniva,
  rensDokument,
} from '../../faginnhold/riktekst'
import { figurattributter, lesFigurbredde, type Figurbredde } from '../../faginnhold/svg'
import { useBevart, type Bevaringsform } from '../../oppdatering/Bevaring'
import { tekstavtrykk } from '../../oppdatering/fingeravtrykk'
import { Button } from '../Button'
import { Direktelenkepanel } from '../direktelenker/Direktelenkepanel'
import { Lenkebrikkevisning } from '../direktelenker/Lenkebrikke'
import { lesKonsentrasjonsattrs, useKonsentrasjonskilde } from './Konsentrasjon'
import { useOverskriftsniva } from '../Overskriftsniva'
import { Referansevelger } from './Referansevelger'
import {
  Editorramme,
  FORMATKNAPPER,
  Verktoyrad,
  editorvalg,
  feltattributter,
  felttekst,
  type RikteksteditorProps,
  type Verktoypanel,
  type Verktoyradbruk,
} from './Editorramme'
import { FIGUR_INN, FIGURNODER, FigurhandlingerKontekst, figurposisjon } from './Figurnode'
import { Figurvindu } from './Figurvindu'
import { Tegnmeny } from './Tegnmeny'
import { useRedigering } from './Redigeringskontekst'

/**
 * Den begrensede rikteksteditoren for faginnholdet.
 *
 * Bygget på TipTap (ProseMirror), som i Slaids. Bare formateringen
 * `docs/faginnhold.md` tillater («Rikteksten»), er slått på: fet, kursiv, understreking, senket og hevet skrift,
 * kode, overskrifter i to nivåer, sitater, punktlister, nummererte lister,
 * skillelinjer, lenker, spesialtegn, referanser, direktelenker,
 * konsentrasjoner og figurer (SVG, se `Figurnode.tsx`). Kodeblokker, farger,
 * fontstørrelse og justering finnes ikke, så teksten alltid ser lik ut.
 *
 * Referansene settes inn som siteringsnoder med referanse-ID-ene — aldri med
 * numre. I editoren vises de med forfatter og år; numrene regnes ut når siden
 * vises. Konsentrasjonene står som i kilden; i lesemodus vises de i
 * måleenheten leseren har valgt.
 *
 * Tastene er de vanlige: Ctrl + B, I og U for fet, kursiv og understreket,
 * Ctrl + , og Ctrl + . for senket og hevet skrift, Ctrl + E for kode,
 * Ctrl + Alt + 1 og 2 for overskriftene, Ctrl + Shift + B for sitat, og
 * Tab/Shift + Tab for å rykke inn i lister.
 *
 * Autoerstatt-reglene (som « - » til « – ») gjelder mens det skrives, men
 * ikke i kode; se `src/autoerstatt/`.
 */

/**
 * Overskriftene, vist som i lesemodus: under den nærmeste overskriften rundt
 * editoren (`over`), med nivået i `data-niva`. En overskrift som kopieres fra
 * appen, beholder derfor nivået sitt når den limes inn; en `h1` fra et annet
 * sted blir nivå 1, og de andre blir nivå 2.
 */
function lagOverskrift(over: number) {
  return Heading.extend({
    parseHTML() {
      return [
        {
          tag: 'h1, h2, h3, h4, h5, h6',
          getAttrs: (element: HTMLElement) => {
            const lagret = element.getAttribute(OVERSKRIFTSATTRIBUTT)
            return { level: overskriftsniva({ level: lagret ?? (element.tagName === 'H1' ? 1 : 2) }) }
          },
        },
      ]
    },
    renderHTML({ node, HTMLAttributes }) {
      const niva = overskriftsniva(node.attrs)
      return [overskriftselement(over, niva), mergeAttributes(HTMLAttributes, { [OVERSKRIFTSATTRIBUTT]: niva }), 0]
    },
  }).configure({ levels: [...OVERSKRIFTSNIVAER] })
}

/** Et attributt på en node som står som `data-<navn>` i HTML-en editoren kopierer og limer inn. */
function dataattributt(navn: string, standard: string | null = null) {
  return {
    default: standard,
    parseHTML: (element: HTMLElement) => element.getAttribute(`data-${navn}`) ?? standard,
    renderHTML: (attrs: Record<string, unknown>) => (attrs[navn] ? { [`data-${navn}`]: String(attrs[navn]) } : {}),
  }
}

/** Siteringsnoden, med samme navn og form som referansesystemet leter etter. */
const Sitering = Node.create({
  name: NODER.sitering,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      referanser: {
        default: [],
        parseHTML: (element: HTMLElement) => {
          try {
            const verdi: unknown = JSON.parse(element.getAttribute('data-referanser') ?? '[]')
            return Array.isArray(verdi) ? verdi.filter((v) => typeof v === 'string') : []
          } catch {
            return []
          }
        },
        renderHTML: (attrs: { referanser: string[] }) => ({ 'data-referanser': JSON.stringify(attrs.referanser) }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-sitering]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-sitering': '' })]
  },

  addNodeView() {
    return ReactNodeViewRenderer(Siteringsmerke)
  },
})

/** Siteringen slik den vises i editoren: forfatter og år for hver kilde. */
function Siteringsmerke({ node, selected }: NodeViewProps) {
  const { referansebase } = useRedigering()
  const ider = (node.attrs.referanser as string[]) ?? []
  const navn = ider.map((id) => {
    const referanse = referansebase.find((r) => r.id === id)
    return referanse ? kortnavn(referanse) : 'ukjent kilde'
  })
  return (
    <NodeViewWrapper
      as="span"
      className={`siteringsmerke${selected ? ' siteringsmerke--valgt' : ''}`}
      aria-label={`Referanse: ${navn.join('; ')}`}
    >
      {navn.join('; ')}
    </NodeViewWrapper>
  )
}

/**
 * En direktelenke i teksten, som en brikke (se `src/direktelenker/`): målet
 * (`slag`, `id`, `kommentar`) og navnet den fikk da den ble satt inn. Noden
 * står i alle editorene, så en brikke aldri forsvinner fra en tekst som
 * endres; knappen som setter den inn, bare der `direktelenker` er slått på.
 */
const Direktelenkenode = Node.create({
  name: NODER.direktelenke,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      slag: dataattributt('slag'),
      id: dataattributt('id'),
      kommentar: dataattributt('kommentar'),
      etikett: dataattributt('etikett', ''),
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-direktelenke]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-direktelenke': '' }), String(node.attrs.etikett ?? '')]
  },

  renderText({ node }) {
    return String(node.attrs.etikett ?? '')
  },

  addNodeView() {
    return ReactNodeViewRenderer(Direktelenkemerke)
  },
})

function Direktelenkemerke({ node, selected }: NodeViewProps) {
  return (
    <NodeViewWrapper as="span" className="lenkebrikke-node">
      <Lenkebrikkevisning attrs={node.attrs} valgt={selected} />
    </NodeViewWrapper>
  )
}

/**
 * En konsentrasjon i teksten (`src/enheter/konsentrasjon.ts`): tallet og
 * enheten som i kilden, og forbindelsen som er målt. Står i alle editorene,
 * som direktelenkene; knappen som merker en, bare der referansene er slått på.
 */
const Konsentrasjonsnode = Node.create({
  name: NODER.konsentrasjon,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { verdi: dataattributt('verdi', ''), enhet: dataattributt('enhet', ''), forbindelse: dataattributt('forbindelse') }
  },

  parseHTML() {
    return [{ tag: 'span[data-konsentrasjon]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-konsentrasjon': '' }), konsentrasjonstekst(node.attrs)]
  },

  renderText({ node }) {
    return konsentrasjonstekst(node.attrs)
  },

  addNodeView() {
    return ReactNodeViewRenderer(Konsentrasjonsmerke)
  },
})

/** Navnet på forbindelsen med nøkkelen, eller nøkkelen når registeret ikke har den. */
function forbindelsesnavn(nokkel: string): string {
  return FORBINDELSER.finn(nokkel)?.navn ?? nokkel
}

/** Konsentrasjonen slik den står i editoren: som i kilden, merket som et tall som regnes om. */
function Konsentrasjonsmerke({ node, selected }: NodeViewProps) {
  const k = lesKonsentrasjonsattrs(node.attrs)
  const om = k.forbindelse ? forbindelsesnavn(k.forbindelse) : 'forbindelsen er ikke oppgitt'
  return (
    <NodeViewWrapper
      as="span"
      className={`konsentrasjon konsentrasjon--editor${selected ? ' konsentrasjon--valgt' : ''}`}
      // Omslaget setter `white-space: normal` på selve elementet; tallet og enheten skal ikke brytes.
      style={{ whiteSpace: 'nowrap' }}
      title={`Konsentrasjon (${om})`}
      aria-label={`Konsentrasjon: ${konsentrasjonstekst(node.attrs)} (${om})`}
    >
      {konsentrasjonstekst(node.attrs)}
    </NodeViewWrapper>
  )
}

/** Tegnmenyen når den står åpen, og om den ble åpnet med tastaturet. */
type Tegnmenytilstand = { medTastatur: boolean } | null

/**
 * Figurvinduet når det står åpent: for å bytte figuren på `bytt`, eller for en
 * ny figur der markeringen sto da vinduet ble åpnet (`fra`–`til`). `dokument`
 * er fingeravtrykket av teksten da ({@link dokumentavtrykk}): markeringen
 * brukes bare når teksten er nøyaktig den samme, også når vinduet kommer
 * tilbake etter en oppdatering av appen.
 */
type Figurvindutilstand = { bytt: number; dokument: string } | { fra: number; til: number; dokument: string } | null

const erPosisjon = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

/** Figurvinduet står åpent igjen etter en oppdatering av appen. */
const FIGURVINDUFORM: Bevaringsform<Figurvindutilstand> = {
  lagre: (v) => v,
  les: (lagret) => {
    if (lagret === null) return null
    const v = (typeof lagret === 'object' ? lagret : {}) as Record<string, unknown>
    if (typeof v.dokument !== 'string') return undefined
    if (erPosisjon(v.bytt)) return { bytt: v.bytt, dokument: v.dokument }
    if (erPosisjon(v.fra) && erPosisjon(v.til) && v.fra <= v.til) return { fra: v.fra, til: v.til, dokument: v.dokument }
    return undefined
  },
}

/**
 * Fingeravtrykket av teksten i editoren, renset som den lagres: det samme for
 * utkastet som kommer tilbake etter en oppdatering, og et annet så snart noe
 * i teksten er annerledes, også en figur eller en tekst med samme lengde.
 */
const dokumentavtrykk = (editor: Editor) => tekstavtrykk(JSON.stringify(rensDokument(editor.getJSON())))

/** Vinduet for en ny figur, med markeringen slik den står nå. */
function nyttFigurvindu(editor: Editor): Figurvindutilstand {
  const { from, to } = editor.state.selection
  return { fra: from, til: to, dokument: dokumentavtrykk(editor) }
}

const FIGURFEIL = {
  sted: 'Stedet i teksten der figuren skulle stå, finnes ikke lenger. Lukk vinduet, sett markøren der figuren skal stå, og prøv igjen.',
  bytt: 'Figuren som skulle byttes, finnes ikke lenger. Lukk vinduet og velg «Bytt figur» ved figuren igjen.',
} as const

/**
 * Setter inn en figur der markeringen sto da vinduet ble åpnet, på en egen
 * linje. Står markøren i bildeteksten til en annen figur, kommer den nye
 * under den. Markøren flyttes til bildeteksten, så den kan skrives med en
 * gang. Gir grunnen når det ikke går.
 */
function settInnFigur(
  editor: Editor,
  svg: string,
  bredde: Figurbredde,
  { fra, til, dokument }: { fra: number; til: number; dokument: string },
): string | null {
  const { doc } = editor.state
  if (dokumentavtrykk(editor) !== dokument || til > doc.content.size) return FIGURFEIL.sted
  editor.commands.setTextSelection({ from: fra, to: til })
  const node = { type: NODER.figur, attrs: figurattributter(svg, bredde), content: [{ type: NODER.figurtekst }] }
  const iFigur = figurposisjon(editor.state)
  const merk = editor.chain().focus().command(({ tr }) => {
    tr.setMeta(FIGUR_INN, true)
    return true
  })
  const satt = iFigur === null ? merk.insertContent(node) : merk.insertContentAt(iFigur + editor.state.doc.nodeAt(iFigur)!.nodeSize, node)
  if (!satt.run()) return FIGURFEIL.sted
  // Den nye figuren er den nærmeste foran markøren.
  let bildetekst: number | null = null
  editor.state.doc.nodesBetween(0, editor.state.selection.from, (n, pos) => {
    if (n.type.name === NODER.figur && n.attrs.svg === svg) bildetekst = pos + 2
    return true
  })
  if (bildetekst !== null) editor.chain().setTextSelection(bildetekst).scrollIntoView().run()
  return null
}

/**
 * Figuren på `bytt`, bare når teksten er den samme som da vinduet ble åpnet
 * og posisjonen er innenfor den: et utkast som er et annet etter en
 * oppdatering av appen, kan være kortere enn posisjonen.
 */
function figurSomByttes(editor: Editor, { bytt, dokument }: { bytt: number; dokument: string }) {
  if (dokumentavtrykk(editor) !== dokument || !Number.isInteger(bytt) || bytt < 0 || bytt >= editor.state.doc.content.size) return null
  const node = editor.state.doc.nodeAt(bytt)
  return node?.type.name === NODER.figur ? node : null
}

/** Bytter SVG-en i figuren på `bytt` og gir den bredden, eller gir grunnen når den ikke finnes der lenger. */
function byttFigur(editor: Editor, svg: string, bredde: Figurbredde, vindu: { bytt: number; dokument: string }): string | null {
  if (!figurSomByttes(editor, vindu)) return FIGURFEIL.bytt
  const { bytt } = vindu
  const byttet = editor
    .chain()
    .focus()
    .command(({ tr }) => {
      if (tr.doc.nodeAt(bytt)?.type.name !== NODER.figur) return false
      tr.setNodeAttribute(bytt, 'svg', svg).setNodeAttribute(bytt, 'bredde', bredde)
      return true
    })
    .run()
  return byttet ? null : FIGURFEIL.bytt
}

export type { RikteksteditorProps }

export function Rikteksteditor(props: RikteksteditorProps) {
  const { dokument, onEndre, etikett, referanser, direktelenker, figurer, autofokus, kompakt, justerbar, hjelp } = editorvalg(props)
  const hjelpId = useId()
  const [panel, setPanel] = useState<Verktoypanel>(null)
  const [tegnmeny, setTegnmeny] = useState<Tegnmenytilstand>(null)
  const [figurvindu, setFigurvindu] = useBevart<Figurvindutilstand>(figurer ? `figurvindu:${etikett}` : null, null, FIGURVINDUFORM)
  const tegnknapp = useRef<HTMLButtonElement>(null)
  const over = useOverskriftsniva()
  const regler = useAutoerstattregler()
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        codeBlock: false,
        strike: false,
        trailingNode: false,
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: 'https',
          isAllowedUri: (url) => erTrygLenke(url),
        },
      }),
      lagOverskrift(over),
      Subscript,
      Superscript,
      ...(referanser ? [Sitering] : []),
      Direktelenkenode,
      Konsentrasjonsnode,
      // Figurene hører til fagsidene: andre steder finnes de ikke, og en
      // innlimt figur blir bildeteksten sin.
      ...(figurer ? FIGURNODER : []),
      Autoerstatt.configure({ regler }),
    ],
    content: felttekst(dokument, figurer),
    editorProps: { attributes: feltattributter(etikett, kompakt, hjelp ? hjelpId : '') },
    onUpdate: ({ editor: e }) => onEndre(rensDokument(e.getJSON(), { figurer })),
  })

  // Markeringen editoren skal ha når figurvinduet er lukket. Vinduet gir
  // fokuset tilbake til teksten når det forsvinner, og nettleseren setter da
  // markøren først i teksten uten at editoren merker det; markeringen settes
  // her, etter det, og skrives til siden med `view.focus()`, så det som
  // skrives med en gang, havner der.
  const etterVinduet = useRef<{ from: number; to: number } | null>(null)
  useEffect(() => {
    const markering = etterVinduet.current
    if (figurvindu || !markering || !editor) return
    etterVinduet.current = null
    if (markering.to <= editor.state.doc.content.size) editor.chain().setTextSelection(markering).scrollIntoView().run()
    editor.view.focus()
  }, [figurvindu, editor])
  const lukkFigurvindu = () => {
    if (editor) etterVinduet.current = { from: editor.state.selection.from, to: editor.state.selection.to }
    setFigurvindu(null)
  }
  const figurhandlinger = useMemo(
    () => ({ bytt: (pos: number) => editor && setFigurvindu({ bytt: pos, dokument: dokumentavtrykk(editor) }) }),
    [editor, setFigurvindu],
  )

  // Fokuset settes når feltet står i siden, ikke idet editoren lages (TipTaps
  // `autofocus`): er editoren hentet etter skjemaet (`Rikteksteditorlast`),
  // kan den være laget før feltet er satt inn, og fokuset ble da borte.
  // Rekker ikke feltet inn i siden med en gang, kaster `useEditor` den første
  // editoren og lager en ny; fokuset venter da på den.
  const fokusVedStart = useRef(autofokus)
  useEffect(() => {
    const plass = fokusVedStart.current
    if (!editor || editor.isDestroyed || !plass) return
    fokusVedStart.current = false
    editor.commands.focus(plass === 'forst' ? 'start' : 'end')
  }, [editor])

  if (!editor) return null
  /** Bredden figuren som byttes har; en figur som ikke finnes der lenger, gir «Auto» til vinduet sier fra. */
  const startbredde = figurvindu && 'bytt' in figurvindu ? (lesFigurbredde(figurSomByttes(editor, figurvindu)?.attrs.bredde) ?? null) : null

  return (
    <FigurhandlingerKontekst.Provider value={figurer ? figurhandlinger : null}>
      <Editorramme justerbar={justerbar} hjelp={hjelp} hjelpId={hjelpId}>
        <Verktoylinje
          editor={editor}
          panel={panel}
          // Ett panel eller tegnmenyen av gangen.
          onPanel={(p) => {
            setTegnmeny(null)
            setPanel(p)
          }}
          tegnmenyApen={tegnmeny !== null}
          tegnknapp={tegnknapp}
          onTegnmeny={(medTastatur) => {
            setPanel(null)
            setTegnmeny(tegnmeny ? null : { medTastatur })
          }}
          etikett={etikett}
          referanser={referanser}
          direktelenker={direktelenker}
          figurer={figurer}
          onFigur={() => {
            setPanel(null)
            setTegnmeny(null)
            setFigurvindu(nyttFigurvindu(editor))
          }}
        />
        {tegnmeny && tegnknapp.current && (
          <Tegnmeny
            anker={tegnknapp.current}
            medTastatur={tegnmeny.medTastatur}
            onSett={(tegn, iTeksten) => (iTeksten ? editor.chain().focus() : editor.chain()).insertContent(tegn).run()}
            onLukk={(iMenyen) => {
              setTegnmeny(null)
              if (iMenyen) editor.commands.focus()
            }}
          />
        )}
        {panel === 'lenke' && <Lenkepanel editor={editor} onLukk={() => setPanel(null)} />}
        {panel === 'referanse' && <Siteringspanel editor={editor} onLukk={() => setPanel(null)} />}
        {panel === 'konsentrasjon' && <Konsentrasjonspanel editor={editor} onLukk={() => setPanel(null)} />}
        {panel === 'direktelenke' && (
          <Direktelenkepanel
            onLukk={() => {
              setPanel(null)
              editor.commands.focus()
            }}
            onSett={(maal, etikett) => {
              editor
                .chain()
                .focus()
                .insertContent([{ type: NODER.direktelenke, attrs: { ...maal.mal, etikett } }, { type: NODER.tekst, text: ' ' }])
                .run()
              setPanel(null)
            }}
          />
        )}
        <EditorContent editor={editor} className="rikteksteditor__tekst" />
      </Editorramme>
      {figurvindu && (
        <Figurvindu
          navn={etikett}
          bytter={'bytt' in figurvindu}
          bredde={startbredde}
          onLukk={lukkFigurvindu}
          onVelg={(svg, bredde) => {
            const feil = 'bytt' in figurvindu ? byttFigur(editor, svg, bredde, figurvindu) : settInnFigur(editor, svg, bredde, figurvindu)
            if (!feil) lukkFigurvindu()
            return feil
          }}
        />
      )}
    </FigurhandlingerKontekst.Provider>
  )
}

/** Verktøyraden med det editoren gir den: knappene følger markøren og virker på teksten. */
function Verktoylinje({
  etikett,
  referanser,
  direktelenker,
  figurer,
  ...bruk
}: Omit<Verktoyradbruk, 'aktive'> & { etikett: string; referanser: boolean; direktelenker: boolean; figurer: boolean }) {
  // Knappene viser hva som står på der markøren er, og tegnes på nytt når det endres.
  const aktive = useEditorState({
    editor: bruk.editor,
    selector: ({ editor: e }) =>
      FORMATKNAPPER.map((k) => k.aktiv?.(e)).concat(e.isActive(MERKER.lenke), e.isActive(NODER.konsentrasjon)),
  })
  return <Verktoyrad etikett={etikett} referanser={referanser} direktelenker={direktelenker} figurer={figurer} bruk={{ ...bruk, aktive }} />
}

function Lenkepanel({ editor, onLukk }: { editor: Editor; onLukk: () => void }) {
  const id = useId()
  const [adresse, setAdresse] = useState<string>(() => String(editor.getAttributes(MERKER.lenke).href ?? ''))
  const [feil, setFeil] = useState<string | null>(null)

  const bruk = () => {
    const renset = adresse.trim()
    if (renset === '') {
      editor.chain().focus().extendMarkRange(MERKER.lenke).unsetLink().run()
      onLukk()
      return
    }
    if (!erTrygLenke(renset)) {
      setFeil('Lenken må være en nettadresse som begynner med http:// eller https://.')
      return
    }
    editor.chain().focus().extendMarkRange(MERKER.lenke).setLink({ href: renset }).run()
    onLukk()
  }

  return (
    <div className="verktoypanel" role="group" aria-label="Lenke">
      <label className="felt" htmlFor={id}>
        <span className="felt__merkelapp">Nettadresse (tom fjerner lenken)</span>
        <input
          id={id}
          className="felt__inndata"
          type="url"
          value={adresse}
          autoFocus
          placeholder="https://"
          onChange={(e) => setAdresse(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              bruk()
            }
          }}
        />
      </label>
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
      <div className="skjema__knapper">
        <Button variant="subtle" onClick={onLukk}>
          Avbryt
        </Button>
        <Button onClick={bruk}>
          Bruk lenken
        </Button>
      </div>
    </div>
  )
}

function Siteringspanel({ editor, onLukk }: { editor: Editor; onLukk: () => void }) {
  const [ider, setIder] = useState<string[]>([])
  return (
    <div className="verktoypanel">
      <Referansevelger tittel="Referanser i teksten" valgte={ider} onEndre={setIder} />
      <div className="skjema__knapper">
        <Button variant="subtle" onClick={onLukk}>
          Avbryt
        </Button>
        <Button
          disabled={ider.length === 0}
          onClick={() => {
            editor.chain().focus().insertContent({ type: NODER.sitering, attrs: { referanser: ider } }).run()
            onLukk()
          }}
        >
          Sett inn i teksten
        </Button>
      </div>
    </div>
  )
}

/** Skrivemåtene enhetsfeltet foreslår: OUSFARs og de vanligste per milliliter. */
const ENHETSFORSLAG = [...KONSENTRASJONSENHETER.map((d) => d.enhet), 'mg/mL', 'µg/mL', 'ng/mL']

/**
 * Konsentrasjonen som skal merkes: den valgte, når markøren står på en, eller
 * den markerte teksten når den er én konsentrasjon («50–200 nmol/L»).
 */
function konsentrasjonIUtvalget(editor: Editor): { attrs: Tekstkonsentrasjon; finnes: boolean } | null {
  const { selection, doc } = editor.state
  if (selection instanceof NodeSelection && selection.node.type.name === NODER.konsentrasjon) {
    return { attrs: lesKonsentrasjonsattrs(selection.node.attrs), finnes: true }
  }
  const tekst = doc.textBetween(selection.from, selection.to, ' ').trim()
  const [funn, ...flere] = finnKonsentrasjoner(tekst)
  if (!funn || flere.length > 0 || funn.start !== 0 || funn.slutt !== tekst.length) return null
  return { attrs: { verdi: funn.verdi, enhet: funn.enhet, forbindelse: null }, finnes: false }
}

/**
 * Merker en konsentrasjon: tallet og enheten nøyaktig som i kilden, og
 * forbindelsen som er målt, så tallet kan regnes om mellom masse og
 * stoffmengde. Forhåndsvisningen viser tallet i enheten brukeren har valgt.
 */
function Konsentrasjonspanel({ editor, onLukk }: { editor: Editor; onLukk: () => void }) {
  const id = useId()
  const { sideforbindelser, molvekter } = useKonsentrasjonskilde()
  const { enhet: valgt } = useMaleenhet()
  const [start] = useState(() => konsentrasjonIUtvalget(editor))
  const [verdi, setVerdi] = useState(start?.attrs.verdi ?? '')
  const [enhet, setEnhet] = useState(start?.attrs.enhet ?? '')
  // Har siden bare én forbindelse, er det den tallet mest sannsynlig gjelder.
  const [forbindelse, setForbindelse] = useState(
    start ? (start.attrs.forbindelse ?? '') : sideforbindelser.length === 1 ? sideforbindelser[0]!.nokkel : '',
  )
  const andre = FORBINDELSER.alle
    .filter((f) => !sideforbindelser.some((s) => s.nokkel === f.nokkel))
    .sort((a, b) => a.navn.localeCompare(b.navn, 'nb'))

  const tallFeil = verdi.trim() !== '' && !lesKonsentrasjonstall(verdi)
  const enhetFeil = enhet.trim() !== '' && !lesKonsentrasjonsenhet(enhet)
  const gyldig = verdi.trim() !== '' && enhet.trim() !== '' && !tallFeil && !enhetFeil
  const attrs: Tekstkonsentrasjon = { verdi: verdi.trim(), enhet: enhet.trim(), forbindelse: forbindelse || null }
  const molvekt = attrs.forbindelse ? molvekter.get(attrs.forbindelse) : undefined
  const vist = gyldig ? visKonsentrasjon(attrs, valgt, molvekt ? Number(molvekt) : null) : null

  const bruk = () => {
    if (!gyldig) return
    editor.chain().focus().insertContent({ type: NODER.konsentrasjon, attrs }).run()
    onLukk()
  }

  return (
    <div className="verktoypanel" role="group" aria-label="Konsentrasjon">
      <div className="konsentrasjonspanel__felt">
        <label className="felt" htmlFor={`${id}-verdi`}>
          <span className="felt__merkelapp">Tall eller område, som i kilden</span>
          <input
            id={`${id}-verdi`}
            className="felt__inndata"
            value={verdi}
            autoFocus
            {...UTEN_AUTOERSTATT}
            placeholder="50–200"
            aria-invalid={tallFeil || undefined}
            onChange={(e) => setVerdi(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                bruk()
              }
            }}
          />
        </label>
        <label className="felt" htmlFor={`${id}-enhet`}>
          <span className="felt__merkelapp">Enhet, som i kilden</span>
          <input
            id={`${id}-enhet`}
            className="felt__inndata"
            value={enhet}
            list={`${id}-enheter`}
            {...UTEN_AUTOERSTATT}
            placeholder="nmol/L"
            aria-invalid={enhetFeil || undefined}
            onChange={(e) => setEnhet(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                bruk()
              }
            }}
          />
          <datalist id={`${id}-enheter`}>
            {ENHETSFORSLAG.map((e) => (
              <option key={e} value={e} />
            ))}
          </datalist>
        </label>
        <label className="felt" htmlFor={`${id}-forbindelse`}>
          <span className="felt__merkelapp">Forbindelsen som er målt</span>
          <select
            id={`${id}-forbindelse`}
            className="felt__inndata"
            value={forbindelse}
            onChange={(e) => setForbindelse(e.target.value)}
          >
            <option value="">Ikke oppgitt (regnes bare om innen masse eller stoffmengde)</option>
            {sideforbindelser.length > 0 && (
              <optgroup label="På denne siden">
                {sideforbindelser.map((f) => (
                  <option key={f.nokkel} value={f.nokkel}>
                    {f.navn}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Andre forbindelser">
              {andre.map((f) => (
                <option key={f.nokkel} value={f.nokkel}>
                  {f.navn}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </div>
      {(tallFeil || enhetFeil) && (
        <p className="skjemafeil" role="alert">
          {tallFeil
            ? 'Tallet må være ett tall eller et område, som «50», «0,5–1,2» eller «< 0,05».'
            : 'Enheten må være masse eller stoffmengde per liter eller milliliter, som «µg/L», «ng/mL» eller «nmol/L».'}
        </p>
      )}
      {vist && (
        <p className="felt__hjelp">
          Vises for deg som {vist.tekst} {vist.enhet}
          {vist.somIKilden && ' (som i kilden: omregningen mellom masse og stoffmengde trenger forbindelsens molekylvekt)'}.
        </p>
      )}
      <div className="skjema__knapper">
        <Button variant="subtle" onClick={onLukk}>
          Avbryt
        </Button>
        {start?.finnes && (
          <Button
            variant="subtle"
            onClick={() => {
              editor.chain().focus().insertContent(konsentrasjonstekst(start.attrs)).run()
              onLukk()
            }}
          >
            Fjern merkingen
          </Button>
        )}
        <Button disabled={!gyldig} onClick={bruk}>
          {start?.finnes ? 'Bruk' : 'Merk i teksten'}
        </Button>
      </div>
    </div>
  )
}
