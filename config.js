/* =====================================================================
   config.js: the few settings you may want to change.

   Words are in index.html. Colours are at the top of style.css.
   ===================================================================== */
const CONFIG = {
  /* How fast the film runs when you press play. 1 is normal, 2 is twice as fast. */
  filmSpeed: 1,

  /* How much scrolling each beat takes, as a share of the window height. */
  scrollPerBeat: 1.1,

  /* Picture quality: 'auto' lowers the resolution if the computer can't keep up. Or a number from 0.4 to 1. */
  quality: 'auto',

  /* Experimental: adds an "Anywhere" button to the planner, for loading any place in the world.
     It is off because the free map server is often too busy to answer.

     If you turn it on: both services below are free and run on donated or shared computers,
     so please keep them for light use. The map server asks regular projects to stay under
     about 100 places a day. If your copy gets popular, run your own and put it here. */
  anywhere: false,
  placeSearch: 'https://photon.komoot.io/api/',
  mapServers: ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'],
};
