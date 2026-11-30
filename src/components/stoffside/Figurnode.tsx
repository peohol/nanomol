import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import type { Node as PmNode } from '@tiptap/pm/model'
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { createContext, useContext } from 'react'
import { NODER } from '../../faginnhold/riktekst'
import { lesFigurbredde, rensSvg, svgAdresse } from '../../faginnhold/svg'
import { Breddevelger, Figurbilde, useVistfigur } from './Figurbilde'

/**
 * Figurene i rikteksteditoren: en SVG på en egen linje, midtstilt, med en
 * valgfri bildetekst under (`docs/faginnhold.md`, «Rikteksten»).
 *
 * Figuren er en blokk med nøyaktig én `figurtekst`, så bildeteksten redigeres
 * som annen tekst, med formatering, referanser og konsentrasjoner. Skjemaet
 * hindrer at bildeteksten blir en overskrift, en liste eller et sitat. Enter i
 * bildeteksten gir et nytt avsnitt under figuren, og Backspace først i den
 * velger figuren, så den neste fjerner den.
 *
 * SVG-en renses når den leses inn (også ved innliming), og vises bare som
 * `<img>`. Bredden (`bredde`, i prosent av kortet, eller `null` for «Auto»)
 * er en egenskap ved noden og velges ved figuren; endringen vises med en gang.
 */

/** Det figurene i editoren trenger fra editoren rundt: å bytte SVG-en i figuren på `pos`. */
export interface Figurhandlinger {
  bytt: (pos: number) => void
}

export const FigurhandlingerKontekst = createContext<Figurhandlinger | null>(null)

/** Metadata på en transaksjon som setter inn en figur med vilje (se `vernMotKopier`). */
export const FIGUR_INN = 'figurInn'

/** Posisjonen til figuren markøren står i bildeteksten til, eller `null`. */
export function figurposisjon(state: EditorState): number | null {
  const { $from } = state.selection
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === NODER.figur) return $from.before(d)
  return null
}

const antallFigurer = (doc: PmNode) => {
  let n = 0
  doc.descendants((node) => {
    if (node.type.name === NODER.figur) n += 1
    return node.isBlock
  })
  return n
}

/**
 * Noe som settes inn i en bildetekst og ikke får plass der (en skillelinje,
 * flere avsnitt), ville delt figuren i to like. Slike endringer avvises, med
 * mindre de setter inn en figur med vilje.
 */
const vernMotKopier = () =>
  new Plugin({
    key: new PluginKey('figurvern'),
    filterTransaction(tr, state) {
      if (!tr.docChanged || tr.getMeta(FIGUR_INN) || figurposisjon(state) === null) return true
      return antallFigurer(tr.doc) <= antallFigurer(state.doc)
    },
  })

const Figurtekst = Node.create({
  name: NODER.figurtekst,
  content: 'inline*',
  defining: true,

  parseHTML() {
    return [{ tag: 'figcaption', context: `${NODER.figur}/` }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['figcaption', mergeAttributes(HTMLAttributes, { class: 'figur__tekst' }), 0]
  },

  addKeyboardShortcuts() {
    const iBildeteksten = (editor: Editor) => editor.state.selection.$from.parent.type.name === NODER.figurtekst
    return {
      Enter: ({ editor }) => {
        const pos = figurposisjon(editor.state)
        if (pos === null || !iBildeteksten(editor)) return false
        const etter = pos + editor.state.doc.nodeAt(pos)!.nodeSize
        return editor.chain().insertContentAt(etter, { type: NODER.avsnitt }).setTextSelection(etter + 1).scrollIntoView().run()
      },
      Backspace: ({ editor }) => {
        const { selection } = editor.state
        const pos = figurposisjon(editor.state)
        if (pos === null || !iBildeteksten(editor) || !selection.empty || selection.$from.parentOffset > 0) return false
        return editor.commands.setNodeSelection(pos)
      },
    }
  },
})

const Figurnoden = Node.create({
  name: NODER.figur,
  group: 'block',
  content: NODER.figurtekst,
  isolating: true,
  defining: true,
  selectable: true,

  addAttributes() {
    return {
      svg: {
        default: '',
        parseHTML: (element: HTMLElement) => {
          const renset = rensSvg(element.getAttribute('data-svg'))
          return renset.ok ? renset.svg : ''
        },
        renderHTML: (attrs: { svg: string }) => ({ 'data-svg': attrs.svg }),
      },
      bredde: {
        default: null,
        parseHTML: (element: HTMLElement) => lesFigurbredde(element.getAttribute('data-bredde')) ?? null,
        renderHTML: (attrs: { bredde: number | null }) => (attrs.bredde === null ? {} : { 'data-bredde': String(attrs.bredde) }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'figure[data-figur]', getAttrs: (element: HTMLElement) => (rensSvg(element.getAttribute('data-svg')).ok ? null : false) }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'figure',
      mergeAttributes(HTMLAttributes, { 'data-figur': '', class: 'figur' }),
      ['img', { class: 'figur__bilde', src: svgAdresse(String(node.attrs.svg ?? '')), alt: '' }],
      ['div', 0],
    ]
  },

  addProseMirrorPlugins() {
    return [vernMotKopier()]
  },

  addNodeView() {
    return ReactNodeViewRenderer(Figurvisning)
  },
})

/** Begge nodene, til editorens utvidelser. */
export const FIGURNODER = [Figurnoden, Figurtekst]

/** Figuren i editoren: bildet, knappene for å bytte og fjerne det, og bildeteksten under. */
function Figurvisning({ node, selected, getPos, deleteNode, editor, updateAttributes }: NodeViewProps) {
  const handlinger = useContext(FigurhandlingerKontekst)
  const vist = useVistfigur(String(node.attrs.svg ?? ''))
  const bredde = lesFigurbredde(node.attrs.bredde) ?? null
  const tom = node.firstChild?.content.size === 0

  return (
    <NodeViewWrapper as="figure" className={`figur figur--editor${selected ? ' figur--valgt' : ''}`} data-figur="">
      <div className="figur__ramme" contentEditable={false}>
        {vist ? (
          <Figurbilde figur={vist} bredde={bredde} alt={vist.tittel ?? 'Figur'} />
        ) : (
          <span className="figur__feil">Figuren kan ikke vises.</span>
        )}
        {editor.isEditable && (
          <span className="figur__handlinger">
            {handlinger && (
              <button
                type="button"
                className="figur__handling"
                onClick={() => {
                  const pos = getPos()
                  if (typeof pos === 'number') handlinger.bytt(pos)
                }}
              >
                Bytt figur
              </button>
            )}
            <button type="button" className="figur__handling" onClick={() => deleteNode()}>
              Fjern figuren
            </button>
            <Breddevelger bredde={bredde} onEndre={(ny) => updateAttributes({ bredde: ny })} klasse="figur__handling" />
          </span>
        )}
      </div>
      <NodeViewContent className="figur__tekstfelt" data-tom={tom || undefined} data-plassholder="Bildetekst (valgfri)" />
    </NodeViewWrapper>
  )
}
