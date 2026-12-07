-- Piloten med tilgangsnøkler for systemarkitektene slås på (#736, Peders ja
-- 07.12.2026 etter godkjent kontroll av #747 og mottakstesten av
-- engangskoden). Tilgangsnøklene i Auth er slått på (passkey_enabled,
-- nanomol.no) med innloggingskroken på. Tilbakeføring: docs/tilgangsnokler.md.
select set_config('ousfar.tilgangsgrunn', 'Piloten med tilgangsnøkler slås på (#736, Peders ja 07.12.2026)', true);
update intern.tilgangsnokkel_pilot set paa = true;
select set_config('ousfar.tilgangsgrunn', '', true);
