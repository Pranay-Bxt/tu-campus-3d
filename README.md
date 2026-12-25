# TUD Campus 3D

A 3D campus navigator for TU Dresden. Type a room number and see where the room is, on a 3D map of Dresden.

**Open it here: https://tu-campus-3d.vercel.app**

![3D map of the TU Dresden campus in autumn](docs/map.webp)

## Why I made this

This is a personal project. In my first year at TU Dresden, finding my classrooms was a real pain. The university's campus navigator felt outdated and hard to use, and it only showed me flat floor plans. I can't read a floor plan when I'm late and running to class.

The same problem came back at the start of every semester: new courses, new lecture rooms, and I couldn't remember where any of them were. I also care a lot about good UI, so I built the navigator I wanted: type the room and see it in 3D.

It's now the easiest way for me to find a room. I don't even open the old navigator anymore.

## What it does

- **Find a room:** start typing, e.g. `APBE`, and pick a room from the list. The map flies to the building, opens the right floor and the room blinks until you cancel the search with ✕.
- **98 buildings, 340 floors and more than 10,000 room numbers** from the TU Dresden Campus Navigator.
- **Share a room:** open a room and press **Share** to get a link that opens the app at that room, e.g. `https://tu-campus-3d.vercel.app/#room=APB-2031`.
- **Directions:** walking route from a room, a building, a stop, a spot on the map or your own location, up to the right floor.
- **3D map of Dresden:** 44,931 buildings with their real outlines (about 4,600 of them with official 3D shapes), streets, trees and the Elbe, in four seasons and different weather.

![Room APB E023 highlighted in green inside the Andreas-Pfitzmann-Bau](docs/room.webp)

![Walking directions to a room, drawn on the map](docs/directions.webp)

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

- About 380 of the room numbers are not drawn in 3D yet. The app then says so and still shows the building and floor. Six TU buildings have no room data at all.
- In 47 buildings the direction of the floor plan is a guess, because the outline fits more than one way. They are marked **rooms ?** in the Campus window. If the rooms look turned or mirrored, press **Try next orientation**.
- Building doors are not mapped, so a route ends at the side of the building nearest to the room.
- The app uses your location only inside your browser and never sends it anywhere.
- The font is loaded from Google Fonts.

## Data

This is a student project, not an official TU Dresden service.

- Map: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL
- 3D buildings and aerial photo: © [GeoSN](https://www.geodaten.sachsen.de), dl-de/by-2-0
- Rooms and floors: © [TU Dresden Campus Navigator](https://navigator.tu-dresden.de)

Built with [Three.js](https://threejs.org).
