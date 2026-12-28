# Map performance

First round, 2026-12-28, after the map felt slow and seemed to load all the time on a real computer.

## What was slow

- **PDOK 3D ground surfaces** (roads, water, green as 3D tiles): about 70 % of the download and half of the drawing time at street level. They also lie almost exactly on the terrain, so the two flickered through each other.
- **PDOK 3D tiles have no simplified versions.** Only the smallest tiles (about 300 m wide, ~12,000 triangles, 250 KB) have content. There is nothing light to show from far away.
- **Hovering** redrew part of the scene for every mouse move, to find out what was under the mouse, and rebuilt all pins and cut-outs.
- **Full lighting, haze and sky** cost work on every pixel.

## How it works now

- **The ground is a map image** (BRT standard, or the aerial photo) on the terrain, like an online street map. Images are small and always have a coarser version to show first. The 3D ground surfaces are gone.
- **PDOK buildings** only load below 900 m camera height; above that the map image shows their outlines. They use one simple shader with fixed daylight.
- **Hover** first does a cheap calculation, and only looks up the exact element when the mouse is near one of our own buildings.
- **Slow computers** (under 25 frames per second while moving): the map is drawn at half resolution during a move, sharp again when it stops, and fewer PDOK buildings load (`map/adaptiveQuality.ts`).
- **Cesium's release build** is used in development too; the default one checks every calculation.
- **No graphics chip:** a message explains how to turn on graphics acceleration in the browser.

## Measurements

Measured on a machine **without a graphics chip** (4 processor cores), so every time is far higher than on a normal computer; compare the columns. "Settled" is the time until nothing is loading any more. One run each.

| Step | Settled before | Settled now | Download before | Download now |
|---|---|---|---|---|
| Jump to 12 km above Amsterdam | 8.1 s | 4.2 s | 4.4 MB | 1.9 MB |
| Pan at 12 km | 12.0 s | 4.8 s | 0.3 MB | 0.2 MB |
| Jump to 3 km | 8.7 s | 4.5 s | 7.4 MB | 4.4 MB |
| Pan at 3 km | 24.1 s | 4.5 s | 0.7 MB | 0.7 MB |
| Street level (600 m) | 25.1 s | 13.8 s | 43 MB | 18 MB |
| Pan at street level | 76.7 s | 21.6 s | 9.0 MB | 6.3 MB |
| Zoom out from street level | 43.7 s | 11.1 s | 14.9 MB | 7.1 MB |

Drawing one street-level frame went from about 1500 ms to 320 ms on this machine.

## Checking a computer

Open `http://localhost:5173/?fps` to show the frame rate and the time per frame. In Chrome or Edge, `chrome://gpu` shows whether graphics acceleration is on.

## Possible next steps

- Convert the PDOK buildings of Noord-Holland to our own tiles with simplified versions for far away, served by our own server.
- Keep a copy of map images on our own server.
