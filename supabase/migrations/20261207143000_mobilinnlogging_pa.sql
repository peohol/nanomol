-- Innloggingen på en PC med mobilen slås på for systemarkitektene (#757,
-- Peders ja 07.12.2026 etter godkjent kontroll av #760). Virker bare mens
-- piloten med tilgangsnøkler står på. Tilbakeføring: docs/mobilinnlogging.md.
select set_config('ousfar.tilgangsgrunn', 'Innlogging med mobilen slås på (#757, Peders ja 07.12.2026)', true);
update intern.tilgangsnokkel_pilot set mobilinnlogging = true;
select set_config('ousfar.tilgangsgrunn', '', true);
