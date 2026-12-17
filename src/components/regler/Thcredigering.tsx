import { useId, useMemo, useState, type FormEvent } from 'react'
import { useBevart } from '../../oppdatering/Bevaring'
import { lagThcModell } from '../../domain/thcMotor'
import {
  KURVEFARGE,
  THC_KURVEROLLER,
  normalkvantil,
  type ThcBruksmonster,
  type ThcKonsentrasjonsniva,
  type ThcKurverolle,
  type ThcRegelsett,
} from '../../domain/thcRegelsett'
import { marginmerke } from '../../domain/thcVisning'
import { lesTallfelt } from '../../faginnhold/paneler'
import {
  medLasteDeler,
  tallSomFelt,
  THC_KURVEFELT,
  thcEndringer,
  thcUtgavefelter,
  thcUtkastfelter,
  thcUtkastfeil,
  type ThcRegelsettutgave,
  type ThcUtkast,
} from '../../faginnhold/thcregler'
import { Button } from '../Button'
import { Tallfelt } from '../Tallfelt'
import { Lagringskonflikt, useRegellagring, Valgfelt } from './Regelfelter'
import { Oppsummeringsfelt } from '../endringslogg/Oppsummeringsfelt'
import { Thckommentarredigering } from './Thckommentarer'
import { Thcsimulator } from './Thcsimulator'

export interface ThcredigeringProps {
  /** Utkastet redigeringen starter fra. */
  utgave: ThcRegelsettutgave
  start: ThcUtkast
  /**
   * Lagrer det som er endret som utkast, mot revisjonene i `utgave`, eller mot
   * `grunnlag` når brukeren har sett en nyere utgave og valgt å lagre over den.
   */
  onLagre: (utkast: ThcUtkast, grunnlag?: ThcRegelsettutgave, oppsummering?: string) => Promise<void>
  /** Utkastet slik det står i databasen nå, med tekstene. */
  hentNyeste: () => Promise<ThcRegelsettutgave | null>
  onAvbryt: () => void
}

/**
 * Redigeringen av THC-syrereglene og -tekstene, i stedet for oversikten mens
 * den pågår.
 *
 * Hvert tall står i sitt eget felt; prosentene som prosent. Et felt som ikke
 * røres, beholder tallet nøyaktig slik det er lagret. Feilene står samlet
 * mens det skrives — de samme som databasen ville avvist — og simulatoren
 * under fortolker med utkastet slik det står, så snart det er gyldig.
 * Utskillelseskurvene og konverteringsfaktoren vises, men er låst
 * (`THC_LASTE_DELER`): de endres bare i koden.
 *
 * Tekstene er kommentarene regelsettet peker på, og lagres hver for seg;
 * reglene lagres bare når de er endret. De felles setningene og kommentarene
 * redigeres i `Thckommentarredigering`, som viser hver kommentar ferdig satt
 * sammen mens det skrives. Plassholderne i en tekst kan ikke endres.
 * Lagringen og konflikten når noen andre har lagret i mellomtiden, er de
 * samme som i de andre regelredigeringene (`Regelfelter`): ingenting skrives
 * over før brukeren har sammenlignet og valgt.
 */
export function Thcredigering({ utgave, start, onLagre, hentNyeste, onAvbryt }: ThcredigeringProps) {
  const [lagrede, setRegler] = useBevart('regler', start.regler)
  // Kurvene og konverteringsfaktoren er låst; de står alltid som lagret.
  const regler = useMemo(() => medLasteDeler(lagrede, start.regler), [lagrede, start.regler])
  const [tekster, setTekster] = useBevart('tekster', start.tekster)
  const lagring = useRegellagring(onLagre, hentNyeste)
  const tittel = useId()

  const utkastfeil = useMemo(() => thcUtkastfeil(utgave, regler, tekster), [utgave, regler, tekster])
  const modell = useMemo(() => {
    if (utkastfeil.length > 0) return null
    const m = lagThcModell(regler, tekster)
    return m.ok ? m.modell : null
  }, [utkastfeil, regler, tekster])
  const endringer = useMemo(() => thcEndringer(utgave, regler, tekster), [utgave, regler, tekster])
  const antallEndret = endringer.kommentarer.length + (endringer.regelsett ? 1 : 0)

  const lagre = async (grunnlag?: ThcRegelsettutgave) => {
    if (utkastfeil.length > 0) return
    if (antallEndret === 0 && !grunnlag) {
      onAvbryt()
      return
    }
    await lagring.lagre({ regler, tekster }, grunnlag)
  }

  const sett = <K extends keyof ThcRegelsett>(felt: K, verdi: ThcRegelsett[K]) =>
    setRegler((r) => ({ ...r, [felt]: verdi }))
  /**
   * Teller hver gang et nivå eller en margin legges til eller fjernes. Feltene
   * holder teksten sin selv, så de settes opp på nytt fra tallene da.
   */
  const [omforminger, setOmforminger] = useState(0)
  const omform = <K extends keyof ThcRegelsett>(felt: K, verdi: ThcRegelsett[K]) => {
    sett(felt, verdi)
    setOmforminger((n) => n + 1)
  }

  return (
    <form
      className="redigering regelredigering"
      aria-labelledby={tittel}
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        void lagre()
      }}
      noValidate
    >
      <p id={tittel} className="redigering__tittel">
        Rediger: Fortolkningsreglene for THC-syre i urin
      </p>

      <fieldset className="regelredigering__gruppe">
        <legend>Konsentrasjonsnivåer</legend>
        {regler.konsentrasjonsnivaer.map((niva, i) => (
          <Nivaredigering
            key={`${omforminger}-${i}`}
            niva={niva}
            nummer={i + 1}
            laveste={i === 0}
            onEndre={(ny) =>
              sett(
                'konsentrasjonsnivaer',
                regler.konsentrasjonsnivaer.map((n, j) => (j === i ? ny : n)),
              )
            }
            onFjern={
              regler.konsentrasjonsnivaer.length > 1 && i > 0
                ? () =>
                    omform(
                      'konsentrasjonsnivaer',
                      regler.konsentrasjonsnivaer.filter((_, j) => j !== i),
                    )
                : undefined
            }
          />
        ))}
        <div className="redigeringsrad">
          <Button
            variant="subtle"
            className="redigeringsknapp"
            onClick={() =>
              omform('konsentrasjonsnivaer', [
                ...regler.konsentrasjonsnivaer,
                { navn: '', nedre: NaN, nylig_inntak: false },
              ])
            }
          >
            Legg til nivå
          </Button>
        </div>
      </fieldset>

      <fieldset className="regelredigering__gruppe">
        <legend>Sikkerhetsmargin</legend>
        <div className="feltrad">
          {regler.sikkerhetsmarginer.map((m, i) => (
            <Tallinndata
              key={`${omforminger}-${i}`}
              merke={`Margin ${i + 1} (%)`}
              verdi={m.margin}
              skala={100}
              onEndre={(margin) =>
                setRegler((r) => ({
                  ...r,
                  sikkerhetsmarginer: r.sikkerhetsmarginer.map((n, j) =>
                    j === i ? { margin, z: Number.isFinite(margin) ? normalkvantil(1 - margin) : NaN } : n,
                  ),
                  // Standarden følger marginen den står på.
                  standard_sikkerhetsmargin:
                    r.standard_sikkerhetsmargin === m.margin ? margin : r.standard_sikkerhetsmargin,
                }))
              }
            />
          ))}
          <Valgfelt
            merke="Standard"
            verdi={String(regler.sikkerhetsmarginer.findIndex((m) => m.margin === regler.standard_sikkerhetsmargin))}
            valg={[
              { verdi: '-1', tekst: 'Velg' },
              ...regler.sikkerhetsmarginer.map((m, i) => ({
                verdi: String(i),
                tekst: Number.isFinite(m.margin) ? marginmerke(m.margin) : `Margin ${i + 1}`,
              })),
            ]}
            onEndre={(v) => {
              const valgt = regler.sikkerhetsmarginer[Number(v)]
              if (valgt) sett('standard_sikkerhetsmargin', valgt.margin)
            }}
          />
        </div>
        <p className="felt__hjelp">50 % betyr ingen margin. Marginene står stigende.</p>
        <div className="redigeringsrad">
          <Button
            variant="subtle"
            className="redigeringsknapp"
            onClick={() => omform('sikkerhetsmarginer', [...regler.sikkerhetsmarginer, { margin: NaN, z: NaN }])}
          >
            Legg til margin
          </Button>
          {regler.sikkerhetsmarginer.length > 1 && (
            <Button
              variant="subtle"
              className="redigeringsknapp"
              onClick={() => omform('sikkerhetsmarginer', regler.sikkerhetsmarginer.slice(0, -1))}
            >
              Fjern den siste marginen
            </Button>
          )}
        </div>
      </fieldset>

      <fieldset className="regelredigering__gruppe">
        <legend>Måleusikkerhet</legend>
        <div className="feltrad">
          <Tallinndata
            merke="CV for THC-syre (%)"
            verdi={regler.maleusikkerhet.cv_thc}
            skala={100}
            onEndre={(cv_thc) => sett('maleusikkerhet', { ...regler.maleusikkerhet, cv_thc })}
          />
          <Tallinndata
            merke="CV for kreatinin (%)"
            verdi={regler.maleusikkerhet.cv_kreatinin}
            skala={100}
            onEndre={(cv_kreatinin) => sett('maleusikkerhet', { ...regler.maleusikkerhet, cv_kreatinin })}
          />
          <Tallinndata
            merke="Faktor under cut-off"
            verdi={regler.maleusikkerhet.faktor_under_cutoff}
            onEndre={(faktor_under_cutoff) => sett('maleusikkerhet', { ...regler.maleusikkerhet, faktor_under_cutoff })}
          />
        </div>
      </fieldset>

      <fieldset className="regelredigering__gruppe">
        <legend>Kurvene som avgjør konklusjonen</legend>
        <Bruksmonsterredigering
          navn="Kronisk bruk"
          monster={regler.bruksmonstre.kronisk}
          onEndre={(kronisk) => sett('bruksmonstre', { ...regler.bruksmonstre, kronisk })}
        />
        <Bruksmonsterredigering
          navn="Enkeltinntak"
          monster={regler.bruksmonstre.ikke_kronisk}
          onEndre={(ikke_kronisk) => sett('bruksmonstre', { ...regler.bruksmonstre, ikke_kronisk })}
        />
        <div className="feltrad">
          <Tallinndata
            merke="Varsel ved mer enn (dager mellom prøvene)"
            verdi={regler.varsel_dager_mellom}
            onEndre={(dager) => sett('varsel_dager_mellom', dager)}
          />
          <Tallinndata
            merke="Kort tid ved færre enn (dager mellom prøvene)"
            verdi={regler.kort_tid_dager}
            onEndre={(dager) => sett('kort_tid_dager', dager)}
          />
        </div>
        <p className="felt__hjelp">
          Ved kort tid vises et banner, og brukeren kan velge at prøvene ikke vurderes mot hverandre. 3 betyr
          samme dag, 1 eller 2 dager.
        </p>
      </fieldset>

      <fieldset className="regelredigering__gruppe">
        <legend>Utskillelseskurvene</legend>
        <p className="felt__hjelp">Kurvene er låst og kan bare endres i koden.</p>
        <dl className="regler__grenser">
          {THC_KURVEROLLER.map((rolle) => {
            const kurve = regler.kurver[rolle]
            return (
              <div key={rolle} className="regler__grense">
                <dt>Den {KURVEFARGE[rolle]} kurven</dt>
                <dd>
                  {kurve.navn}: {THC_KURVEFELT.map((felt) => `${felt} ${tallSomFelt(kurve[felt])}`).join(' · ')}
                </dd>
              </div>
            )
          })}
          <div className="regler__grense">
            <dt>Konverteringsfaktor</dt>
            <dd>{tallSomFelt(regler.konverteringsfaktor)}</dd>
          </div>
        </dl>
      </fieldset>

      <Thckommentarredigering
        regler={regler}
        tekster={tekster}
        onTekst={(nokkel, tekst) => setTekster((t) => ({ ...t, [nokkel]: tekst }))}
        onSporsmalsetning={(nokler) => sett('med_sporsmalsetning', nokler)}
      />

      {utkastfeil.length > 0 ? (
        <div className="sidevarsel" role="alert">
          <p>Dette må rettes før utkastet kan lagres:</p>
          <ul className="mangelliste">
            {utkastfeil.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      ) : (
        modell && <Thcsimulator modell={modell} />
      )}

      {lagring.feil && (
        <p className="skjemafeil" role="alert">
          {lagring.feil}
        </p>
      )}
      {lagring.konflikt && (
        <Lagringskonflikt
          nyeste={lagring.konflikt.nyeste}
          sammenlign={(nyeste) => ({
            revisjon: nyeste.regelsett.revisjon,
            deres: thcUtgavefelter(nyeste),
            mine: thcUtkastfelter({ regler, tekster }),
          })}
          onSammenlign={lagring.sammenlign}
          onLagreLikevel={(nyeste) => void lagre(nyeste)}
          onForkast={onAvbryt}
          lagrer={lagring.lagrer}
        />
      )}
      <Oppsummeringsfelt verdi={lagring.oppsummering} onEndre={lagring.setOppsummering} />
      <div className="skjema__knapper">
        <Button variant="subtle" onClick={onAvbryt}>
          Avbryt
        </Button>
        <Button
          type="submit"
          disabled={lagring.lagrer || utkastfeil.length > 0 || lagring.konflikt !== null}
        >
          {lagring.lagrer ? 'Lagrer …' : 'Lagre utkast'}
        </Button>
      </div>
    </form>
  )
}

function Nivaredigering({
  niva,
  nummer,
  laveste,
  onEndre,
  onFjern,
}: {
  niva: ThcKonsentrasjonsniva
  nummer: number
  laveste: boolean
  onEndre: (niva: ThcKonsentrasjonsniva) => void
  onFjern?: () => void
}) {
  const id = useId()
  return (
    <div className="feltrad">
      <div className="felt">
        <label className="felt__merkelapp" htmlFor={id}>
          Nivå {nummer}
        </label>
        <input
          id={id}
          className="felt__inndata"
          value={niva.navn}
          onChange={(e) => onEndre({ ...niva, navn: e.target.value })}
        />
      </div>
      {!laveste && (
        <Tallinndata
          merke={`Nivå ${nummer} fra og med (IRCAK)`}
          verdi={niva.nedre ?? NaN}
          onEndre={(nedre) => onEndre({ ...niva, nedre })}
        />
      )}
      <label className="avkryssing">
        <input
          type="checkbox"
          checked={niva.nylig_inntak}
          onChange={(e) => onEndre({ ...niva, nylig_inntak: e.target.checked })}
        />
        Tyder på nylig inntak
      </label>
      {onFjern && (
        <Button variant="subtle" className="redigeringsknapp" onClick={onFjern}>
          Fjern nivå {nummer}
        </Button>
      )}
    </div>
  )
}

const KURVEVALG = THC_KURVEROLLER.map((rolle) => ({ verdi: rolle, tekst: `Den ${KURVEFARGE[rolle]}` }))

function Bruksmonsterredigering({
  navn,
  monster,
  onEndre,
}: {
  navn: string
  monster: ThcBruksmonster
  onEndre: (monster: ThcBruksmonster) => void
}) {
  return (
    <div className="feltrad">
      <Valgfelt
        merke={`${navn}: kan ikke fastslås over`}
        verdi={monster.vanskelig_over}
        valg={KURVEVALG}
        onEndre={(v) => onEndre({ ...monster, vanskelig_over: v as ThcKurverolle })}
      />
      <Valgfelt
        merke={`${navn}: nytt inntak over`}
        verdi={monster.nytt_inntak_over}
        valg={KURVEVALG}
        onEndre={(v) => onEndre({ ...monster, nytt_inntak_over: v as ThcKurverolle })}
      />
    </div>
  )
}

/**
 * Et tallfelt for en verdi i regelsettet. Teksten står slik den skrives;
 * tallet går videre bare når det kan leses, ellers som NaN, som kontrollen
 * melder. Et felt som ikke røres, sender ingenting, så det lagrede tallet
 * står urørt helt ned til siste siffer.
 */
function Tallinndata({
  merke,
  verdi,
  skala = 1,
  onEndre,
}: {
  merke: string
  verdi: number
  /** 100 for et felt som viser en andel som prosent. */
  skala?: number
  onEndre: (verdi: number) => void
}) {
  const id = useId()
  // Tallet selv endres ikke før feltet gjør det.
  const [tekst, setTekst] = useState(() => tallSomFelt(verdi, skala))
  return (
    <div className="felt">
      <label className="felt__merkelapp" htmlFor={id}>
        {merke}
      </label>
      <Tallfelt
        id={id}
        className="felt__inndata regelredigering__tall"
        value={tekst}
        onChange={(t) => {
          setTekst(t)
          const tall = lesTallfelt(t)
          onEndre(typeof tall === 'number' ? tall / skala : NaN)
        }}
      />
    </div>
  )
}
