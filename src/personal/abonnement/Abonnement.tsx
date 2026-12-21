/**
 * «Abonner på kalender» (#993, docs/personal-kalenderabonnement.md): et vindu
 * der medarbeideren lager et personlig abonnement på egne vakter, egne
 * statuser og felles aktiviteter som gjelder hen, får lenken til
 * kalenderappen, endrer hva som er med, lager en ny lenke eller avslutter.
 *
 * Inngangene er «Abonner på kalender» under filtrene i kalenderen og i «Mine
 * vakter». Begge finnes bare med funksjonen `personal-kalenderabonnement` i
 * fagmiljøet; databasen kontrollerer det samme ved hvert kall.
 *
 * Lenken (den hemmelige nøkkelen) står bare i minnet her, i vinduet der den
 * nettopp ble laget: databasen har bare SHA-256 av den, og den lagres aldri i
 * nettleseren. Har brukeren mistet den, lager hen en ny.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { STANDARDVALG, medStatusvalg, statustypeValgt, valgbareStatuser, type Abonnementsvalg } from '@delt/personal/kalenderabonnement'
import type { RuleSet } from '@delt/personal/types'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { Button, Knappelenke } from '../../components/Button'
import { Details } from '../../components/Details'
import { Ikon } from '../../components/ikon/Ikon'
import { Modallag } from '../../components/Modallag'
import { Trinnbryter } from '../../components/Trinnbryter'
import { skjemastatus, useSkjemavakt } from '../../hooks/navigasjonsvakt'
import { useClipboard } from '../../hooks/useClipboard'
import { ABONNEMENTSFUNKSJON, AKTIVITETSFUNKSJON } from '../../personaltilgang'
import { Kalenderfeil } from '../kalender/api'
import { KIkon, StatusIkon } from '../kalender/deler'
import { abonnementslenke, avsluttAbonnement, hentAbonnement, lagreAbonnement, webcallenke, type Abonnementsstatus } from './api'
import './abonnement.css'

export const OPPDATERINGSTEKST = 'Kalenderen oppdateres automatisk. Det kan ta flere timer før endringer vises i kalenderappen din. Sjekk alltid Nanomol ved endringer på kort varsel.'
export const PERSONVERNTEKST =
  'Lenken er personlig: alle som har den, kan se det som står i abonnementet. Del den ikke med andre. Avslutter du abonnementet, slutter lenken å virke med en gang, men det kalenderappen alt har hentet, blir liggende der til du fjerner kalenderen.'

type App = 'outlook' | 'google' | 'apple'

/** Kort veiledning per kalenderapp, med Outlook først (OUS). */
const VEILEDNING: Record<App, { navn: string; steg: string[] }> = {
  outlook: {
    navn: 'Outlook',
    steg: [
      'Kopier lenken over.',
      'Åpne Outlook på nett (outlook.office.com) eller nye Outlook, gå til Kalender, velg «Legg til kalender» og så «Abonner fra nettet».',
      'Lim inn lenken, gi kalenderen et navn og bekreft. Den kommer da også i Outlook på PC-en og mobilen.',
      'Klassisk Outlook på jobb-PC-en kan være sperret for å legge den til selv, så bruk Outlook på nett.',
    ],
  },
  google: {
    navn: 'Google',
    steg: [
      'Kopier lenken over.',
      'Åpne Google Kalender i nettleseren på PC (det går ikke i mobilappen).',
      'Trykk + ved «Andre kalendere» og velg «Fra nettadresse».',
      'Lim inn lenken og trykk «Legg til kalender». Den kommer også i mobilappen etterpå.',
    ],
  },
  apple: {
    navn: 'Apple',
    steg: [
      'Trykk «Åpne i kalenderappen» over, og bekreft abonnementet.',
      'Eller på iPhone: Innstillinger → Kalender → Kontoer → Legg til konto → Annet → «Legg til abonnert kalender», og lim inn lenken.',
      'På Mac: Kalender → Arkiv → «Nytt kalenderabonnement», og lim inn lenken.',
    ],
  },
}

const KLOKKE = new Intl.DateTimeFormat('nb-NO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const tidspunkt = (iso: string) => KLOKKE.format(new Date(iso))

/** «Abonner på kalender», som en filterpille i kalenderen eller en knapp i «Min plan». Uten funksjonen: ingenting. */
export function Abonnementsknapp({ fagmiljo, regler, form = 'pille' }: { fagmiljo: string; regler: RuleSet | null; form?: 'pille' | 'knapp' }) {
  const rettigheter = useRettigheter()
  const [apen, settApen] = useState(false)
  if (!harFunksjon(rettigheter, ABONNEMENTSFUNKSJON, fagmiljo) || !regler) return null
  const aktiviteter = harFunksjon(rettigheter, AKTIVITETSFUNKSJON, fagmiljo)
  return (
    <>
      {form === 'pille' ? (
        <button type="button" className="filterpille" aria-haspopup="dialog" onClick={() => settApen(true)}>
          <KIkon navn="kalender" /> Abonner på kalender
        </button>
      ) : (
        <Button variant="kant" icon={<Ikon navn="kalender" />} aria-haspopup="dialog" onClick={() => settApen(true)}>
          Abonner på kalender
        </Button>
      )}
      {apen ? <Abonnementsvindu fagmiljo={fagmiljo} regler={regler} aktiviteter={aktiviteter} onLukk={() => settApen(false)} /> : null}
    </>
  )
}

type Tilstand = { status: 'laster' } | { status: 'feil'; melding: string } | ({ status: 'klar' } & Abonnementsstatus)

const feiltekst = (e: unknown) => (e instanceof Error && /^\p{Lu}/u.test(e.message) ? e.message : 'Noe gikk galt. Prøv igjen.')
const like = (a: Abonnementsvalg, b: Abonnementsvalg) => JSON.stringify(a) === JSON.stringify(b)

export function Abonnementsvindu({ fagmiljo, regler, aktiviteter, onLukk }: { fagmiljo: string; regler: RuleSet; aktiviteter: boolean; onLukk: () => void }) {
  const [tilstand, settTilstand] = useState<Tilstand>({ status: 'laster' })
  const [valg, settValg] = useState<Abonnementsvalg>(STANDARDVALG)
  // Nøkkelen vises bare så lenge den er lenken abonnementet har (en ny lenke fra et annet vindu erstatter den).
  const [ny, settNy] = useState<{ nokkel: string; lenkeLaget: string } | null>(null)
  const [bekreft, settBekreft] = useState<'ny' | 'avslutt' | null>(null)
  const [arbeider, settArbeider] = useState(false)
  const [feil, settFeil] = useState<string | null>(null)
  const [melding, settMelding] = useState<string | null>(null)

  const hent = useCallback(() => {
    settTilstand({ status: 'laster' })
    hentAbonnement(fagmiljo).then(
      (s) => {
        settTilstand({ status: 'klar', ...s })
        settValg(s.abonnement?.valg ?? STANDARDVALG)
      },
      (e) => settTilstand({ status: 'feil', melding: feiltekst(e) }),
    )
  }, [fagmiljo])
  useEffect(hent, [hent])

  const abonnement = tilstand.status === 'klar' ? tilstand.abonnement : null
  const nokkel = ny && abonnement?.lenkeLaget === ny.lenkeLaget ? ny.nokkel : null
  // Uten aktivitetene i fagmiljøet står valget som det er lagret, men teller ikke som noe å abonnere på.
  const ingenting = !valg.vakter && !valg.statuser && !(aktiviteter && valg.aktiviteter)
  const endret = abonnement ? !like(abonnement.valg, valg) : true
  // Fanen spør før den lukkes mens valgene er endret og ikke lagret, eller noe lagres (#941). Uten abonnement teller bare valg som avviker fra standarden.
  useSkjemavakt(skjemastatus(!like(abonnement?.valg ?? STANDARDVALG, valg), arbeider))

  const utfor = async (arbeid: () => Promise<void>) => {
    settArbeider(true)
    settFeil(null)
    settMelding(null)
    try {
      await arbeid()
    } catch (e) {
      settFeil(feiltekst(e))
      // Endret i et annet vindu: hent det som gjelder nå, så brukeren ser det før hen lagrer igjen.
      if (e instanceof Kalenderfeil && e.konflikt) hent()
    } finally {
      settArbeider(false)
      settBekreft(null)
    }
  }
  const lagre = (nyLenke: boolean) =>
    utfor(async () => {
      const forste = !abonnement
      const svar = await lagreAbonnement(fagmiljo, valg, nyLenke, abonnement)
      settTilstand((t) => (t.status === 'klar' ? { ...t, abonnement: svar.abonnement } : t))
      settValg(svar.abonnement.valg)
      if (svar.nokkel) settNy({ nokkel: svar.nokkel, lenkeLaget: svar.abonnement.lenkeLaget })
      settMelding(forste ? null : nyLenke ? 'Den gamle lenken virker ikke lenger. Legg til den nye i kalenderappen.' : 'Endringene er lagret. Lenken er den samme.')
    })
  const avslutt = () =>
    utfor(async () => {
      await avsluttAbonnement(fagmiljo)
      settTilstand((t) => (t.status === 'klar' ? { ...t, abonnement: null } : t))
      settValg(STANDARDVALG)
      settMelding('Abonnementet er avsluttet, og lenken virker ikke lenger. Fjern kalenderen i kalenderappen.')
    })

  const fot =
    tilstand.status === 'klar' && tilstand.medarbeider ? (
      <div className="abonnement__fot">
        <Button variant="subtle" onClick={onLukk}>
          {nokkel || abonnement ? 'Ferdig' : 'Avbryt'}
        </Button>
        {!abonnement ? (
          <Button variant="primary" disabled={arbeider || ingenting} onClick={() => void lagre(false)}>
            Opprett abonnement
          </Button>
        ) : endret ? (
          <Button variant="primary" disabled={arbeider || ingenting} onClick={() => void lagre(false)}>
            Lagre endringene
          </Button>
        ) : null}
      </div>
    ) : undefined

  return (
    <Modallag apen tittel="Abonner på kalender" ikon="kalender" onLukk={onLukk} ark fot={fot} autofokus=".abonnement__lenkefelt, .abonnement input[type=checkbox]">
      <div className="abonnement" aria-busy={tilstand.status === 'laster' || arbeider}>
        {tilstand.status === 'laster' ? (
          <p role="status">Henter abonnementet …</p>
        ) : tilstand.status === 'feil' ? (
          <div className="abonnement__del">
            <p className="skjemafeil" role="alert">
              {tilstand.melding}
            </p>
            <div>
              <Button variant="kant" onClick={hent}>
                Prøv igjen
              </Button>
            </div>
          </div>
        ) : !tilstand.medarbeider ? (
          <p>Du er ikke medarbeider i kalenderen, så det er ingenting å abonnere på.</p>
        ) : (
          <>
            <p className="abonnement__ingress">Vis kalenderen din fra Nanomol i Outlook, Google Kalender eller Apple Kalender.</p>
            {nokkel ? <Lenke nokkel={nokkel} /> : abonnement ? <Status sistHentet={abonnement.sistHentet} lenkeLaget={abonnement.lenkeLaget} /> : null}
            {melding ? (
              <p className="notis" role="status">
                {melding}
              </p>
            ) : null}
            <Valgskjema valg={valg} settValg={settValg} regler={regler} aktiviteter={aktiviteter} />
            {ingenting ? <p className="abonnement__dempet">Velg minst én ting å abonnere på.</p> : null}
            {feil ? (
              <p className="skjemafeil" role="alert">
                {feil}
              </p>
            ) : null}
            {abonnement ? (
              <Handlinger bekreft={bekreft} settBekreft={settBekreft} arbeider={arbeider} nyLenke={() => void lagre(true)} avslutt={() => void avslutt()} />
            ) : (
              <p className="abonnement__dempet">{PERSONVERNTEKST}</p>
            )}
            <p className="abonnement__dempet">{OPPDATERINGSTEKST}</p>
          </>
        )}
      </div>
    </Modallag>
  )
}

/** Hva abonnementet tar med: de tre hovedvalgene og, under «Tilpass statuser», hver statustype. */
function Valgskjema({ valg, settValg, regler, aktiviteter }: { valg: Abonnementsvalg; settValg: (v: Abonnementsvalg) => void; regler: RuleSet; aktiviteter: boolean }) {
  const statuser = useMemo(() => valgbareStatuser(regler), [regler])
  const overskrift = useId()
  const sett = (del: Partial<Abonnementsvalg>) => settValg({ ...valg, ...del })
  return (
    <fieldset className="abonnement__valg" aria-labelledby={overskrift}>
      <legend id={overskrift} className="abonnement__overskrift">
        Hva vil du abonnere på?
      </legend>
      <label className="avkryssing avkryssing--felt">
        <input type="checkbox" checked={valg.vakter} onChange={(e) => sett({ vakter: e.target.checked })} /> Mine vakter
      </label>
      <label className="avkryssing avkryssing--felt">
        <input type="checkbox" checked={valg.statuser} onChange={(e) => sett({ statuser: e.target.checked })} /> Mine øvrige statuser
      </label>
      {aktiviteter ? (
        <label className="avkryssing avkryssing--felt">
          <input type="checkbox" checked={valg.aktiviteter} onChange={(e) => sett({ aktiviteter: e.target.checked })} /> Felles aktiviteter som gjelder meg
        </label>
      ) : null}
      {valg.statuser && statuser.length ? (
        <Details summary="Tilpass statuser">
          <div className="abonnement__statuser">
            {statuser.map((s) => (
              <label key={s.id} className="avkryssing avkryssing--felt">
                <input type="checkbox" checked={statustypeValgt(valg, s)} onChange={(e) => settValg(medStatusvalg(valg, s, e.target.checked))} />
                <StatusIkon def={s} /> {s.name}
              </label>
            ))}
          </div>
        </Details>
      ) : null}
    </fieldset>
  )
}

/** Den nye lenken, bare nå: kopier, åpne i kalenderappen, og veiledningen per app. */
function Lenke({ nokkel }: { nokkel: string }) {
  const lenke = abonnementslenke(nokkel)
  const kopier = useClipboard()
  const [kopiert, settKopiert] = useState<boolean | null>(null)
  const [app, settApp] = useState<App>('outlook')
  const felt = useId()
  return (
    <section className="abonnement__del" aria-labelledby={felt}>
      <label id={felt} htmlFor={`${felt}-lenke`} className="abonnement__overskrift">
        Din personlige lenke
      </label>
      <div className="abonnement__lenke">
        <input id={`${felt}-lenke`} className="inndatafelt abonnement__lenkefelt" readOnly value={lenke} onFocus={(e) => e.currentTarget.select()} spellCheck={false} />
        <Button variant="primary" icon={<Ikon navn={kopiert ? 'done' : 'copy'} />} onClick={() => void kopier(lenke).then(settKopiert)}>
          {kopiert ? 'Kopiert' : 'Kopier'}
        </Button>
      </div>
      {kopiert === false ? <p className="skjemafeil">Fikk ikke tilgang til utklippstavlen. Kopier lenken manuelt.</p> : null}
      <p className="notis">Lenken vises bare nå. Kopier den og legg den til i kalenderappen før du lukker.</p>
      <div>
        <Knappelenke variant="kant" href={webcallenke(lenke)} icon={<Ikon navn="ext" />}>
          Åpne i kalenderappen
        </Knappelenke>
      </div>
      <Trinnbryter<App>
        etikett="Kalenderapp"
        valg={(Object.keys(VEILEDNING) as App[]).map((a) => ({ verdi: a, merke: VEILEDNING[a].navn, navn: VEILEDNING[a].navn }))}
        verdi={app}
        onVelg={settApp}
      />
      <ol className="abonnement__veiledning">
        {VEILEDNING[app].steg.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <p className="abonnement__dempet">Hendelsene vises som ledig tid og har ingen påminnelser. {PERSONVERNTEKST}</p>
    </section>
  )
}

/** Abonnementet som finnes: om en kalenderapp har hentet det. Lenken kan ikke vises igjen. */
function Status({ sistHentet, lenkeLaget }: { sistHentet: string | null; lenkeLaget: string }) {
  return (
    <div className="abonnement__del">
      <p className="abonnement__aktiv">
        <Ikon navn="done" /> Abonnementet er aktivt.
      </p>
      <p className="abonnement__dempet">
        {sistHentet ? `Sist hentet av en kalenderapp ${tidspunkt(sistHentet)}.` : `Ingen kalenderapp har hentet det siden lenken ble laget ${tidspunkt(lenkeLaget)}.`} Lenken vises bare da den lages. Har du mistet den, lag en
        ny.
      </p>
    </div>
  )
}

function Handlinger({
  bekreft,
  settBekreft,
  arbeider,
  nyLenke,
  avslutt,
}: {
  bekreft: 'ny' | 'avslutt' | null
  settBekreft: (b: 'ny' | 'avslutt' | null) => void
  arbeider: boolean
  nyLenke: () => void
  avslutt: () => void
}) {
  if (bekreft) {
    return (
      <div className="notis notis--handling" role="group" aria-label={bekreft === 'ny' ? 'Lag ny lenke' : 'Avslutt abonnementet'}>
        <p>
          {bekreft === 'ny'
            ? 'Den gamle lenken slutter å virke med en gang, og du må legge til den nye i kalenderappen. Valgene dine beholdes.'
            : 'Lenken slutter å virke med en gang. Det kalenderappen alt har hentet, blir liggende der til du fjerner kalenderen.'}
        </p>
        <Button variant="subtle" onClick={() => settBekreft(null)}>
          Avbryt
        </Button>
        <Button variant="primary" disabled={arbeider} onClick={bekreft === 'ny' ? nyLenke : avslutt}>
          {bekreft === 'ny' ? 'Lag ny lenke' : 'Avslutt abonnementet'}
        </Button>
      </div>
    )
  }
  return (
    <div className="abonnement__handlinger">
      <Button variant="kant" icon={<Ikon navn="rotate" />} disabled={arbeider} onClick={() => settBekreft('ny')}>
        Lag ny lenke
      </Button>
      <Button variant="kant" icon={<Ikon navn="trash" />} disabled={arbeider} onClick={() => settBekreft('avslutt')}>
        Avslutt abonnementet
      </Button>
    </div>
  )
}
