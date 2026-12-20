import { createContext, useContext, useMemo, type HTMLAttributes, type ReactNode } from 'react'
import {
  erTomt,
  finnNoder,
  MERKER,
  NODER,
  OVERSKRIFTSATTRIBUTT,
  overskriftselement,
  overskriftsniva,
  type Riktekstnode,
  type Tekstmerke,
} from '../../faginnhold/riktekst'
import { lesFigurbredde } from '../../faginnhold/svg'
import { useBevart } from '../../oppdatering/Bevaring'
import { Lenkebrikke } from '../direktelenker/Lenkebrikke'
import { useOverskriftsniva } from '../Overskriftsniva'
import { Referansepille } from '../referanser/Referansepille'
import { Uthev } from '../Uthev'
import { Figurbilde, useVistfigur } from './Figurbilde'
import { Figurforstorrelse } from './Figurforstorrelse'
import { Konsentrasjon } from './Konsentrasjon'

/**
 * En riktekst i lesemodus.
 *
 * Dokumentet er renset på forhånd (`rensDokument`), så her vises bare de
 * nodene og merkene som er tillatt. Siteringene blir referansepiller med
 * numrene de har på siden, direktelenkene blir lenkebrikker med
 * forhåndsvisning, konsentrasjonene vises i måleenheten brukeren har valgt,
 * figurene står midtstilt på en egen linje med bildeteksten under, og all
 * tekst går gjennom søkefremhevingen.
 * Overskriftene legger seg under den nærmeste overskriften rundt teksten
 * (`UnderOverskrift`).
 *
 * `felt` er attributter til elementet rundt teksten, der teksten står som et
 * felt: plassen til rikteksteditoren mens den hentes (`Editorramme.tsx`).
 */
export function Riktekst({ dokument, felt }: { dokument: Riktekstnode; felt?: HTMLAttributes<HTMLDivElement> }) {
  const figurnummer = useMemo(() => new Map(finnNoder(dokument, NODER.figur).map((n, i) => [n, i])), [dokument])
  return (
    <Figurnummer.Provider value={figurnummer}>
      <div className="riktekst" {...felt}>
        {barn(dokument)}
      </div>
    </Figurnummer.Provider>
  )
}

/** Hvilken figur i teksten en figurnode er, fra 0, så hver figur kan kjennes igjen, også to like. */
const Figurnummer = createContext<ReadonlyMap<Riktekstnode, number>>(new Map())

function barn(node: Riktekstnode): ReactNode[] {
  return (node.content ?? []).map((under, i) => <Node key={i} node={under} />)
}

function Node({ node }: { node: Riktekstnode }): ReactNode {
  switch (node.type) {
    case NODER.avsnitt:
      return <p>{barn(node)}</p>
    case NODER.overskrift:
      return <Overskrift node={node} />
    case NODER.skillelinje:
      return <hr />
    case NODER.sitat:
      return <blockquote>{barn(node)}</blockquote>
    case NODER.punktliste:
      return <ul>{barn(node)}</ul>
    case NODER.nummerertListe:
      return <ol>{barn(node)}</ol>
    case NODER.listepunkt:
      return <li>{barn(node)}</li>
    case NODER.linjeskift:
      return <br />
    case NODER.sitering: {
      const ider = node.attrs?.referanser
      return Array.isArray(ider) ? <Referansepille ider={ider as string[]} niva="inline" /> : null
    }
    case NODER.direktelenke:
      return <Lenkebrikke attrs={node.attrs ?? {}} />
    case NODER.konsentrasjon:
      return <Konsentrasjon attrs={node.attrs ?? {}} />
    case NODER.figur:
      return <Figur node={node} />
    case NODER.tekst:
      return (node.marks ?? []).reduceRight<ReactNode>(
        (innhold, merke) => <Merke merke={merke}>{innhold}</Merke>,
        <Uthev tekst={node.text ?? ''} />,
      )
    default:
      return <>{barn(node)}</>
  }
}

/**
 * En figur, alltid som `<img>`: nettleseren kjører da verken skript eller
 * henter noe utenfra, uansett hva SVG-en inneholder. Teksten i figurens
 * `<title>` er det skjermlesere leser; uten den er bildeteksten beskrivelsen.
 * Et trykk på figuren åpner den i full størrelse, med bildeteksten under
 * (`Figurforstorrelse`); det står åpent igjen etter en oppdatering av appen.
 * Nøkkelen er figurens plass i teksten og SVG-en, i bevaringsområdet teksten
 * står i (ett per kort og tekst på fagsiden), så to like figurer holdes fra
 * hverandre.
 */
export function Figur({ node }: { node: Riktekstnode }) {
  const svg = String(node.attrs?.svg ?? '')
  const figur = useVistfigur(svg)
  const nummer = useContext(Figurnummer).get(node) ?? 0
  const [apen, setApen] = useBevart(figur ? `figur:${nummer}:${figur.avtrykk}` : null, false)
  const bildetekst = node.content?.find((n) => n.type === NODER.figurtekst)
  const medTekst = bildetekst !== undefined && !erTomt(bildetekst)
  if (!figur) return medTekst ? <p>{barn(bildetekst)}</p> : null
  return (
    <figure className="figur">
      <Figurbilde
        figur={figur}
        bredde={lesFigurbredde(node.attrs?.bredde) ?? null}
        alt={figur.tittel ?? (medTekst ? '' : 'Figur')}
        onAapne={() => setApen(true)}
      />
      {medTekst && <figcaption className="figur__tekst">{barn(bildetekst)}</figcaption>}
      {apen && <Figurforstorrelse figur={figur} bildetekst={medTekst ? <p>{barn(bildetekst)}</p> : null} onLukk={() => setApen(false)} />}
    </figure>
  )
}

function Overskrift({ node }: { node: Riktekstnode }) {
  const niva = overskriftsniva(node.attrs)
  const Element = overskriftselement(useOverskriftsniva(), niva)
  return <Element {...{ [OVERSKRIFTSATTRIBUTT]: niva }}>{barn(node)}</Element>
}

function Merke({ merke, children }: { merke: Tekstmerke; children: ReactNode }) {
  switch (merke.type) {
    case MERKER.fet:
      return <strong>{children}</strong>
    case MERKER.kursiv:
      return <em>{children}</em>
    case MERKER.understreket:
      return <u>{children}</u>
    case MERKER.senket:
      return <sub>{children}</sub>
    case MERKER.hevet:
      return <sup>{children}</sup>
    case MERKER.kode:
      return <code>{children}</code>
    case MERKER.lenke:
      return (
        <a href={String(merke.attrs?.href ?? '')} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      )
    default:
      return <>{children}</>
  }
}
