/**
 * Vaktene og personene i vaktforespørslene, tegnet som i kalenderen (#1242,
 * docs/personal-design.md «Vaktforespørsler», Peder 22.12.2026): en vakt er en
 * farget pille med statusens ikon og navn, og datoen på en egen linje inne i
 * pillen («Ons 30. des»); en person står med profilbildet foran navnet; en
 * tekst kan ha vaktene som piller midt i setningen (`Riktekst`). Felles for
 * kortet i vinduet, banneret på forsiden, bekreftelsene, «Min plan» og bjella.
 */
import type { ReactNode } from 'react'
import type { IsoDate } from '@delt/personal/types'
import { ukedagsdato } from '../datoer'
import { Avatar, KIkon, StatusIkon } from '../kalender/deler'
import { toneKlasse } from '../kalender/visning'
import type { Profilbilde } from '../medarbeidere/modell'
import { byttesporsmal, overtakelsessporsmal, type Riktekst as Tekst, type Statusutseende, type Vaktforesporsel } from './modell'
import '../kalender/kalender.css'
import './foresporsler.css'

/** Statusen som en farget pille med ikonet, og datoen på en egen linje i pillen når den er gitt. `etter` står etter navnet (klokkeslettet). */
export function Vaktpille({ utseende, dato, etter }: { utseende: Statusutseende; dato?: IsoDate | undefined; etter?: string | undefined }) {
  return (
    <span className={`vfpille ${toneKlasse(utseende)}`} data-dato={dato ? '' : undefined}>
      <span className="vfpille__linje">
        <StatusIkon def={utseende} />
        <span className="vfpille__navn">{utseende.name}</span>
        {etter ? <span className="vfpille__etter">{etter}</span> : null}
      </span>
      {dato ? (
        <span className="vfpille__dato">
          <KIkon navn="kalender" className="vfpille__datoikon" />
          {ukedagsdato(dato)}
        </span>
      ) : null}
    </span>
  )
}

/** En tekst med vaktene som piller midt i setningen: «Kan du overta [Vakt 1] tirsdag 29. desember?» */
export function Riktekst({ t }: { t: Tekst }) {
  if (typeof t === 'string') return <>{t}</>
  return <>{t.map((d, i) => (typeof d === 'string' ? <span key={i}>{d}</span> : <Vaktpille key={i} utseende={d.vakt} />))}</>
}

/** En person: navnet, profilbildet fra kalenderen (`id`) eller fra forespørselen (`bilde`). */
export interface Byttepart {
  navn: string
  id?: string | undefined
  bilde?: Profilbilde | undefined
}

/** Profilbildet foran navnet (eller initialene uten bilde). `navn` er det som står; bildet hører til `part`. */
export function Personmerke({ part, navn = part.navn, stor }: { part: Byttepart; navn?: ReactNode; stor?: boolean }) {
  return (
    <span className="vfperson" data-stor={stor ? '' : undefined}>
      <Avatar navn={part.navn} id={part.id} bilde={part.bilde} />
      <span className="vfperson__navn">{navn}</span>
    </span>
  )
}

/** Den som foreslår byttet, med profilbildet (bare i et bytte). */
export const initiativtakeren = (f: Vaktforesporsel): Byttepart => ({ navn: f.initiativtaker ?? 'En kollega', bilde: f.initiativtakerbilde })

/**
 * Spørsmålet til mottakeren som overskrift: «Kan du overta [Vakt 1] tirsdag
 * 29. desember?» eller «Vil du bytte vakt med (bilde) Alma?».
 */
export function Sporsmal({ f }: { f: Vaktforesporsel }) {
  if (f.art !== 'bytte') return <Riktekst t={overtakelsessporsmal(f)} />
  return (
    <>
      Vil du bytte vakt med <Personmerke part={initiativtakeren(f)} navn={`${f.initiativtakerKort}?`} stor />
    </>
  )
}

/** Hva byttet går ut på, med profilbildet foran når `medBilde`: «Alma spør om du kan ta [Vakt 1] torsdag 31. desember i stedet for fredag 8. januar.» */
export function Byttesporsmal({ f, medBilde }: { f: Vaktforesporsel; medBilde?: boolean }) {
  const t = <Riktekst t={byttesporsmal(f)} />
  return medBilde ? <Personmerke part={initiativtakeren(f)} navn={t} /> : t
}
