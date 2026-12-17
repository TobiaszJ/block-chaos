
## [0.6.0] – 2026-12-17 "Cinematic Edition"

Das große Kino-Update: BLÖCK CHAOS bekommt einen Bildlook, der sich
sehen lassen kann – samt kinografischem Intro-Flug und allen Fixes
aus dem großen Review.

### Visuell (das große Kino-Update)
- **GPU-Post-FX-Pipeline** (`src/postfx.js`): Bloom für Glut, Laser &
  Schwarze Löcher, filmische **AgX-Tonemapping**, Vignette, feines
  Film-Grain und **Chromatic Aberration** – Explosionen bekommen
  einen kurzen kinografischen Farbschnitt (`pulse()`). Adaptive Qualität:
  auf sehr schwachen Geräten schaltet das Budget-System automatisch
  auf Bloom-only zurück.
- **Himmel überarbeitet**: Mond mit gebackener Krater/Maria-Textur +
  Halo, Sterne in drei Schichten (Hauptfeld + zwei funkelnde
  Twinkle-Ebenen, additive Beugungsstrahlen), Wolken als weiche
  Sprite-Quasten statt Kugeln – pro Tageszeit getönt und sanft
  bobend.
- **Attract-Modus + kinografischer Intro-Flug**: Vor dem Start fährt
  die Kamera langsam ums Diorama; beim ersten Klick gleitet sie in
  2,6 s (easeInOutCubic) in die Spielpose. Jeder Eingriff bricht den
  Flug ab.
- **Materialien**: "Zuckerlabs"-Roughness-Map (prozedurales,
  kachelbares Rauschen) auf Boden/Holz/Stein – echte Oberflächen,
  keine einfarbigen Plastic-Würfel.

### Behoben
- **Tastern 9/0 funktionierte nicht**: Das Start-Overlay versprach
  "1–0", aber Slot 9 (Ballon) und Slot 0 (Kette) waren per Tastatur
  nicht wählbar. Hotbar-Labels korrigiert (9 und 0 statt 10).
- **"Neue Insel" war keine neue Insel**: Das Terrain war rein
  deterministisch – jeder Reset erzeugte dasselbe Diorama. Jetzt
  seedet `World.reseed()` (mulberry32) jede neue Insel neu; der Seed
  reist als `seed` mit im Save (`v: 2`), damit `heightAt()` nach dem
  Laden zum gespeicherten Grid passt.
- **Save-Key-Tippfehler**: `blok-chaos-save-v1` → `block-chaos-save-v1`.
  Alt-Saves werden beim Laden automatisch gefunden und migriert.
- Versionsangaben in `index.html`/HUD von "v0.1 Pre-Alpha" auf
  v0.6.0 vereinheitlicht.

### Added
- Prozedurale Textur-Bäckerei `tools/gen_textures.mjs` (keine
  Abhängigkeiten, deterministisch): Mond, Stern, Wolken-Quaste,
  Candy-Rauschen → `src/assets/textures/`.
- LICENSE (ISC), CHANGELOG.md.
- CSS-Fallback für Vignette/Grain, falls die GPU-Pipeline ausfällt
  (`body.fx-fallback`), inkl. `prefers-reduced-motion`-Schonung.

## [0.5.0] – Stabile Insel + Magnet-Ausrichtung
- Inselboden unzerstörbar (Explosions-Repro aus v0.4.0 geschlossen).
- Voxeldiktatur: Körper in Fest-Zellen werden sofort befreit.
- Magnet-Blöcke: langsame Blöcke rasten zur nächsten freien Grid-Zelle ein.

## [0.4.0] – Adaptives Element-Budget
- Dynamisches Object-/Wasser-Budget mit Hysterese statt Crash.

## [0.3.0] – Performance-Paket
- Dirty-Tracking für AO/Terrain/Wasser, Positions-Cache, Spiral-Guard.

## [0.2.0] – Schwarze Löcher finden einander
- Sog, Verschmelzung mit Schockwelle, Photonen-Halo, Akkretionsscheibe.

## [0.1.0] – Erste spielbare Version
- Voxel-Diorama, Rapier-Physik, Wasser, Explosionen, Tag/Nacht, Touch.
