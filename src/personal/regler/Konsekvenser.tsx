import type { RuleImpact } from '@delt/personal/commands'
import { statusIndex } from '@delt/personal/rules'
import type { IsoDate, PlannerState, RuleSet, StaffCategory, StaffingLevelGroup, StaffingRequirement, VacationSettings } from '@delt/personal/types'
import { useMemo, type ReactNode } from 'react'
import { UTEN_STILLING } from '../kalender/data'
import { BELASTNING_FORKLARING, endringer, FORDELINGSVALG, type Endring } from './konsekvens'
import { UKEDAGER, visTall } from './modell'
import { Statusnavn, Stillingsnavn } from './navn'
import { opplisting, Vaktvurdering } from './Fordelingstekst'
import { vurderinger } from './prognose'
import { Virkningsliste } from './Dekning'

/** Det som bare brukes av fordelingen, og derfor først virker ved neste forslag. */
const VED_NESTE: Partial<Record<Endring['slag'], string>> = { belastning: 'belastning', fordeling: 'avanserte valg' }

/** Ukedagene og helligdagene i et behov, som «man, tir, ons» eller «man 2, tir 1». */
function behovstekst(b: StaffingRequirement, jaNei: boolean): string {
  const dager = b.perWeekday.flatMap((n, i) => (n > 0 ? [jaNei ? UKEDAGER[i]!.kort.toLowerCase() : `${UKEDAGER[i]!.kort.toLowerCase()} ${n}`] : []))
  if (!dager.length) return 'ingen dager'
  return `${dager.join(', ')}${b.onHolidays ? ', også helligdager' : ''}`
}

/** «økes fra 1 til 3», «reduseres fra 2 til 1», eller «settes til 0» for en verdi valgt sammen med et nytt behov. */
const fraTil = (for_: number | null, etter: number) =>
  for_ === null ? `settes til ${visTall(etter)}` : `${etter > for_ ? 'økes' : 'reduseres'} fra ${visTall(for_)} til ${visTall(etter)}`

/**
 * Konsekvensvurderingen i dialogen «Hva vil de foreslåtte endringene
 * medføre?» (P7c, #672, A-REG-04/07, docs/personal.md §8.8): endringene som
 * korte setninger, så for hver vakttype med endret rollevekt eller
 * bemanning en kort, dynamisk tekst om forventet fordeling før og etter
 * (`Fordelingstekst.tsx`, regnet i `prognose.ts` med fagmiljøets medarbeidere),
 * dekningen ved endret bemanning (`ruleImpact`), og til slutt forutsetningene
 * og det som ikke endres. `grunnlag` er med når det er hentet; før det vises
 * bare endringene.
 */
export function Konsekvenser({
  gjeldende,
  utkast,
  kategorier,
  grunnlag,
}: {
  gjeldende: RuleSet
  utkast: RuleSet
  kategorier: readonly StaffCategory[]
  grunnlag: { tilstand: PlannerState; iDag: IsoDate; virkning: RuleImpact; forslag: boolean } | null
}) {
  const endret = useMemo(() => endringer(gjeldende, utkast), [gjeldende, utkast])
  const vakttyper = useMemo(
    () => (grunnlag ? vurderinger(grunnlag.tilstand, gjeldende, utkast, grunnlag.iDag, endret) : []),
    [grunnlag, gjeldende, utkast, endret],
  )
  const statuser = useMemo(() => new Map([...statusIndex(gjeldende), ...statusIndex(utkast)]), [gjeldende, utkast])
  const stillinger = new Map([UTEN_STILLING, ...kategorier, ...(grunnlag?.tilstand.categories ?? [])].map((k) => [k.id, k.name]))
  const status = (id: string) => <Statusnavn def={statuser.get(id)} merke />
  const stilling = (id: string) => <Stillingsnavn navn={stillinger.get(id) ?? 'Ukjent stilling'} />
  const felt = new Map(FORDELINGSVALG.map((v) => [v.felt, v]))

  const linje = (e: Endring): ReactNode => {
    switch (e.slag) {
      case 'bemanning': {
        const jaNei = statuser.get(e.statusId)?.uniquePerDay === true
        if (!e.for_) return <>{status(e.statusId)} skal bemannes: {e.etter ? behovstekst(e.etter, jaNei) : ''}.</>
        if (!e.etter) return <>{status(e.statusId)} skal ikke lenger bemannes.</>
        return (
          <>
            Bemanningsbehovet for {status(e.statusId)} endres fra {behovstekst(e.for_, jaNei)} til {behovstekst(e.etter, jaNei)}.
          </>
        )
      }
      case 'rollevekt':
        return (
          <>
            Rollevekten for {stilling(e.stilling)} på {status(e.statusId)} {fraTil(e.for_, e.etter)}.
          </>
        )
      case 'belastning':
        return (
          <>
            Belastningen for {status(e.statusId)} {fraTil(e.for_, e.etter)}.<span className="personalregler__forklaring"> {BELASTNING_FORKLARING}</span>
          </>
        )
      case 'fordeling':
        return (
          <>
            «{felt.get(e.felt)!.navn}» {fraTil(e.for_, e.etter)}.<span className="personalregler__forklaring"> {felt.get(e.felt)!.forklaring}</span>
          </>
        )
      case 'ferie':
        return ferielinje(e.for_, e.etter)
      case 'stillingsgruppe':
        return gruppelinje(e.for_, e.etter)
      case 'annet':
        return 'Andre deler av oppsettet er også endret.'
    }
  }

  const ferielinje = (for_: VacationSettings | null, etter: VacationSettings | null): ReactNode => {
    if (!etter) return 'Ferieplanleggingen slås av: fanen Ferie viser ingen ferieønsker, og hakene for godkjent ferie vises ikke mens den er av.'
    const andre = (v: VacationSettings) => v.approvalStatuses ?? []
    const godkjenner = (ids: readonly string[]) =>
      ids.length ? <>leder godkjenner også {opplisting(ids.map((x) => status(x)))} som medarbeiderne legger inn selv</> : 'leder godkjenner ingen andre statuser enn ferien'
    const tekst = (t: string | undefined) => (t ? <>teksten ved endring av godkjent ferie er «{t}»</> : 'ingen tekst ved endring av godkjent ferie')
    if (!for_)
      return (
        <>
          Ferieplanleggingen slås på: {status(etter.wishStatus)} er ferieønsket, et godkjent ønske blir {status(etter.vacationStatus)},{' '}
          {andre(etter).length > 0 && <>{godkjenner(andre(etter))}, </>}og {tekst(etter.changeNotice)}.
        </>
      )
    const deler = [
      for_.wishStatus !== etter.wishStatus && <>ferieønsket blir {status(etter.wishStatus)}, og de foreløpige vurderingene som ikke er bekreftet, nullstilles</>,
      for_.vacationStatus !== etter.vacationStatus && <>et godkjent ønske blir {status(etter.vacationStatus)}</>,
      andre(for_).join() !== andre(etter).join() && (
        <>
          {godkjenner(andre(etter))}
          {andre(for_).some((x) => !andre(etter).includes(x)) && ', og de foreløpige vurderingene av det som tas ut, nullstilles (godkjenninger som er bekreftet, står)'}
        </>
      ),
      for_.changeNotice !== etter.changeNotice && tekst(etter.changeNotice),
    ].filter(Boolean)
    return <>Ferieplanleggingen endres: {opplisting(deler)}.</>
  }

  const terskler = (g: StaffingLevelGroup) => `sårbar under ${g.vulnerableBelow}, svært sårbar under ${g.criticalBelow}`
  const stillingene = (g: StaffingLevelGroup) => (g.categories.length ? opplisting(g.categories.map((c) => stilling(c))) : 'ingen stillinger')
  const gruppelinje = (for_: StaffingLevelGroup | null, etter: StaffingLevelGroup | null): ReactNode => {
    if (!etter) return <>Stillingsgruppen «{for_!.name}» fjernes, og bemanningen i den markeres ikke lenger.</>
    if (!for_)
      return (
        <>
          Stillingsgruppen «{etter.name}» legges til med {stillingene(etter)}: {terskler(etter)}.
        </>
      )
    const deler = [
      for_.name !== etter.name && <>heter nå «{etter.name}»</>,
      for_.categories.join() !== etter.categories.join() && <>gjelder {stillingene(etter)}</>,
      (for_.vulnerableBelow !== etter.vulnerableBelow || for_.criticalBelow !== etter.criticalBelow) && <>er {terskler(etter)}</>,
    ].filter(Boolean)
    return (
      <>
        Stillingsgruppen «{for_.name}» {opplisting(deler)}.
      </>
    )
  }

  const har = (slag: Endring['slag']) => endret.some((e) => e.slag === slag)
  const vedNeste = [...new Set(endret.flatMap((e) => (VED_NESTE[e.slag] ? [VED_NESTE[e.slag]!] : [])))]
  const v = grunnlag?.virkning
  const dekning = v && (v.coverage.length > 0 || v.newlyInvalid.length > 0 || v.newlyValid.length > 0 || v.presence.length > 0)
  const prognose = vakttyper.some((x) => x.prognose)
  const fraIDag = [
    'Allerede tildelte vakter og historikken endres ikke.',
    har('rollevekt') && 'Forventet vaktbelastning beregnes etter de nye reglene fra i dag.',
    har('bemanning') && 'Det nye bemanningsbehovet gjelder fra i dag, og kalenderen viser dekningen etter det med en gang.',
    (har('ferie') || har('stillingsgruppe')) && 'Fanen Ferie og markeringen av sårbar bemanning følger de nye reglene med en gang; ingen registreringer eller vedtak endres.',
  ].filter(Boolean)

  return (
    <>
      <section className="personalregler__endringer" aria-label="Endringene">
        <p>Du har bedt om følgende endringer:</p>
        <ul>
          {endret.map((e, i) => (
            <li key={i}>{linje(e)}</li>
          ))}
        </ul>
      </section>
      {vakttyper.map((x) => (
        <Vaktvurdering
          key={x.statusId}
          v={x}
          navn={{ status: status(x.statusId), statustekst: statuser.get(x.statusId)?.name ?? 'vakttypen', stilling }}
        />
      ))}
      {har('bemanning') && v && grunnlag && (
        <div className="personalregler__dekning">
          {dekning ? (
            <Virkningsliste virkning={v} tilstand={grunnlag.tilstand} utkast={utkast} />
          ) : (
            <p>Ingen dager fra i dag får endret dekning, og ingen registreringer påvirkes.</p>
          )}
        </div>
      )}
      <section className="personalregler__forutsetninger" aria-label="Forutsetninger">
        {prognose && (
          <p>
            Beregningene over er en prognose. Den faktiske vaktfordelingen kan avvike fra prognosen på grunn av tilgjengelighet, vaktfritak og utjevning av tidligere
            vaktbelastning.
          </p>
        )}
        <p>{fraIDag.join(' ')}</p>
        {vedNeste.length > 0 && <p>Endret {opplisting(vedNeste)} virker først når et nytt forslag beregnes i Vaktfordeling.</p>}
        {grunnlag?.forslag && <p className="notis">Forslaget i Vaktfordeling er beregnet med de gamle reglene og må beregnes på nytt etter lagringen.</p>}
      </section>
    </>
  )
}
