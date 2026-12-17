# Kalorie i serie

Prosta aplikacja na telefon do liczenia kalorii posiłków i zapisywania serii na siłowni.
Działa bez internetu i instaluje się z przeglądarki (PWA).

**Aplikacja:** https://maksczecharowski-hash.github.io/kalorie-serie/

## Instalacja na telefonie
- **iPhone (Safari):** Udostępnij → „Do ekranu początkowego”.
- **Android (Chrome):** menu ⋮ → „Zainstaluj aplikację” (albo „Dodaj do ekranu głównego”).

## Ekipa (wspólne treningi z kolegami)
Kalorie zostają prywatne w telefonie. Treningi można opublikować dla ekipy: serie, siłownia, komentarz i zdjęcie.
Wspólne dane trzyma darmowa baza [Supabase](https://supabase.com). Jednorazowa konfiguracja:

1. Załóż konto na supabase.com (najprościej „Continue with GitHub”) i kliknij **New project**.
   Nazwa: `kalorie-serie`, region: **Central EU (Frankfurt)**. Hasło do bazy zapisz u siebie — nie jest potrzebne w aplikacji.
2. Gdy projekt się utworzy: **SQL Editor → New query**, wklej całą zawartość pliku [`supabase/setup.sql`](supabase/setup.sql) i kliknij **Run**.
3. Dla wygody ekipy: **Authentication → Sign In / Providers → Email** i wyłącz **Confirm email** (wtedy konto działa od razu, bez klikania linku w mailu).
4. **Project Settings → API Keys / Data API**: skopiuj **Project URL** i klucz **anon / publishable**, wpisz je w `config.js`.
   Ten klucz jest publiczny z założenia (dane chronią zasady z `setup.sql`). **Nigdy** nie wpisuj klucza `service_role` / `secret`.
5. Podbij wersję `V` w `sw.js`, wyślij zmiany — i podeślij kolegom link do aplikacji.

Wpisy są zapisane tylko w telefonie (pamięć przeglądarki), nie w tym repozytorium.
Kopię zapasową zrobisz w sekcji „Cele i kopia zapasowa” → „Zapisz kopię (plik)”, a przywrócisz przyciskiem „Wczytaj kopię”.

## Aktualizacje
Po zmianie plików podnieś wersję `V` w `sw.js`, żeby zainstalowana aplikacja pobrała nowe pliki.
