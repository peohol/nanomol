/**
 * Den felles dialogen for gjentakelser (docs/personal-aktiviteter.md §2.1,
 * §9.2): brukes av medarbeiderstatusene og de felles aktivitetene.
 *
 * - `Gjentavelger`: nedtrekkslisten «Gjenta» i en editor, med hurtigvalgene
 *   og «Tilpasset …», som åpner `Gjentadialog`.
 * - `Gjentadialog`: regelen i detalj, med en kort oppsummering og de første
 *   datoene før lagring. En ugyldig eller tom regel kan ikke lagres.
 * - `Gjentavalg`: feltene alene, kontrollert av den som bruker dem.
 *
 * Utkastet tas vare på ved en oppdatering av appen (`useBevart`).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { addDays, formatDateNo } from '@delt/personal/dates'
import { bareSiste, erHverDag, GJENTAKELSE, kanVelgeSiste, UKEDAGER, ukedagsnavnIManeden, type Gjentakelse } from '@delt/personal/gjentakelse'
import type { IsoDate } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { Trinnbryter } from '../../components/Trinnbryter'
import { skjemastatus, useSkjemavakt, utkastEndret } from '../../hooks/navigasjonsvakt'
import { useBevart } from '../../oppdatering/Bevaring'
import { KIkon, Knapp } from '../kalender/deler'
import { Datofelt } from '../Datofelt'
import { forhandsvalg, sammeRegel, utkastFra, vurder, type Dagslag, type Gjentautkast } from './utkast'
import './gjentakelse.css'

const FREKVENSER = [
  { verdi: 'dag', en: 'dag', flere: 'dager' },
  { verdi: 'uke', en: 'uke', flere: 'uker' },
  { verdi: 'maned', en: 'måned', flere: 'måneder' },
  { verdi: 'ar', en: 'år', flere: 'år' },
] as const

/** «9.12.», med året når det er et annet enn startens («3.1.2027»). */
const kortDato = (d: IsoDate, start: IsoDate) =>
  `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}.${d.slice(0, 4) === start.slice(0, 4) ? '' : d.slice(0, 4)}`

export function Gjentavalg({
  start,
  utkast,
  onEndre,
  kreverStart,
  dagslag,
}: {
  start: IsoDate
  utkast: Gjentautkast
  onEndre: (u: Gjentautkast) => void
  kreverStart?: boolean
  dagslag?: Dagslag
}) {
  const id = useId()
  const v = useMemo(() => vurder(start, utkast, 5, kreverStart, dagslag), [start, utkast, kreverStart, dagslag])
  const endre = (endring: Partial<Gjentautkast>) => onEndre({ ...utkast, ...endring })
  const flertall = utkast.intervall.trim() !== '1'
  const dag = Number(start.slice(8, 10))
  return (
    <div className="gjenta">
      <div className="gjenta__rad gjenta__hver">
        <label className="gjenta__merke" htmlFor={`${id}-intervall`}>
          Gjentas hver
        </label>
        <input
          id={`${id}-intervall`}
          className="felt__inndata gjenta__tall"
          data-sifre="2"
          inputMode="numeric"
          autoComplete="off"
          value={utkast.intervall}
          aria-label="Intervall"
          onChange={(e) => endre({ intervall: e.target.value.replace(/[^\d]/g, '').slice(0, String(GJENTAKELSE.intervall).length) })}
        />
        <Trinnbryter
          etikett="Enhet"
          valg={FREKVENSER.map((f) => ({ verdi: f.verdi, merke: flertall ? f.flere : f.en }))}
          verdi={utkast.frekvens}
          onVelg={(frekvens) => endre({ frekvens })}
        />
      </div>

      {utkast.frekvens === 'uke' ? (
        <fieldset className="gjenta__ukedager">
          <legend className="gjenta__merke">På</legend>
          {UKEDAGER.map((navn, i) => {
            const nr = i + 1
            const valgt = utkast.ukedager.includes(nr)
            return (
              <button
                key={navn}
                type="button"
                className="gjenta__ukedag"
                aria-pressed={valgt}
                aria-label={navn}
                title={navn}
                onClick={() => endre({ ukedager: valgt ? utkast.ukedager.filter((x) => x !== nr) : [...utkast.ukedager, nr].sort((a, b) => a - b) })}
              >
                {navn.slice(0, 1).toUpperCase()}
              </button>
            )
          })}
        </fieldset>
      ) : null}

      {utkast.frekvens === 'maned' ? (
        <div className="gjenta__rad">
          <select
            className="felt__inndata"
            aria-label="Hvilken dag i måneden"
            value={utkast.manedsvalg === 'dato' ? 'dato' : utkast.siste ? 'siste' : 'ukedag'}
            onChange={(e) => endre({ manedsvalg: e.target.value === 'dato' ? 'dato' : 'ukedag', siste: e.target.value === 'siste' })}
          >
            <option value="dato">Hver måned den {dag}.</option>
            {!bareSiste(start) ? <option value="ukedag">Hver måned {ukedagsnavnIManeden(start, false)}</option> : null}
            {kanVelgeSiste(start) ? <option value="siste">Hver måned {ukedagsnavnIManeden(start, true)}</option> : null}
          </select>
        </div>
      ) : null}

      <fieldset className="gjenta__slutt">
        <legend className="gjenta__merke">Slutter</legend>
        <label className="gjenta__valg">
          <input type="radio" name={`${id}-slutt`} checked={utkast.slutt === 'aldri'} onChange={() => endre({ slutt: 'aldri' })} />
          Aldri
        </label>
        <div className="gjenta__valg">
          <input
            id={`${id}-slutt-dato`}
            type="radio"
            name={`${id}-slutt`}
            aria-label="Til og med en dato"
            checked={utkast.slutt === 'dato'}
            onChange={() => endre({ slutt: 'dato', sluttdato: utkast.sluttdato || addDays(start, 30) })}
          />
          <label htmlFor={`${id}-slutt-dato`}>Til og med</label>
          <Datofelt
            aria-label="Sluttdato"
            min={start}
            max={GJENTAKELSE.siste}
            disabled={utkast.slutt !== 'dato'}
            value={utkast.sluttdato}
            onChange={(e) => endre({ sluttdato: e.target.value })}
          />
        </div>
        <div className="gjenta__valg">
          <input
            id={`${id}-slutt-antall`}
            type="radio"
            name={`${id}-slutt`}
            aria-label="Etter et antall ganger"
            checked={utkast.slutt === 'antall'}
            onChange={() => endre({ slutt: 'antall' })}
          />
          <label htmlFor={`${id}-slutt-antall`}>Etter</label>
          <input
            className="felt__inndata gjenta__tall"
            data-sifre="3"
            inputMode="numeric"
            autoComplete="off"
            aria-label="Antall ganger"
            disabled={utkast.slutt !== 'antall'}
            value={utkast.antall}
            onChange={(e) => endre({ antall: e.target.value.replace(/[^\d]/g, '').slice(0, String(GJENTAKELSE.antall).length) })}
          />
          <span>ganger</span>
        </div>
      </fieldset>

      {/* «Hver dag» gjelder alle dager; ellers går en gjentakelse bare på arbeidsdager til dette er valgt (#1159). */}
      {erHverDag(v.regel) ? null : (
        <div className="gjenta__fridager">
          <label className="gjenta__valg">
            <input type="checkbox" checked={v.regel.fridager === true} onChange={(e) => endre({ fridager: e.target.checked })} />
            Også på fridager
          </label>
          <p className="gjenta__hjelp">Ellers hoppes helligdager og andre fridager over.</p>
        </div>
      )}

      <div className="gjenta__vurdering" aria-live="polite">
        {v.feil ? (
          <p className="gjenta__feil" role="alert">
            {v.feil}
          </p>
        ) : (
          <>
            <p className="gjenta__oppsummering">{v.oppsummering}</p>
            <p className="gjenta__datoer">
              {v.forste.length ? `Første datoer: ${v.forste.map((d) => kortDato(d, start)).join(', ')}` : 'Ingen datoer: alle er fridager.'}
              {v.forste.length === 5 ? ' …' : ''}
            </p>
            {v.startenErIkkeMed && v.forste.length ? <p className="gjenta__merknad">{formatDateNo(start)} er ikke med, fordi den ikke følger regelen.</p> : null}
          </>
        )}
      </div>
    </div>
  )
}

export interface GjentadialogProps {
  apen: boolean
  /** Navnet utkastet tas vare på under ved en oppdatering av appen. */
  navn: string
  start: IsoDate
  regel: Gjentakelse | null
  onLagre: (regel: Gjentakelse) => void
  onLukk: () => void
  /** Regelen må ha `start` som første dato (en gjentakende status, #752). */
  kreverStart?: boolean
  /** Fagmiljøets arbeidskalender, så datoene vises uten fridagene som hoppes over (#1159). */
  dagslag?: Dagslag
}

/**
 * Fokuset tilbake dit det sto da dialogen åpnet («Gjenta» i editoren eller
 * «Gjenta …» i statusboblen). Dialogen fjernes i stedet for å lukkes, og da
 * gir ikke nettleseren fokuset tilbake selv.
 */
function useFokusTilbake() {
  // Tas ved første tegning, før laget selv flytter fokuset inn i dialogen.
  const [fra] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null))
  useEffect(() => {
    return () => {
      requestAnimationFrame(() => {
        if (fra?.isConnected && !fra.closest('[inert]')) fra.focus()
      })
    }
  }, [fra])
}

/** «Tilpasset gjentakelse»: regelen i detalj, lagres bare når den er gyldig. */
export function Gjentadialog({ apen, ...props }: GjentadialogProps) {
  return apen ? <Dialoginnhold {...props} /> : null
}

function Dialoginnhold({ navn, start, regel, onLagre, onLukk, kreverStart, dagslag }: Omit<GjentadialogProps, 'apen'>) {
  const [utkast, settUtkast] = useBevart<Gjentautkast>(`gjenta/${navn}`, () => utkastFra(start, regel))
  useFokusTilbake()
  const v = vurder(start, utkast, 5, kreverStart, dagslag)
  // Fanen spør før den lukkes mens regelen er endret og ikke tatt i bruk (#941).
  useSkjemavakt(() => skjemastatus(utkastEndret(utkast, utkastFra(start, regel))))
  return (
    <Modallag
      apen
      tittel="Tilpasset gjentakelse"
      ikon="kalender"
      onLukk={onLukk}
      fot={
        <div className="gjenta__knapper">
          <Knapp variant="subtle" onClick={onLukk}>
            Avbryt
          </Knapp>
          <Knapp variant="primary" disabled={!!v.feil} onClick={() => !v.feil && onLagre(v.regel)}>
            Ferdig
          </Knapp>
        </div>
      }
    >
      <Gjentavalg start={start} utkast={utkast} onEndre={settUtkast} kreverStart={kreverStart} dagslag={dagslag} />
    </Modallag>
  )
}

export interface GjentavelgerProps {
  /** Navnet dialogens utkast tas vare på under. */
  navn: string
  start: IsoDate
  regel: Gjentakelse | null
  /** Datoen `regel` telles fra, når det ikke er `start` (en serie som endres med den samme regelen). */
  regelStart?: IsoDate
  onEndre: (regel: Gjentakelse | null) => void
  disabled?: boolean
  /** Bare ikonet foran listen (navnet for skjermlesere), som i statusboblen (#752). */
  kompakt?: boolean
  /** Bare regler med `start` som første dato: hurtigvalgene og «Tilpasset …» (en gjentakende status, #752). */
  kreverStart?: boolean
  /**
   * Der `onEndre` lagrer med en gang: et valg tastaturet blar seg til, står
   * ubekreftet til brukeren trykker Enter eller «Lagre» (#1110, A4-04).
   */
  bekreftTastatur?: boolean
  /** Fagmiljøets arbeidskalender (`Dagslag`): hurtigvalgene og datoene følger fridagene (#1159). */
  dagslag?: Dagslag
}

/** Tastene som bekrefter et valg i en liste; alle andre taster blar eller søker i den. */
const BEKREFTER: ReadonlySet<string> = new Set(['Enter', ' '])

/**
 * Nedtrekkslisten «Gjenta» med hurtigvalgene for startdatoen og «Tilpasset …».
 * En regel som ikke er et hurtigvalg, står som eget valg med oppsummeringen.
 *
 * En lukket liste bytter valg for hver piltast. Med `bekreftTastatur` gir
 * derfor bare pekeren, Enter og mellomrom et valg med en gang; det tastaturet
 * blar seg til, vises i listen med «Lagre» ved siden av, og gjelder først når
 * det er bekreftet.
 */
export function Gjentavelger({ navn, start, regel, regelStart = start, onEndre, disabled, kompakt, kreverStart, bekreftTastatur, dagslag }: GjentavelgerProps) {
  const id = useId()
  // Åpen dialog tas vare på ved en oppdatering av appen, som utkastet i den.
  const [tilpasset, settTilpasset] = useBevart(`gjenta/${navn}/tilpasset`, false)
  const valg = useMemo(() => forhandsvalg(start, kreverStart, dagslag), [start, kreverStart, dagslag])
  const treff = valg.find((v) => sammeRegel(v.regel, regel))
  const egen = !treff && regel ? vurder(regelStart, utkastFra(regelStart, regel), 5, false, dagslag) : null
  /** Valget som gjelder. */
  const staar = treff?.id ?? 'egen'
  /** Valget tastaturet har bladd seg til uten at det er bekreftet. */
  const [ubekreftet, settUbekreftet] = useState<string | null>(null)
  /** Om det siste som skjedde i listen, var en tast som blar. */
  const blar = useRef(false)
  // Regelen er endret utenfra (lagret, eller en annen dag): det ubekreftete gjelder ikke lenger.
  useEffect(() => settUbekreftet(null), [staar, start])
  const velg = (valgt: string) => {
    settUbekreftet(null)
    if (valgt === staar) return
    if (valgt === 'tilpasset') return settTilpasset(true)
    onEndre(valg.find((v) => v.id === valgt)?.regel ?? null)
  }
  return (
    <div className={kompakt ? 'gjenta__velger gjenta__velger--kompakt' : 'felt gjenta__velger'}>
      <label className={kompakt ? 'kun-skjermleser' : 'felt__merkelapp'} htmlFor={`${id}-gjenta`}>
        Gjenta
      </label>
      {kompakt ? <KIkon navn="gjenta" /> : null}
      <select
        id={`${id}-gjenta`}
        className="felt__inndata"
        disabled={disabled}
        value={ubekreftet ?? staar}
        onPointerDown={() => (blar.current = false)}
        onKeyDown={(e) => {
          blar.current = !BEKREFTER.has(e.key)
          if (e.key !== 'Enter' || ubekreftet === null) return
          e.preventDefault()
          velg(ubekreftet)
        }}
        onChange={(e) => {
          const valgt = e.target.value
          if (bekreftTastatur && blar.current) return settUbekreftet(valgt === staar ? null : valgt)
          // Listen står på regelen, ikke på «Tilpasset …», så den kan velges igjen etter at dialogen er avbrutt.
          if (valgt === 'tilpasset') e.target.value = staar
          velg(valgt)
        }}
      >
        {valg.map((v) => (
          <option key={v.id} value={v.id}>
            {v.tekst}
          </option>
        ))}
        {egen ? <option value="egen">{egen.oppsummering ?? egen.feil}</option> : null}
        <option value="tilpasset">Tilpasset …</option>
      </select>
      {ubekreftet !== null ? (
        <Knapp variant="primary" disabled={disabled} onClick={() => velg(ubekreftet)}>
          {ubekreftet === 'tilpasset' ? 'Velg' : 'Lagre'}
        </Knapp>
      ) : null}
      <Gjentadialog
        apen={tilpasset}
        navn={navn}
        start={start}
        regel={regel}
        kreverStart={kreverStart}
        dagslag={dagslag}
        onLukk={() => settTilpasset(false)}
        onLagre={(r) => {
          settTilpasset(false)
          onEndre(r)
        }}
      />
    </div>
  )
}
