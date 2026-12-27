# Changelog

Alle nennenswerten Änderungen. Versionen folgen [Semantic Versioning](https://semver.org/lang/de/).

## 1.0.1

- Aufgeräumte Kopfzeile: Die vier Optionen (*Kostenlos*, *Kein NSFW*, *Spezialfelder*, *Challenge*) sitzen als ruhige Toggle-Pillen mittig zwischen *Druck des Tages* und Ton/Sprache (auf schmalen Handys als symmetrisches 2×2-Raster).
- Einheitliche, einzeilige Icon-Leiste unter dem Rad mit Marken-Icons für alle Plattformen, NASA, Smithsonian und dem Auswahl-Icon – kein Zeilenumbruch mehr auf kleinen Bildschirmen; beim Überfahren und im Auswahl-Modus zeigt die Zeile darunter Name und Aktion an.

## 1.0.0

- Neues Spezialfeld **Smithsonian**: druckbare CC0-STL-Modelle aus der Smithsonian-3D-Sammlung (ohne API-Schlüssel, einmal täglich geladen, auch direkt über die Legende würfelbar).
- **Challenge-Modus**: versieht auf Wunsch jeden Wurf automatisch mit einer Zusatzaufgabe; der Aufgaben-Pool wächst von 8 auf 16 Aufgaben in allen sechs Sprachen.
- **Druck des Tages** (`/api/daily`): ein gemeinsames, kostenloses und jugendfreies Zufallsmodell pro UTC-Tag für alle Besucher, im Arbeitsspeicher zwischengespeichert.
- **Rad-Sound & Konfetti**: synthetisches Klackern über die Web Audio API synchron zum Zeiger, kleine Fanfare und Konfetti bei Jackpot, NASA und Smithsonian sowie kurzer Ton bei einer Niete – oben rechts stummschaltbar.
- **Merkliste** („Später drucken“): Modelle direkt auf der Ergebniskarte dauerhaft im eigenen Browser merken und im eigenen Bereich verwalten.
- **Ergebnis teilen**: Treffer (inklusive eventueller Aufgabe) per Share-Dialog oder Zwischenablage teilen.
- **Rad anpassen**: einzelne Plattformen lassen sich direkt an ihren Chips vom Rad nehmen und wieder hinzufügen (mindestens eine bleibt aktiv).
- **Web-App-Manifest** (`manifest.webmanifest`) zum Ablegen auf dem Smartphone-Homescreen.

## 0.8.4

- Aktualisiertes Basis-Image mit Sicherheitsupdates für Systempakete (`sqlite-libs`).

## 0.8.3

- Bei einer Niete und während der Auswahl beim Jackpot verschwindet der Knopf „Noch mal“, dort stand er doppelt oder im Weg.
- Die Startkarte wächst auf kleinen Bildschirmen mit, wenn eine größere Schrift eingestellt ist, statt Text abzuschneiden.
- Bilder, die die Fläche ganz füllen, bekommen keine unscharfe Kopie mehr dahinter.
- NASA: Während die Dateiliste neu geladen wird, bleiben die bekannten Modelle sofort verfügbar.
- Die CSP und die Bildprüfung erlauben von `raw.githubusercontent.com` nur noch das NASA-Repository.

## 0.8.2

- Besser für den ersten Besuch: Ein Untertitel sagt, worum es geht, und die Startkarte zeigt drei Schritte und erklärt die Spezialfelder.
- Auf kleinen Bildschirmen scrollt die Seite nach dem Wurf zum Ergebnis.
- Neuer Knopf „Noch mal“ unter der Karte, er wiederholt die letzte Wahl. Beim Würfeln dreht sich das gezeichnete Rad in der Karte mit.

## 0.8.1

- Eine Legende unter dem Rad erklärt die Spezialfelder: 7 Jackpot, ? Joker, 0 Niete und ★ NASA.
- NASA lässt sich direkt würfeln, über den Knopf in der Legende oder den Stern im Rad.

## 0.8.0

- Spezialfelder im Rad, abschaltbar neben den Filtern: Jackpot (drei Modelle, eins aussuchen), Joker (Modell mit Zusatzaufgabe), Niete mit Freidreh und NASA (druckbare Modelle aus dem öffentlichen GitHub-Repository der NASA). Jedes Feld hat eine Chance von 5 %.
- Neue Plattform MyMiniFactory über die offizielle API. Sie braucht einen API-Schlüssel (`MYMINIFACTORY_KEY`), ohne ihn bleibt sie ausgegraut. Wie man ihn bekommt, steht in der README.
- Der Zeiger wippt, wenn eine Feldkante an ihm vorbeiläuft.
- Die CSP erlaubt zusätzlich die Bild-Hosts von MyMiniFactory und `raw.githubusercontent.com`.

## 0.7.1

- Ergebniskarte im Stil des Rads: Das Bild reicht bis an den Rand, die Plattform steht als Plakette darauf, ein runder Pfeilknopf öffnet das Modell. Beim Start, beim Drehen und bei Fehlern steht der Text in einem fein gezeichneten Rad.
- Bilder mit fast passendem Format füllen die Fläche (höchstens 15 % werden abgeschnitten), alle anderen bleiben vollständig und bekommen einen unscharfen Rand aus dem eigenen Bild.
- „Zuletzt gewürfelt“ im selben Stil wie die Ergebniskarte.
- Neue Proportionen: Auf breiten Bildschirmen (ab 1020 px) sind Rad und Bild etwa gleich hoch, auf dem Handy stehen die Plattform-Knöpfe in zwei gleichmäßigen Reihen.
- „Drehen“ sitzt genau in der Mitte des Rads.

## 0.7.0

- Neue Seitenaufteilung: Auf breiten Bildschirmen stehen Rad und Ergebnis nebeneinander, der Verlauf liegt in voller Breite darunter. Auf dem Handy ist das Rad etwas kleiner.
- Die Seite springt nicht mehr: Die Ergebniskarte hat eine feste Höhe, der Platz für das Bild ist immer reserviert. Fehlt das Bild, steht dort der Anfangsbuchstabe der Plattform.
- Vorschaubilder im Ergebnis werden vollständig gezeigt statt beschnitten, lange Titel enden nach zwei Zeilen.
- „Zuletzt gewürfelt“ mit größeren Kacheln und Plattformnamen, auf dem Handy als Reihe zum Wischen. Vorhandene Kacheln laden ihre Bilder beim nächsten Wurf nicht neu.
- Die Fußzeile zeigt die Version.

## 0.6.2

- Härtung des Backends: HTTP-Weiterleitungen und MakerWorld-Sitemap-Links bleiben auf bekannte Plattform-Hosts beschränkt, Link- und Bild-Hosts werden getrennt geprüft, `HEAD /api/random` löst keinen Wurf mehr aus, ungültige Query-Strings ergeben sauber `400`, und der Server setzt ein Socket-Timeout sowie sauberes Beenden bei `SIGTERM`.
- Stabilität: Robusterer Umgang mit leeren/fehlerhaften API-Antworten (MakerWorld, Printables, Thingiverse, Cults3D), Ablaufzeit für den MakerWorld-Seitencache, schnellere Wiederholung nach fehlgeschlagenem ID-Probe und fest begrenzter Speicher im Rate-Limiter.
- Oberfläche: Die Leertaste löst keinen Wurf mehr aus, wenn das Sprachmenü, ein Button oder ein Link fokussiert ist; die Kartenfarbe verrät beim Drehen des Rads die Plattform nicht mehr vorab; besserer Kontrast für Fehlermeldungen im dunklen Modus und robustere Behandlung von Proxy-Fehlerseiten.
- Docker & CI: Alpine-Sicherheitsupdates beim Image-Bau (`apk upgrade`) und angepasstes GHCR-Aufräumen für Multi-Arch-Images.

## 0.6.1

- pip ist nicht mehr im Docker-Image. Die App braucht es zur Laufzeit nicht, und die darin mitgelieferten Pakete (urllib3, msgpack, setuptools) lösten Funde im Image-Scan aus.

## 0.6.0

- MakerWorld zeigt jetzt Vorschaubild und Ersteller, und beide Filter (kostenlos, NSFW) greifen auch dort. Die Details kommen pro Wurf aus der Modell-API von MakerWorld, das Modell selbst weiter zufällig aus den Sitemaps.
- Cults3D: Jeder API-Aufruf holt Modelle aus fünf zufälligen Wochen statt aus einer, und ein gezeigtes Modell verlässt den Vorrat. Würfe hintereinander zeigen dadurch nicht mehr fast dasselbe. Die Zahl der API-Aufrufe bleibt gleich.
- Eine Fehlermeldung erscheint erst, wenn das Rad stehen bleibt; vorher waren die Knöpfe schon während der Drehung wieder frei.
- Beschreibung und Linkvorschau der Seite auf Englisch, passend zur Standardsprache.
- Das Docker-Image bringt einen eigenen `HEALTHCHECK` mit (fragt `/healthz` ab).

## 0.5.2

Nach dem ZAP-Baseline-Scan (keine echte Lücke, nur Härtung):

- Content-Security-Policy: Bilder nur noch von den Bild-Hosts der Plattformen statt von jeder HTTPS-Adresse.
- Neuer Header `Cross-Origin-Embedder-Policy: credentialless`; die Vorschaubilder fremder Hosts laden weiter.
- `.zap/rules.tsv` blendet die Fehlalarme des Scans aus (fehlende `Sec-Fetch-*` in ZAPs Anfragen, Cache-Hinweise, Wörter in JavaScript-Kommentaren).

## 0.5.1

Härtung nach einem Security-Review:

- Ratenbegrenzung hinter einem Proxy: Die Client-Adresse ist jetzt der Eintrag von hinten in `X-Forwarded-For`, den der eigene Proxy gesetzt hat (`TRUSTED_PROXY_HOPS`, Standard 1). Vorne angehängte Werte des Clients zählen nicht mehr.
- **`TRUST_PROXY` ist jetzt standardmäßig `0`.** Hinter einem Reverse Proxy muss `TRUST_PROXY=1` gesetzt werden, sonst zählen alle Besucher als ein Client.
- Höchstens `MAX_ROLLS` Würfe gleichzeitig (Standard 8), weitere bekommen sofort eine kurze Meldung in der gewählten Sprache.
- Kürzere Zeitlimits für Anfragen an die Plattformen (8 s, ein Wurf höchstens 20 s).
- Cults3D: Nur eine Anfrage füllt den Vorrat gleichzeitig, auch ein leerer Vorrat wird höchstens alle 15 s nachgefüllt, nach Fehlern pausiert das Nachfüllen zwei Minuten.
- Ohne `PUBLIC_URL` wird die Startseite mit `Cache-Control: private` ausgeliefert, damit geteilte Caches keine fremde Adresse im Vorschaubild behalten.
- Basis-Image per Digest und GitHub Actions per Commit-SHA festgelegt; Dependabot hält beides aktuell.

## 0.5.0

- Python 3.15 im Docker-Image (vorher 3.13); die CI testet ebenfalls mit 3.15.
- README: kurzer Abschnitt, wie das Projekt entsteht.

## 0.4.0

- Docker-Image auch für arm64 (z. B. Raspberry Pi).
- `PUBLIC_URL` ist jetzt optional: Ohne Angabe nimmt die App die Adresse aus der Anfrage (`Host`, hinter einem Proxy `X-Forwarded-Host`/`-Proto`). Vorher zeigte das Vorschaubild ohne `PUBLIC_URL` auf roulette.hessis.eu. Nur einfache Hostnamen werden übernommen.
- Der User-Agent nennt ohne `PUBLIC_URL` die Projektseite statt roulette.hessis.eu.
- Tests mit der Standardbibliothek (`python -m unittest`), die CI führt sie bei jedem Pull Request aus.
- Kommentare und Meldungen im Code auf Englisch, passend zur Dokumentation.

## 0.3.1

- Die Seite gibt es in sechs Sprachen: Deutsch, Englisch, Französisch, Spanisch, Italienisch und Niederländisch. Vorgabe ist die Browsersprache, sonst Englisch; die Wahl oben rechts merkt sich der Browser.
- Fehlermeldungen kommen vom Server als Code und erscheinen in der gewählten Sprache.
- Saubere Zeilenumbrüche in Titel, Hinweisen und Footer, keine einzelnen Wörter mehr allein in der letzten Zeile.
- Statische Dateien werden nur noch mit fest hinterlegten Dateitypen ausgeliefert, unbekannte Endungen ergeben 404 (Hinweis aus CodeQL).

## 0.3.0

- Eigenes Logo: Glücksrad in den Plattformfarben mit goldener Nabe, auch als Favicon und App-Icon.
- Edlere Schrift: Playfair Display für Überschriften, Rad und Buttons, Manrope für Text; goldener Schriftzug.
- Schriften liegen lokal auf dem Server, die Seite lädt keine Schriften von Dritten.
- Neues Vorschaubild für geteilte Links.
- README auf Englisch und Deutsch mit Screenshots, Einstellungen und Hinweisen zu den Zugängen.
- Lizenz: GNU AGPL 3.0 oder später. Der Footer verlinkt auf den Quellcode (`SOURCE_URL`, leer blendet den Link aus).

## 0.2.0

- Glücksrad in den Plattformfarben: Drehen wählt eine zufällige Plattform, Segmente und Buttons wählen gezielt.
- Filter „Nur kostenlose Modelle“ und „NSFW ausblenden“ (Standard an) für Printables, Cults3D und Thingiverse; MakerWorld zeigt einen Hinweis, weil die Sitemap keine Angaben liefert.
- Verlauf der letzten zwölf Würfe im Browser, Leertaste würfelt erneut.
- Cults3D würfelt jetzt aus zufälligen Wochen seit 2014 statt nur aus den neuesten 50.000 Modellen.
- Der erste Wurf auf Printables und Thingiverse wartet nicht mehr auf die tägliche Suche nach der höchsten Modell-ID.
- Favicon und Vorschaubild für geteilte Links; Animationen ruhen bei „Bewegung reduzieren“.

## 0.1.0

Erste Version.

- Ein Button je Plattform: MakerWorld, Printables, Cults3D und Thingiverse. Die Karte färbt sich in der Farbe der gewählten Plattform.
- MakerWorld über die öffentlichen Sitemaps, Printables über die öffentliche GraphQL-API, Cults3D und Thingiverse über ihre offiziellen APIs mit Schlüssel bzw. Token.
- Vorschaubild, Titel und Ersteller, soweit die Plattform sie liefert; Links öffnen direkt die Modellseite.
- Fehlende Zugänge grauen den jeweiligen Button aus statt die Seite zu stören.
- Härtung: Links und Bilder nur zu bekannten Hosts, strikte Content-Security-Policy ohne Inline-Code, Schutz-Header, Ratenbegrenzung pro IP, begrenzte Antwortgrößen, Container ohne Root, read-only und ohne Capabilities.
- Docker-Image (amd64) unter `ghcr.io/schnuecks/print-roulette`.
