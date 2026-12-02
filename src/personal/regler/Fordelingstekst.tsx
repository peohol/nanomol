import { Fragment, type ReactNode } from 'react'
import { EPS, overgang, sammeFordeling, type Fordeling, type Gruppe, type Vurdering } from './prognose'

/**
 * Den dynamiske teksten for én vakttype i dialogen «Hva vil de foreslåtte
 * endringene medføre?» (P7c, #672, docs/personal.md §8.8): forventet
 * fordeling for hver N vakter med dagens og med de foreslåtte reglene,
 * gruppenes andeler og den relative endringen per medarbeider. Teksten
 * bygges av {@link Vurdering} (`prognose.ts`), som regner med det
 * faktiske medarbeidergrunnlaget; den sier aldri at alle i en gruppe får
 * like mange når vaktandelene er ulike, og regner ingen endring for en
 * gruppe som går inn i eller ut av fordelingen.
 */

type Klar = Extract<Fordeling, { slag: 'fordeling' }>

/**
 * Navnene i teksten: vakttypen og stillingene som brikker, med statusikonet
 * som i kalenderen, og vakttypens navn som ren tekst for skjermlesernes
 * etikett på vurderingen.
 */
export interface Navn {
  status: ReactNode
  statustekst: string
  stilling: (id: string) => ReactNode
}

const TALL = new Intl.NumberFormat('nb-NO', { maximumFractionDigits: 1 })
/** Et tall med høyst én desimal, på norsk. */
export const tall = (n: number): string => TALL.format(n)

/** En andel (0–1, også over 1 for en endring) som hel prosent, med «under 1 %» og «over 99 %» der avrundingen ellers ville sagt 0 eller 100. */
export function prosent(x: number): string {
  const p = Math.round(x * 100)
  if (p === 0 && x > 0) return 'under 1 %'
  if (p === 100 && x < 1) return 'over 99 %'
  return `${p} %`
}

/** «56 % færre» eller «167 % flere», av en uavrundet relativ endring. */
export const endringstekst = (relativ: number): string => `${prosent(Math.abs(relativ))} ${relativ > 0 ? 'flere' : 'færre'}`

/** «LIS-gruppen», uten linjeskift mellom brikken og «-gruppen». */
const gruppen = (navn: Navn, stilling: string) => <span className="personalregler__ubrutt">{navn.stilling(stilling)}-gruppen</span>

const vakt = (n: number) => (n === 1 ? 'vakt' : 'vakter')

/** «A», «A og B», «A, B og C». */
export function opplisting(deler: readonly ReactNode[]): ReactNode {
  return deler.map((d, i) => (
    <Fragment key={i}>
      {i === 0 ? '' : i === deler.length - 1 ? ' og ' : ', '}
      {d}
    </Fragment>
  ))
}

const GRUNN: Record<Extract<Fordeling, { slag: 'ingen' }>['grunn'], string> = {
  'ingen-kvalifiserte': 'ingen aktive medarbeidere er kvalifisert for den',
  'ingen-vekt': 'ingen av de kvalifiserte medarbeiderne har både rollevekt og vaktandel over 0',
}


/**
 * Én vakttype: overskriften, bemanningsbehovet og medarbeidergrunnlaget
 * øverst, så dagens og den foreslåtte fordelingen i hvert sitt kort (side om
 * side når det er plass), og til slutt resultatet: endringen per medarbeider.
 */
export function Vaktvurdering({ v, navn }: { v: Vurdering; navn: Navn }) {
  return (
    <section className="personalregler__vurdering" aria-label={`Vurdering av ${navn.statustekst}`}>
      <h3>{navn.status}</h3>
      {v.behov && <Behov behov={v.behov} prognose={v.prognose !== null} navn={navn} />}
      {v.prognose && <Grunnlag v={v} navn={navn} />}
      {v.prognose && <Prognosetekst for_={v.prognose.for_} etter={v.prognose.etter} grupper={v.grupper} navn={navn} />}
    </section>
  )
}

/** Endret bemanningsbehov endrer hvor mange vakter som fordeles, ikke hvordan. */
function Behov({ behov, prognose, navn }: { behov: NonNullable<Vurdering['behov']>; prognose: boolean; navn: Navn }) {
  const resten = prognose ? null : ' Hvordan vaktene fordeles mellom gruppene, endres ikke.'
  if (behov.for_ !== behov.etter)
    return (
      <p>
        Bemanningsbehovet endrer hvor mange {navn.status} som skal fordeles: fra <strong>{behov.for_}</strong> til <strong>{behov.etter}</strong> per uke
        {behov.helligdager ? ', og helligdagene er endret' : ''}.{resten}
      </p>
    )
  return (
    <p>
      {behov.helligdager ? (
        <>Bemanningsbehovet er endret for helligdagene; antallet {navn.status} per uke er det samme.</>
      ) : (
        <>Bemanningsbehovet flytter {navn.status} til andre ukedager; antallet per uke er det samme.</>
      )}
      {resten}
    </p>
  )
}

/** Medarbeidergrunnlaget, når det trengs for å forstå tallene: kvalifikasjonene og ulike vaktandeler. */
function Grunnlag({ v, navn }: { v: Vurdering; navn: Navn }) {
  const linjer: ReactNode[] = []
  const delvis = v.grupper.filter((g) => g.ukvalifiserte > 0 && g.antall > 0)
  if (delvis.length)
    linjer.push(
      <>
        Bare de som er kvalifisert for {navn.status}, er med:{' '}
        {opplisting(
          delvis.map((g) => (
            <>
              <strong>{g.antall}</strong> av {g.antall + g.ukvalifiserte} i {gruppen(navn, g.stilling)}
            </>
          )),
        )}
        .
      </>,
    )
  for (const g of v.grupper) {
    if (g.antall === 0)
      linjer.push(
        <>
          Ingen av de {g.ukvalifiserte} medarbeiderne i {gruppen(navn, g.stilling)} er kvalifisert for {navn.status}, så de er ikke med.
        </>,
      )
    if (g.antall === 0 || Math.abs(g.vaktandel - g.antall) < EPS) continue
    linjer.push(
      g.antall === 1 ? (
        <>
          Medarbeideren i {gruppen(navn, g.stilling)} har vaktandel <strong>{tall(g.vaktandel * 100)} %</strong>.
        </>
      ) : (
        <>
          De {g.antall} {g.ukvalifiserte > 0 ? 'kvalifiserte ' : ''}medarbeiderne i {gruppen(navn, g.stilling)} har til sammen en vaktandel tilsvarende <strong>{tall(g.vaktandel)}</strong>{' '}
          {g.vaktandel === 1 ? 'medarbeider' : 'medarbeidere'} med 100 % vaktandel.
        </>
      ),
    )
  }
  for (const s of v.utenMedarbeidere)
    linjer.push(
      <>
        Ingen aktive medarbeidere i {gruppen(navn, s)} kan ta {navn.status} i dag, så rollevekten for gruppen er ikke med i prognosen. Den gjelder for
        medarbeidere i stillingen som kan ta {navn.status} senere.
      </>,
    )
  if (!linjer.length) return null
  return (
    <div className="personalregler__grunnlag">
      {linjer.map((l, i) => (
        <p key={i}>{l}</p>
      ))}
    </div>
  )
}

/** Ett kort med én side av sammenligningen. */
function Side({ tittel, children }: { tittel?: string; children: ReactNode }) {
  return (
    <div className="personalregler__side" role={tittel ? 'group' : undefined} aria-label={tittel}>
      {tittel && <h4>{tittel}</h4>}
      {children}
    </div>
  )
}

function Prognosetekst({ for_, etter, grupper, navn }: { for_: Fordeling | null; etter: Fordeling; grupper: Gruppe[]; navn: Navn }) {
  if (for_ && sammeFordeling(for_, etter)) {
    const f = etter as Klar
    return (
      <>
        <p>Rollevektene endres, men forventet fordeling av {navn.status} blir den samme som med dagens regler.</p>
        <Side>
          <Beskrivelse f={f} grupper={grupper} navn={navn} verb="har" innledning="Både dagens og de foreslåtte reglene gir" like={<>{deltakere(f, navn)} har i utgangspunktet like mange</>} />
        </Side>
      </>
    )
  }
  const sammenlign = for_?.slag === 'fordeling' ? for_ : null
  return (
    <>
      <div className="personalregler__sider">
        <Side tittel="I dag">
          {for_ === null ? (
            <p>
              {navn.status} bemannes ikke med dagens regler.
            </p>
          ) : for_.slag === 'ingen' ? (
            <p>
              Med dagens regler kan forventet fordeling av {navn.status} ikke beregnes, fordi {GRUNN[for_.grunn]}.
            </p>
          ) : (
            <Beskrivelse f={for_} grupper={grupper} navn={navn} verb="har" innledning="Dagens regler gir" like={<>Med dagens regler har {deltakere(for_, navn)} i utgangspunktet like mange</>} />
          )}
        </Side>
        <Side tittel="Med endringene">
          {etter.slag === 'ingen' ? (
            <p>
              Med de foreslåtte reglene kan forventet fordeling av {navn.status} ikke beregnes, fordi {GRUNN[etter.grunn]}.
            </p>
          ) : (
            <Beskrivelse
              f={etter}
              grupper={grupper}
              navn={navn}
              verb="får"
              innledning={sammenlign ? 'Regelendringene du har foreslått, gir' : 'De foreslåtte reglene gir'}
              like={<>Med de foreslåtte reglene vil {deltakere(etter, navn)} i utgangspunktet få like mange</>}
              sammenlignes={sammenlign !== null}
            />
          )}
        </Side>
      </div>
      {sammenlign && etter.slag === 'fordeling' && (
        <div className="personalregler__resultat" role="group" aria-label="Endringen per medarbeider">
          <Endringsliste for_={sammenlign} etter={etter} navn={navn} />
        </div>
      )}
    </>
  )
}

/** Stillingene som er med i fordelingen, som brikker. */
const deltakere = (f: Klar, navn: Navn) => opplisting(f.andeler.filter((a) => a.andel > 0).map((a) => navn.stilling(a.stilling)))

/**
 * Én side av prognosen. Får alle like mange, sies det kort, med gruppenes
 * andeler når gruppene er ulikt store; ellers fordelingen per gruppe for
 * hver N vakter, og andelene. Når siden `sammenlignes` med dagens, står
 * andelene i resultatet under kortene, med endringen per medarbeider.
 */
function Beskrivelse({
  f,
  grupper,
  navn,
  verb,
  innledning,
  like,
  sammenlignes,
}: {
  f: Klar
  grupper: Gruppe[]
  navn: Navn
  verb: 'har' | 'får'
  innledning: string
  like: ReactNode
  sammenlignes?: boolean
}) {
  const andeler = sammenlignes ? null : <Andelssetning f={f} verb={verb} navn={navn} />
  if (f.like) {
    const uliktStore = new Set(f.andeler.map((a) => a.vakter)).size > 1
    return (
      <>
        <p>
          {like} {navn.status} per medarbeider.
        </p>
        {uliktStore && andeler}
      </>
    )
  }
  return (
    <>
      <p>
        {innledning} følgende forventede fordeling for hver <strong>{tall(f.vakter)}</strong> {navn.status} som fordeles:
      </p>
      <Fordelingsliste f={f} grupper={grupper} navn={navn} verb={verb} />
      {andeler}
    </>
  )
}

function Fordelingsliste({ f, grupper, navn, verb }: { f: Klar; grupper: Gruppe[]; navn: Navn; verb: 'har' | 'får' }) {
  const gruppe = new Map(grupper.map((g) => [g.stilling, g]))
  const omtrent = f.eksakt ? '' : 'omtrent '
  return (
    <ul>
      {f.andeler.map((a) => {
        const g = gruppe.get(a.stilling)!
        const hvem =
          g.antall === 1 ? (
            <>Medarbeideren i {gruppen(navn, a.stilling)}</>
          ) : (
            <>
              De <strong>{g.antall}</strong> medarbeiderne i {gruppen(navn, a.stilling)}
            </>
          )
        if (!(a.andel > 0))
          return (
            <li key={a.stilling}>
              {hvem} er ikke med i fordelingen ({a.rollevekt === 0 ? 'rollevekt 0' : 'vaktandel 0 %'}).
            </li>
          )
        if (a.vakterHver !== null)
          return (
            <li key={a.stilling}>
              {hvem} {verb} {omtrent}
              <strong>{tall(a.vakterHver)}</strong> {vakt(a.vakterHver)}
              {g.antall > 1 ? ' hver' : ''}.
            </li>
          )
        return (
          <li key={a.stilling}>
            {hvem} {verb} til sammen {omtrent}
            <strong>{tall(a.vakter)}</strong> {vakt(a.vakter)}.
          </li>
        )
      })}
    </ul>
  )
}

/** «(12 av 16)» når forholdstallet er eksakt. */
const avHver = (f: Klar, vakter: number) => (f.eksakt ? ` (${tall(vakter)} av ${tall(f.vakter)})` : '')

/** «Altså har LIS-gruppen 75 % (12 av 16) og Overlege-gruppen 25 % (4 av 16) av vaktene.» */
function Andelssetning({ f, verb, navn }: { f: Klar; verb: 'har' | 'får'; navn: Navn }) {
  const deltar = f.andeler.filter((a) => a.andel > 0)
  if (deltar.length === 1)
    return (
      <p>
        Altså {verb} {gruppen(navn, deltar[0]!.stilling)} alle vaktene.
      </p>
    )
  return (
    <p>
      Altså {verb}{' '}
      {opplisting(
        deltar.map((a) => (
          <>
            {gruppen(navn, a.stilling)} <strong>{prosent(a.andel)}</strong>
            {avHver(f, a.vakter)}
          </>
        )),
      )}{' '}
      av vaktene.
    </p>
  )
}

/** Andelene med de foreslåtte reglene, med den relative endringen per medarbeider fra dagens. */
function Endringsliste({ for_, etter, navn }: { for_: Klar; etter: Klar; navn: Navn }) {
  const dagens = new Map(for_.andeler.map((a) => [a.stilling, a]))
  const linjer = etter.andeler.flatMap((a) => {
    const fra = dagens.get(a.stilling)
    const o = overgang(fra, a)
    if (!o) return []
    const k = navn.stilling(a.stilling)
    if (o.slag === 'ut')
      return [
        <li key={a.stilling}>
          {k} ingen av vaktene, mot <strong>{prosent(fra!.andel)}</strong> med dagens regler.
        </li>,
      ]
    return [
      <li key={a.stilling}>
        {k} <strong>{prosent(a.andel)}</strong>
        {avHver(etter, a.vakter)} av vaktene.{' '}
        {o.slag === 'inn' ? (
          'Med dagens regler er gruppen ikke med i fordelingen.'
        ) : Math.abs(o.relativ) < EPS ? (
          'Dette er like mange vakter per medarbeider som med dagens regler.'
        ) : (
          <>
            Dette tilsvarer <strong>{endringstekst(o.relativ)}</strong> vakter per medarbeider.
          </>
        )}
      </li>,
    ]
  })
  return (
    <>
      <p>Altså får</p>
      <ul>{linjer}</ul>
    </>
  )
}
