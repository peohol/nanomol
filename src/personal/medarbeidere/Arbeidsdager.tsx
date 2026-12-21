import { addDays } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { useId, useState, type ReactNode } from 'react'
import { Button } from '../../components/Button'
import { Ikon } from '../../components/ikon/Ikon'
import { skjemastatus, useSkjemavakt } from '../../hooks/navigasjonsvakt'
import { useBevart } from '../../oppdatering/Bevaring'
import { kortDato } from '../datoer'
import { Bekreftelseskrav, settOppstart, settSlutt } from '../kommandoer'
import { oppstart, periodestart, slutt, type Innstillinger, type Medarbeider, type Medarbeidergrunnlag } from './modell'

interface Felles {
  fagmiljo: string
  medarbeider: Medarbeider
  grunnlag: Medarbeidergrunnlag
  arbeider: boolean
  onLagre: (endring: () => Promise<Innstillinger>) => Promise<boolean>
}

/** Kommandoen som setter, flytter eller fjerner (`null`) datoen. */
type Sett = (fagmiljo: string, medarbeider: string, dato: string | null, revisjon: number, bekreftet: Bekreftelseskrav['fjernes'] | null) => Promise<Innstillinger>

/**
 * Den første arbeidsdagen for en som er lagt inn før hen begynner (#1067).
 * Før den står medarbeideren skravert i kalenderen («Ikke begynt») og regnes
 * ikke med; det som alt er lagt inn fra i dag til dagen før, fjernes.
 */
export function Oppstart(props: Felles) {
  const { medarbeider: m, grunnlag } = props
  const naa = oppstart(m)
  return (
    <Arbeidsdag
      {...props}
      nokkel="oppstart"
      tittel="Første arbeidsdag"
      liste="Oppstartsdato"
      fjern="Fjern oppstartsdatoen"
      dato={naa?.dato ?? null}
      linje={naa && `Lagt til ${kortDato(naa.lagtTil)}, ${naa.dato > grunnlag.iDag ? 'begynner' : 'begynte'} ${kortDato(naa.dato)}`}
      // Tidligst dagen etter at medarbeideren ble lagt til, og ikke etter siste arbeidsdag.
      tidligst={addDays(naa?.lagtTil ?? periodestart(m), 1)}
      senest={slutt(m)}
      sett={settOppstart}
      hjelp="For en nyansatt som er lagt inn før hen begynner. Dagene før står skravert i kalenderen som «Ikke begynt», uten vakter. Er noe alt lagt inn der, fjernes det, og du får se hva det er og må bekrefte før datoen lagres."
    />
  )
}

/**
 * Den siste arbeidsdagen for en som slutter (#1237). Etter den står
 * medarbeideren skravert i kalenderen («Sluttet») og kan ikke få vakter eller
 * statuser; det som alt er lagt inn fra dagen etter, fjernes, og gjentakelsene
 * slutter. Medlemskapet varer, så datoen kan fjernes, og da er dagene med igjen.
 */
export function Slutt(props: Felles) {
  const { medarbeider: m, grunnlag } = props
  const naa = slutt(m)
  return (
    <Arbeidsdag
      {...props}
      nokkel="slutt"
      tittel="Siste arbeidsdag"
      liste="Sluttdato"
      fjern="Fjern sluttdatoen"
      dato={naa}
      linje={naa && `${naa >= grunnlag.iDag ? 'Slutter' : 'Sluttet'} ${kortDato(naa)}`}
      // Tidligst første arbeidsdag.
      tidligst={oppstart(m)?.dato ?? periodestart(m)}
      senest={null}
      sett={settSlutt}
      hjelp="For en som slutter. Dagene etter står skravert i kalenderen som «Sluttet», uten vakter eller statuser. Er noe alt lagt inn der, fjernes det, og gjentakelser stopper på datoen; du får se hva som fjernes og må bekrefte før datoen lagres. Fjerner du datoen, er dagene med i kalenderen igjen."
    />
  )
}

/**
 * En arbeidsdag som avgrenser når medarbeideren er med i kalenderen.
 * Databasen avgjør reglene; feilen derfra vises. Fjerner datoen noe, lagres
 * den ikke før det er bekreftet (#1157): databasen svarer med hva som
 * fjernes, og det vises her med «Bekreft og fjern».
 */
function Arbeidsdag({
  fagmiljo,
  medarbeider: m,
  arbeider,
  onLagre,
  nokkel,
  tittel,
  liste,
  fjern,
  dato: naa,
  linje,
  tidligst,
  senest,
  sett: kommando,
  hjelp,
}: Felles & {
  nokkel: string
  tittel: string
  /** Navnet på lista med den lagrede datoen. */
  liste: string
  /** Navnet på knappen som fjerner datoen. */
  fjern: string
  dato: IsoDate | null
  linje: ReactNode
  tidligst: IsoDate
  senest: IsoDate | null
  sett: Sett
  hjelp: string
}) {
  const id = useId()
  // Uten en lagret dato står feltet tomt: en forhåndsutfylt dato ser ut som en lagret verdi (#1111).
  const [dato, setDato] = useBevart(`personal-${nokkel}-${m.id}`, naa ?? '')
  /** Datoen som venter på bekreftelse, med det databasen sa at den fjerner. */
  const [krav, setKrav] = useState<{ dato: string | null; krav: Bekreftelseskrav } | null>(null)
  // Fanen spør før den lukkes mens en ny dato er fylt ut og ikke satt (#941).
  useSkjemavakt(() => skjemastatus(dato !== '' && dato !== naa))
  const sett = (ny: string | null, bekreftet: Bekreftelseskrav['fjernes'] | null = null) => {
    setKrav(null)
    const lagret = onLagre(() =>
      kommando(fagmiljo, m.id, ny, m.revisjon, bekreftet).catch((e: unknown) => {
        if (e instanceof Bekreftelseskrav) setKrav({ dato: ny, krav: e })
        throw e
      }),
    )
    // Er datoen fjernet, tømmes feltet, så det ikke står igjen som en ny dato som ikke er satt.
    if (ny === null) void lagret.then((ok) => ok && setDato(''))
    return lagret
  }

  return (
    <section className="personalvaktandel" aria-labelledby={`${id}-tittel`}>
      <h3 id={`${id}-tittel`} className="personalvaktandel__hode">
        <span>{tittel}</span>
        {naa && <strong>{kortDato(naa)}</strong>}
      </h3>
      {naa && (
        <ul className="personalvaktandel__liste" aria-label={liste}>
          <li>
            <span>{linje}</span>
            <Button variant="kant" icon={<Ikon navn="trash" />} disabled={arbeider} onClick={() => void sett(null)} aria-label={fjern}>
              Fjern
            </Button>
          </li>
        </ul>
      )}
      <form
        className="personalvaktandel__rad"
        aria-label={tittel}
        onSubmit={(e) => {
          e.preventDefault()
          void sett(dato)
        }}
      >
        <label className="felt">
          <span className="felt__merkelapp">{naa ? 'Ny dato' : 'Dato'}</span>
          <input
            className="felt__inndata"
            type="date"
            min={tidligst}
            max={senest ?? undefined}
            required
            value={dato}
            aria-describedby={`${id}-hjelp`}
            onChange={(e) => {
              setDato(e.target.value)
              setKrav(null)
            }}
          />
        </label>
        <Button type="submit" variant="kant" disabled={arbeider || !dato || dato === naa}>
          Sett
        </Button>
      </form>
      {krav && (
        <div className="notis notis--handling" role="alert" data-bekreft={nokkel}>
          <p>{krav.krav.message}</p>
          <Button variant="kant" disabled={arbeider} onClick={() => void sett(krav.dato, krav.krav.fjernes)}>
            Bekreft og fjern
          </Button>
          <Button variant="subtle" disabled={arbeider} onClick={() => setKrav(null)}>
            Avbryt
          </Button>
        </div>
      )}
      <p className="felt__hjelp" id={`${id}-hjelp`}>
        {hjelp}
      </p>
    </section>
  )
}
