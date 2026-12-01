import { Fragment, useEffect, useState, useSyncExternalStore } from 'react'
import { useSystemarkitekt } from '../../auth/systemrolle'
import { hodet, installasjonsvakt, manifestadresse, visningsmodus, VISNINGSMODUSER, type Installasjonsvakt } from '../../installasjon/installasjonsvakt'
import { kontrollerManifest, type Manifestkontroll } from '../../installasjon/manifestkontroll'
import { kontrollerSiden, type Sidekontroll } from '../../installasjon/sidekontroll'
import { Button } from '../Button'
import { Modallag } from '../Modallag'
import { lyttEtterInstallasjonsprove } from './installasjonsvisning'
import '../../styles/installasjon.css'

const klokkeslett = (iso: string) => new Date(iso).toLocaleTimeString('nb-NO')

/** Hvordan siden ble lastet: navigeringstypen, bytene som kom over nettet og protokollen. */
function lasting(): string {
  const n = performance.getEntriesByType?.('navigation')[0] as (PerformanceNavigationTiming & { deliveryType?: string }) | undefined
  if (!n) return 'Ukjent'
  const fra = n.deliveryType ? `, levert: ${n.deliveryType}` : ''
  return `${n.type}, ${n.transferSize} byte over nettet, ${n.nextHopProtocol || 'ukjent protokoll'}${fra}`
}

/** Visningsmodusen nå, oppdatert når den skifter (som når appen installeres og åpnes). */
function useVisningsmodus() {
  const [modus, setModus] = useState(() => visningsmodus(window))
  useEffect(() => {
    const sporringer = VISNINGSMODUSER.map((m) => window.matchMedia(`(display-mode: ${m})`))
    const oppdater = () => setModus(visningsmodus(window))
    for (const s of sporringer) s.addEventListener('change', oppdater)
    return () => {
      for (const s of sporringer) s.removeEventListener('change', oppdater)
    }
  }, [])
  return modus
}

export interface InstallasjonsproveProps {
  /** For testene; ellers appens vakt, som lytter fra oppstarten. */
  vakt?: Installasjonsvakt
}

/**
 * Midlertidig installasjonsprøve for systemarkitektene (Issue #673,
 * docs/installasjon.md): knappen «Installer OUSFAR», som bare åpner Chromes
 * egen installasjonsdialog når Chrome har sendt `beforeinstallprompt`, og det
 * som trengs for å forstå utfallet. Åpnes fra hovedmenyen under Apputvikling.
 */
export function Installasjonsprove({ vakt = installasjonsvakt }: InstallasjonsproveProps) {
  const systemarkitekt = useSystemarkitekt()
  const [apen, setApen] = useState(false)
  useEffect(() => lyttEtterInstallasjonsprove(() => setApen(true)), [])
  return apen && systemarkitekt ? <Provevindu vakt={vakt} onLukk={() => setApen(false)} /> : null
}

function Provevindu({ vakt, onLukk }: { vakt: Installasjonsvakt; onLukk: () => void }) {
  const status = useSyncExternalStore(vakt.lytt, vakt.les)
  const modus = useVisningsmodus()
  const lenke = manifestadresse(document)
  const sideadresse = `${location.origin}${location.pathname}`
  const [side, setSide] = useState<Sidekontroll | null>(null)
  const [manifest, setManifest] = useState<Manifestkontroll | null>(null)
  // Uten lenke i siden her kontrolleres manifestet siden fra serveren oppgir.
  const adresse = lenke ?? side?.manifestlenke ?? null

  useEffect(() => {
    let gjelder = true
    void kontrollerSiden(sideadresse).then((k) => gjelder && setSide(k))
    return () => {
      gjelder = false
    }
  }, [sideadresse])

  useEffect(() => {
    if (!adresse) return
    let gjelder = true
    void kontrollerManifest(adresse).then((k) => gjelder && setManifest(k))
    return () => {
      gjelder = false
    }
  }, [adresse])

  return (
    <Modallag apen tittel="Installer OUSFAR" ikon="phone" onLukk={onLukk}>
      <div className="installasjonsprove">
        <p className="installasjonsprove__merknad">
          Midlertidig prøve, bare for systemarkitekter. Knappen åpner Chromes egen installasjonsdialog, og bare når Chrome har sendt
          beforeinstallprompt. Uteblir hendelsen, betyr det ikke nødvendigvis at manifestet er feil: Chrome sender den heller ikke når appen
          alt er installert, eller når den selv har bestemt seg for ikke å tilby installasjon nå.
        </p>

        <div>
          <Button disabled={!status.kanInstallere} onClick={() => void vakt.installer()}>
            Installer OUSFAR
          </Button>
        </div>

        <dl className="installasjonsprove__fakta">
          <dt>beforeinstallprompt</dt>
          <dd>
            {status.hendelseMottatt
              ? `Mottatt kl. ${klokkeslett(status.hendelseMottatt)}${status.kanInstallere ? '' : ' (brukt)'}`
              : 'Ikke mottatt'}
          </dd>
          <dt>appinstalled</dt>
          <dd>{status.installert ? `Mottatt kl. ${klokkeslett(status.installert)}` : 'Ikke mottatt'}</dd>
          <dt>Visningsmodus</dt>
          <dd>{modus}</dd>
          <dt>Manifest i siden</dt>
          <dd>{lenke ?? 'Ingen manifestlenke i siden'}</dd>
          <dt>Ved oppstart</dt>
          <dd>{status.manifestVedOppstart === undefined ? 'Ukjent' : (status.manifestVedOppstart ?? 'Ingen manifestlenke')}</dd>
          <dt>Hodet</dt>
          <dd>{hodet(document)}</dd>
          <dt>Adresse</dt>
          <dd>{location.href}</dd>
          <dt>Lasting</dt>
          <dd>{lasting()}</dd>
          {side && (
            <>
              <dt>Fra serveren</dt>
              <dd>
                {side.status === null ? 'Kom ikke fram' : `HTTP ${side.status}, ${side.manifestlenke ? `med manifestlenke ${side.manifestlenke}` : 'uten manifestlenke'}`}
                {side.feil ? `: ${side.feil}` : ''}
                {side.veien ? ` (${side.veien})` : ''}
              </dd>
              <dt>Hodet fra serveren</dt>
              <dd>{side.hode || '(tomt)'}</dd>
            </>
          )}
          {manifest && (
            <>
              <dt>Henting av manifestet</dt>
              <dd>
                {manifest.status === null ? 'Kom ikke fram' : `HTTP ${manifest.status}, ${manifest.innholdstype ?? 'uten innholdstype'}`}
                {manifest.feil ? `: ${manifest.feil}` : ''}
              </dd>
              {Object.entries(manifest.felt).map(([navn, verdi]) => (
                <Fragment key={navn}>
                  <dt>{navn}</dt>
                  <dd>{verdi}</dd>
                </Fragment>
              ))}
            </>
          )}
          <dt>Tjenestearbeider</dt>
          <dd>{navigator.serviceWorker?.controller ? 'Styrer siden' : 'Styrer ikke siden'}</dd>
          <dt>Nettleser</dt>
          <dd>{navigator.userAgent}</dd>
        </dl>

        {status.logg.length > 0 && (
          <ol className="installasjonsprove__logg" aria-label="Forsøk">
            {status.logg.map((l, i) => (
              <li key={i}>
                {klokkeslett(l.tid)}: {l.tekst}
              </li>
            ))}
          </ol>
        )}
      </div>
    </Modallag>
  )
}
