# Bible Presenter Web

Eine schlanke Präsentations-Webapp für die acht Übersetzungen aus ChurchPresenter.

Über **Ausgabefenster öffnen** wird eine getrennte, live synchronisierte Ausgabe für einen zweiten Bildschirm gestartet. Die Vollbild-Schaltfläche befindet sich direkt im Ausgabefenster.

Die Bibelstellen-Suche erkennt die englischen und deutschen Kürzel der lokalen App für alle 66 Bücher. Beispiele: `Mat 5:3-10`, `Ps 23`, `Joh 3:16` oder `1 Kor 13`. Vorschläge lassen sich per Maus oder mit Pfeiltasten und Enter auswählen.

Einmal geladene Stellen werden pro Übersetzung bis zu 30 Tage lokal im Browser gespeichert. Das Ausgabefenster synchronisiert sich laufend mit dem Bedienfenster und ist bei längeren Abschnitten scrollbar.

Unter den Zahlentasten erscheinen die drei zuletzt erfolgreich angezeigten Bibelstellen. Ein Klick lädt eine Stelle erneut. „Darstellung der Ausgabe“ ist beim Start eingeklappt und kann bei Bedarf geöffnet werden.

## Desktop-Version

Die Electron-Version ist eine getrennte Anwendung namens **Bible Presenter**. Sie verwendet ihren eigenen Datenordner und greift nicht auf ChurchPresenter zu. Mit angeschlossenem zweiten Bildschirm öffnet **Ausgabe auf Bildschirm 2 öffnen** eine randlose Vollbild-Ausgabe direkt auf diesem Bildschirm. Ohne zweiten Bildschirm erscheint die Ausgabe als normales zweites Fenster.

```bash
npm install
npm run desktop:start
```

Die Desktop-App verwendet für Bibeltexte weiterhin die Netlify-Schnittstelle. Dadurch bleiben YouVersion-Zugangsdaten ausschließlich auf dem Server.

### Handy-Steuerung im selben WLAN

In der Desktop-App „Handy-Steuerung im WLAN“ öffnen und „Handy-Steuerung starten“ anklicken. Auf dem Handy eine der angezeigten Adressen im Browser öffnen und den achtstelligen Kopplungscode eingeben. Danach lassen sich Bibelstellen, Übersetzung und die „10 Verse“-Funktion vom Handy aus steuern. Die Desktop-App lädt die Texte und aktualisiert die Ausgabe. Mit „Handy-Steuerung stoppen“ wird die Verbindung beendet; beim nächsten Start wird ein neuer Code vergeben.

Laptop und Handy müssen im selben privaten Netzwerk sein. Windows kann beim ersten Start eine Firewall-Freigabe für private Netzwerke verlangen. Der lokale Steuerungsserver startet nur nach dem Klick in der Desktop-App; über die öffentlich gehostete Webapp ist die installierte App nicht erreichbar.

## Windows-Installer erstellen

```bash
npm install
npm run package:win
```

Der Installer liegt danach unter `release/Bible-Presenter-Setup-<Version>.exe`. Er wird unabhängig von ChurchPresenter installiert. Für Updates werden die Release-Dateien dieses GitHub-Repositorys verwendet; die App fragt vor Download und Installation nach. Die veröffentlichte Windows-Version ist über die [GitHub Releases](https://github.com/gmediav1/bible-presenter-web/releases) verfügbar.

## Lokaler Start

```bash
npm install
npm run dev
```

Für Live-Bibeltexte braucht die Netlify-Funktion die geheime Umgebungsvariable `YOUVERSION_APP_KEY`. Sie wird ausschließlich serverseitig verwendet und ist nicht im Browser oder GitHub enthalten.
