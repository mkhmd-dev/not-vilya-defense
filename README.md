# Not Vilya Defense

![The film playing: a street camera spots a car, the city turns into a plan, three routes are drawn, and the car is sent another way when a street closes](docs/film.webp)

A 3D city at night that you scroll through like a film, with a working route planner that keeps clear of street cameras, rooftops and sanctioned addresses. It runs in the browser from plain files.

This is an unofficial, open-source remake of the idea behind a short film by Vilya Defense. It is not made by them. [More on that below.](#not-affiliated)

## Run it

1. Press the green **Code** button above, then **Download ZIP**.
2. Unzip it.
3. Double-click `index.html`.

There is nothing to install and nothing to build. It needs no server and no account, and it works offline.

## Put your own copy online

1. Press **Fork** at the top of this page.
2. In your copy, open **Settings**, then **Pages**.
3. Under **Branch**, choose `main` and press **Save**.

GitHub shows you the address when it's ready. Any other host that serves plain files works too: upload the folder as it is.

## What you can do in it

- **Scroll** to move through the film at your own speed, forwards or backwards, or press **Play**.
- **Plan a route** at the end. Drag the start and finish, choose what to avoid, and compare your route with the shortest one.
- **Close a street** by tapping it.
- **Drive it**, then block the road ahead and watch the route change.
- **New city** builds another town from scratch.

![The planner: a route that no camera sees, next to the shortest one](docs/planner.jpg)

![Five phone screens: the opening, two routes, the night drive and the planner](docs/phones.jpg)

## Make it yours

| To change | Open |
| --- | --- |
| The words | `index.html`. Each beat of the film is one `<article>`. Words inside `<em>` light up in the route colour. |
| The colours | The top of `style.css`. The 3D city uses the same ones. |
| Film speed, scroll length, picture quality, the GitHub button | `config.js` |
| Camera moves and what happens when | `js/film.js` |
| How much a camera or a rooftop is worth avoiding | `DETOUR` in `js/plan.js` |

Save, then refresh the page.

The film is staged in one particular town (seed 7), so its streets and cameras always match the story. The planner can use any town.

## How it works

**The city** is made up from a number. `city.js` lays out junctions and streets, finds the blocks between them, and `mesh.js` puts houses round every block: about 3,900 of them. The same number always gives the same city.

**The routes** are searched for, not drawn. `plan.js` uses Dijkstra's algorithm, and being seen counts as extra distance, so the planner will take a longer road to stay off camera. Every number on screen is counted from the streets a route really uses. When no clean route exists, it says so and gives you the least exposed one.

**The picture** has no image files. Windows, shopfronts, wet roads and lamps are worked out for each pixel in `shaders.js`. The city has two looks, a night street and an outlined plan, and a ring of light changes one into the other.

**The film** hangs on one number: how far you've scrolled. Everything on screen is worked out from it, which is why it can run backwards.

```
index.html      the words
style.css       the look, and the colours
config.js       a few settings
js/city.js      invents the streets
js/plan.js      cameras, rooftops and the route search
js/mesh.js      turns the plan into houses
js/shaders.js   draws them
js/engine.js    puts a frame together
js/path.js      small shared tools
js/film.js      the story
js/planner.js   the part you play with
js/main.js      starts everything and keeps time
vendor/, fonts/ Three.js and the Overpass typeface, included so it works offline
docs/           pictures. opening.jpg is also shown when a browser has no 3D
```

## Browsers

It needs WebGL 2, which current versions of Chrome, Edge, Firefox and Safari have. If 3D graphics are switched off, the page shows the words over a still picture. If your device is set to reduce motion, the film becomes a series of stills.

If the picture stutters, set `quality` in `config.js` to `0.6`.

## Not affiliated

This is an independent project inspired by a film that Vilya Defense published. It is not made by, connected to or endorsed by Vilya Ltd, and it contains none of their footage, code, logo or script.

The city, its cameras and its addresses are invented. It is a demo, so please don't use it to plan a real journey or protect a real person.

## Licence

[MIT](LICENSE). Three.js is [MIT](vendor/three.LICENSE.txt) and Overpass is under the [SIL Open Font License](fonts/OFL.txt).
