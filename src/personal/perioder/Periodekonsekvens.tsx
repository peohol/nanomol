/**
 * Konsekvensdialogen for en periodeendring (#860 del D, #864, felles kontrakt
 * §3): det samme vinduet for statusboblen, dra, håndtakene og markeringen i
 * året. Den viser bare det brukeren må ta stilling til, i den rekkefølgen
 * planen trenger valgene (`trengerValg`): dager med en egen vakt («Lagre uten
 * denne dagen»), egne andre statuser («Erstatt» /
 * «Behold som unntak»), ulike klokkeslett samme dag, og til slutt, bare når en
 * kollega mister en vakt, det særskilte overtakelsestrinnet. Et valg er selve
 * handlingen; under hvert valg står én konsekvens (personal-design.md §2).
 *
 * Overtakelsen vises som et lite utsnitt av kalenderen: en rad per berørt
 * medarbeider, en kolonne per berørt dato og nettoendringen til høyre, så
 * hvem som har, hvem som overtar, hva som fylles og hva som blir udekket
 * står på ett sted (B1). Konflikt er `--signal` sammen med et tegn, aldri bare
 * farge. Dialogen regner ingenting selv: planene kommer fra
 * `usePeriodeendring().forhandsvis` (B), også den for «Behold …», så teksten
 * under valget er det som faktisk lagres.
 */
import { Fragment, useId, useRef, type KeyboardEvent } from 'react'
import { addDays, diffDays, formatRange } from '@delt/personal/dates'
import { datospenn, kortDato, setning } from '@delt/personal/forlop'
import { operasjonensHvem, type Periodeandre, type Periodeovertakelse, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import { datoliste } from '@delt/personal/perioder'
import { cellIndex, cellKey, rulesForDate, statusIndex } from '@delt/personal/rules'
import type { IsoDate, StatusDefinition, TimeRange } from '@delt/personal/types'
import { MODALLAGTITTEL, Modallag } from '../../components/Modallag'
import { KIkon, Knapp, StatusIkon, type Kikonnavn } from '../kalender/deler'
import { useKalenderbilde } from '../kalender/Kalenderdata'
import { liste, udekketListe } from '../kalender/meldingstekst'
import { dato, kortnavn, sammenlign } from '../kalender/visning'
import './perioder.css'

/** Trinnene i dialogen: valgene planen trenger, og `sperret` når den ikke kan lagres. */
export type Periodesteg = Periodeplan['trengerValg'][number] | 'sperret'

/** Rutenettet byttes mot en liste over så mange datoer (for smalt ellers). */
const MAKS_KOLONNER = 14

export interface PeriodekonsekvensProps {
  plan: Periodeplan
  steg: Periodesteg
  /** Planen med «Behold andres vakter som unntak», så konsekvensen under valget er den som lagres. */
  beholdOvertakelse?: Periodeplan | null
  /** Kalenderen ble endret mens dialogen stod: planen er regnet på nytt, og valgene må tas igjen. */
  foreldet?: boolean
  opptatt?: boolean
  onVelg: (v: Periodevalg) => void
  onTilbake?: (() => void) | undefined
  onAvbryt: () => void
}

/** Overtakelsene og fyllingene for én vakttype, for rutenettet. */
interface Vaktbilde {
  status: StatusDefinition
  datoer: IsoDate[]
  /** Den som overtar (planens medarbeider). */
  mottaker: string
  /** Kollegene som mister, sortert etter navn. */
  givere: string[]
  overtas: Map<IsoDate, string>
  fylles: Set<IsoDate>
  egne: Set<IsoDate>
}

export function Periodekonsekvens({ plan, steg, beholdOvertakelse, foreldet, opptatt, onVelg, onTilbake, onAvbryt }: PeriodekonsekvensProps) {
  const { state, today } = useKalenderbilde()
  const status = (id: string, d: IsoDate) => statusIndex(rulesForDate(state, d, today)).get(id)
  const navn = kortnavn(state.people)
  const navnPaa = (id: string) => navn.get(id) ?? state.people.find((p) => p.id === id)?.name ?? 'En kollega'
  const op = plan.operasjon
  const hvem = operasjonensHvem(op)
  const mottaker = hvem?.medarbeider ?? ''
  const statusId = hvem?.status ?? ''
  const hoved = status(statusId, plan.resultat.fra)
  const tittel = { vakter: plan.egneVakter.length === 1 ? 'Én dag er opptatt' : 'Noen dager er opptatt', andre: 'Noen datoer har andre statuser', tid: 'Ulike klokkeslett samme dag', merknad: 'Ulike merknader samme dag', overtakelse: 'Bekreft overtakelse', sperret: 'Kan ikke lagres' }[steg]
  const lukk = () => !opptatt && onAvbryt()

  return (
    <Modallag
      apen
      tittel={tittel}
      ikon={steg === 'overtakelse' ? 'advarsel' : steg === 'sperret' ? 'lock' : 'kalender'}
      onLukk={lukk}
      vedLukking={() => !opptatt}
      ark
      {...(onTilbake && !opptatt ? { tilbake: { etikett: 'Tilbake', onTilbake } } : {})}
      // Tittelen for hvert trinn: et trygt sted, aldri «Bekreft overtakelse …» (B1), og den leses opp.
      autofokus={MODALLAGTITTEL}
      trinn={steg}
      fot={
        <div className="periodekonsekvens__fot">
          <Knapp variant="subtle" disabled={opptatt} onClick={lukk}>
            {steg === 'sperret' ? 'Lukk' : 'Avbryt'}
          </Knapp>
        </div>
      }
    >
      <div className="periodekonsekvens" data-periodekonsekvens={steg} aria-busy={opptatt || undefined}>
        {foreldet ? (
          <p className="periodekonsekvens__foreldet" role="status">
            <KIkon navn="info2" />
            Kalenderen er endret mens du så på dette. Se over konsekvensene på nytt.
          </p>
        ) : null}
        <Hode plan={plan} def={hoved} navn={navnPaa(mottaker)} iDag={today} />
        {steg === 'vakter' ? <Vakter plan={plan} hoved={hoved} status={status} onVelg={onVelg} opptatt={opptatt} /> : null}
        {steg === 'andre' ? <Andre plan={plan} hoved={hoved} status={status} iDag={today} onVelg={onVelg} opptatt={opptatt} /> : null}
        {steg in OPPLYSNINGSVALG ? <Opplysninger art={steg as Opplysningsart} plan={plan} iDag={today} onVelg={onVelg} opptatt={opptatt} /> : null}
        {steg === 'overtakelse' ? (
          <Overtakelse
            plan={plan}
            hovedstatus={statusId}
            behold={beholdOvertakelse ?? null}
            mottaker={mottaker}
            status={status}
            navnPaa={navnPaa}
            iDag={today}
            egen={(id, d) => (cellIndex(state.entries).get(cellKey(mottaker, d)) ?? []).some((e) => e.statusId === id)}
            onVelg={onVelg}
            opptatt={opptatt}
          />
        ) : null}
        {steg === 'sperret' ? <Sperret plan={plan} iDag={today} /> : null}
      </div>
    </Modallag>
  )
}

/** Hva endringen er: statusen, de nye datoene, antall dager og hvem. */
function Hode({ plan, def, navn, iDag }: { plan: Periodeplan; def: StatusDefinition | undefined; navn: string; iDag: IsoDate }) {
  const { fra, til, dager } = plan.resultat
  const fjernes = plan.operasjon.art === 'fjern'
  return (
    <p className="periodekonsekvens__hode">
      {def ? <StatusIkon def={def} /> : null}
      <span>
        <strong>
          {def?.name ?? 'Status'} {til ? datospenn(fra, til, iDag) : `fra ${kortDato(fra, iDag)}, inntil videre`}
        </strong>
        <span className="periodekonsekvens__meta">
          {navn}
          {til && !fjernes ? `, ${dager === 1 ? '1 dag' : `${dager} dager`}` : ''}
          {fjernes ? ', fjernes' : ''}
        </span>
      </span>
    </p>
  )
}

/** Én linje per status (og periode) med datoene: «Borte 15.–16. des., del av perioden 10.–16. des.». */
function grupperAndre(andre: readonly Periodeandre[]) {
  const grupper = new Map<string, { status: string; periode: Periodeandre['periode']; datoer: IsoDate[] }>()
  for (const a of andre) {
    const nokkel = `${a.status}|${a.periode?.serie ?? ''}|${a.periode?.fra ?? ''}`
    const g = grupper.get(nokkel) ?? { status: a.status, periode: a.periode, datoer: [] }
    g.datoer.push(a.dato)
    grupper.set(nokkel, g)
  }
  return [...grupper.values()].sort((a, b) => (a.datoer[0]! < b.datoer[0]! ? -1 : 1))
}

/**
 * Dagene med en egen vakt medarbeideren ikke kan endre selv (#1159): hver dag navngitt med vakten, og ett valg som
 * lagrer perioden uten dem. Samme mønster som «Lagre uten disse datoene» for gjentakelser; vakten står som den er.
 */
function Vakter({
  plan,
  hoved,
  status,
  onVelg,
  opptatt,
}: {
  plan: Periodeplan
  hoved: StatusDefinition | undefined
  status: (id: string, d: IsoDate) => StatusDefinition | undefined
  onVelg: (v: Periodevalg) => void
  opptatt?: boolean | undefined
}) {
  const id = useId()
  const en = plan.egneVakter.length === 1
  const ny = hoved?.name ?? 'Statusen'
  return (
    <>
      <p id={id}>{en ? 'Denne dagen' : `Disse ${plan.egneVakter.length} dagene`} får ikke statusen. Bytte av vakt går via vaktplanansvarlig.</p>
      <ul className="periodekonsekvens__liste" aria-labelledby={id}>
        {plan.egneVakter.map((v) => {
          const def = status(v.status, v.dato)
          return (
            <li key={`${v.dato}${v.status}`} className="periodekonsekvens__rad" data-sperret="" data-egen-vakt={v.dato}>
              <span className="periodekonsekvens__tegn" aria-hidden="true">
                {def ? <StatusIkon def={def} /> : <KIkon navn="lock" />}
              </span>
              <span>
                <strong>
                  {dato.lang(v.dato)}: {def?.name ?? 'Vakt'}
                </strong>
              </span>
            </li>
          )
        })}
      </ul>
      <Valgene
        opptatt={opptatt}
        valg={[
          {
            tekst: en ? 'Lagre uten denne dagen' : 'Lagre uten disse dagene',
            under: setning(`${ny} lagres for de andre dagene, og ${en ? 'vakten' : 'vaktene'} står som før`),
            velg: () => onVelg({ vakter: 'utelat' }),
          },
        ]}
      />
    </>
  )
}

function Andre({
  plan,
  hoved,
  status,
  iDag,
  onVelg,
  opptatt,
}: {
  plan: Periodeplan
  hoved: StatusDefinition | undefined
  status: (id: string, d: IsoDate) => StatusDefinition | undefined
  iDag: IsoDate
  onVelg: (v: Periodevalg) => void
  opptatt?: boolean | undefined
}) {
  const id = useId()
  const grupper = grupperAndre(plan.andre)
  const tekst = grupper.map((g) => `${status(g.status, g.datoer[0]!)?.name ?? 'Status'} ${datoliste(g.datoer, iDag)}`)
  // En annen periode berøres bare der den overlapper: resten står.
  const utover = (g: (typeof grupper)[number]) => !!g.periode && (g.periode.fra < g.datoer[0]! || !g.periode.til || g.periode.til > g.datoer[g.datoer.length - 1]!)
  const resten = grupper.some(utover)
  const ny = hoved?.name ?? 'den nye statusen'
  return (
    <>
      <ul className="periodekonsekvens__liste" aria-labelledby={id}>
        {grupper.map((g) => {
          const def = status(g.status, g.datoer[0]!)
          return (
            <li key={`${g.status}${g.datoer[0]}`} className="periodekonsekvens__rad" data-konflikt="">
              <span className="periodekonsekvens__tegn" aria-hidden="true">
                {def ? <StatusIkon def={def} /> : null}
              </span>
              <span>
                <strong>
                  {def?.name ?? 'Status'} {datoliste(g.datoer, iDag)}
                </strong>
                {g.periode && utover(g) ? <span className="periodekonsekvens__meta">del av perioden {g.periode.til ? datospenn(g.periode.fra, g.periode.til, iDag) : `fra ${kortDato(g.periode.fra, iDag)}`}</span> : null}
              </span>
            </li>
          )
        })}
      </ul>
      <p id={id} className="kun-skjermleser">
        Statusene som står i tidsrommet
      </p>
      <Valgene
        opptatt={opptatt}
        valg={[
          {
            tekst: 'Erstatt eksisterende statuser',
            under: setning(`${liste(tekst)} blir ${ny}${resten ? '. Resten av de andre periodene står' : ''}`),
            velg: () => onVelg({ andre: 'erstatt' }),
          },
          {
            tekst: 'Behold eksisterende statuser som unntak',
            under: setning(`${liste(tekst)} står som før, og ${ny} gjelder de andre dagene`),
            velg: () => onVelg({ andre: 'behold' }),
          },
        ]}
      />
    </>
  )
}

const tid = (t: TimeRange) => formatRange(t)

/** En dag der det som står og det nye ikke kan stå sammen, og brukeren velger ett av dem. */
interface Opplysningskonflikt<T> {
  dato: IsoDate
  eksisterende: T
  ny: T
}

/**
 * Valgene for opplysningene som ikke slås sammen (klokkeslettene og
 * merknadene, #860 og tillegg 2: hver dag beholder sin egen merknad):
 * det samme trinnet for hver art, med sitt ikon og sine ord. En ny art er en
 * ny rad her.
 */
const OPPLYSNINGSVALG = {
  tid: {
    ikon: 'klokke',
    konflikter: (p: Periodeplan): Opplysningskonflikt<string>[] => p.tidskonflikter.map((x) => ({ dato: x.dato, eksisterende: tid(x.eksisterende), ny: tid(x.ny) })),
    behold: 'Behold eksisterende klokkeslett',
    bruk: 'Bruk det nye klokkeslettet',
    beholdFlere: 'Klokkeslettene som står, beholdes',
    brukFlere: 'Det nye klokkeslettet gjelder',
  },
  merknad: {
    ikon: 'merknad',
    konflikter: (p: Periodeplan): Opplysningskonflikt<string>[] => p.merknadskonflikter.map((x) => ({ dato: x.dato, eksisterende: `«${x.eksisterende}»`, ny: `«${x.ny}»` })),
    behold: 'Behold eksisterende merknad',
    bruk: 'Bruk den nye merknaden',
    beholdFlere: 'Merknadene som står, beholdes',
    brukFlere: 'Den nye merknaden gjelder',
  },
} as const satisfies Record<string, { ikon: Kikonnavn; konflikter: (p: Periodeplan) => Opplysningskonflikt<string>[]; behold: string; bruk: string; beholdFlere: string; brukFlere: string }>

type Opplysningsart = keyof typeof OPPLYSNINGSVALG

/** Det som står og det som er nytt, dag for dag, og de to valgene. */
function Opplysninger({ art, plan, iDag, onVelg, opptatt }: { art: Opplysningsart; plan: Periodeplan; iDag: IsoDate; onVelg: (v: Periodevalg) => void; opptatt?: boolean | undefined }) {
  const o = OPPLYSNINGSVALG[art]
  const k = o.konflikter(plan)
  const ett = k.length === 1 ? k[0]! : null
  const datoer = datoliste(k.map((x) => x.dato), iDag)
  return (
    <>
      <ul className="periodekonsekvens__liste">
        {k.map((x) => (
          <li key={x.dato} className="periodekonsekvens__rad periodekonsekvens__opplysning" data-konflikt="">
            <span className="periodekonsekvens__tegn" aria-hidden="true">
              <KIkon navn={o.ikon} />
            </span>
            <span>
              <strong>{dato.dagMnd(x.dato)}</strong>
              <span className="periodekonsekvens__meta">
                {x.eksisterende} står, {x.ny} er nytt
              </span>
            </span>
          </li>
        ))}
      </ul>
      <Valgene
        opptatt={opptatt}
        valg={[
          { tekst: o.behold, under: ett ? `${ett.eksisterende} står ${dato.dagMnd(ett.dato)}.` : `${o.beholdFlere} ${datoer}.`, velg: () => onVelg({ [art]: 'eksisterende' }) },
          { tekst: o.bruk, under: ett ? `${ett.ny} ${dato.dagMnd(ett.dato)}.` : `${o.brukFlere} ${datoer}.`, velg: () => onVelg({ [art]: 'ny' }) },
        ]}
      />
    </>
  )
}

function vaktbilder(plan: Periodeplan, mottaker: string, status: (id: string, d: IsoDate) => StatusDefinition | undefined, egen: (id: string, d: IsoDate) => boolean, navnPaa: (id: string) => string): Vaktbilde[] {
  const ider = [...new Set([...plan.overtakelser.map((o) => o.status), ...plan.fylles.map((f) => f.status)])]
  return ider.flatMap((id) => {
    const overtas = new Map(plan.overtakelser.filter((o) => o.status === id).map((o) => [o.dato, o.fra]))
    const fylles = new Set(plan.fylles.filter((f) => f.status === id).map((f) => f.dato))
    const forste = [...overtas.keys(), ...fylles][0]
    const def = forste ? status(id, forste) : undefined
    if (!def || !overtas.size) return []
    // Kolonnene: hele det nye tidsrommet der det er kort nok, ellers bare datoene noe skjer.
    const { fra, til } = plan.resultat
    const alle = til && diffDays(fra, til) < MAKS_KOLONNER ? Array.from({ length: diffDays(fra, til) + 1 }, (_, i) => addDays(fra, i)) : null
    const datoer = (alle ?? [...overtas.keys(), ...fylles]).filter((d, i, a) => a.indexOf(d) === i).sort()
    const egne = new Set(datoer.filter((d) => !overtas.has(d) && !fylles.has(d) && egen(id, d)))
    const vist = alle ? datoer.filter((d) => overtas.has(d) || fylles.has(d) || egne.has(d)) : datoer
    return [{ status: def, datoer: vist, mottaker, givere: [...new Set(overtas.values())].sort((a, b) => sammenlign(navnPaa(a), navnPaa(b))), overtas, fylles, egne }]
  })
}

function Overtakelse({
  plan,
  hovedstatus,
  behold,
  mottaker,
  status,
  navnPaa,
  iDag,
  egen,
  onVelg,
  opptatt,
}: {
  plan: Periodeplan
  /** Statusen endringen gjelder: står den alene i rutenettet, gjentas den ikke over det. */
  hovedstatus: string
  behold: Periodeplan | null
  mottaker: string
  status: (id: string, d: IsoDate) => StatusDefinition | undefined
  navnPaa: (id: string) => string
  iDag: IsoDate
  egen: (id: string, d: IsoDate) => boolean
  onVelg: (v: Periodevalg) => void
  opptatt?: boolean | undefined
}) {
  const bilder = vaktbilder(plan, mottaker, status, egen, navnPaa)
  const n = plan.overtakelser.length
  const typer = [...new Set(plan.overtakelser.map((o) => status(o.status, o.dato)?.name ?? 'vakt'))]
  const kladd = plan.overtakelser.some((o) => o.kladd)
  // Hva hver kollega mister, med datoene: «Bjørn mister Vakt 1 15. og 17. des.».
  const per = new Map<string, Periodeovertakelse[]>()
  for (const o of plan.overtakelser) per.set(o.fra, [...(per.get(o.fra) ?? []), o])
  const mister = [...per.entries()]
    .sort(([a], [b]) => sammenlign(navnPaa(a), navnPaa(b)))
    .map(([fra, os]) => {
      const etter = new Map<string, IsoDate[]>()
      for (const o of os) etter.set(o.status, [...(etter.get(o.status) ?? []), o.dato])
      return `${navnPaa(fra)} mister ${liste([...etter.entries()].map(([s, d]) => `${status(s, d[0]!)?.name ?? 'vakt'} ${datoliste(d, iDag)}`))}`
    })
  // Det mottakeren får med «Behold …»: dagene i den nye perioden uten andres vakter.
  const beholdDatoer = behold?.resultat.datoer ?? []
  const beholdTekst = behold
    ? setning(
        [
          beholdDatoer.length ? `${navnPaa(mottaker)} får ${typer.join(' og ')} ${datoliste(beholdDatoer, iDag)}` : `${navnPaa(mottaker)} får ingen nye dager`,
          'kollegene beholder sine',
          behold.udekket.length ? `${udekketListe(behold.udekket)} blir udekket` : null,
        ]
          .filter(Boolean)
          .join(', '),
      )
    : 'Kollegene beholder vaktene sine, og de dagene blir ikke en del av perioden.'
  return (
    <>
      {bilder.length ? (
        bilder.map((b) => <Rutenett key={b.status.id} b={b} plan={plan} navnPaa={navnPaa} iDag={iDag} somHodet={bilder.length === 1 && b.status.id === hovedstatus} />)
      ) : (
        <ul className="periodekonsekvens__liste">
          {mister.map((m) => (
            <li key={m} className="periodekonsekvens__rad" data-konflikt="">
              {setning(m)}
            </li>
          ))}
        </ul>
      )}
      {plan.udekket.length ? (
        <p className="periodekonsekvens__udekket">
          <KIkon navn="udekket" />
          <span>Blir udekket: {udekketListe(plan.udekket)}.</span>
        </p>
      ) : null}
      {kladd ? <p className="periodekonsekvens__meta">Gjelder vaktplankladden. Den publiseres som vanlig.</p> : null}
      <Valgene
        opptatt={opptatt}
        signal
        valg={[
          {
            // Antallet og oppgaven («… av 3 Vakt 1»); flere oppgaver samlet er vakter.
            tekst: `Bekreft overtakelse av ${n} ${typer.length === 1 ? typer[0] : n === 1 ? 'vakt' : 'vakter'}`,
            under: setning(liste(mister)),
            velg: () => onVelg({ overtakelse: 'bekreft' }),
            signal: true,
          },
          { tekst: 'Behold andres vakter som unntak', under: beholdTekst, velg: () => onVelg({ overtakelse: 'behold' }) },
        ]}
      />
    </>
  )
}

/** Utsnittet av kalenderen: mottakeren øverst, kollegene som mister under, nettoendringen til høyre. */
function Rutenett({ b, plan, navnPaa, iDag, somHodet }: { b: Vaktbilde; plan: Periodeplan; navnPaa: (id: string) => string; iDag: IsoDate; somHodet: boolean }) {
  const id = useId()
  const netto = (m: string) => plan.netto.find((x) => x.medarbeider === m && x.status === b.status.id)?.endring ?? 0
  const rader = [b.mottaker, ...b.givere]
  const liste_ = b.datoer.length > MAKS_KOLONNER
  const spenn = b.datoer.length ? datospenn(b.datoer[0]!, b.datoer[b.datoer.length - 1]!, iDag) : ''
  return (
    <figure className={`overtakelse tone-${b.status.tone}`} data-overtakelser={b.status.id}>
      <figcaption id={id} className={somHodet ? 'kun-skjermleser' : 'overtakelse__tittel'}>
        <StatusIkon def={b.status} />
        <strong>{b.status.name}</strong> <span className="periodekonsekvens__meta">{spenn}</span>
      </figcaption>
      {liste_ ? (
        <ul className="periodekonsekvens__liste">
          {rader.map((m) => {
            const dager = m === b.mottaker ? [...b.overtas.keys(), ...b.fylles] : [...b.overtas].filter(([, fra]) => fra === m).map(([d]) => d)
            return (
              <li key={m} className="periodekonsekvens__rad" data-medarbeider={m} data-netto={netto(m)}>
                <strong>{navnPaa(m)}</strong> {m === b.mottaker ? 'får' : 'mister'} {datoliste(dager, iDag)} <Netto n={netto(m)} />
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="overtakelse__rull">
          <table className="overtakelse__rutenett" aria-labelledby={id}>
            <thead>
              <tr>
                <th scope="col">
                  <span className="kun-skjermleser">Medarbeider</span>
                </th>
                {b.datoer.map((d) => (
                  <th key={d} scope="col" abbr={dato.lang(d)}>
                    <span className="overtakelse__ukedag">{dato.ukedagKort(d).slice(0, 2)}</span>
                    <span className="overtakelse__dato">{Number(d.slice(8))}</span>
                  </th>
                ))}
                <th scope="col" className="overtakelse__netto">
                  Endring
                </th>
              </tr>
            </thead>
            <tbody>
              {rader.map((m) => (
                <tr key={m} data-medarbeider={m} data-netto={netto(m)} data-mottaker={m === b.mottaker ? '' : undefined}>
                  <th scope="row">{navnPaa(m)}</th>
                  {b.datoer.map((d) => (
                    <Celle key={d} b={b} m={m} d={d} navnPaa={navnPaa} />
                  ))}
                  <td className="overtakelse__netto">
                    <Netto n={netto(m)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Forklaring b={b} />
    </figure>
  )
}

type Celleart = 'har' | 'overtar' | 'fylles' | 'mister'

const CELLETEKST: Record<Celleart, string> = { har: 'har', overtar: 'overtar', fylles: 'udekket, fylles', mister: 'mister' }

function celleart(b: Vaktbilde, m: string, d: IsoDate): Celleart | null {
  if (m === b.mottaker) return b.egne.has(d) ? 'har' : b.overtas.has(d) ? 'overtar' : b.fylles.has(d) ? 'fylles' : null
  return b.overtas.get(d) === m ? 'mister' : null
}

function Celle({ b, m, d, navnPaa }: { b: Vaktbilde; m: string; d: IsoDate; navnPaa: (id: string) => string }) {
  const art = celleart(b, m, d)
  const fra = art === 'overtar' ? b.overtas.get(d) : undefined
  return (
    <td data-art={art ?? undefined}>
      {art ? (
        <span className="overtakelse__brikke" aria-hidden="true">
          <Tegn art={art} def={b.status} />
        </span>
      ) : null}
      <span className="kun-skjermleser">{art ? `${CELLETEKST[art]}${fra ? ` fra ${navnPaa(fra)}` : ''}` : 'ingen endring'}</span>
    </td>
  )
}

/** Tegnet i brikken: hver art har sin form, så fargen aldri står alene. */
function Tegn({ art, def }: { art: Celleart; def?: StatusDefinition }) {
  if (art === 'har') return def ? <StatusIkon def={def} /> : null
  if (art === 'overtar') return <KIkon navn="pil" />
  if (art === 'fylles') return <span className="overtakelse__pluss">+</span>
  if (art === 'mister') return <span className="overtakelse__minus">−</span>
  return null
}

function Forklaring({ b }: { b: Vaktbilde }) {
  const arter: Celleart[] = ['har', 'overtar', 'fylles', 'mister'].filter((a) =>
    a === 'har' ? b.egne.size : a === 'fylles' ? b.fylles.size : true,
  ) as Celleart[]
  return (
    <ul className="overtakelse__forklaring" aria-hidden="true">
      {arter.map((a) => (
        <li key={a}>
          <span className="overtakelse__brikke" data-art={a}>
            <Tegn art={a} def={b.status} />
          </span>
          {CELLETEKST[a]}
        </li>
      ))}
    </ul>
  )
}

function Netto({ n }: { n: number }) {
  return <span className="overtakelse__tall" data-retning={n > 0 ? 'opp' : n < 0 ? 'ned' : undefined}>{n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0'}</span>
}

/** Grunnen uten datoen foran (regelbruddene fra domenet begynner med «01.01.2027: »); datoene står samlet under. */
const utenDato = (grunn: string) => grunn.replace(/^\d{2}\.\d{2}\.\d{4}:\s*/, '')

/**
 * Sperrene, én linje per grunn med datoene samlet, så tre helgedager ikke blir tre like linjer. Også i
 * forhåndsvisningen av en gjenoppretting (#957).
 */
export function Sperret({ plan, iDag }: { plan: Pick<Periodeplan, 'sperret'>; iDag: IsoDate }) {
  const grupper = new Map<string, { grunn: string; hva: string; datoer: IsoDate[] }>()
  for (const s of plan.sperret) {
    const grunn = s.dato ? utenDato(s.grunn) : s.grunn
    const nokkel = `${grunn}|${s.hva}`
    const g = grupper.get(nokkel) ?? { grunn, hva: s.hva, datoer: [] }
    if (s.dato) g.datoer.push(s.dato)
    grupper.set(nokkel, g)
  }
  return (
    <ul className="periodekonsekvens__liste">
      {[...grupper.entries()].map(([nokkel, g]) => (
        <li key={nokkel} className="periodekonsekvens__rad" data-sperret="">
          <span className="periodekonsekvens__tegn" aria-hidden="true">
            <KIkon navn="lock" />
          </span>
          <span>
            <strong>{g.grunn}</strong>
            <span className="periodekonsekvens__meta">{g.datoer.length ? `${setning(datoliste(g.datoer, iDag))} ${g.hva}` : g.hva}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

/**
 * De store valgene, under hverandre: tittelen er handlingen, linjen under er
 * konsekvensen (som «Hva vil du gjøre?» og flyttevalgene). Opp og ned flytter
 * mellom dem; fokus står på det første.
 */
function Valgene({ valg, opptatt, signal }: { valg: { tekst: string; under: string; velg: () => void; signal?: boolean }[]; opptatt?: boolean | undefined; signal?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const piler = (e: KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key) || !ref.current) return
    e.preventDefault()
    const knapper = [...ref.current.querySelectorAll<HTMLButtonElement>('button')]
    const i = knapper.indexOf(document.activeElement as HTMLButtonElement)
    knapper[(i + (e.key === 'ArrowDown' ? 1 : -1) + knapper.length) % knapper.length]?.focus()
  }
  return (
    <div className="periodekonsekvens__valg" role="group" aria-label="Valg" ref={ref} onKeyDown={piler} data-signal={signal ? '' : undefined}>
      {valg.map((v) => (
        <Fragment key={v.tekst}>
          <button type="button" className="periodevalg__valg" data-signal={v.signal ? '' : undefined} disabled={opptatt} onClick={v.velg}>
            <strong>{v.tekst}</strong>
            <span>{v.under}</span>
          </button>
        </Fragment>
      ))}
    </div>
  )
}

