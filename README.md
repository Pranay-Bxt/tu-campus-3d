# TU Campus 3D

A 3D campus navigator for TU Dresden. Type a room number and see where the room is, on a 3D map of Dresden.

**Open it here: https://tu-campus-3d.vercel.app**

## What it does

- **Find a room:** start typing, e.g. `APBE`, and pick a room from the list. The map flies to the building, opens the right floor and the room blinks until you cancel the search with ✕.
- **98 buildings, 340 floors, about 12,000 rooms** from the TU Dresden Campus Navigator.
- **Share a room:** open a room and press **Share** to get a link that opens the app at that room, e.g. `https://tu-campus-3d.vercel.app/#room=APB-2031`.
- **Directions:** walking route from a building, a stop, a spot on the map or your own location, up to the right floor.
- **3D map of Dresden:** real building shapes, streets, trees and the Elbe, in four seasons and different weather.

## Start it

You need [Node.js](https://nodejs.org).

```
npm install
npm start
```

Then open http://localhost:5181. `npm install` is only needed the first time.

## Put it online

`npm run build` collects everything the website needs in the `dist` folder. [Vercel](https://vercel.com) reads `vercel.json`, runs this by itself after every `git push` and puts the result online.

## Controls

| Action | How |
| --- | --- |
| Move / zoom / turn | drag / scroll / right-drag |
| Building details | click a building |
| Search | `/` |
| Menu (season, weather, places, layers) | `M` |
| Hide all panels | `U` |
| Close or go back | `Esc` |

## Good to know

- A few rooms are not drawn in 3D yet. The app then says so and still shows the building and floor.
- Building doors are not mapped, so a route ends at the side of the building nearest to the room.
- Your location is only used in your browser and is never sent anywhere.

## Data

- Map: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL
- 3D buildings and aerial photo: © [GeoSN](https://www.geodaten.sachsen.de), dl-de/by-2-0
- Rooms and floors: © [TU Dresden Campus Navigator](https://navigator.tu-dresden.de)

Built with [Three.js](https://threejs.org).
