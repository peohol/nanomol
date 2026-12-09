import { useCallback, useEffect, useMemo, useState } from 'react'
import { klient } from '../../auth/klient'
import { kodeagentprompt } from '../../datakilder/prompt'
import {
  lagDatakildeleser,
  medAvvistHenting,
  TOM_DATAKILDESTATUS,
  vurderKilder,
  type Anbefaling,
  type Datakilde,
  type Datakildeleser,
  type Datakildestatus,
  type Kildevurdering,
  type Tilstand,
} from '../../datakilder/status'
import { tidspunkt } from '../../faginnhold/historikk'
import { useClipboard } from '../../hooks/useClipboard'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { Merke, type Merketone } from '../Merke'
import { Modallag } from '../Modallag'
import { Venteindikator } from '../venting/Venteindikator'
import { Ventefelt } from '../venting/Ventefelt'
import '../../styles/datakilder.css'

type Synlig = Exclude<Tilstand, 'stanset'>

const STATUS: Record<Synlig, { tekst: string; tone: Merketone }> = {
  ok: { tekst: 'I orden', tone: 'referanse' },
  feil: { tekst: 'Feil', tone: 'alvorlig' },
  henter: { tekst: 'Henter …', tone: 'noytral' },
  ukjent: { tekst: 'Ukjent', tone: 'noytral' },
}

const ANBEFALING: Record<Anbefaling, string> = {
  hent: 'Prøv å hente på nytt.',
  kodeagent: 'Be en kodeagent om å rette feilen.',
}

/** Hvor ofte statusen leses på nytt mens en planlagt henting pågår, eller etter en lesing som feilet. */
const SJEKK_MENS_HENTER_MS = 15_000

/** Hvor lenge «Prompt kopiert» står før knappen er som før. */
const KVITTERING_MS = 2500

/** En henting serveren avviste før den ble logget (`medAvvistHenting`). */
interface Avvist {
  forrigeId: number | null
  feil: string
  kl: string
}

type Kopiering = { kilde: Datakilde; ok: boolean } | null

const nyesteId = (status: Datakildestatus | null, kilde: Datakilde) =>
  (status?.kjoringer ?? []).reduce<number | null>((maks, k) => (k.kilde === kilde && (maks === null || k.id > maks) ? k.id : maks), null)

/**
 * Datakildene for systemarkitektene, som et enkelt kontrollpanel: ett kort per
 * kilde med status, siste vellykkede henting og «Hent på nytt», og ved feil én
 * anbefalt handling. Anbefales en kodeagent, kopierer «Kopier prompt til
 * kodeagent» en ferdig prompt (`datakilder/prompt.ts`). En stanset kilde skal
 * ikke hentes og vises ikke. Kjøringene, endringene og merknadene logges som
 * før i databasen (`docs/datakilder.md`), men vises ikke her.
 *
 * Tilgangen avgjøres i databasen (`datakilder_status()` og endepunktene er
 * bare for systemarkitektene); dette er bare visningen.
 */
export function Datakilder({ apen, onLukk, leser: egenLeser }: { apen: boolean; onLukk: () => void; leser?: Datakildeleser }) {
  // Klienten lages først når panelet åpnes.
  const leser = useMemo(() => egenLeser ?? (apen ? lagDatakildeleser(klient()) : null), [apen, egenLeser])
  const [status, setStatus] = useState<Datakildestatus | null>(null)
  const [lesefeil, setLesefeil] = useState(false)
  const [henter, setHenter] = useState<ReadonlySet<Datakilde>>(new Set())
  const [avviste, setAvviste] = useState<Partial<Record<Datakilde, Avvist>>>({})
  const [kopiering, setKopiering] = useState<Kopiering>(null)
  /** Telles opp for hver lesing, vellykket eller ikke, så oppfølgingen under planlegges på nytt. */
  const [lesinger, setLesinger] = useState(0)
  const kopier = useClipboard()

  // Endringene vises ikke, så bare én per kilde hentes.
  const les = useCallback(async () => {
    if (!leser) return
    try {
      setStatus(await leser.status(1))
      setLesefeil(false)
    } catch {
      setLesefeil(true)
    } finally {
      setLesinger((n) => n + 1)
    }
  }, [leser])

  useEffect(() => {
    if (!apen) return
    setAvviste({})
    void les()
  }, [apen, les])

  const vurderinger = useMemo(() => {
    if (!status && !lesefeil) return []
    let grunnlag = status ?? TOM_DATAKILDESTATUS
    for (const [kilde, a] of Object.entries(avviste) as [Datakilde, Avvist][]) {
      grunnlag = medAvvistHenting(grunnlag, kilde, a.forrigeId, a.feil, a.kl)
    }
    return vurderKilder(grunnlag).filter((v) => v.tilstand !== 'stanset')
  }, [status, lesefeil, avviste])

  // En planlagt henting som pågår, følges til den er ferdig, og en lesing som
  // feilet, prøves igjen, så et kort brudd ikke blir stående som «Ukjent».
  const planlagtPagar = vurderinger.some((v) => v.tilstand === 'henter' && !henter.has(v.kilde))
  const lesIgjen = planlagtPagar || lesefeil
  useEffect(() => {
    if (!apen || !lesIgjen) return
    const tid = setTimeout(() => void les(), SJEKK_MENS_HENTER_MS)
    return () => clearTimeout(tid)
  }, [apen, lesIgjen, lesinger, les])

  useEffect(() => {
    if (!kopiering) return
    const tid = setTimeout(() => setKopiering(null), KVITTERING_MS)
    return () => clearTimeout(tid)
  }, [kopiering])

  const hent = async (kilde: Datakilde) => {
    if (!leser || henter.has(kilde)) return
    const forrigeId = nyesteId(status, kilde)
    setHenter((h) => new Set(h).add(kilde))
    setAvviste(({ [kilde]: _, ...andre }) => andre)
    let avvist: Avvist | null = null
    try {
      // En henting som feiler i kilden, logges som en kjøring og vises når statusen leses på nytt.
      await leser.hentNa(kilde)
    } catch (e) {
      avvist = { forrigeId, feil: e instanceof Error ? e.message : 'Hentingen feilet.', kl: new Date().toISOString() }
    } finally {
      await les()
      if (avvist) setAvviste((a) => ({ ...a, [kilde]: avvist }))
      setHenter((h) => {
        const neste = new Set(h)
        neste.delete(kilde)
        return neste
      })
    }
  }

  const kopierPrompt = async (v: Kildevurdering) => {
    setKopiering({ kilde: v.kilde, ok: await kopier(kodeagentprompt(v)) })
  }

  return (
    <Modallag apen={apen} tittel="Datakilder" ikon="reset" onLukk={onLukk}>
      {vurderinger.length === 0 ? (
        <Ventefelt tekst="Henter statusen …" />
      ) : (
        <div className="datakilder">
          {vurderinger.map((v) => (
            <Kilde
              key={v.kilde}
              vurdering={v}
              henter={henter.has(v.kilde)}
              kjent={!lesefeil}
              kopiering={kopiering?.kilde === v.kilde ? kopiering.ok : null}
              onHent={() => void hent(v.kilde)}
              onKopier={() => void kopierPrompt(v)}
            />
          ))}
        </div>
      )}
    </Modallag>
  )
}

function Kilde({
  vurdering: v,
  henter,
  kjent,
  kopiering,
  onHent,
  onKopier,
}: {
  vurdering: Kildevurdering
  /** Administratoren har bedt om en henting som ikke er ferdig. */
  henter: boolean
  /** Statusen kunne leses; ellers er alt ukjent. */
  kjent: boolean
  /** Om prompten nettopp ble kopiert (`false`: kopieringen feilet), `null` ellers. */
  kopiering: boolean | null
  onHent: () => void
  onKopier: () => void
}) {
  const tilstand: Synlig = henter ? 'henter' : kjent ? (v.tilstand as Synlig) : 'ukjent'
  const status = STATUS[tilstand]
  const anbefaling = tilstand === 'feil' ? v.anbefaling : null
  const tittel = `datakilde-${v.kilde}`

  return (
    <section className="datakilde" data-tilstand={tilstand} aria-labelledby={tittel}>
      <header className="datakilde__hode">
        <h3 id={tittel} className="datakilde__navn">
          {v.navn}
        </h3>
        <span role="status" className="datakilde__status">
          <Merke
            tone={status.tone}
            ikon={tilstand === 'henter' ? <Venteindikator storrelse="tekst" forsinket /> : <span className="datakilde__prikk" aria-hidden="true" />}
          >
            {status.tekst}
          </Merke>
        </span>
      </header>
      <p className="datakilde__tid">
        <span className="datakilde__etikett">Siste vellykkede henting</span>
        <span>{!kjent ? 'Ukjent' : v.sistVellykketKl ? tidspunkt(v.sistVellykketKl) : 'Aldri'}</span>
      </p>
      {anbefaling && <p className="datakilde__anbefaling">{ANBEFALING[anbefaling]}</p>}
      <div className="datakilde__handlinger">
        {anbefaling === 'kodeagent' && (
          <Button variant="primary" icon={<Ikon navn={kopiering ? 'bInnenfor' : 'copy'} />} aria-describedby={tittel} onClick={onKopier}>
            {kopiering === null ? 'Kopier prompt til kodeagent' : kopiering ? 'Prompt kopiert' : 'Kopieringen feilet'}
          </Button>
        )}
        <Button
          variant={anbefaling === 'hent' ? 'primary' : 'kant'}
          icon={<Ikon navn="reset" />}
          disabled={tilstand === 'henter'}
          aria-describedby={tittel}
          onClick={onHent}
        >
          Hent på nytt
        </Button>
      </div>
    </section>
  )
}
