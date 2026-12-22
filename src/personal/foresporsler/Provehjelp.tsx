/**
 * Prøvehjelpen for vaktforespørslene i «Min plan» (#1242, docs/personal.md
 * §6.7, «Prøving»): i et testmiljø kan en systemarkitekt la tiden gå frem til
 * svarfristen eller sluttfristen, så videresendingen, utløpet og beskjedene
 * kan prøves uten å vente i dager; for et bytte med en som har fri, til hen
 * er tilbake og varsles («Hopp til varslingen», #1258). For en forespørsel en har sendt, står
 * også hvem som har den nå (`testmottaker`, bare fra et testmiljø), så den
 * som prøver vet hvem hen skal vise som. Databasen avviser hoppet overalt
 * ellers, og appen viser hjelpen bare for systemarkitekter i et testmiljø
 * (`testmiljo`).
 */
import { useState } from 'react'
import { Knapp } from '../kalender/deler'
import { hoppTilFristen, type Hopp } from './api'
import { hentPaNytt } from './lager'
import type { Vaktforesporsel } from './modell'

const FRISTER: { til: Hopp; tekst: string }[] = [
  { til: 'varsling', tekst: 'Hopp til varslingen' },
  { til: 'svarfrist', tekst: 'Hopp til svarfristen' },
  { til: 'sluttfrist', tekst: 'Hopp til sluttfristen' },
]

export function Provehjelp({ fagmiljo, f }: { fagmiljo: string; f: Vaktforesporsel }) {
  const mottaker = f.testmottaker?.navn
  const [arbeider, settArbeider] = useState(false)
  const [feil, settFeil] = useState<string | null>(null)
  const hopp = async (til: Hopp) => {
    settArbeider(true)
    settFeil(null)
    try {
      await hoppTilFristen(fagmiljo, f.id, til)
      await hentPaNytt(fagmiljo)
    } catch (e) {
      settFeil(e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.')
    } finally {
      settArbeider(false)
    }
  }
  return (
    <div className="vfprove" role="group" aria-label="Prøvehjelp i testmiljøet">
      <span className="vfprove__etikett">Testmiljø</span>
      {mottaker ? (
        <span className="vfprove__mottaker">
          Spurt{f.varsling ? '' : ' nå'}: {mottaker}. Vis som hen for å svare.
        </span>
      ) : null}
      {/* Svarfristen løper ikke før kollegaen er varslet, og da er det ingen varsling å hoppe til. */}
      {FRISTER.filter((x) => x.til !== (f.varsling ? 'svarfrist' : 'varsling')).map((x) => (
        <Knapp key={x.til} variant="subtle" disabled={arbeider} onClick={() => void hopp(x.til)}>
          {x.tekst}
        </Knapp>
      ))}
      {feil ? (
        <span className="vfprove__feil" role="alert">
          {feil}
        </span>
      ) : null}
    </div>
  )
}
