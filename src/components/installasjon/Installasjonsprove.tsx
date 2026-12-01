import { Fragment, useEffect, useState, useSyncExternalStore } from 'react'
import { useSystemarkitekt } from '../../auth/systemrolle'
import { installasjonsvakt, manifestadresse, visningsmodus, VISNINGSMODUSER, type Installasjonsvakt } from '../../installasjon/installasjonsvakt'
import { kontrollerManifest, type Manifestkontroll } from '../../installasjon/manifestkontroll'
import { Button } from '../Button'
import { Modallag } from '../Modallag'
import { lyttEtterInstallasjonsprove } from './installasjonsvisning'
import '../../styles/installasjon.css'

const klokkeslett = (iso: string) => new Date(iso).toLocaleTimeString('nb-NO')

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
  const adresse = manifestadresse(document)
  const [manifest, setManifest] = useState<Manifestkontroll | null>(null)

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
          <dt>Manifest</dt>
          <dd>{adresse ?? 'Ingen manifestlenke i siden'}</dd>
          {manifest && (
            <>
              <dt>Henting</dt>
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
