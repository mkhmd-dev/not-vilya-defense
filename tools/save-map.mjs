/* Saves a real place into the project, so it opens without the internet.
   You only need this if you want a different built-in map. It needs Node 18 or newer.

     node tools/save-map.mjs "Shibuya, Tokyo"
     node tools/save-map.mjs "51.5099, -0.1344" Westminster

   It writes a file in maps/. Point the maps/ line near the end of index.html at it. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const { findPlace, fetchMap } = new Function(read('config.js') + read('js/city.js') + read('js/realmap.js') + ';return { findPlace, fetchMap };')();

const [words, name] = process.argv.slice(2);
if (!words) {
  console.log('Which place? For example: node tools/save-map.mjs "Shibuya, Tokyo"');
  process.exit(1);
}
const place = await findPlace(words);
if (!place) {
  console.log('Couldn’t find that place.');
  process.exit(1);
}
if (name) place.name = name;
console.log('Fetching ' + place.name + '…');
const map = await fetchMap(place);
const file = 'maps/' + place.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') + '.js';
const note = `/* ${place.name}, saved ${new Date().toISOString().slice(0, 10)} with tools/save-map.mjs.
   Map data © OpenStreetMap contributors, under the Open Database Licence: openstreetmap.org/copyright
   Distances are in tenths of a metre from the middle of the map. */\n`;
fs.writeFileSync(path.join(root, file), note + 'const HOME_MAP = ' + JSON.stringify(map) + ';\n');
console.log(`Wrote ${file}: ${map.streets.length} streets and paths, ${map.buildings.length} buildings, ${map.cams.length} cameras.`);
