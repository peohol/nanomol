import { STANDARD_FAGMILJOIKON } from '../../auth/fagmiljoikon'
import { velgArbeidsfagmiljo, type Rettigheter } from '../../auth/rettigheter'
import { Ikon } from '../ikon/Ikon'
import { useFagmiljobytte } from '../konto/useFagmiljobytte'
import { Menyvalg, Nedtrekksmeny } from './Nedtrekksmeny'

export interface FagmiljomenyProps {
  /** Velger fagmiljøet og gir rettighetene etter byttet; som standard i databasen (`velgArbeidsfagmiljo`). */
  velg?: (fagmiljo: string) => Promise<Rettigheter>
}

/**
 * Fagmiljøet brukeren arbeider i (arbeidsfagmiljøet), med ikon og navn i
 * toppmenyen til venstre for kontoen, og menyen som bytter det. Det eneste
 * stedet appen viser og bytter fagmiljøet: sidene skriver det ikke øverst.
 *
 * Bare for den som har noe å velge (`kanVelgeArbeidsfagmiljo`): den som bare
 * er med i ett fagmiljø, trenger ikke å minnes på det, og ser ingenting her.
 * En systemarkitekt ser også fagmiljøene hen ikke er medlem av, merket «Ikke
 * medlem»; valget gjør hen ikke til medlem. Navnet står bare når toppmenyen
 * har plass (ikke i trinnet `kompakt` eller på smale flater); da er knappen
 * bare ikonet, med navnet som tooltip.
 */
export function Fagmiljomeny({ velg = velgArbeidsfagmiljo }: FagmiljomenyProps) {
  const { gjeldende, velgbare, kanVelge, erMedlem, bytter, feil, bytt } = useFagmiljobytte(velg)
  if (!kanVelge) return null
  const navn = gjeldende?.navn ?? 'Velg fagmiljø'

  return (
    <Nedtrekksmeny
      className="fagmiljomeny"
      etikett="Bytt fagmiljø"
      lag="fagmiljovalg"
      knapp={{
        ikon: gjeldende?.ikon ?? STANDARD_FAGMILJOIKON,
        etikett: `Fagmiljø: ${gjeldende?.navn ?? 'ikke valgt'}`,
        className: 'fagmiljomeny__knapp',
        innhold: (
          <>
            <Ikon navn={gjeldende?.ikon ?? STANDARD_FAGMILJOIKON} storrelse="ui" />
            <span className="fagmiljomeny__navn" aria-hidden="true">
              {navn}
            </span>
          </>
        ),
      }}
    >
      {(lukk) => (
        <>
          <ul className="nedtrekk__valg" aria-label="Fagmiljøet du arbeider i">
            {velgbare.map((f) => (
              <li key={f.id}>
                <Menyvalg
                  ikon={f.id === gjeldende?.id ? 'done' : f.ikon}
                  tekst={f.navn}
                  aktiv={f.id === gjeldende?.id}
                  hint={bytter === f.id ? 'Bytter …' : erMedlem(f) ? undefined : 'Ikke medlem'}
                  onClick={() => void bytt(f).then((byttet) => byttet && lukk())}
                />
              </li>
            ))}
          </ul>
          {feil && (
            <p className="skjemafeil fagmiljomeny__feil" role="alert">
              Fagmiljøet ble ikke byttet. Prøv igjen.
            </p>
          )}
          <p className="fagmiljomeny__merknad">Fortolkningen følger fagmiljøet. Fagsidene og gruppene dine er de samme.</p>
        </>
      )}
    </Nedtrekksmeny>
  )
}
