import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { UTEN_AUTOERSTATT } from '../../autoerstatt/felt'
import { useSkjemavakt } from '../../hooks/navigasjonsvakt'
import { useBevart } from '../../oppdatering/Bevaring'
import { tekstavtrykk } from '../../oppdatering/fingeravtrykk'
import {
  DOSEKOLONNER,
  FORSLAG_LEGEMIDDELFORMER,
  formverdimerke,
  kontrollerFormverdier,
  kontrollerIntervall,
  kontrollerMekanismekort,
  lesTallfelt,
  tallTilFelt,
  tomDoserad,
  tomFormverdi,
  type Datakortdefinisjon,
  type Doserad,
  type Formverdi,
  type Formverdier,
  type Intervallverdi,
  type KobletVirkestoff,
  type Legemiddelkoblingdata,
  type Mekanismekortdata,
} from '../../faginnhold/paneler'
import { MEKANISMEFAMILIER, MEKANISMER, erMekanisme } from '../../faginnhold/mekanismer'
import { fold } from '../../faginnhold/sok'
import type { Virkestofftreff } from '../../legemiddeldata/lesing'
import { useFaginnholdskilde } from './Faginnholdskilde'
import { erTomt, type Riktekstdokument } from '../../faginnhold/riktekst'
import { Samtidighetskonflikt } from '../../faginnhold/lagring'
import { Button } from '../Button'
import type { Ikonnavn } from '../ikon/register'
import { Modallag } from '../Modallag'
import { Felt } from '../konto/Felt'
import { Referansevelger } from './Referansevelger'
import { Rikteksteditor } from './Rikteksteditor'
import { Effektpille, mekanismeklasse } from './Mekanismevisning'
import { mekanismeikon } from './panelvisning'
import { Ikon } from '../ikon/Ikon'
import { Oppsummeringsfelt } from '../endringslogg/Oppsummeringsfelt'

/**
 * Skjemaene for hver elementtype på stoffsiden.
 *
 * Alle har samme ramme: et stort redigeringsvindu over siden, med feltene,
 * kildene for kortet og «Lagre» og «Avbryt» i en fot som står fast. Vinduet
 * gir feltene plass selv når det som redigeres, står i et smalt kort.
 * Lagringen går gjennom siden (`onLagre`), som sender innholdet til databasen
 * mot revisjonen brukeren åpnet. Har noen andre lagret i mellomtiden, blir
 * skjemaet stående med det brukeren skrev, og siden sier fra.
 */

/**
 * Det et skjema lagrer: dataene i elementet, kildene for kortet og den
 * valgfrie oppsummeringen til endringsloggen.
 */
export interface Skjemaresultat<T> {
  data: T
  referanser: string[]
  oppsummering?: string
}

export interface SkjemaProps<T> {
  /** Navnet på det som redigeres, f.eks. «Referanseområde». */
  tittel: string
  start: T
  referanser: readonly string[]
  onLagre: (resultat: Skjemaresultat<T>) => Promise<void>
  onAvbryt: () => void
  /** Ikonet foran tittelen i redigeringsvinduet, som det redigerte har på siden. */
  ikon?: Ikonnavn
  /** Overskriften er fast (`Paneldefinisjon.kort`) og redigeres ikke. */
  fastTittel?: boolean
  /** Hva kortet skal brukes til (`Paneldefinisjon.veiledning`), øverst i skjemaet. */
  veiledning?: string
}

const KONFLIKT =
  'Noen andre har lagret dette i mellomtiden. Det du skrev, står fortsatt her — hent den nyeste utgaven øverst på siden før du lagrer igjen.'

/** Det første feltet i skjemaet, der fokus lander når vinduet åpnes. */
const FORSTE_FELT = '.redigering :is(input, textarea, [contenteditable="true"])'

/**
 * Redigeringsvinduet rundt feltene: kildene, knappene og feilmeldingene.
 * `kontroller` gir dataene som skal lagres, eller en feilmelding.
 *
 * Escape, lukkeknappen og et klikk utenfor lukker vinduet som «Avbryt» — men
 * er noe endret, spør vinduet først, så en tast for mye ikke koster det
 * brukeren skrev.
 */
function Skjemaramme<T>({
  tittel,
  referanser,
  onLagre,
  onAvbryt,
  kontroller,
  ikon = 'edit',
  meta = 'Rediger',
  kildetittel = 'Kilder for hele kortet',
  navn = `${meta}: ${tittel}`,
  bred,
  veiledning,
  children,
}: Omit<SkjemaProps<T>, 'start'> & {
  kontroller: () => { data: T } | { feil: string }
  /** Linjen over tittelen i vinduet. */
  meta?: string
  /** Overskriften på kildevelgeren. */
  kildetittel?: string
  /** Navnet skjemaet har for hjelpemidler. Ellers «Rediger: tittelen». */
  navn?: string
  /** Bredere vindu, for felt som står side om side. */
  bred?: boolean
  children?: ReactNode
}) {
  const [kilder, setKilder] = useBevart<string[]>('kilder', () => [...referanser])
  const [oppsummering, setOppsummering] = useBevart('oppsummering', '')
  const [feil, setFeil] = useState<string | null>(null)
  const [lagrer, setLagrer] = useState(false)
  const [forlater, setForlater] = useState(false)
  const skjemaId = useId()

  // Fingeravtrykket av det skjemaet ville lagret: slik det var da vinduet
  // åpnet, og nå. Utgangspunktet tas vare på sammen med det som er skrevet, så
  // et utkast som kom tilbake etter en oppdatering av appen, fortsatt regnes
  // som endret. Bare fingeravtrykket, så en tekst med store figurer ikke tas
  // vare på to ganger.
  const signatur = () => tekstavtrykk(JSON.stringify([kontroller(), kilder]))
  const [start] = useBevart<string>('utgangspunkt', signatur)
  // Lukkes eller lastes fanen på nytt, spør nettleseren først når noe ikke er lagret.
  useSkjemavakt(() => (lagrer ? 'lagrer' : signatur() === start ? 'uendret' : 'ulagret'))

  // Der fokus stod da brukeren ville lukke, så «Fortsett å redigere» kan føre det tilbake.
  const fokusFor = useRef<HTMLElement | null>(null)
  const vedLukking = () => {
    if (lagrer) return false
    if (signatur() === start) return true
    if (!forlater && document.activeElement instanceof HTMLElement) fokusFor.current = document.activeElement
    setForlater(true)
    return false
  }
  const fortsett = () => {
    setForlater(false)
    // Knappen forsvinner; fokus går tilbake til feltet, eller til det første.
    requestAnimationFrame(() => {
      const tilbake = fokusFor.current?.isConnected ? fokusFor.current : document.querySelector<HTMLElement>(FORSTE_FELT)
      tilbake?.focus()
    })
  }

  const lagre = async (event: FormEvent) => {
    event.preventDefault()
    const resultat = kontroller()
    if ('feil' in resultat) {
      setFeil(resultat.feil)
      return
    }
    setLagrer(true)
    setFeil(null)
    setForlater(false)
    try {
      await onLagre({ data: resultat.data, referanser: kilder, oppsummering })
    } catch (e) {
      setFeil(e instanceof Samtidighetskonflikt ? KONFLIKT : (e as Error).message)
      setLagrer(false)
    }
  }

  return (
    <Modallag
      apen
      tittel={tittel}
      meta={meta}
      ikon={ikon}
      ark
      bred={bred}
      lukketekst="Lukk redigeringen"
      autofokus={FORSTE_FELT}
      onLukk={onAvbryt}
      vedLukking={vedLukking}
      fot={
        <>
          {feil && (
            <p className="skjemafeil" role="alert">
              {feil}
            </p>
          )}
          {forlater ? (
            <Forlatvarsel onForkast={onAvbryt} onFortsett={fortsett} />
          ) : (
            <>
              <Oppsummeringsfelt verdi={oppsummering} onEndre={setOppsummering} skjema={skjemaId} />
              <div className="skjema__knapper redigering__knapper">
                <Button variant="subtle" onClick={onAvbryt}>
                  Avbryt
                </Button>
                <Button type="submit" form={skjemaId} className="knapp--kompakt" disabled={lagrer}>
                  {lagrer ? 'Lagrer …' : 'Lagre utkast'}
                </Button>
              </div>
            </>
          )}
        </>
      }
    >
      <form
        id={skjemaId}
        className="redigering skriveflate"
        aria-label={navn}
        onSubmit={(e) => void lagre(e)}
        noValidate
      >
        {veiledning && <p className="felt__hjelp redigeringshjelp">{veiledning}</p>}
        {children}
        <Referansevelger tittel={kildetittel} valgte={kilder} onEndre={setKilder} />
      </form>
    </Modallag>
  )
}

/** Spørsmålet når et skjema med endringer lukkes uten å lagres. */
export function Forlatvarsel({ onForkast, onFortsett }: { onForkast: () => void; onFortsett: () => void }) {
  const fortsett = useRef<HTMLButtonElement>(null)
  useEffect(() => fortsett.current?.focus(), [])
  return (
    <div className="redigering__forlat" role="alert">
      <p className="redigering__forlattekst">Du har endringer som ikke er lagret.</p>
      <div className="skjema__knapper redigering__knapper">
        <Button variant="subtle" onClick={onForkast}>
          Forkast endringene
        </Button>
        <Button ref={fortsett} className="knapp--kompakt" onClick={onFortsett}>
          Fortsett å redigere
        </Button>
      </div>
    </div>
  )
}

/**
 * Et vanlig tekstfelt, med appens felles feltkomponent. Verdiene i
 * dataskjemaene (doser, enheter, stoffer, grenser) står nøyaktig som i kilden,
 * så autoerstatt gjelder bare felt med vanlig skrift (`skrift`), som overskriften.
 */
function Tekstfelt({
  merke,
  verdi,
  onEndre,
  inputMode,
  skrift = false,
}: {
  merke: string
  verdi: string
  onEndre: (v: string) => void
  inputMode?: 'decimal'
  skrift?: boolean
}) {
  return (
    <Felt
      merkelapp={merke}
      type="text"
      value={verdi}
      {...(inputMode && { inputMode })}
      {...(!skrift && UTEN_AUTOERSTATT)}
      onChange={(e) => onEndre(e.target.value)}
    />
  )
}

/* --- Koblingen til legemiddeldataene ------------------------------------- */

/** Navnet slik det sammenlignes med virkestoffene i FEST: uten det i parentes. */
export function navnForForslag(sidenavn: string): string {
  return sidenavn.replace(/\s*\(.*\)\s*$/, '').trim()
}

/**
 * Hvilke virkestoff i FEST siden viser preparatene for. Administratoren søker
 * og velger; et virkestoff med samme navn som siden er et forslag, som ikke
 * gjelder før det er valgt og lagret. Koblingen lagres med FESTs ID.
 */
export function LegemiddelkoblingSkjema(props: SkjemaProps<Legemiddelkoblingdata> & { sidenavn: string }) {
  const { legemidler } = useFaginnholdskilde()
  const [valgte, setValgte] = useBevart<KobletVirkestoff[]>('virkestoff', props.start.virkestoff)
  const forslag = navnForForslag(props.sidenavn)
  const [sok, setSok] = useState(props.start.virkestoff.length === 0 ? forslag : '')
  const [treff, setTreff] = useState<{ sok: string; liste: Virkestofftreff[] } | null>(null)
  const [sokefeil, setSokefeil] = useState<string | null>(null)
  const listeId = useId()

  useEffect(() => {
    if (!legemidler || sok.trim().length < 2) {
      setTreff(null)
      return
    }
    let gjelder = true
    const tidsur = setTimeout(() => {
      legemidler
        .sok(sok)
        .then((liste) => {
          if (!gjelder) return
          setTreff({ sok, liste })
          setSokefeil(null)
        })
        .catch((e: Error) => gjelder && setSokefeil(e.message))
    }, 200)
    return () => {
      gjelder = false
      clearTimeout(tidsur)
    }
  }, [legemidler, sok])

  const erValgt = (id: string) => valgte.some((v) => v.fest_id === id)
  const likSiden = (navn: string) => fold(navn) === fold(forslag)

  return (
    <Skjemaramme
      {...props}
      // En vurdering uten kobling står til et virkestoff velges.
      kontroller={() => ({ data: valgte.length === 0 && props.start.vurdering ? { virkestoff: [], vurdering: props.start.vurdering } : { virkestoff: valgte } })}
    >
      <div className="kobling">
        <p className="kobling__merke">Virkestoff i legemiddeldataene</p>
        {valgte.length === 0 ? (
          <p className="kobling__tom">Siden er ikke koblet. Uten kobling vises ingen preparater.</p>
        ) : (
          <ul className="kobling__valgte">
            {valgte.map((v) => (
              <li key={v.fest_id}>
                <span>{v.navn || v.fest_id}</span>
                <Button
                  variant="subtle"
                  className="redigeringsknapp"
                  aria-label={`Fjern koblingen til ${v.navn}`}
                  onClick={() => setValgte(valgte.filter((x) => x.fest_id !== v.fest_id))}
                >
                  Fjern
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Felt
          merkelapp="Søk etter virkestoff"
          type="search"
          value={sok}
          onChange={(e) => setSok(e.target.value)}
          onKeyDown={(e) => {
            // Enter i søket skal ikke lagre skjemaet.
            if (e.key === 'Enter') e.preventDefault()
          }}
          aria-controls={listeId}
          hjelp="Salter og estere tas med av seg selv når moderstoffet velges."
        />
        {sokefeil && (
          <p className="skjemafeil" role="alert">
            Søket feilet: {sokefeil}
          </p>
        )}
        <ul id={listeId} className="kobling__treff" aria-live="polite">
          {treff?.liste.length === 0 && <li className="kobling__tom">Ingen virkestoff heter «{treff.sok}».</li>}
          {treff?.liste.map((t) => (
            <li key={t.id}>
              <span className="kobling__navn">
                {t.navn}
                {likSiden(t.navn) && !erValgt(t.id) && <span className="kobling__forslag"> Forslag: samme navn som siden</span>}
              </span>
              <span className="kobling__detalj">
                {[
                  t.salt_av.length > 0 && `salt eller ester av ${t.salt_av.join(', ')}; velg det`,
                  `${t.preparater} ${t.preparater === 1 ? 'preparat' : 'preparater'}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <Button
                variant="subtle"
                className="redigeringsknapp"
                // Et salt kobles gjennom moderstoffet (regelen står i databasen, `intern.festvirkestoff`).
                disabled={erValgt(t.id) || t.salt_av.length > 0}
                aria-label={`Koble siden til ${t.navn}`}
                onClick={() => setValgte([...valgte, { fest_id: t.id, navn: t.navn }])}
              >
                {erValgt(t.id) ? 'Valgt' : 'Velg'}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </Skjemaramme>
  )
}

/* --- Datakortene ---------------------------------------------------------- */

export function DatakortSkjema(props: SkjemaProps<Omit<Intervallverdi, 'forbehold'>> & { kort: Datakortdefinisjon }) {
  const [nedre, setNedre] = useBevart('nedre', tallTilFelt(props.start.nedre))
  const [ovre, setOvre] = useBevart('ovre', tallTilFelt(props.start.ovre))
  const [enhet, setEnhet] = useBevart('enhet', props.start.enhet)

  const kontroller = () => {
    const n = lesTallfelt(nedre)
    const o = lesTallfelt(ovre)
    if (n === undefined || o === undefined) return { feil: 'Grensene må være tall, f.eks. 10 eller 0,5.' }
    const verdi = { nedre: n, ovre: o, enhet: enhet.trim() }
    const feil = kontrollerIntervall({ ...verdi, forbehold: '' })
    return feil ? { feil } : { data: verdi }
  }

  return (
    <Skjemaramme {...props} kontroller={kontroller}>
      <div className="feltrad">
        <Tekstfelt merke="Nedre grense" verdi={nedre} onEndre={setNedre} inputMode="decimal" />
        <Tekstfelt merke="Øvre grense" verdi={ovre} onEndre={setOvre} inputMode="decimal" />
        <Tekstfelt merke="Enhet" verdi={enhet} onEndre={setEnhet} />
      </div>
      <p className="felt__hjelp">
        Oppgi begge grensene for et område, eller bare den ene for en grense. Tom nedre og øvre grense
        betyr at kortet ikke vises.
      </p>
    </Skjemaramme>
  )
}

/** En legemiddelform i skjemaet, med tallene slik de er skrevet. */
interface Formfelt {
  stoff: string
  form: string
  typisk: string
  min: string
  maks: string
  enhet: string
}

const TALLFELT = [
  { felt: 'typisk', merke: 'Typisk verdi' },
  { felt: 'min', merke: 'Minimum' },
  { felt: 'maks', merke: 'Maksimum' },
] as const satisfies readonly { felt: keyof Formfelt & keyof Formverdi; merke: string }[]

function tilFormfelt(verdi: Formverdi): Formfelt {
  return {
    stoff: verdi.stoff ?? '',
    form: verdi.form,
    typisk: tallTilFelt(verdi.typisk),
    min: tallTilFelt(verdi.min),
    maks: tallTilFelt(verdi.maks),
    enhet: verdi.enhet,
  }
}

/**
 * t₁/₂ og tₛₛ: en typisk verdi, et område fra minimum til maksimum, eller
 * begge — for én eller flere legemiddelformer. Med én form kan navnet stå
 * tomt; med flere trenger hver sitt.
 */
export function FormverdiSkjema(props: SkjemaProps<Formverdier>) {
  const [rader, setRader] = useBevart<Formfelt[]>('former', () =>
    (props.start.former.length > 0 ? props.start.former : [tomFormverdi()]).map(tilFormfelt),
  )
  const forslagId = useId()
  const endre = (i: number, felt: keyof Formfelt, verdi: string) =>
    setRader(rader.map((rad, j) => (j === i ? { ...rad, [felt]: verdi } : rad)))

  const kontroller = () => {
    const former: Formverdi[] = []
    for (const rad of rader) {
      const tall = TALLFELT.map(({ felt }) => lesTallfelt(rad[felt]))
      if (tall.some((t) => t === undefined)) return { feil: 'Verdiene må være tall, f.eks. 33 eller 0,5.' }
      const [typisk = null, min = null, maks = null] = tall as (number | null)[]
      const stoff = rad.stoff.trim()
      const verdi = { ...(stoff && { stoff }), form: rad.form.trim(), typisk, min, maks, enhet: rad.enhet.trim() }
      // En helt tom rad er ikke med.
      if (stoff || verdi.form || verdi.enhet || typisk !== null || min !== null || maks !== null) former.push(verdi)
    }
    const data = { former }
    const feil = kontrollerFormverdier(data)
    return feil ? { feil } : { data }
  }

  return (
    <Skjemaramme {...props} kontroller={kontroller} bred>
      <datalist id={forslagId}>
        {FORSLAG_LEGEMIDDELFORMER.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      {rader.map((rad, i) => (
        <fieldset key={i} className="doserad">
          <legend className="doserad__tittel">{formverdimerke({ stoff: rad.stoff.trim(), form: rad.form.trim() }) || `Rad ${i + 1}`}</legend>
          <div className="feltrad">
            <Tekstfelt merke="Stoff" verdi={rad.stoff} onEndre={(v) => endre(i, 'stoff', v)} />
            <Felt
              merkelapp="Legemiddelform"
              type="text"
              {...UTEN_AUTOERSTATT}
              value={rad.form}
              list={forslagId}
              onChange={(e) => endre(i, 'form', e.target.value)}
            />
            {TALLFELT.map(({ felt, merke }) => (
              <Tekstfelt key={felt} merke={merke} verdi={rad[felt]} onEndre={(v) => endre(i, felt, v)} inputMode="decimal" />
            ))}
            <Tekstfelt merke="Enhet" verdi={rad.enhet} onEndre={(v) => endre(i, 'enhet', v)} />
          </div>
          {rader.length > 1 && (
            <Button
              variant="subtle"
              aria-label={`Fjern ${formverdimerke({ stoff: rad.stoff.trim(), form: rad.form.trim() }) || `rad ${i + 1}`}`}
              onClick={() => setRader(rader.filter((_, j) => j !== i))}
            >
              Fjern raden
            </Button>
          )}
        </fieldset>
      ))}
      <Button variant="subtle" onClick={() => setRader([...rader, tilFormfelt(tomFormverdi())])}>
        Legg til rad
      </Button>
      <p className="felt__hjelp">
        Oppgi typisk verdi, minimum og maksimum, bare typisk verdi, eller bare minimum og maksimum. Kortet viser
        «33 (29–37) timer», «33 timer» eller «29–37 timer». En kilde som sier «33 ± 4», skrives som 33, 29 og 37.
        Legemiddelformen kan stå tom når kortet bare har én. Oppgir kilden verdien for flere stoffer, som
        moderstoffet og en aktiv metabolitt, får hvert stoff sin rad med navnet i «Stoff».
      </p>
    </Skjemaramme>
  )
}

/* --- Rikteksten ----------------------------------------------------------- */

export function TekstSkjema(props: SkjemaProps<{ dokument: Riktekstdokument }>) {
  const [dokument, setDokument] = useBevart('dokument', props.start.dokument)
  return (
    <Skjemaramme {...props} kontroller={() => ({ data: { dokument } })}>
      {/* Editoren leser dokumentet bare når den åpnes: det lagrede, eller utkastet etter en oppdatering. */}
      <Rikteksteditor dokument={dokument} onEndre={setDokument} etikett={props.tittel} justerbar />
    </Skjemaramme>
  )
}

/* --- Farmakokinetikken ---------------------------------------------------- */

export function KinetikkSkjema(props: SkjemaProps<{ tittel: string; dokument: Riktekstdokument }>) {
  const [tittel, setTittel] = useBevart('tittel', props.start.tittel)
  const [dokument, setDokument] = useBevart('dokument', props.start.dokument)
  const kontroller = () => {
    if (!tittel.trim()) return { feil: 'Kortet trenger en overskrift.' }
    if (erTomt(dokument)) return { feil: 'Kortet trenger en tekst.' }
    return { data: { tittel: tittel.trim(), dokument } }
  }
  return (
    <Skjemaramme {...props} kontroller={kontroller}>
      {!props.fastTittel && <Tekstfelt merke="Overskrift" verdi={tittel} onEndre={setTittel} skrift />}
      <Rikteksteditor dokument={dokument} onEndre={setDokument} etikett={tittel || props.tittel} justerbar />
    </Skjemaramme>
  )
}

/* --- Farmakodynamikken ---------------------------------------------------- */

/**
 * Et mekanismekort: målet og mekanismen, og den utdypende teksten som vises
 * når kortet åpnes. Mekanismen bestemmer effekten i pillen, fargen og ikonet,
 * og ved siden av valget står kortet slik det blir. Typene står i
 * `mekanismer.ts`.
 */
export function MekanismekortSkjema(props: SkjemaProps<Mekanismekortdata>) {
  const [maal, setMaal] = useBevart('maal', props.start.maal)
  const [mekanisme, setMekanisme] = useBevart('mekanisme', props.start.mekanisme)
  const [dokument, setDokument] = useBevart('dokument', props.start.dokument)
  const mekanismeId = useId()
  const tekstId = useId()
  const ikon = mekanismeikon(mekanisme)

  const kontroller = () => {
    const data: Mekanismekortdata = { maal, mekanisme, dokument }
    const feil = kontrollerMekanismekort(data)
    return feil ? { feil } : { data }
  }

  return (
    <Skjemaramme {...props} kontroller={kontroller} bred>
      <div className="mekanismeskjema__rad">
        <Tekstfelt merke="Målprotein eller prosess" verdi={maal} onEndre={setMaal} />
        <div className="felt">
          <label className="felt__merkelapp" htmlFor={mekanismeId}>
            Mekanisme
          </label>
          <select
            id={mekanismeId}
            className="felt__inndata"
            value={mekanisme ?? ''}
            onChange={(e) => setMekanisme(erMekanisme(e.target.value) ? e.target.value : null)}
          >
            <option value="">Velg …</option>
            {MEKANISMEFAMILIER.map((f) => (
              <optgroup key={f.nokkel} label={f.navn}>
                {MEKANISMER.filter((m) => m.familie === f.nokkel).map((m) => (
                  <option key={m.nokkel} value={m.nokkel}>
                    {m.navn}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <span className="felt__hjelp">Velg den generelle typen når kilden ikke sier mer.</span>
        </div>
      </div>
      <div className="felt">
        <span className="felt__merkelapp">Slik står effekten på kortet</span>
        <div className={`mekanismeskjema__forhandsvisning ${mekanismeklasse({ maal, mekanisme })}`}>
          {ikon && <Ikon navn={ikon} storrelse="underpunkt" />}
          <Effektpille mekanisme={mekanisme} />
        </div>
      </div>
      <div className="felt">
        <span className="felt__merkelapp" id={tekstId}>
          Utdypende tekst (valgfri)
        </span>
        <Rikteksteditor dokument={dokument} onEndre={setDokument} etikett="Utdypende tekst" justerbar />
      </div>
    </Skjemaramme>
  )
}

/* --- Serumkonsentrasjonene ------------------------------------------------ */

export function DosetabellSkjema(props: SkjemaProps<{ rader: Doserad[] }>) {
  const [rader, setRader] = useBevart<Doserad[]>('rader', () => (props.start.rader.length > 0 ? props.start.rader : [tomDoserad()]))
  const endre = (i: number, felt: keyof Doserad, verdi: string) =>
    setRader(rader.map((rad, j) => (j === i ? { ...rad, [felt]: verdi } : rad)))

  const kontroller = () => ({
    data: {
      rader: rader
        .map((rad) => ({
          dose: rad.dose.trim(),
          regime: rad.regime.trim(),
          konsentrasjon: rad.konsentrasjon.trim(),
          merknad: rad.merknad.trim(),
        }))
        .filter((rad) => DOSEKOLONNER.some(({ felt }) => rad[felt] !== '')),
    },
  })

  return (
    <Skjemaramme {...props} kontroller={kontroller} bred>
      {rader.map((rad, i) => (
        <fieldset key={i} className="doserad">
          <legend className="doserad__tittel">Rad {i + 1}</legend>
          <div className="feltrad">
            {DOSEKOLONNER.map(({ felt, tittel }) => (
              <Tekstfelt key={felt} merke={tittel} verdi={rad[felt]} onEndre={(v) => endre(i, felt, v)} />
            ))}
          </div>
          <Button
            variant="subtle"
            aria-label={`Fjern rad ${i + 1}`}
            onClick={() => setRader(rader.filter((_, j) => j !== i))}
          >
            Fjern raden
          </Button>
        </fieldset>
      ))}
      <Button variant="subtle" onClick={() => setRader([...rader, tomDoserad()])}>
        Legg til rad
      </Button>
    </Skjemaramme>
  )
}

/* --- Panelets kilder ------------------------------------------------------ */

/** Kildene for et helt panel. Lagres på stoffsiden. */
export function PanelkildeSkjema({
  tittel,
  referanser,
  onLagre,
  onAvbryt,
}: {
  tittel: string
  referanser: readonly string[]
  onLagre: (ider: string[], oppsummering?: string) => Promise<void>
  onAvbryt: () => void
}) {
  return (
    <Skjemaramme
      tittel={tittel}
      meta="Kilder for panelet"
      navn={`Kilder for ${tittel}`}
      ikon="refs"
      kildetittel={`Kilder for hele panelet «${tittel}»`}
      referanser={referanser}
      kontroller={() => ({ data: null })}
      onAvbryt={onAvbryt}
      onLagre={({ referanser: ider, oppsummering }) => onLagre(ider, oppsummering)}
    />
  )
}
