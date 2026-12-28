# Oche

Darts mit Autoscoring im Browser: Handy schräg vors Board, werfen, die App zählt.

- `app/` ist die fertige App (reine statische Dateien, kein Build). Sie braucht https, sonst gibt der Browser die Kamera nicht frei.
- `node serve.mjs` startet sie lokal unter http://localhost:5178
- `npm test` prüft Spielregeln und Pfeilerkennung mit simulierten Kamerabildern.
