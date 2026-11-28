# Konzept: Ordnerfilter pro Board

Stand: 2026-11-28 · Status: umgesetzt in 1.11.0 (Entscheidungen siehe unten)

## Ausgangslage (Upstream 1.10.13)

- **Scan-Filter sind global** (`globalSettings.scanFilters`: `files`, `folders`, `frontmatter`, `tags`, je mit
  `polarity` 1 = nur diese, 2 = diese nicht, 3 = aus). Sie entscheiden, welche Dateien überhaupt in den
  Task-Cache (`tasks.json`) kommen. Es gibt nur **eine** Polarität je Filtertyp, also entweder Whitelist oder
  Blacklist, nicht beides (kein "homelab-docs/ ohne homelab-docs/_archive/").
- **Board-Filter** (`boardConfigs[].boardFilter`, ein `RootFilterState` mit Gruppen) filtern die Tasks aus dem
  Cache pro Board (`TaskBoardViewContent.tsx`, `advancedFilterer`). Die Eigenschaft `folderPath` kann dort schon
  mit `startsWith`/`doesNotContain` geprüft werden. Das ist aber umständlich (Bedingungsgruppen per Hand,
  keine Ordnerauswahl) und für die Ordner-Logik nicht gedacht.

## Ziel

Jedes Board bekommt eine eigene Ordnerliste zum **Einschließen** und eine zum **Ausschließen**. Ein Board ohne
eigene Liste verhält sich wie heute.

## Datenmodell

Neues optionales Feld je Board:

```ts
interface BoardFolderFilter {
	/** "inherit": wie bisher, nur globale Scan-Filter. "custom": include/exclude unten gelten zusätzlich. */
	mode: "inherit" | "custom";
	/** Vault-relative Ordner mit abschließendem "/", rekursiv. Leer = alle (indexierten) Ordner. */
	include: string[];
	/** Vault-relative Ordner mit abschließendem "/", rekursiv. */
	exclude: string[];
}

// BoardConfig
folderFilter?: BoardFolderFilter;
```

- Fehlt `folderFilter` oder ist `mode` = `"inherit"`, gilt das Upstream-Verhalten unverändert.
- Pfade werden beim Speichern normalisiert (`normalizePath`, abschließendes `/`, kein führendes `/`).
- Optional wie bei den globalen Filtern: Einträge der Form `/regex/flags`.

## Auswertung

Ein Task gehört zum Board, wenn gilt:

```
(include leer  ODER  Pfad liegt unter einem include-Ordner)
UND Pfad liegt unter keinem exclude-Ordner
```

- **Ausschluss gewinnt** immer, auch wenn ein Unterordner explizit eingeschlossen ist. Damit funktioniert
  `include: homelab-docs/`, `exclude: homelab-docs/_archive/` ohne Sonderregeln.
- Reihenfolge: globale Scan-Filter (Indexierung) → **Board-Ordnerfilter** → bestehender `boardFilter`
  (erweiterte Bedingungen) → Spaltenfilter → Suche.
- Die Board-Zähler (`taskCount`) zählen nach dem Ordnerfilter.
- Umsetzung als eigene reine Funktion `filterTasksByBoardFolders(tasks, folderFilter)` in
  `src/utils/algorithms/`, mit Unit-Tests; aufgerufen an der Stelle, an der heute `advancedFilterer` mit
  `boardFilter` läuft, und in allen weiteren Views, die Board-Tasks laden (Kanban, Liste, Map prüfen).

## Fallback auf die globale Einstellung

Der Board-Filter kann nur **einengen**, was global indexiert wurde. Zwei Varianten zur Wahl:

1. **Einfach (Vorschlag):** Globale Scan-Filter bleiben, wie sie sind. Wer Boards für mehrere Bereiche will,
  stellt global breit ein (z. B. Ordnerfilter aus oder nur echte Ausschlüsse wie `_privat/`), die Boards engen ein.
  In den Board-Einstellungen erscheint ein Hinweis, wenn ein include-Ordner global gar nicht indexiert wird.
2. **Automatisch:** Indexiert wird zusätzlich die Vereinigung aller include-Ordner aller Boards. Bequemer, aber
  mehr Eingriff in den Scanner und schwerer nachvollziehbar.

## Oberfläche

- Board-Einstellungen (`BoardConfigModal`): neuer Abschnitt **Ordner** mit Schalter "Eigene Ordnerfilter",
  zwei Listen (Einschließen / Ausschließen) mit Ordner-Vorschlägen aus `app.vault.getAllFolders()`
  (`AbstractInputSuggest`), Entfernen per Klick.
- Kurzer Hinweis im Board-Kopf, wenn ein Ordnerfilter aktiv ist (z. B. Ordner-Symbol mit Tooltip).

## Migration

- **Keine Datenmigration nötig:** fehlendes `folderFilter` = `inherit`. `SettingSynchronizer` muss das neue Feld
  beim Zusammenführen mit den Defaults durchreichen und darf es nicht verwerfen.
- **Umzug vom Original:** `data.json` (und `tasks.json`) von `.obsidian/plugins/task-board/` nach
  `.obsidian/plugins/axlc-task-board-revamped/` kopieren (siehe README).
- **Optional:** Assistent, der bestehende `boardFilter`-Bedingungen auf `folderPath` erkennt und in
  `folderFilter` übernimmt. Für den aktuellen Vault nicht nötig (dort ist `boardFilter` leer).
- **Ordner umbenannt/verschoben:** `vault.on("rename")` für Ordner aktualisiert die Pfade in allen Boards.

## Upstream

Upstream arbeitet an 2.0.0 (Beta, größerer Umbau). Dieses Revamp basiert bewusst auf dem stabilen 1.10.13.
Upstream-Fixes werden bei Bedarf per Cherry-pick übernommen; ein Wechsel auf die 2.x-Basis ist eine eigene
Entscheidung, wenn 2.0 stabil ist.

## Entscheidungen (Tobias, 2026-11-28)

1. Ausschluss gewinnt immer.
2. Fallback-Variante 1 (einfach): globale Scan-Filter bleiben, Boards engen nur ein; nicht indexierte include-Ordner
  werden in den Board-Einstellungen markiert.
3. Ordnerpfade und `/regex/flags`-Einträge (Regex wird gegen den vollen Dateipfad geprüft). Ein Eintrag, der mit
  `/` beginnt und endet, gilt als Regex.
4. Erste Revamp-Version: `1.11.0`.

## Umsetzung

- `src/utils/algorithms/BoardFolderFilter.ts` (reine Funktionen) + `test/BoardFolderFilter.test.ts` (`npm test`).
- Eingehängt in `TaskBoardViewContent.tsx` vor `advancedFilterer`; gilt damit für alle Ansichten des Boards.
- `BoardConfigModal.tsx`: Schalter "Own folder filter", Listen "Include folders" / "Exclude folders".
- `main.ts`: Ordner-Umbenennung aktualisiert die Einträge.
- Nicht umgesetzt: Hinweis-Symbol im Board-Kopf, Assistent für bestehende `folderPath`-Bedingungen.
