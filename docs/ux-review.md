# UI/UX review before Phase 6

Review of the site as it is after Phase 5 (2026-12-29, commit d7c30e2), done by using the running site with small sample models and by reading the code. Checked at 1400×850, 1280×640, 820×1180 and 390×844, without a graphics chip.

## What is already good

- The main path works: upload, place, find, inspect, open in viewer, and back to the same building.
- An automatic accessibility check (axe, WCAG 2.1 A/AA) found no violations on the map, info card, upload dialog and viewer. It can't check everything; see 13 for keyboard problems it doesn't detect.
- Buttons have labels, focus is visible, all text is in one file (`apps/web/src/strings.ts`), Dutch number format throughout.

## A. Do before Phase 6

These lose work, mislead, or get in the way as soon as you test with large and repeated uploads.

| # | Problem (what happens now) | Wanted |
|---|---|---|
| 1 | **Nothing can be deleted.** The API can delete buildings and files; the site has no button. Test and failed uploads stay forever. | Delete a building (info card) and a single file (file row), with a confirmation that names what goes. Close inspect and placement mode if their building disappears; today the inspect state stays behind. Also fix the SQLAlchemy warning "DELETE … expected to delete" (`routes/buildings.py`, `delete_building`). |
| 2 | **Uploading a new version adds a second copy**, on top of the first one. | "Replace" on a file row, and a question when an uploaded name already exists in the building: replace or keep both. Replacing keeps the file's offset and discipline and the building's placement and origin. The old version stays in use until the new one is ready, and stays if the new one fails. |
| 3 | **"No buildings yet" while loading and when the server is down.** It looks as if everything is gone. After the server returns, it can take 30 s to recover and the error message stays. | Separate states: loading, server not reachable (with "Try again"), really empty. While unreachable, retry every few seconds; remove the error on recovery. |
| 4 | **Failed files don't say why on the card**, only "Failed". The reason is shown once, in the upload dialog, in technical words ("Unable to parse IFC SPF header"). One failed file marks the whole building "Error" although the others work. "Go to building" is offered when nothing can be shown. | Reason in plain words on the card, with Try again / Replace / Delete. A building with working files keeps its normal status plus a small warning. |
| 5 | **Unsaved placement is lost without a question** on Esc or when leaving the page. Clicking another building while placing does nothing and doesn't say why. | Ask before discarding changes on Esc and on leaving the page (not on Cancel, which is a clear choice). Explain or offer to switch when a building is clicked. "Undo" in the message after saving. |
| 6 | **The upload dialog closes too easily.** Esc or a click beside it drops the chosen files. Closed during an upload, the progress is gone from view, and closing the tab stops the upload without a warning. | Ask when files were chosen or are uploading; only warn on leaving the page while bytes are still being sent. Show running uploads and processing somewhere outside the dialog, such as in the building list. |
| 7 | **Nothing explains how to tilt and turn the map**, and there is no button for it. The viewer and placement tool do have a hint. | A 2D/3D (top view / tilted) button and a "?" with the mouse, touchpad and touch controls, for map and viewer. |
| 8 | **No search in the viewer.** The tree is the only way to find an element, which won't do for thousands of them. | Search by name, class, type and GlobalId over all files; choosing a result selects and frames it. Use the API (indexed, limited number of results), not the browser's memory. |
| 9 | **Panels take too much room on small laptops.** At 1280×640 the info card covers the Home button and cuts off its own last buttons; the viewer's 3D view is half the width. | Card and map controls never overlap; the card's buttons stay visible. Viewer side panels can be collapsed and remember it. |

## B. Worth doing, can also follow Phase 6

| # | Problem | Wanted |
|---|---|---|
| 10 | Viewer: a storey exists once per file, so "show level 1 of everything" takes several steps. You can isolate but not hide. Rooms can't be shown. | Storey picker across files (match on elevation, then name); Hide selected (H); a Rooms switch; top/front/side views. |
| 11 | The address bar doesn't follow the selected building; browser Back doesn't work within the map; a link to a building can't be shared. (`/?building=<id>` works once, then disappears.) | Keep `?building=<id>` in the address, with Back/Forward. A clear page for an unknown address; now any address shows the map. |
| 12 | The discipline is guessed from the file name and can't be corrected in the site; the API can. | Click the discipline label to change it. |
| 13 | Upload dialog: keyboard focus stays on the page behind it. Esc doesn't close the info card. | Move focus into the dialog, keep it there, return it afterwards (the native `<dialog>` does this). Esc closes the topmost thing. |
| 14 | Every message that isn't plain information is red and stays until closed, including the graphics-acceleration advice on every visit. | Separate warning style; let messages disappear when solved; "Don't show again" for advice. |
| 15 | Long names and property values are cut off; there is no search in properties. | Wrap or expand long values; filter box above the property sets; copy any value. |
| 16 | The building list can only be filtered by name. | Sort (name, newest) and filter by status, with counts such as "2 need placement". |
| 17 | The search box only knows addresses. No scale bar. | Accept RD coordinates ("121500, 487000") and building names; add a scale bar. |
| 18 | Tablet and phone: at 820 px wide the viewer's 3D view is a 200 px strip, on a phone it is gone, and the map panels overlap. | Decide whether they matter. If not, a short "made for larger screens" message is enough. |
| 19 | Small: the accuracy comment in `apps/web/src/geo/rd.ts` says 0.5–1 m but 3–13 cm was measured. | Correct it. |

## C. Leave for after the POC

Section planes, measuring, comments/BCF, multiple selection, exporting properties, dark mode, Dutch translation, sign-in, and version history with comparison. See [backlog.md](backlog.md).
