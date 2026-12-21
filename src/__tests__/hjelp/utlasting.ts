/**
 * Om nettleseren ville spurt før fanen lukkes eller lastes på nytt: et
 * påmeldt skjema med endringer som ikke er lagret, stopper `beforeunload`
 * (`useSkjemavakt`, docs/navigasjon.md «Ulagret arbeid»).
 */
export function sporVedUtlasting(): boolean {
  const hendelse = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(hendelse)
  return hendelse.defaultPrevented
}
