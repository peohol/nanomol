/**
 * Bannerne om svar på ferieønsker øverst på forsiden (#1045, docs/personal.md
 * §6.6, docs/personal-design.md «Ferie»), registrert i
 * `src/forside/beskjeder.ts` med funksjonen `personal-ferie`.
 *
 * Ett kompakt banner per beslutning, bare med det som er nytt for
 * medarbeideren. Gjelder banneret ett ønske, sier det datoene (Peder
 * 20.12.2026, #1160): «Ferieønsket ditt 16.–17. feb. er godkjent.»,
 * «Ferieønsket ditt 30. des.–3. jan. er avvist.». Flere ønsker står med
 * antallet: «Tre ferieønsker er godkjent.». Ingen forklaring i selve
 * banneret. «Vis i kalenderen» åpner dagen når det er ett ønske, og viser
 * ellers periodene som lenker til hver. × kvitterer for beskjedene
 * (lagret på tvers av enheter) uten å røre kalenderen; den avviste
 * markeringen står i kalenderen til medarbeideren sletter den, og da
 * forsvinner beskjeden om den også (databasen gir bare aktuelle beskjeder).
 *
 * Bannerne hentes på nytt når fanen blir synlig igjen, jevnlig, og når
 * dørklokken `feriekalender` ringer. En feil ved hentingen viser ingenting:
 * bannerne er et tillegg, og kalenderen og varselet sier det samme.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { statusAvArt } from '@delt/personal/ferie'
import { datospenn } from '@delt/personal/forlop'
import type { IsoDate } from '@delt/personal/types'
import { personaladresse } from '../../domain/rute'
import type { Beskjedprops } from '../../forside/beskjeder'
import { useJevnligSjekk } from '../../hooks/useJevnligSjekk'
import { KIkon, KIkonknapp, Knapp } from '../kalender/deler'
import { abonnerKalender, ringingen } from '../kalender/klokke'
import { hentFeriebeskjeder, kvitterFeriebeskjeder, type Feriebeskjed, type Feriebeskjeder as Svar } from './api'
import './feriebeskjeder.css'

const ORD = ['null', 'ett', 'to', 'tre', 'fire', 'fem', 'seks', 'sju', 'åtte', 'ni', 'ti', 'elleve', 'tolv']

/** «Tre ferieønsker», med stor forbokstav; over tolv med tall. */
const antall = (n: number, hva: string) => {
  const ord = ORD[n] ?? String(n)
  return `${ord.charAt(0).toUpperCase()}${ord.slice(1)} ${hva}`
}

const UTFALL: Record<Feriebeskjed['beslutning'], string> = { godkjent: 'godkjent', avvist: 'avvist' }

/**
 * Teksten i banneret: datoene når det gjelder ett ønske, ellers antallet
 * (#1160). Fravær med en annen status leder behandler, heter det statusen
 * heter: «Avspasering 5. jan. er godkjent.», og er det med blant flere,
 * «Tre fraværsperioder er godkjent.» (#1236).
 */
export function beskjedtekst(
  beslutning: Feriebeskjed['beslutning'],
  beskjeder: readonly (Pick<Feriebeskjed, 'fra' | 'til'> & Partial<Pick<Feriebeskjed, 'art' | 'navn'>>)[],
  iDag: IsoDate,
): string {
  const [ene] = beskjeder
  const annet = (b: Partial<Pick<Feriebeskjed, 'art'>>) => !!b.art && !!statusAvArt(b.art)
  const hva =
    beskjeder.length === 1 && ene
      ? `${annet(ene) ? (ene.navn ?? 'Fraværet ditt') : 'Ferieønsket ditt'} ${datospenn(ene.fra, ene.til, iDag)}`
      : antall(beskjeder.length, beskjeder.some(annet) ? 'fraværsperioder' : 'ferieønsker')
  return `${hva} er ${UTFALL[beslutning]}.`
}

const BESLUTNINGER = ['godkjent', 'avvist'] as const

export function Feriebeskjeder({ fagmiljo }: Beskjedprops) {
  const [svar, settSvar] = useState<Svar | null>(null)
  // Beskjedene som er kvittert her, eller er på vei: de vises ikke, heller ikke fra en henting som var ute imens.
  const [kvittert, settKvittert] = useState<ReadonlySet<string>>(new Set())
  const siste = useRef(0)
  const hent = useCallback(() => {
    const nr = (siste.current += 1)
    hentFeriebeskjeder(fagmiljo.id).then(
      (s) => nr === siste.current && settSvar(s),
      () => {},
    )
  }, [fagmiljo.id])
  // Ferske mens forsiden står åpen: når fanen blir synlig igjen (også en kvittering på en annen enhet), jevnlig, og
  // når dørklokken sier at godkjenningene eller avslagene er endret (et nytt vedtak, en slettet markering).
  useJevnligSjekk(hent)
  useEffect(() => {
    const stopp = abonnerKalender(fagmiljo.id, {
      vedRinging: (_n, rad) => {
        if (ringingen(rad).slag === 'feriekalender') hent()
      },
      vedStatus: (status) => {
        if (status === 'tilkoblet') hent()
      },
    })
    return () => {
      stopp()
      siste.current += 1
    }
  }, [fagmiljo.id, hent])

  const viste = svar?.beskjeder.filter((b) => !kvittert.has(b.id)) ?? []
  if (!svar || !viste.length) return null
  // × fjerner med en gang; lykkes ikke kvitteringen, kommer beskjedene tilbake.
  const kvitter = (beskjeder: readonly Feriebeskjed[]) => {
    const ider = beskjeder.map((b) => b.id)
    settKvittert((k) => new Set([...k, ...ider]))
    kvitterFeriebeskjeder(fagmiljo.id, ider).catch(() => settKvittert((k) => new Set([...k].filter((x) => !ider.includes(x)))))
  }
  return (
    <>
      {BESLUTNINGER.map((beslutning) => {
        const beskjeder = viste.filter((b) => b.beslutning === beslutning)
        return beskjeder.length ? (
          <Banner key={beslutning} beslutning={beslutning} beskjeder={beskjeder} fagmiljo={fagmiljo.id} iDag={svar.iDag} onKvitter={() => kvitter(beskjeder)} />
        ) : null
      })}
    </>
  )
}

function Banner({
  beslutning,
  beskjeder,
  fagmiljo,
  iDag,
  onKvitter,
}: {
  beslutning: Feriebeskjed['beslutning']
  beskjeder: readonly Feriebeskjed[]
  fagmiljo: string
  iDag: IsoDate
  onKvitter: () => void
}) {
  const [apen, settApen] = useState(false)
  const listeId = useId()
  const tekst = beskjedtekst(beslutning, beskjeder, iDag)
  const [forste] = beskjeder
  return (
    <section className={`feriebeskjed feriebeskjed--${beslutning}`} aria-label="Svar på ferieønsker">
      <div className="feriebeskjed__linje">
        <KIkon navn={beslutning === 'godkjent' ? 'yes' : 'advarsel'} className="feriebeskjed__ikon" />
        <p className="feriebeskjed__tekst">{tekst}</p>
        {beskjeder.length === 1 && forste ? (
          <a className="feriebeskjed__vis" href={personaladresse('kalender', forste.fra, fagmiljo)}>
            Vis i kalenderen
          </a>
        ) : (
          <Knapp variant="subtle" className="feriebeskjed__vis" aria-expanded={apen} aria-controls={listeId} onClick={() => settApen((a) => !a)}>
            Vis i kalenderen
          </Knapp>
        )}
        <KIkonknapp ikon="close" etikett={`Lukk: ${tekst}`} className="feriebeskjed__lukk" onClick={onKvitter} />
      </div>
      {apen && beskjeder.length > 1 ? (
        <ul className="feriebeskjed__perioder" id={listeId}>
          {beskjeder.map((b) => (
            <li key={b.id}>
              <a href={personaladresse('kalender', b.fra, fagmiljo)}>{datospenn(b.fra, b.til, iDag)}</a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
