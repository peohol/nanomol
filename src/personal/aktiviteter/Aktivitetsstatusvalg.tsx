/**
 * Synligheten og statusen til en aktivitet (#828, docs/personal-aktiviteter.md
 * §12), i redigeringen og lesevisningen:
 *
 * - `Malgruppetillegg`: «Synlig for alle» (når den ikke gjelder alle) og
 *   «Gir status» (statusene uten bemanning, som kan gjentas). Tilleggene står
 *   i målgruppen (`medTillegg`), så de følger forekomsten og omfanget som den.
 * - `Statusbortvalg`: for den aktiviteten gir en status: hvilken, og
 *   «Slå av for meg», som tar statusen bort for den innloggede (bare denne
 *   eller alle forekomstene i en serie) mens aktiviteten står.
 */
import { useId, useState } from 'react'
import { isListedStatus } from '@delt/personal/catalog'
import { medTillegg, type Aktivitetsforekomst, type Fridagsregel, type Malgruppe } from '@delt/personal/aktiviteter'
import { hopperOver } from '@delt/personal/gjentakelse'
import { calendarDayKind } from '@delt/personal/people'
import { kanGjentas } from '@delt/personal/statusserier'
import type { IsoDate, RuleSet, StatusDefinition } from '@delt/personal/types'
import { Bryter } from '../../components/Bryter'
import type { Personalgrunnlag } from '../grunnlag'
import { Serievalg } from '../gjentakelse/Serievalg'
import { StatusIkon } from '../kalender/deler'
import { useBevart } from '../../oppdatering/Bevaring'
import { velgBortAktivitet } from './api'
import './aktivitetsstatus.css'

/** Fagmiljøets regelsett, eldst først. */
function regelsettene(grunnlag: Personalgrunnlag): RuleSet[] {
  const alle = Array.isArray(grunnlag.svar.regelsett) ? (grunnlag.svar.regelsett as RuleSet[]) : []
  return alle.filter((r) => typeof r?.version === 'number').sort((a, b) => a.version - b.version)
}

/** Regelsettet som gjelder fra i dag (det siste), som statusvalgene bygger på; databasen kontrollerer det samme. */
export function gjeldendeRegler(grunnlag: Personalgrunnlag): RuleSet | null {
  return regelsettene(grunnlag).at(-1) ?? null
}

/**
 * Fridagene en gjentakelse hopper over (#1159), etter arbeidskalenderen i
 * regelsettet som gjaldt datoen, som `personal.aktivitetsforekomster`.
 */
export function fridagsregelFor(grunnlag: Personalgrunnlag): Fridagsregel | undefined {
  const nyestForst = regelsettene(grunnlag).reverse()
  const eldste = nyestForst.at(-1)
  if (!eldste) return undefined
  return (regel, dato) => hopperOver(regel, calendarDayKind(dato, nyestForst.find((r) => r.effectiveFrom <= dato) ?? eldste))
}

/**
 * Statusene en aktivitet kan gi: aktive, uten bemanning, som kan gjentas.
 * Svarene på vaktvalget står ikke for seg (#878): en aktivitet gir Møte med
 * svaret «Nei», som andre statuser.
 */
export const statuserSomKanGis = (regler: RuleSet | null): StatusDefinition[] => (regler ? regler.statuses.filter((s) => isListedStatus(s) && kanGjentas(regler, s.id)) : [])

export interface MalgruppetilleggProps {
  malgruppe: Malgruppe
  /** Statusene som kan velges (`statuserSomKanGis`). */
  statuser: readonly StatusDefinition[]
  /** Alle statusene i oppsettet, så en status som ikke lenger kan gis, står med navnet. */
  alleStatuser: readonly StatusDefinition[]
  /**
   * Om den innloggede kan la målgruppen få en status (`kanGiStatusTil`): bare
   * vaktplanansvarlige gir andre en status, en medarbeider bare seg selv.
   */
  kanGi: boolean
  disabled?: boolean
  onEndre: (m: Malgruppe) => void
}

export function Malgruppetillegg({ malgruppe, statuser, alleStatuser, kanGi, disabled, onEndre }: MalgruppetilleggProps) {
  const id = useId()
  const endre = (t: { synlig?: boolean; status?: string | null }) =>
    onEndre(
      medTillegg(malgruppe, {
        ...((t.synlig ?? malgruppe.synlig) ? { synlig: true } : {}),
        ...(t.status === null ? {} : { status: t.status ?? malgruppe.status }),
      }),
    )
  const valgt = malgruppe.status ?? ''
  // En valgt status som ikke lenger kan gis, står som valg til den byttes (databasen avviser den ved lagring).
  // Uten retten står bare en valgt status igjen, så den kan tas bort (databasen avviser den ved lagring).
  const valg = !kanGi
    ? alleStatuser.filter((s) => s.id === valgt)
    : valgt && !statuser.some((s) => s.id === valgt)
      ? [...statuser, ...alleStatuser.filter((s) => s.id === valgt)]
      : statuser
  return (
    <div className="aktstatus__valg">
      {malgruppe.type !== 'alle' && (
        <div className="felt">
          <Bryter pa={malgruppe.synlig === true} onEndre={(synlig) => !disabled && endre({ synlig })}>
            Synlig for alle
          </Bryter>
          <p className="felt__hjelp">Alle i fagmiljøet ser aktiviteten i kalenderen, også de den ikke gjelder.</p>
        </div>
      )}
      <div className="felt">
        <label className="felt__merkelapp" htmlFor={`${id}-status`}>
          Gir status <span className="felt__valgfritt">(valgfritt)</span>
        </label>
        <select
          id={`${id}-status`}
          className="felt__inndata"
          value={valgt}
          disabled={disabled || (!kanGi && !valgt)}
          aria-describedby={`${id}-status-hjelp`}
          onChange={(e) => endre({ status: e.target.value || null })}
        >
          <option value="">Ingen status</option>
          {valg.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <p className="felt__hjelp" id={`${id}-status-hjelp`}>
          {kanGi
            ? 'De aktiviteten gjelder, får statusen de dagene den varer. Hver av dem kan overstyre den med en egen status.'
            : 'Bare vaktplanansvarlige kan gi andre en status. Velg bare deg selv under «Utvalgte personer» for å gi deg selv en status.'}
        </p>
      </div>
    </div>
  )
}

export interface StatusbortvalgProps {
  fagmiljo: string
  /** Forekomsten slik den innloggede leser den (`personal_aktiviteter`). */
  forekomst: Aktivitetsforekomst
  iDag: IsoDate
  /** Alle statusene i oppsettet, for navnet og ikonet. */
  statuser: readonly StatusDefinition[]
  /** Etter en endring: det som vises, hentes på nytt. */
  onEndret: () => void
}

/** Statusen aktiviteten gir, og «Slå av for meg» for den den gjelder; ingenting når den ikke gir noen status. */
export function Statusbortvalg({ fagmiljo, forekomst: f, iDag, statuser, onEndret }: StatusbortvalgProps) {
  const status = f.status ? statuser.find((s) => s.id === f.status) : undefined
  const [omfang, settOmfang] = useBevart<boolean>(`aktivitetsbortvalg/${fagmiljo}/${f.id}`, false)
  const [arbeider, settArbeider] = useState(false)
  const [feil, settFeil] = useState<string | null>(null)
  if (!status) return null
  const passert = f.sluttdato < iDag
  const velg = async (alle: boolean, bort: boolean) => {
    settOmfang(false)
    settArbeider(true)
    settFeil(null)
    try {
      await velgBortAktivitet(fagmiljo, f.id, f.dato, alle, bort)
      onEndret()
    } catch (e) {
      settFeil(e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.')
    } finally {
      settArbeider(false)
    }
  }
  const bytt = (bort: boolean) => {
    if (arbeider) return
    // Av igjen gjelder det som er valgt bort; en serie spør om bare denne eller alle.
    if (!bort) return void velg(f.bortvalgt === 'alle', false)
    // En aktivitet som ikke gjentas, slås av uten spørsmål; serveren lagrer bortvalget for hele aktiviteten, så det følger den når den flyttes.
    if (!f.gjentas) return void velg(false, true)
    settOmfang(true)
  }
  return (
    <div className="aktred__bolk aktstatus__bortvalg">
      <p className="aktstatus__gir">
        Gir {f.gjelder_meg ? 'deg og de andre den gjelder' : 'dem den gjelder'} status{' '}
        <strong className="aktstatus__navn">
          <StatusIkon def={status} /> {status.name}
        </strong>
        .
      </p>
      {/* En passert forekomst har statusen den hadde: den endres ikke lenger (§9.3). */}
      {f.gjelder_meg && !passert && (
        <>
          <Bryter pa={!!f.bortvalgt} onEndre={bytt}>
            Slå av for meg
          </Bryter>
          <p className="felt__hjelp">
            {f.bortvalgt
              ? `Aktiviteten står i kalenderen din, men gir deg ikke statusen${!f.gjentas ? '' : f.bortvalgt === 'alle' ? ' noen av dagene' : ' denne dagen'}.`
              : 'Aktiviteten står fortsatt i kalenderen din, men gir deg ikke statusen, og du kan sette en egen.'}
          </p>
          {feil && (
            <p className="skjemafeil" role="alert">
              {feil}
            </p>
          )}
          <Serievalg
            apen={omfang}
            navn={`aktivitetsbortvalg/${fagmiljo}/${f.id}`}
            handling="endre"
            dato={f.dato}
            iDag={iDag}
            tillatt={['bare_denne', 'hele']}
            forklar={(o) => (o === 'hele' ? 'Statusen slås av for deg alle dagene aktiviteten har.' : 'Statusen slås av for deg bare denne dagen.')}
            knapp="Slå av"
            onVelg={(o) => void velg(o === 'hele', true)}
            onLukk={() => settOmfang(false)}
          />
        </>
      )}
    </div>
  )
}
