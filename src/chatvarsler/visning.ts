/**
 * Hvem varslene på enheten kan vise innhold for (docs/chatvarsler.md,
 * «Abonnementet»). Tjenestearbeideren (`public/chatvarsler.js`) leser det
 * for hvert varsel, uten nettet, og viser innholdet bare når kontoen som er
 * logget inn i nettleseren, er den abonnementet hører til. Ellers, og når
 * det ikke kan leses, viser den en fast tekst uten noe om hva varselet gjelder.
 * Så viser enheten aldri en annen kontos opplysninger, heller ikke når
 * nettleseren ikke avslutter abonnementet eller serveren ikke får slettet det.
 *
 * Navnene er de samme i tjenestearbeideren; en test holder dem like.
 */
export const VISNINGSBASE = 'ousfar-varselvisning'
export const VISNINGSTABELL = 'visning'
export const VISNINGSNOKKEL = 'gjeldende'

export interface Visning {
  /** Kontoen som er logget inn i nettleseren. */
  innlogget: string | null
  /** Kontoen abonnementet på enheten hører til. */
  eier: string | null
}

export interface Visningslager {
  /** Fører inn `endring`; `false` når det ikke ble lagret innen fristen. Endringene lagres i den rekkefølgen de kommer. */
  skriv(endring: Partial<Visning>): Promise<boolean>
}

const INGEN: Visning = { innlogget: null, eier: null }

/** Lageret i `idb`, eller et som aldri lagrer, uten IndexedDB. */
export function lagVisningslager(idb: IDBFactory | null, frist = 1000): Visningslager {
  let base: Promise<IDBDatabase> | null = null
  const apne = () =>
    (base ??= new Promise<IDBDatabase>((ok, feil) => {
      const f = idb!.open(VISNINGSBASE, 1)
      f.onupgradeneeded = () => f.result.createObjectStore(VISNINGSTABELL)
      f.onsuccess = () => ok(f.result)
      f.onerror = () => feil(f.error)
    }).catch((e: unknown) => {
      base = null
      throw e
    }))
  /** Hver endring i sin egen transaksjon, i rekkefølge, så den siste alltid står. */
  let ko: Promise<unknown> = Promise.resolve()
  const lagre = (endring: Partial<Visning>) =>
    apne().then(
      (db) =>
        new Promise<void>((ok, feil) => {
          const t = db.transaction(VISNINGSTABELL, 'readwrite')
          const tabell = t.objectStore(VISNINGSTABELL)
          const naa = tabell.get(VISNINGSNOKKEL)
          naa.onsuccess = () => tabell.put({ ...INGEN, ...(naa.result as Visning | undefined), ...endring }, VISNINGSNOKKEL)
          t.oncomplete = () => ok()
          t.onerror = () => feil(t.error)
          t.onabort = () => feil(t.error)
        }),
    )
  return {
    skriv: (endring) => {
      if (!idb) return Promise.resolve(false)
      const n = ko.then(() => lagre(endring))
      ko = n.catch(() => undefined)
      let tidtaker: ReturnType<typeof setTimeout> | undefined
      const forsent = new Promise<boolean>((ok) => (tidtaker = setTimeout(() => ok(false), frist)))
      return Promise.race([n.then(() => true, () => false), forsent]).finally(() => clearTimeout(tidtaker))
    },
  }
}
