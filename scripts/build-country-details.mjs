#!/usr/bin/env node
// Builds the "See in more detail" pages (country/<slug>/details/index.html): three static maps (political close-up, population density,
// topography) and a sourced write-up. Pilot: Germany, Italy, Brazil, Mexico, Canada, Australia. Pages are noindex and left out of sitemap.xml until the pilot is approved.
//
//   node scripts/build-country-details.mjs                 write the page from the committed data and rasters
//   node scripts/build-country-details.mjs --rasters       also redraw the rasters and vector data from raw/ first (needs the raw downloads)
//   node scripts/build-country-details.mjs germany          one country
//
// Inputs:
//   data/countries-10m-uncut.json, data/countries.json   borders and names (same files as the regional maps)
//   map-data/country-details/<slug>.json                 states, cities, rivers, lakes (written by scripts/country-details-prepare.py)
//   map-data/country-details/<slug>-text.json            the write-up and its numbered sources
//   country/<slug>/details/{density,relief}-{light,dark}.webp   the rasters (same script)
// The maps use the regional maps' projection (Lambert azimuthal equal-area), colours (maps/maps.css) and label style; the density palette is read
// from maps/maps.css so the two stay in step. Maps are inline SVG so they follow the dark-mode toggle; rasters are embedded <image> layers.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ANALYTICS_SNIPPET, THEME_SNIPPET, TOGGLE_SNIPPET, viewerSnippet } from "./map-page.mjs";
import { simplifyShapes } from "./simplify-shapes.mjs";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const topojson = require(path.join(ROOT, "vendor/topojson-client.min.js"));
const T = require(path.join(ROOT, "country-text.js"));
const SITE_CONFIG = JSON.parse(read("site.config.json"));
const BASE_URL = SITE_CONFIG.baseUrl.replace(/\/+$/, "");
const VENV_PYTHON = process.env.COUNTRY_DETAILS_PYTHON || path.join(process.env.HOME, ".cache/country-details-venv/bin/python");

const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const f1 = (n) => (Math.round(n * 10) / 10).toString();

// ---------- the countries of the pilot ----------
const PILOT = {
  germany: {
    a3: "DEU",
    lon0: 10.4, lat0: 51.2, // projection centre
    window: { west: 4.9, east: 16.0, south: 46.9, north: 55.7 }, // the geographic window the maps show
    states: {
      names: { Bayern: "Bavaria", Niedersachsen: "Lower Saxony", Sachsen: "Saxony", "Sachsen-Anhalt": "Saxony-Anhalt", "Thüringen": "Thuringia", Hessen: "Hesse", "Rheinland-Pfalz": "Rhineland-Palatinate", "Nordrhein-Westfalen": "North Rhine-Westphalia" },
      noLabel: ["Berlin", "Hamburg", "Bremen"], // city-states: their city label stands for them
    },
    cityMinPop: 480000, // cities of roughly half a million: Natural Earth POP_MIN (the city itself, not its metropolitan area)
    stateCapitals: ["Kiel", "Schwerin", "Hamburg", "Bremen", "Hanover", "Berlin", "Potsdam", "Magdeburg", "Düsseldorf", "Wiesbaden", "Mainz", "Erfurt", "Dresden", "Saarbrücken", "Stuttgart", "Munich"],
    // NE river name -> the river it belongs to (the Rhine appears under four names)
    rivers: { Rhein: "Rhine", Rhin: "Rhine", Rhine: "Rhine", Nederrijn: "Rhine", Donau: "Danube", Elbe: "Elbe", Oder: "Oder", Weser: "Weser", Main: "Main", Mosel: "Moselle", Ems: "Ems", Neckar: "Neckar", Saale: "Saale", Spree: "Spree", Inn: "Inn", Aller: "Weser", Lippe: "Lippe", Ruhr: "Ruhr", Isar: "Isar", Fulda: "Weser", Regnitz: "Main", Maas: "Meuse", Saône: "x", Warta: "Warta", Eger: "Eger", Vltava: "Vltava", Salzach: "Salzach", Aare: "Aare", Ill: "x", Sarre: "Saar", "Weisse Elster": "Saale", Unstrut: "Saale", "Zwickauer Mulde": "Mulde", "Schwarze Elster": "Elbe", IJssel: "IJssel" },
    riverLabels: [["Rhine", 16], ["Danube", 15], ["Elbe", 15], ["Oder", 13], ["Weser", 13], ["Main", 12], ["Moselle", 12], ["Neckar", 11], ["Ems", 11], ["Spree", 10], ["Saale", 10]],
    lakes: ["Bodensee", "Müritz", "Chiemsee", "Schweriner See", "Kummerower See", "Plauer See", "Starnberger See", "Ammersee", "Steinhuder Meer", "Selenter See", "Lauwerszee", "IJsselmeer", "Jezioro Dąbie", "Miedwie", "Tjeukemeer", "Zürichsee", "Attersee", "Traunsee", "Kölpinsee", "Lassahner See"],
    lakeLabels: [["Bodensee", "Lake Constance", 9.35, 47.45], ["Müritz", "Müritz", 12.7, 53.4]],
    seas: [["North Sea", 6.6, 54.7, 15], ["Baltic Sea", 13.4, 55.1, 15]],
    ranges: [["ALPS", 10.9, 47.08], ["Black Forest", 8.3, 48.35], ["Harz", 10.6, 51.78], ["Ore Mountains", 13.0, 50.45], ["Bavarian Forest", 13.1, 48.95], ["Eifel", 6.75, 50.3], ["Swabian Jura", 9.7, 48.35]],
    cityLabelPop: 500000,
    scaleKm: 200, citySize: 11, skipCaps: ["LUX"], forceLabels: { LUX: 7.5 },
    desc: { political: "sixteen states, major cities, major rivers and neighboring countries", relief: "lowlands in the north, uplands in the center and the Alps in the south" },
  },

  // ----- the five countries added to the pilot (largest cities: Natural Earth's urban-area population, "pop"; see cityRule in the README) -----
  italy: {
    a3: "ITA", stateWord: "Regions", statesFirst: true,
    lon0: 12.6, lat0: 41.9,
    window: { west: 5.7, east: 19.7, south: 35.1, north: 47.6 },
    elevation: ["ETOPO_2022_v1_15s_N60E000_surface.tif", "ETOPO_2022_v1_15s_N60E015_surface.tif", "ETOPO_2022_v1_15s_N45E000_surface.tif", "ETOPO_2022_v1_15s_N45E015_surface.tif"],
    exaggeration: 7, resampling: "bilinear",
    states: {
      group: "region", // Natural Earth has Italy's 110 provinces; they are merged into the 20 regions
      names: { Piemonte: "Piedmont", "Valle d'Aosta": "Aosta Valley", Lombardia: "Lombardy", Toscana: "Tuscany", Apulia: "Apulia", Sardegna: "Sardinia", Sicily: "Sicily" },
      noLabel: [], abbr: { "Friuli-Venezia Giulia": "FVG" }, abbrNote: "common abbreviation", unit: "region", // Italy's ISO 3166-2 codes are numbers
    },
    cityPop: "pop", cityMinPop: 500000, omitCities: ["Salerno"], // Salerno is a suburb of the Naples urban area in Natural Earth's data
    stateCapitals: ["Turin", "Aosta", "Milan", "Trento", "Venice", "Trieste", "Genoa", "Bologna", "Florence", "Perugia", "Ancona", "Rome", "L’Aquila", "Campobasso", "Naples", "Bari", "Potenza", "Catanzaro", "Palermo", "Cagliari"],
    cityNames: { "L’Aquila": "L'Aquila" },
    rivers: { Po: "Po", Tevere: "Tiber", Adige: "Adige", Arno: "Arno", Piave: "Piave", Ticino: "Ticino", Tanaro: "Tanaro", Oglio: "Oglio", Mincio: "Mincio", Reno: "Reno", Volturno: "Volturno", Ofanto: "Ofanto", "Dora Baltea": "Dora Baltea", Simeto: "Simeto", Salto: "Salto" },
    riverLabels: [["Po", 13], ["Tiber", 11], ["Adige", 10], ["Arno", 10]],
    lakes: ["Lago di Como", "Lago di Garda", "Lago d' Iseo", "Lago di Bolsena", "Lago di Bracciano", "Trasimeno", "Lake Geneva", "Lago di Lugano - Ceresio", "Lago Maggiore", "Lago d'Orta"],
    lakeLabels: [["Lago di Garda", "Lake Garda", 10.75, 45.6, "start"]],
    seas: [["Tyrrhenian Sea", 12.4, 39.7, 13], ["Adriatic Sea", 14.9, 43.1, 13], ["Ionian Sea", 18.3, 38.0, 13], ["Ligurian Sea", 8.9, 43.55, 11], ["Mediterranean Sea", 14.9, 35.55, 12]],
    ranges: [["ALPS", 9.6, 46.45], ["Dolomites", 12.1, 46.5], ["APENNINES", 13.3, 42.3], ["Mt Etna", 15.0, 37.95]],
    neighbourCaps: true, skipCaps: ["MCO", "VAT", "SMR", "LIE", "MLT"],
    callouts: [{ a3: "VAT", text: "Vatican City", lon: 12.4534, lat: 41.9029, dx: -50, dy: 10 }, { a3: "SMR", text: "San Marino", lon: 12.4578, lat: 43.9424, dx: 26, dy: -36 }],
    keepTiny: ["VAT", "SMR"],
    scaleKm: 200, citySize: 11,
    desc: { political: "twenty regions, the regional capitals, major cities, major rivers and neighboring countries, with Vatican City and San Marino shown as separate countries", relief: "the Alps in the north, the Po plain, the Apennines down the peninsula, and the islands of Sicily and Sardinia" },
    politicalNote: "Borders are the internationally recognized ones; no area in this frame is disputed. Vatican City and San Marino are separate countries, marked with callouts because they are too small to label.",
  },
  brazil: {
    a3: "BRA",
    lon0: -52.5, lat0: -12.5,
    window: { west: -74.2, east: -30.8, south: -34.2, north: 5.5 },
    elevation: ["ETOPO_2022_v1_60s_N90W180_surface.tif"],
    exaggeration: 18, resampling: "average",
    states: {
      names: { "Distrito Federal": "Federal District" },
      noLabel: [], abbr: "iso",
    },
    cityPop: "pop", cityMinPop: 2000000, omitCities: ["Santos", "Niterói", "Vila Velha"], statesFirst: true,
    stateCapitals: ["Rio Branco", "Maceió", "Macapá", "Manaus", "Salvador", "Fortaleza", "Brasília", "Vitoria", "Goiânia", "São Luís", "Cuiabá", "Campo Grande", "Belo Horizonte", "Belém", "João Pessoa", "Curitiba", "Recife", "Teresina", "Rio de Janeiro", "Natal", "Porto Alegre", "Porto Velho", "Boa Vista", "Florianópolis", "São Paulo", "Aracaju", "Palmas"],
    cityNames: { Vitoria: "Vitória" },
    rivers: { Amazonas: "Amazon", Madeira: "Madeira", "Rio Negro": "Negro", Paraná: "Paraná", "São Francisco": "São Francisco", Tocantins: "Tocantins", Araguaia: "Araguaia", Xingu: "Xingu", Tapajós: "Tapajós", Juruena: "Tapajós", Purús: "Purus", Uruguay: "Uruguay", Grande: "Grande", Paranaíba: "Paraná", Japurá: "Japurá", Branco: "Branco", Jequitinhonha: "Jequitinhonha", Guaporé: "Guaporé", Mamoré: "Guaporé", Ucayali: "x", Marañón: "x", Orinoco: "x", Caquetá: "Japurá", Culuene: "Xingu", Paraiba: "Paraíba do Sul" },
    riverLabels: [["Amazon", 14], ["Madeira", 11], ["São Francisco", 11], ["Tocantins", 10], ["Paraná", 11], ["Xingu", 10], ["Tapajós", 10], ["Negro", 10], ["Purus", 10]],
    lakes: ["Represa de Sobradinho", "Represa Itaipu", "Represa de Tucuruí", "Represa Três Marias", "Lagoa Mirim", "Represa Furnas", "Repressa de Jupia", "Represa de São Simão", "Represa Porto Primavera"],
    lakeLabels: [],
    seas: [["Atlantic Ocean", -36.6, -15.0, 13], ["Atlantic Ocean", -49.5, -32.9, 11]],
    ranges: [["AMAZON BASIN", -63.5, -4.4], ["Guiana Highlands", -61.8, 4.3], ["BRAZILIAN HIGHLANDS", -46.5, -15.5], ["Pantanal", -57.3, -17.6], ["Serra do Mar", -47.6, -24.9]],
    neighbourCaps: false,
    scaleKm: 1000, citySize: 11,
    desc: { political: "twenty-six states and the Federal District, state capitals, major cities, major rivers and neighboring countries", relief: "the Amazon lowlands in the north, the Guiana Highlands on the northern border and the Brazilian Highlands in the east and south" },
    politicalNote: "Borders are the internationally recognized ones; no area in this frame is disputed.",
  },
  mexico: {
    a3: "MEX",
    lon0: -102.5, lat0: 23.0,
    window: { west: -118.7, east: -86.2, south: 14.2, north: 32.9 },
    elevation: ["ETOPO_2022_v1_60s_N90W180_surface.tif"],
    exaggeration: 10, resampling: "average",
    states: {
      names: { México: "State of Mexico", "Distrito Federal": "Mexico City" },
      noLabel: [], abbr: "iso", abbrOverride: { "Mexico City": "CDMX" },
    },
    cityPop: "pop", cityMinPop: 1000000, omitCities: ["Ciudad Nezahualcóyotl", "Toluca"], statesFirst: true,
    stateCapitals: ["Mexico City", "Aguascalientes City", "Mexicali", "La Paz", "Campeche", "Tuxtla Gutiérrez", "Chihuahua City", "Saltillo", "Colima", "Durango", "Guanajuato City", "Chilpancingo", "Pachuca", "Guadalajara", "Toluca", "Morelia", "Cuernavaca", "Tepic", "Monterrey", "Oaxaca de Juárez", "Puebla City", "Santiago de Querétaro", "Chetumal", "San Luis Potosí", "Culiacán", "Hermosillo", "Villahermosa", "Ciudad Victoria", "Tlaxcala", "Xalapa", "Mérida", "Zacatecas"],
    cityNames: { "Aguascalientes City": "Aguascalientes", "Chihuahua City": "Chihuahua", "Guanajuato City": "Guanajuato", "Oaxaca de Juárez": "Oaxaca", "Puebla City": "Puebla", "Santiago de Querétaro": "Querétaro", "León de Los Aldama": "León", "Acapulco de Juárez": "Acapulco" },
    rivers: { "Rio Grande": "Rio Grande", Colorado: "Colorado", Usumacinta: "Usumacinta", Grijalva: "Grijalva", Balsas: "Balsas", Lerma: "Lerma", "Río Grande de Santiago": "Santiago", Pánuco: "Pánuco", Papaloapan: "Papaloapan", Coatzacoalcos: "Coatzacoalcos", Yaqui: "Yaqui", Fuerte: "Fuerte", Conchos: "Conchos", Moctezuma: "Pánuco", Pecos: "x", Gila: "Gila", Chixoy: "Usumacinta", Atoyac: "x", Bavispe: "Yaqui", Urique: "Fuerte" },
    riverLabels: [["Rio Grande", 11], ["Balsas", 10], ["Lerma", 10], ["Grijalva", 10], ["Usumacinta", 10], ["Pánuco", 9]],
    lakes: ["Lago de Chapala", "Amistad Reservoir", "Falcon Lake", "Presa Miguel Alemán", "Presa de la Boquilla", "Presa del Infiernillo", "Presa de la Angostura", "Laguna Madre", "Lago de Izabal"],
    lakeLabels: [],
    seas: [["Gulf of Mexico", -91.6, 22.5, 13], ["Pacific Ocean", -111.5, 19.0, 13], ["Bay of Campeche", -94.6, 19.9, 9.5]],
    ranges: [["Sierra Madre Occidental", -106.6, 27.0], ["Sierra Madre Oriental", -98.9, 22.9], ["Volcanic Belt", -102.5, 19.35], ["Sierra Madre del Sur", -100.2, 17.55], ["Mexican Plateau", -104.3, 23.7]],
    neighbourCaps: false,
    scaleKm: 500, citySize: 10.5,
    inset: { title: "Central Mexico, enlarged", box: [-101.7, 18.2, -97.5, 21.0], zoom: 2.3 },
    desc: { political: "thirty-one states and Mexico City, state capitals, major cities, major rivers and neighboring countries", relief: "the Sierra Madre ranges, the high central plateau and the volcanic belt across the center" },
    politicalNote: "Borders are the internationally recognized ones; no area in this frame is disputed. The inset enlarges the area around Mexico City (outlined on the map), where the states and cities are too close together to name at this scale; the states that lie wholly inside it, and the cities in it, are named there only.",
  },
  canada: {
    a3: "CAN", stateWord: "Provinces, territories",
    lon0: -96.0, lat0: 62.0,
    fit: { pad: 14, box: [-142, 41, -52, 84] }, // the frame is fitted to Canada's own outline (padding in px)
    elevation: ["ETOPO_2022_v1_60s_N90W180_surface.tif"],
    exaggeration: 12, resampling: "average",
    states: {
      names: { Québec: "Quebec" },
      noLabel: [], abbr: "iso", unit: "province or territory",
    },
    cityPop: "pop", cityMinPop: 500000, omitCities: ["Oshawa", "Hamilton", "Kitchener"], statesFirst: true,
    stateCapitals: ["Victoria", "Edmonton", "Regina", "Winnipeg", "Toronto", "Quebec City", "Fredericton", "Halifax", "Charlottetown", "St. John's", "Whitehorse", "Yellowknife", "Iqaluit"],
    cityNames: {},
    rivers: { Mackenzie: "Mackenzie", Peace: "Peace", "Saint Lawrence": "St. Lawrence", Slave: "Slave", Yukon: "Yukon", Columbia: "Columbia", Nelson: "Nelson", "North Saskatchewan": "Saskatchewan", Saskatchewan: "Saskatchewan", Athabasca: "Athabasca", Fraser: "Fraser", Churchill: "Churchill", Liard: "Liard", Thelon: "Thelon", Back: "Back", Coppermine: "Coppermine", Albany: "Albany", Ottawa: "Ottawa", "R. des Outaouais": "Ottawa", "La Grande": "La Grande", Stikine: "Stikine", Teslin: "Yukon", Porcupine: "Yukon", Finlay: "Peace", Niagara: "Niagara", "St. Clair": "x", Hudson: "x", Missouri: "x", Mississippi: "x", Madison: "x", Allegheny: "x", Snake: "x", Klamath: "x", Beaver: "Beaver" },
    riverLabels: [["Mackenzie", 11], ["St. Lawrence", 10], ["Yukon", 10], ["Nelson", 10], ["Saskatchewan", 10], ["Peace", 10], ["Fraser", 9], ["Churchill", 9], ["Columbia", 9]],
    lakes: ["Great Bear Lake", "Great Slave Lake", "Lake Erie", "Lake Huron", "Lake Ontario", "Lake Superior", "Lake Michigan", "Lake Saint Clair", "Lake Winnipeg", "Lake Athabasca", "Lake Manitoba", "Lake Winnipegosis", "Lake Nipigon", "Lake of the Woods", "Reindeer Lake", "Réservoir Manicouagan", "Wollaston Lake", "Lake Mistassini", "Baker Lake", "Dubawnt Lake", "Nettilling Lake", "Georgian Bay", "North Channel", "McLeod Bay", "Lac la Martre", "Churchill Lake", "Lake Champlain"],
    lakeLabels: [["Great Bear Lake", "Great Bear Lake", -121.0, 66.0, "middle"], ["Great Slave Lake", "Great Slave Lake", -114.0, 61.0, "middle"], ["Lake Winnipeg", "Lake Winnipeg", -97.2, 52.9, "start"]],
    seas: [["Arctic Ocean", -138.0, 76.6, 12], ["Beaufort Sea", -134.0, 71.1, 10], ["Hudson Bay", -85.0, 59.5, 12], ["Baffin Bay", -65.0, 71.5, 12], ["Labrador Sea", -54.0, 55.0, 11], ["Atlantic Ocean", -61.2, 41.0, 12], ["Gulf of St. Lawrence", -62.3, 48.6, 8]],
    ranges: [["ROCKY MOUNTAINS", -116.6, 54.0], ["Coast Mountains", -128.5, 53.2], ["Mackenzie Mtns", -130.4, 64.3], ["St. Elias Mtns", -139.9, 60.55], ["CANADIAN SHIELD", -87.0, 50.7], ["Appalachians", -66.4, 46.9], ["Torngat Mtns", -64.0, 59.0]],
    neighbourCaps: false, callouts: [{ a3: "SPM", text: ["Saint Pierre", "and Miquelon", "(France)"], lon: -56.3, lat: 46.9, dx: 40, dy: 34, align: "end" }],
    scaleKm: 1000, citySize: 10.5,
    desc: { political: "ten provinces and three territories, their capitals, major cities, major rivers and neighboring countries", relief: "the Rocky Mountains and Pacific ranges in the west, the Canadian Shield around Hudson Bay, the Arctic islands and the Appalachians in the east" },
    politicalNote: "Borders are the internationally recognized ones. Hans Island is drawn as settled by the 2022 Canada–Denmark agreement; there is no disputed area on this map. Saint Pierre and Miquelon, off Newfoundland, belongs to France.",
  },
  australia: {
    a3: "AUS", stateWord: "States, territories",
    lon0: 134.0, lat0: -25.5,
    window: { west: 112.2, east: 154.6, south: -44.0, north: -9.4 }, // the mainland and Tasmania; the distant external territories are left off (README)
    elevation: ["ETOPO_2022_v1_60s_N90W180_surface.tif"],
    exaggeration: 20, resampling: "average",
    states: {
      names: { "Lord Howe Island": "New South Wales", "Macquarie Island": "Tasmania" }, // islands that belong to a state are drawn with it
      noLabel: ["Jervis Bay Territory"], leaderOnly: ["Australian Capital Territory"], abbr: "iso", unit: "state or territory",
    },
    forceLabels: { IDN: 8.5, PNG: 8.5 },
    cityPop: "pop", cityMinPop: 500000, omitCities: ["Cranbourne"], statesFirst: true,
    stateCapitals: ["Sydney", "Brisbane", "Perth", "Adelaide", "Canberra", "Melbourne", "Darwin", "Hobart"],
    cityNames: {},
    rivers: { Murray: "Murray", Darling: "Darling", Barwon: "Darling", Lachlan: "Lachlan", Macquarie: "Macquarie", Burdekin: "Burdekin", Fitzroy: "Fitzroy", Mitchell: "Mitchell", Ord: "Ord", Victoria: "Victoria", Daly: "Daly", Roper: "Roper", Derwent: "Derwent", Tamar: "x", Dumaresq: "Darling", Macintyre: "Darling" },
    riverLabels: [["Murray", 10], ["Darling", 10], ["Burdekin", 9], ["Victoria", 9], ["Ord", 9]],
    lakes: ["Lake Eyre North", "Lake Eyre South", "Lake Torrens", "Lake Gairdner", "Lake Frome", "Lake Mackay", "Lake Disappointment", "Lake Argyle", "Lake Amadeus", "Lake Carnegie", "Lake Barlee", "Lake Carey", "Lake Everard", "Lake Hume", "Lake Pedder", "Lake Gordon", "Lake Moore"],
    lakeLabels: [["Lake Eyre North", "Lake Eyre", 137.4, -28.1, "start"]],
    seas: [["Indian Ocean", 114.4, -37.6, 12], ["Timor Sea", 126.6, -11.9, 10.5], ["Arafura Sea", 134.8, -9.9, 10.5], ["Coral Sea", 150.6, -15.4, 11], ["Tasman Sea", 152.9, -39.3, 10.5], ["Great Australian Bight", 130.8, -34.6, 10.5], ["Southern Ocean", 140.0, -43.2, 10.5], ["Gulf of Carpentaria", 139.5, -14.6, 9.5]],
    ranges: [["Great Dividing Range", 148.6, -25.4], ["Australian Alps", 147.0, -37.0], ["MacDonnell Ranges", 133.4, -23.6], ["Hamersley Range", 118.2, -22.6], ["Flinders Ranges", 138.8, -31.4], ["Kimberley", 126.2, -16.6], ["Musgrave Ranges", 132.0, -26.2]],
    neighbourCaps: false,
    scaleKm: 500, citySize: 11,
    desc: { political: "six states, two mainland territories, their capitals, major cities, major rivers and neighboring countries", relief: "the low interior and western plateau, the Great Dividing Range along the east coast and the highlands of Tasmania" },
    politicalNote: "Borders are the internationally recognized ones; no area in this frame is disputed. The Australian Antarctic Territory and Australia's distant external territories (Christmas, Cocos (Keeling), Norfolk, Lord Howe, Macquarie, Heard and McDonald Islands and others) are outside the frame.",
  },
};

// Territories the country data does not link to a sovereign, and parts of a country that are named on their own where they show (Corsica).
const TERRITORY_PARENT = { GRL: "DNK", SPM: "FRA" };
const PART_NAMES = { FRA: [{ name: "Corsica", box: [8.3, 41.2, 9.8, 43.2] }] };

// ---------- the frame, the projection and the colours ----------
const D2R = Math.PI / 180;
const WIDTH = 1000;
const RASTER_SCALE = 1.5, DENSITY_SCALE = 1.0;
const cssMaps = read("maps/maps.css");
const densityBlock = cssMaps.slice(cssMaps.indexOf("/* density:start"), cssMaps.indexOf("/* density:end"));
const palettes = [...densityBlock.matchAll(/--d0: [^}]*\}/g)].map((m) => [...m[0].matchAll(/--d(\d): (#[0-9a-f]{6})/g)].sort((a, b) => a[1] - b[1]).map((x) => x[2]));
if (palettes.length < 2 || palettes.some((p) => p.length !== 8)) throw new Error("density palette not found in maps/maps.css");
const DENSITY = {
  limits: [5, 25, 100, 250, 500, 1000, 2500],
  labels: ["Under 5", "5–25", "25–100", "100–250", "250–500", "500–1,000", "1,000–2,500", "2,500 or more"],
  palette: { light: palettes[0], dark: palettes[1] },
};
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbHex = (c) => "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
// Lowlands green, uplands yellow to tan, high ground brown, the Alps grey to white. The dark ramp is built for a dark page: darker overall, but with
// wide steps between lowland, upland and Alpine tones so the three zones stay easy to tell apart.
const RELIEF_LIGHT = [[0, "#8fc487"], [100, "#a9d492"], [250, "#d3e59c"], [400, "#eee7a1"], [600, "#e3c985"], [900, "#cf9f68"], [1300, "#b3794f"], [1800, "#96644a"], [2400, "#a99b96"], [3000, "#d6d0cc"], [3800, "#f4f2f0"]];
const RELIEF_DARK = [[0, "#2c5a47"], [100, "#3d6c50"], [250, "#62855a"], [400, "#91905f"], [600, "#a38a58"], [900, "#a87550"], [1300, "#92614a"], [1800, "#8c6e66"], [2400, "#aaa09e"], [3000, "#d2cdcc"], [3800, "#f2f0f0"]];
const RELIEF = { stops: { light: RELIEF_LIGHT, dark: RELIEF_DARK }, shade: { light: [0.5, 0.8], dark: [0.45, 0.95] }, exaggeration: 7, quality: 82 };
const BAR_MAX = 3200;

function makeProjection(C, fitPoints) {
  const LON0 = C.lon0 * D2R, LAT0 = C.lat0 * D2R;
  const laea = (lon, lat) => {
    const l = lon * D2R, p = lat * D2R;
    const k = Math.sqrt(2 / (1 + Math.sin(LAT0) * Math.sin(p) + Math.cos(LAT0) * Math.cos(p) * Math.cos(l - LON0)));
    return [k * Math.cos(p) * Math.sin(l - LON0), k * (Math.cos(LAT0) * Math.sin(p) - Math.sin(LAT0) * Math.cos(p) * Math.cos(l - LON0))];
  };
  const pts = [], W = C.window;
  if (fitPoints) for (const [lon, lat] of fitPoints) pts.push(laea(lon, lat));
  else for (let i = 0; i <= 200; i++) {
    const lon = W.west + ((W.east - W.west) * i) / 200, lat = W.south + ((W.north - W.south) * i) / 200;
    pts.push(laea(lon, W.south), laea(lon, W.north), laea(W.west, lat), laea(W.east, lat));
  }
  let xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  let minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  if (fitPoints) { // pad the fitted outline by C.fit.pad pixels (of the 1000 px frame)
    const pad = ((maxX - minX) / (WIDTH - 2 * C.fit.pad)) * C.fit.pad;
    minX -= pad; maxX += pad; minY -= pad; maxY += pad;
  }
  const scale = WIDTH / (maxX - minX), height = Math.round((maxY - minY) * scale);
  const project = (lon, lat) => { const [x, y] = laea(lon, lat); return [(x - minX) * scale, (maxY - y) * scale]; };
  const unproject = (x, y) => { // inverse Lambert azimuthal equal-area (unit sphere), pixel -> [lon, lat] in degrees
    const X = x / scale + minX, Y = maxY - y / scale, rho = Math.hypot(X, Y), c = 2 * Math.asin(Math.min(1, rho / 2));
    if (rho === 0) return [C.lon0, C.lat0];
    const lat = Math.asin(Math.cos(c) * Math.sin(LAT0) + (Y * Math.sin(c) * Math.cos(LAT0)) / rho);
    const lon = LON0 + Math.atan2(X * Math.sin(c), rho * Math.cos(LAT0) * Math.cos(c) - Y * Math.sin(LAT0) * Math.sin(c));
    return [(lon / D2R + 540) % 360 - 180, lat / D2R];
  };
  return { project, unproject, minX, maxY, scale, height };
}

// ---------- geometry helpers ----------
// Which subdivisions touch: any border point of one within tol px of the other's border, in the shapes as they are drawn.
function stateNeighbours(states, tol = 0.9) {
  const CELL = 12, grid = new Map(), segs = [];
  for (const [k, polys] of states) for (const p of polys) for (const r of p.rings) for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; segs.push([k, a[0], a[1], b[0], b[1]]); }
  segs.forEach((g, id) => { for (let cx = Math.floor((Math.min(g[1], g[3]) - tol) / CELL); cx <= Math.floor((Math.max(g[1], g[3]) + tol) / CELL); cx++) for (let cy = Math.floor((Math.min(g[2], g[4]) - tol) / CELL); cy <= Math.floor((Math.max(g[2], g[4]) + tol) / CELL); cy++) { const key = cx + "," + cy; if (!grid.has(key)) grid.set(key, []); grid.get(key).push(id); } });
  const adj = new Map([...states.keys()].map((k) => [k, new Set()]));
  const dist = (x, y, g) => { const dx = g[3] - g[1], dy = g[4] - g[2], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((x - g[1]) * dx + (y - g[2]) * dy) / l2)) : 0; return Math.hypot(x - (g[1] + t * dx), y - (g[2] + t * dy)); };
  for (const g of segs) for (const [x, y] of [[g[1], g[2]]]) for (const id of grid.get(Math.floor(x / CELL) + "," + Math.floor(y / CELL)) || []) { const h = segs[id]; if (h[0] !== g[0] && !adj.get(g[0]).has(h[0]) && dist(x, y, h) <= tol) { adj.get(g[0]).add(h[0]); adj.get(h[0]).add(g[0]); } }
  return adj;
}
const ringArea = (r) => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
function clipBox(ring, x0, y0, x1, y1) { // Sutherland-Hodgman against a rectangle
  let out = ring;
  const edges = [[(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((x0 - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]], [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((x1 - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]],
    [(p) => p[1] >= y0, (a, b) => [a[0] + ((y0 - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), y0]], [(p) => p[1] <= y1, (a, b) => [a[0] + ((y1 - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), y1]]];
  for (const [inside, cross] of edges) {
    const input = out; out = [];
    for (let i = 0; i < input.length; i++) {
      const a = input[i], b = input[(i + 1) % input.length], ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(cross(a, b));
    }
    if (!out.length) break;
  }
  return out;
}
const densify = (ring, step = 0.25) => { const out = []; for (let i = 0; i < ring.length; i++) { const a = ring[i]; let b = ring[(i + 1) % ring.length]; if (Math.abs(b[0] - a[0]) > 180) b = [b[0] + (b[0] < a[0] ? 360 : -360), b[1]]; out.push(a); const n = Math.floor(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / step); for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / (n + 1), a[1] + ((b[1] - a[1]) * k) / (n + 1)]); } return out; };
const openRing = (r) => (r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1] ? r.slice(0, -1) : r);
const pathOf = (polys) => polys.map((p) => p.rings.map((r) => "M" + r.map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L") + "Z").join("")).join("");
const inRing = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
const inPoly = (poly, x, y) => inRing(poly.rings[0], x, y) && !poly.rings.slice(1).some((h) => inRing(h, x, y));
const inPolys = (polys, x, y) => polys.some((p) => inPoly(p, x, y));
function distToRings(rings, x, y) {
  let best = Infinity;
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy || 1;
    const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2));
    best = Math.min(best, Math.hypot(x - (a[0] + u * dx), y - (a[1] + u * dy)));
  }
  return best;
}
function pole(polys, step = 3) { // the point deepest inside the largest polygon: [x, y, clearance]
  const big = polys.reduce((m, p) => (Math.abs(ringArea(p.rings[0])) > Math.abs(ringArea(m.rings[0])) ? p : m));
  const xs = big.rings[0].map((p) => p[0]), ys = big.rings[0].map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let best = [(x0 + x1) / 2, (y0 + y1) / 2, 0];
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) if (inPoly(big, x, y)) { const d = distToRings(big.rings, x, y); if (d > best[2]) best = [x, y, d]; }
  return best;
}
// a label box lies whole inside a shape: sampled along its top, middle and bottom lines, not only at the corners (a concave border can cut through between them)
const boxInPolys = (polys, b, step = 2.5) => { const n = Math.max(1, Math.ceil((b[2] - b[0]) / step)); for (let i = 0; i <= n; i++) for (const y of [b[1], (b[1] + b[3]) / 2, b[3]]) if (!inPolys(polys, b[0] + (i * (b[2] - b[0])) / n, y)) return false; return true; };
const tw = (t, size, sp = 0) => [...t.normalize("NFD").replace(/[\u0300-\u036f]/g, "")].reduce((s, c) => s + size * ((c >= "A" && c <= "Z" ? 0.72 : c === " " ? 0.3 : c === "i" || c === "l" || c === "t" || c === "." ? 0.32 : 0.56) + sp), 0);
const overlap = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

// ---------- one country ----------
function buildCountry(slug, C) {
  const countries = JSON.parse(read("data/countries.json"));
  const country = countries.find((c) => c.alpha3Code === C.a3);
  const name = T.getBorderDisplayName ? country.name : country.name;
  const numToA3 = new Map(countries.filter((c) => c.numericCode).map((c) => [c.numericCode, c.alpha3Code]));
  const nameToA3 = new Map(countries.map((c) => [c.name, c.alpha3Code]));
  const topology = JSON.parse(read("data/countries-10m-uncut.json"));
  let fitPoints = null;
  if (C.fit) { // the frame fits the country's own outline (islands inside C.fit.box)
    const g = topology.objects.countries.geometries.find((q) => numToA3.get(q.id) === C.a3);
    const geo = topojson.feature(topology, g).geometry, b = C.fit.box;
    fitPoints = (geo.type === "Polygon" ? [geo.coordinates] : geo.coordinates).flatMap((poly) => poly[0].filter(([lo, la]) => lo >= b[0] && lo <= b[2] && la >= b[1] && la <= b[3]));
  }
  const P = makeProjection(C, fitPoints);
  const { project } = P, HEIGHT = P.height;
  const outDir = path.join(ROOT, "country", slug, "details");
  const vecFile = path.join(ROOT, "map-data/country-details", `${slug}.json`);
  fs.mkdirSync(outDir, { recursive: true });
  let geoBox;
  if (C.window) geoBox = [C.window.west - 1.5, C.window.south - 1.5, C.window.east + 1.5, C.window.north + 1.5];
  else { // the longitude/latitude extent of the frame, sampled along its edges
    const ll = [];
    for (let i = 0; i <= 100; i++) for (const [x, y] of [[(i / 100) * WIDTH, 0], [(i / 100) * WIDTH, HEIGHT], [0, (i / 100) * HEIGHT], [WIDTH, (i / 100) * HEIGHT]]) ll.push(P.unproject(x, y));
    geoBox = [Math.min(...ll.map((p) => p[0])) - 1.5, Math.min(...ll.map((p) => p[1])) - 1.5, Math.max(...ll.map((p) => p[0])) + 1.5, Math.max(...ll.map((p) => p[1])) + 1.5];
  }


  // --- land shapes (the 10m atlas before disputed areas are cut out, as on the regional maps) ---
  const raw = new Map();
  for (const g of topology.objects.countries.geometries) {
    const a3 = numToA3.get(g.id) || (g.id === undefined ? nameToA3.get(g.properties?.name) : undefined); // a few entries (French Guiana, Kosovo) carry no numeric id
    if (!a3) continue;
    const geo = topojson.feature(topology, g).geometry;
    const polys = geo.type === "Polygon" ? [geo.coordinates] : geo.coordinates;
    const keep = polys.filter((poly) => { const xs = poly[0].map((q) => q[0]), ys = poly[0].map((q) => q[1]); return Math.min(...xs) <= geoBox[2] && Math.max(...xs) >= geoBox[0] && Math.min(...ys) <= geoBox[3] && Math.max(...ys) >= geoBox[1]; });
    if (keep.length) raw.set(a3, [...(raw.get(a3) || []), ...keep]); // two atlas entries can share a numeric id (Australia and Ashmore and Cartier Islands)
  }
  const projRing = (ring) => clipBox(densify(openRing(ring)).map(([lo, la]) => project(lo, la)), -20, -20, WIDTH + 20, HEIGHT + 20);
  const projectPolys = (polys, minArea = 0.05) => polys.map((poly) => {
    const outer = projRing(poly[0]);
    if (outer.length < 3 || Math.abs(ringArea(outer)) < minArea) return null;
    return { rings: [outer, ...poly.slice(1).map(projRing).filter((r) => r.length >= 3 && Math.abs(ringArea(r)) >= minArea)] };
  }).filter(Boolean);
  let shapes = new Map();
  for (const [a3, polys] of raw) { const p = projectPolys(polys, (C.keepTiny || []).includes(a3) ? 0 : 0.05); if (p.length) shapes.set(a3, p); }
  shapes = simplifyShapes(shapes, 0.18).shapes;
  const disp = (a3) => (T.getBorderDisplayName ? T.getBorderDisplayName(countries.find((c) => c.alpha3Code === a3).name) : countries.find((c) => c.alpha3Code === a3).name);
  const landShapes = [...shapes.entries()];
  // The site's rule for territories (see getBorderChips): the territory with its sovereign in brackets, "French Guiana (France)".
  const labelName = (a3) => { const c = countries.find((q) => q.alpha3Code === a3), parent = c.parent?.of || TERRITORY_PARENT[a3]; return parent ? `${disp(a3)} (${disp(parent)})` : disp(a3); };
  const partName = (a3, lon, lat) => { const hit = (PART_NAMES[a3] || []).find((q) => lon >= q.box[0] && lon <= q.box[2] && lat >= q.box[1] && lat <= q.box[3]); return hit ? `${hit.name} (${disp(a3)})` : labelName(a3); };
  const homeShape0 = shapes.get(C.a3);
  // --- raster and vector data from the raw downloads (only on request) ---
  if (process.argv.includes("--rasters")) {
    const cfg = {
      slug, iso3: C.a3, outDir, vectorsOut: vecFile, geoBox,
      frame: { lon0: C.lon0, lat0: C.lat0, minX: P.minX, maxY: P.maxY, scale: P.scale, width: WIDTH, height: HEIGHT, rasterScale: RASTER_SCALE, densityScale: DENSITY_SCALE },
      sources: { population: "raw/worldpop/global_pop_2024_CN_1km_R2024A_v1.tif", elevation: (C.elevation || ["ETOPO_2022_v1_15s_N60E000_surface.tif", "ETOPO_2022_v1_15s_N60E015_surface.tif"]).map((f) => `raw/etopo/${f}`) },
      resampling: C.resampling || "bilinear", stateGroup: C.states.group || null,
      density: DENSITY, relief: { ...RELIEF, exaggeration: C.exaggeration || RELIEF.exaggeration }, riverNames: C.rivers, lakeNames: C.lakes,
      masks: { density: homeShape0.map((p) => p.rings), relief: [...shapes.values()].flat().map((p) => p.rings) }, // the rasters carry their own outline (anti-aliased alpha), so the page needs no SVG clip-path for them
    };
    const cfgFile = path.join(process.env.TMPDIR || "/tmp", `country-details-${slug}.json`);
    fs.writeFileSync(cfgFile, JSON.stringify(cfg));
    execFileSync(VENV_PYTHON, ["-I", path.join(ROOT, "scripts/country-details-prepare.py"), cfgFile], { cwd: ROOT, stdio: "inherit" });
    fs.unlinkSync(cfgFile);
  }
  for (const f of ["density-light", "density-dark", "relief-light", "relief-dark"]) if (!fs.existsSync(path.join(outDir, `${f}.webp`))) throw new Error(`Missing ${f}.webp: run with --rasters`);
  const V = JSON.parse(fs.readFileSync(vecFile, "utf8"));

  // --- vector layers ---
  const projLine = (line) => { // break a polyline where it leaves the frame
    const runs = []; let cur = [];
    for (const [lo, la] of line) { const [x, y] = project(lo, la); if (x < -15 || y < -15 || x > WIDTH + 15 || y > HEIGHT + 15) { if (cur.length > 1) runs.push(cur); cur = []; } else cur.push([x, y]); }
    if (cur.length > 1) runs.push(cur);
    return runs;
  };
  const states = new Map(); // English name -> polys
  const stateKeys = new Map();
  const stateAbbr = new Map(); // English name -> short form, used where the full name does not fit inside the state
  for (const s of V.states) {
    const en = C.states.names[s.name] || s.name;
    const polys = projectPolys(s.rings.map((r) => [r]), 0.02);
    if (!polys.length) continue; // outside the frame (Lord Howe Island, Macquarie Island)
    states.set(en, [...(states.get(en) || []), ...polys]);
    stateKeys.set(en, new Set([...(stateKeys.get(en) || []), ...s.rings.flat().map((p) => p.join(","))]));
    const ab = (C.states.abbrOverride || {})[en] || (C.states.abbr === "iso" ? (s.iso || "").split("-")[1] : (C.states.abbr || {})[en]);
    if (ab && /^[A-Z]{2,4}$/.test(ab) && !stateAbbr.has(en)) stateAbbr.set(en, ab);
  }
  { const sim = simplifyShapes(states, 0.18).shapes; for (const [k, v] of sim) states.set(k, v); }
  // Colours: subdivisions that touch (any border point of one within 0.9 px of the other's border, as drawn) get different colours, and the result is checked.
  const adj = stateNeighbours(states);
  const colour = new Map();
  { // most-constrained first (DSATUR): the state with the most differently coloured neighbours picks next
    const left = new Set(states.keys());
    while (left.size) {
      const sat = (k) => new Set([...adj.get(k)].filter((n) => colour.has(n)).map((n) => colour.get(n))).size;
      const k = [...left].sort((a, b) => sat(b) - sat(a) || adj.get(b).size - adj.get(a).size || a.localeCompare(b))[0];
      const used = new Set([...adj.get(k)].map((n) => colour.get(n)));
      let c = 0; while (used.has(c)) c++;
      if (c > 5) throw new Error(`${slug}: ${k} needs a seventh colour`);
      colour.set(k, c); left.delete(k);
    }
  }
  for (const [a, ns] of adj) for (const b of ns) if (colour.get(a) === colour.get(b)) throw new Error(`${slug}: neighbouring ${a} and ${b} share colour ${colour.get(a)}`);
  const homeShape = shapes.get(C.a3);
  const rivers = new Map(); // river -> { runs, rank }
  for (const r of V.rivers) {
    const g = r.group; if (g === "x") continue;
    const e = rivers.get(g) || { runs: [], rank: 99 };
    e.rank = Math.min(e.rank, r.rank);
    for (const line of r.lines) e.runs.push(...projLine(line).filter((run) => run.some(([x, y]) => inPolys(homeShape, x, y))));
    rivers.set(g, e);
  }
  const lakes = V.lakes.map((l) => ({ name: l.name, polys: projectPolys(l.rings.map((r) => [r]), 0.02) })).filter((l) => l.polys.length);
  const lakePath = pathOf(lakes.flatMap((l) => l.polys));
  const SC = new Set(C.stateCapitals), popField = C.cityPop || "popMin", omit = new Set(C.omitCities || []);
  const seen = new Map(); // Natural Earth lists a few places twice (Natal); keep the larger entry
  for (const c of V.cities) if (c.adm0 === C.a3 && (!seen.has(c.name) || seen.get(c.name).pop < c.pop)) seen.set(c.name, c);
  const isBigNE = (c) => c.capital === 1 || (c[popField] >= C.cityMinPop && !omit.has(c.name));
  const homeCities = [...seen.values()].filter((c) => SC.has(c.name) || isBigNE(c))
    .map((c) => ({ ...c, ne: c.name, name: (C.cityNames || {})[c.name] || c.name, xy: project(c.lon, c.lat), stateCap: SC.has(c.name), fed: c.capital === 1, big: isBigNE(c) }))
    .filter((c) => c.xy[0] > 0 && c.xy[0] < WIDTH && c.xy[1] > 0 && c.xy[1] < HEIGHT)
    .sort((a, b) => (b.fed - a.fed) || (b[popField] - a[popField])); // the national capital and the biggest cities choose their label spot first
  for (const n of C.stateCapitals) if (!homeCities.some((c) => c.ne === n)) throw new Error(`state capital ${n} not found in the city data`);
  const neighbourCapitals = C.neighbourCaps === false ? [] : V.cities.filter((c) => c.adm0 !== C.a3 && c.capital === 1 && c.pop > 100000).map((c) => ({ ...c, xy: project(c.lon, c.lat) })).filter((c) => c.xy[0] > 30 && c.xy[0] < WIDTH - 30 && c.xy[1] > 30 && c.xy[1] < HEIGHT - 30 && shapes.has(c.adm0) && !(C.skipCaps || []).includes(c.adm0));

  // --- label layout ---
  const SZ = C.citySize || 11; // city names
  function layoutCities(placed, cities, size0 = SZ, B = [4, 4, WIDTH - 4, HEIGHT - 4]) {
    const out = [];
    for (const c of cities) {
      const [x, y] = c.xy, r = 5;
      let done = null, size = size0;
      const inside = (b) => b[0] >= B[0] && b[2] <= B[2] && b[1] >= B[1] && b[3] <= B[3] && !placed.some((q) => overlap([b[0] - 1.5, b[1] - 1, b[2] + 1.5, b[3] + 1], q)); // a 1.5 px gap between names
      const beside = (sz) => { // beside the dot: right, left, above, below, then the four diagonals
        const w = tw(c.name, sz) * 1.08 + 4, h = sz * 1.2;
        const spots = [[x + r, y - h / 2, "start", x + r + 1, y + sz * 0.36], [x - r - w, y - h / 2, "end", x - r - 1, y + sz * 0.36],
          [x - w / 2, y - h - r + 1, "middle", x, y - r - 2], [x - w / 2, y + r - 1, "middle", x, y + r + sz - 1],
          [x + r, y - h - 1, "start", x + r + 1, y - 3], [x + r, y + 1, "start", x + r + 1, y + sz - 1],
          [x - r - w, y - h - 1, "end", x - r - 1, y - 3], [x - r - w, y + 1, "end", x - r - 1, y + sz - 1]];
        for (const [bx, by, anchor, tx, ty] of spots) { const box = [bx, by, bx + w, by + h]; if (inside(box)) return { box, anchor, tx, ty }; }
        return null;
      };
      const leadered = (sz) => { // no free spot beside the dot: the name a little way off, joined to it by a line
        const w = tw(c.name, sz) * 1.08 + 4, h = sz * 1.2;
        for (let rad = 18; rad <= 80; rad += 8) for (let k = 0; k < 16; k++) {
          const ang = (k / 16) * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang), cx = x + rad * ca, cy = y + rad * sa;
          const anchor = ca > 0.3 ? "start" : ca < -0.3 ? "end" : "middle", bx = anchor === "start" ? cx : anchor === "end" ? cx - w : cx - w / 2, box = [bx, cy - h / 2, bx + w, cy + h / 2];
          if (!inside(box)) continue;
          const lx = Math.max(box[0], Math.min(box[2], x)), ly = Math.max(box[1], Math.min(box[3], y));
          return { box, anchor, tx: anchor === "start" ? bx + 1 : anchor === "end" ? bx + w - 1 : cx, ty: cy + sz * 0.36, leader: [x, y, lx, ly] };
        }
        return null;
      };
      // full size beside the dot; full size on a leader; then a size or two smaller beside the dot, and last smaller on a leader
      const tries = size0 === SZ ? [[SZ, false], [SZ, true], [SZ - 1.5, false], [SZ - 3, false], [SZ - 3, true]] : [[size0, false]];
      for (const [sz, lead] of tries) { if (lead && c.fed === undefined) continue; done = lead ? leadered(sz) : beside(sz); if (done) { size = sz; break; } }
      if (process.env.DEBUG_CITY === c.name) console.log(`city ${c.name} xy ${f1(x)},${f1(y)} size ${size} leader ${!!(done && done.leader)} box ${done && done.box.map(f1)} blockers ${placed.filter((q) => done && overlap(q, [done.box[0] - 30, done.box[1] - 30, done.box[2] + 30, done.box[3] + 30])).map((q) => q.map(f1).join(":")).join(" | ")}`);
      if (done) { placed.push(done.box); out.push({ ...c, ...done, size }); } else console.log(`no label spot for ${c.name}`);
      placed.push([x - 3.5, y - 3.5, x + 3.5, y + 3.5]);
    }
    return out;
  }
  const dotBoxes = (cities) => cities.map((c) => [c.xy[0] - 3.5, c.xy[1] - 3.5, c.xy[0] + 3.5, c.xy[1] + 3.5]);
  const bigCities = homeCities.filter((c) => c.fed || c.big); // the cities on the density and topography maps
  const labelSet = (extra = [], cities = homeCities) => [...dotBoxes(cities), ...dotBoxes(neighbourCapitals), ...extra];

  // Neighbouring countries and territories that show in the frame are named. A part big enough gets its name inside it (on a second, far-off part
  // too: Alaska, Corsica); a part too small for that gets a ring and a name on a leader line (Malta). Territories carry their sovereign in brackets.
  const neighbourLabels = [];
  const FORCE = C.forceLabels || {};
  const seaBoxes = C.seas.map(([n, lo, la, size]) => { const [x, y] = project(lo, la), hw = tw(n, size, 0.08) / 2; return { n, box: [x - hw - 2, y - size, x + hw + 2, y + 4], ok: !(x - hw < 6 || x + hw > WIDTH - 6 || y < size || y > HEIGHT - 6) }; });
  const rangeBoxes = C.ranges.map(([n, lo, la]) => { const [x, y] = project(lo, la), w = tw(n, 11, 0.1); return [x - w / 2, y - 12, x + w / 2, y + 4]; });
  const lakeBoxes = C.lakeLabels.map(([, n, lo, la, anchor = "start"]) => { const [x, y] = project(lo, la), w = tw(n, 9.5, 0.04) + 2, x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2; return [x0, y - 10, x0 + w, y + 3]; });
  const buildCallout = (o, strict = true) => {
    const [x, y] = o.xy || project(o.lon, o.lat), size = 8.5, lines = [].concat(o.text).map((t) => t.toUpperCase());
    const w = Math.max(...lines.map((t) => tw(t, size, 0.05))) + 4, h = size * 1.3 * lines.length, end = (o.align || (o.dx < 0 ? "end" : "start")) === "end";
    const bx = end ? x + o.dx - w : x + o.dx, by = y + o.dy - h / 2;
    if (bx < 4 || bx + w > WIDTH - 4 || by < 4 || by + h > HEIGHT - 4) { if (strict) throw new Error(`callout ${lines[0]} is not inside the frame`); return null; }
    return { ...o, lines, xy: [x, y], size, box: [bx, by, bx + w, by + h], anchor: end ? "end" : "start", tx: end ? bx + w - 2 : bx + 2, ty: by + size * 1.0, lead: [x, y, Math.max(bx, Math.min(bx + w, x)), Math.max(by, Math.min(by + h, y))] };
  };
  const callouts = (C.callouts || []).map((o) => buildCallout(o));
  neighbourLabels.push(...callouts.map((o) => ({ a3: o.a3, box: o.box, callout: true })));
  const homeLandAt = (x, y) => inPolys(homeShape, x, y);
  const parts = [];
  for (const [a3, polys] of landShapes) {
    if (a3 === C.a3) continue;
    for (const p of polys) {
      const rings = p.rings.map((r) => clipBox(r, 6, 6, WIDTH - 6, HEIGHT - 6)).filter((r) => r.length >= 3);
      if (!rings.length) continue;
      const area = Math.abs(ringArea(rings[0]));
      if (area < 12) continue;
      const poly = { rings }, [px, py, clr] = pole([poly], 4), [lon, lat] = P.unproject(px, py);
      parts.push({ a3, poly, area, px, py, clr, edge: rings[0].some(([x, y]) => x <= 6.1 || y <= 6.1 || x >= WIDTH - 6.1 || y >= HEIGHT - 6.1), text: partName(a3, lon, lat).toUpperCase() });
      if (process.env.DEBUG_PARTS && area > 20) console.log(`part ${a3} ${partName(a3, lon, lat)} area ${Math.round(area)} clr ${clr.toFixed(1)} edge ${rings[0].some(([x, y]) => x <= 6.1 || y <= 6.1 || x >= WIDTH - 6.1 || y >= HEIGHT - 6.1)}`);
    }
  }
  const labelled = new Map(); // name -> where its labels went
  for (const pt of parts.sort((a, b) => b.area - a.area)) {
    const { a3, px, py, clr, text: label } = pt, prev = labelled.get(label) || [];
    if (callouts.some((o) => o.a3 === a3)) continue; // placed by hand
    if (prev.length && (pt.area < 1500 || prev.some(([x, y]) => Math.hypot(x - px, y - py) < 220))) continue;
    let item = null;
    let size = 14; while (size > 8 && tw(label, size, 0.05) / 2 > clr * 1.5) size -= 1;
    if (tw(label, size, 0.05) / 2 > clr * 1.6 || clr < 10) { if (FORCE[a3]) size = FORCE[a3]; else size = 0; }
    if (size) {
      const half = tw(label, size, 0.05) / 2, cx = Math.max(8 + half, Math.min(WIDTH - 8 - half, px)), cy = Math.max(8 + size * 0.6, Math.min(HEIGHT - 8 - size * 0.6, py)); // kept whole inside the frame
      if (Math.abs(cx - px) <= half * 0.6) item = { a3, text: label, x: cx, y: cy, size, box: [cx - half, cy - size * 0.6, cx + half, cy + size * 0.6] }; // else most of the label would have to move: the country is hardly in the frame
    }
    if (!item && !prev.length) { // a narrow strip along an edge (Alaska on the Canada map): the name runs up the strip
      for (let sz = 12; sz >= 8 && !item; sz--) {
        const half = tw(label, sz, 0.05) / 2, cy = Math.max(10 + half, Math.min(HEIGHT - 10 - half, py));
        if (clr >= sz * 0.62 && inPoly(pt.poly, px, cy - half) && inPoly(pt.poly, px, cy + half)) item = { a3, text: label, x: px, y: cy, size: sz, rot: true, box: [px - sz * 0.6, cy - half, px + sz * 0.6, cy + half] };
      }
    }
    if (!item) { // an irregular part, or one cut by the frame: the name goes where it fits whole inside the part
      const xs = pt.poly.rings[0].map((q) => q[0]), ys = pt.poly.rings[0].map((q) => q[1]), cand = [];
      for (let y = Math.min(...ys); y <= Math.max(...ys); y += 3) for (let x = Math.min(...xs); x <= Math.max(...xs); x += 3) if (inPoly(pt.poly, x, y)) cand.push([x, y, distToRings(pt.poly.rings, x, y)]);
      cand.sort((a, b) => b[2] - a[2]);
      for (let sz = 11; sz >= 8 && !item; sz--) {
        const w = tw(label, sz, 0.05) + 2, h = sz * 1.1;
        for (const [x, y] of cand.slice(0, 600)) {
          const box = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
          if (box[0] < 8 || box[2] > WIDTH - 8 || box[1] < 8 || box[3] > HEIGHT - 8) continue;
          if (![[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]], [x, box[1]], [x, box[3]], [box[0], y], [box[2], y]].every(([qx, qy]) => inPoly(pt.poly, qx, qy))) continue;
          if (neighbourLabels.some((k) => overlap(k.box, box))) continue;
          item = { a3, text: label, x, y, size: sz, box }; break;
        }
      }
    }
    if (item && neighbourLabels.some((k) => overlap(k.box, item.box))) item = null; // two names never share a spot
    if (item) { neighbourLabels.push(item); labelled.set(label, [...prev, [px, py]]); continue; }
    if (prev.length || pt.area < (pt.edge ? 300 : 40)) continue;
    // too small for its name: a ring on the spot, the name a little way off in free space (not over the featured country), joined by a line
    const size2 = 8.5, w2 = tw(label, size2, 0.05) + 4;
    let co = null;
    for (let rad = 22; rad <= 110 && !co; rad += 6) for (let k = 0; k < 24 && !co; k++) {
      const ang = (k / 24) * Math.PI * 2, dx = rad * Math.cos(ang), dy = rad * Math.sin(ang), align = dx < 0 ? "end" : "start";
      const c = buildCallout({ a3, text: label, xy: [px, py], dx, dy, align }, false);
      if (!c || neighbourLabels.some((k2) => overlap(k2.box, c.box)) || seaBoxes.some((q) => q.ok && overlap(q.box, c.box)) || rangeBoxes.some((q) => overlap(q, c.box))) continue;
      if ([[c.box[0], c.box[1]], [c.box[2], c.box[1]], [c.box[0], c.box[3]], [c.box[2], c.box[3]], [(c.box[0] + c.box[2]) / 2, (c.box[1] + c.box[3]) / 2]].some(([x, y]) => homeLandAt(x, y))) continue;
      co = c;
    }
    if (co) { callouts.push(co); neighbourLabels.push({ a3, box: co.box, callout: true }); labelled.set(label, [[px, py]]); } else console.log(`no label spot for ${label}`);
  }
  const calloutMarkup = callouts.map((o) => `<line class="leader" x1="${f1(o.lead[0])}" y1="${f1(o.lead[1])}" x2="${f1(o.lead[2])}" y2="${f1(o.lead[3])}" /><circle class="callout-ring" cx="${f1(o.xy[0])}" cy="${f1(o.xy[1])}" r="4.2" /><text class="lbl context" x="${f1(o.tx)}" y="${f1(o.ty)}" style="text-anchor:${o.anchor}" font-size="${o.size}" letter-spacing="0.05em">${o.lines.map((t, i) => `<tspan x="${f1(o.tx)}" dy="${i ? f1(o.size * 1.3) : 0}">${esc(t)}</tspan>`).join("")}</text>`).join("\n      ");
  const calloutBlock = calloutMarkup ? `\n      ${calloutMarkup}` : "";

  // The national capital, regional capitals and big cities pick their label spots first (Germany); with "statesFirst" (the large countries, where
  // city names are the ones that can move to a leader line) the state names are placed first and the cities find room around them.
  // ----- where the legends and the scale bar go -----
  // Each goes in the corner that covers no land of the featured country and the fewest labels, preferably open sea (neighbouring land costs a little).
  const kmToUnits = (km) => (km / 6371) * P.scale;
  const SK = C.scaleKm || 200;
  const scaleBoxAt = (left) => { const len = kmToUnits(SK), x0 = left ? 24 : WIDTH - 24 - len; return [x0 - 4, HEIGHT - 50, x0 + len + 6, HEIGHT - 20]; };
  const neighbourShapes = landShapes.filter(([a3]) => a3 !== C.a3).map(([, polys]) => polys);
  const placementCost = (b, labelBoxes, step = 3) => {
    let home = 0, other = 0;
    for (let x = b[0] + 1.5; x < b[2]; x += step) for (let y = b[1] + 1.5; y < b[3]; y += step) { if (inPolys(homeShape, x, y)) home++; else if (neighbourShapes.some((q) => inPolys(q, x, y))) other++; }
    if (!home && homeShape.some((q) => q.rings[0].some(([x, y]) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]))) home = 1; // a small island between the sample points
    return home * 50 + other + labelBoxes.filter((q) => overlap(b, q)).length * 400;
  };
  const labelBoxesAll = [...neighbourLabels.map((l) => l.box), ...seaBoxes.filter((q) => q.ok).map((q) => q.box)];
  const extraBoxes = C.extraObstacles ? C.extraObstacles() : [];
  const scaleOnLeft = C.scaleLeft !== undefined ? C.scaleLeft : placementCost(scaleBoxAt(true), labelBoxesAll) < placementCost(scaleBoxAt(false), labelBoxesAll);
  const scaleBox = scaleBoxAt(scaleOnLeft);
  const legendAt = (w, h, boxes) => { // along the four edges (the corners first), 16 px in
    const cs = [], xs = [], ys = [];
    for (let x = 16; x <= WIDTH - 16 - w + 0.1; x += 20) xs.push(x);
    for (let y = 16; y <= HEIGHT - 16 - h + 0.1; y += 20) ys.push(y);
    xs.push(WIDTH - 16 - w); ys.push(HEIGHT - 16 - h);
    for (const x of xs) for (const y of [16, HEIGHT - 16 - h]) cs.push([x, y]);
    for (const y of ys) for (const x of [16, WIDTH - 16 - w]) cs.push([x, y]);
    let best = null;
    for (const [x, y] of cs) {
      const box = [x, y, x + w, y + h];
      const edgeDist = Math.min(x - 16, WIDTH - 16 - w - x) + Math.min(y - 16, HEIGHT - 16 - h - y); // distance from the nearest corner along the edge (one of the two terms is 0)
      const cost = placementCost(box, boxes) + (overlap(box, scaleBox) ? 1000 : 0) + edgeDist * 0.05;
      if (!best || cost < best.cost - 1e-9) best = { x, y, box, cost };
    }
    return best;
  };
  const densH = 40 + DENSITY.labels.length * 17 + 6, reliefW = 190 + 28;
  const legendD = legendAt(150, densH, labelBoxesAll);
  const legendR = legendAt(reliefW, 76, [...labelBoxesAll, ...rangeBoxes]);
  for (const [k, lg] of [["density", legendD], ["topography", legendR]]) if (lg.cost >= 50) console.log(`${slug}: the legend on the ${k} map covers land or labels (cost ${f1(lg.cost)}, at ${lg.x}, ${lg.y})`);
  // ----- an enlarged inset of a crowded area (Mexico: the centre), in a free corner of the sea, like the Levant on the Middle East map -----
  // The area is outlined on the main map; subdivisions that lie wholly inside it, and the cities in it, are named in the inset only.
  const ins = C.inset && (() => {
    const [x0, y0] = project(C.inset.box[0], C.inset.box[3]), [x1, y1] = project(C.inset.box[2], C.inset.box[1]);
    const z = C.inset.zoom, pw = (x1 - x0) * z, ph = (y1 - y0) * z, HEAD = 24, panelH = HEAD + ph;
    // the panel goes where it covers no land of the country and the fewest labels, as near the area as it can
    const touchesHome = (b) => { for (let x = b[0]; x <= b[2]; x += 3) for (let y = b[1]; y <= b[3]; y += 3) if (inPolys(homeShape, x, y)) return true; return homeShape.some((q) => q.rings[0].some(([x, y]) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3])); };
    let at = C.inset.at, bestCost = Infinity;
    if (!at) for (let x = 8; x + pw <= WIDTH - 8; x += 8) for (let y = 8; y + panelH <= HEIGHT - 8; y += 8) {
      const b = [x - 4, y - 4, x + pw + 4, y + panelH + 4];
      if (overlap(b, scaleBox) || overlap(b, [x0 - 6, y0 - 6, x1 + 6, y1 + 6]) || touchesHome(b)) continue;
      const cost = placementCost(b, labelBoxesAll, 12) + Math.hypot(x + pw / 2 - (x0 + x1) / 2, y + panelH / 2 - (y0 + y1) / 2) * 0.05;
      if (cost < bestCost) { bestCost = cost; at = [x, y]; }
    }
    if (!at) throw new Error(`${slug}: no free place for the inset`);
    const [ax, ay] = at;
    if (ax < 4 || ay < 4 || ax + pw > WIDTH - 4 || ay + HEAD + ph > HEIGHT - 4) throw new Error(`${slug}: the inset is not inside the frame`);
    const zr = (r) => clipBox(r.map(([x, y]) => [(x - x0) * z, (y - y0) * z]), 0, 0, pw, ph);
    const zoom = (polys) => polys.map((q) => ({ rings: [zr(q.rings[0]), ...q.rings.slice(1).map(zr).filter((r) => r.length >= 3)] })).filter((q) => q.rings[0].length >= 3);
    return { x0, y0, x1, y1, z, pw, ph, HEAD, ax, ay, zoom, panel: [ax, ay, ax + pw, ay + HEAD + ph], has: (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1 };
  })();
  if (ins && process.env.DEBUG_PARTS) console.log(`inset panel ${f1(ins.pw)} x ${f1(ins.ph + ins.HEAD)}`);
  if (ins) for (let x = ins.panel[0]; x <= ins.panel[2]; x += 4) for (let y = ins.panel[1]; y <= ins.panel[3]; y += 4) if (inPolys(homeShape, x, y)) throw new Error(`${slug}: the inset covers land of the country at ${f1(x)}, ${f1(y)}`);
  const insetStates = ins ? new Map([...states].map(([en, polys]) => [en, ins.zoom(polys)]).filter(([, q]) => q.length)) : null;
  const inBoxOnly = ins ? new Set([...states].filter(([, polys]) => polys.every((q) => q.rings[0].every(([x, y]) => ins.has(x, y)))).map(([en]) => en)) : new Set();
  const inBoxPartly = ins ? new Set([...insetStates.keys()].filter((en) => !inBoxOnly.has(en))) : new Set();
  const polCities = ins ? homeCities.filter((c) => !ins.has(c.xy[0], c.xy[1])) : homeCities; // the cities on the main map
  const insetCities = ins ? homeCities.filter((c) => ins.has(c.xy[0], c.xy[1])).map((c) => ({ ...c, xy: [(c.xy[0] - ins.x0) * ins.z, (c.xy[1] - ins.y0) * ins.z] })) : [];
  const placedP = labelSet([...neighbourLabels.map((l) => l.box), ...lakeBoxes, scaleBox, ...(ins ? [ins.panel, [ins.x0 - 2, ins.y0 - 2, ins.x1 + 2, ins.y1 + 2]] : [])]);
  const homeLabelsP = C.statesFirst ? [] : layoutCities(placedP, polCities);
  const swide = (l, size) => Math.max(...l.map((t) => tw(t, size, 0.04) * 1.18));
  const nearestOnBox = (box, x, y) => [Math.max(box[0], Math.min(box[2], x)), Math.max(box[1], Math.min(box[3], y))];
  // A state's name goes where it fits whole inside the state. The rule for crowded maps: the full name if it fits at 8 px or more (on two lines where
  // that helps); otherwise the short form (ISO 3166-2 code) at 7 px or more; otherwise the short form (or name) a little way off, joined by a line.
  function placeStateLabels(avoid, S = states, B = [4, 4, WIDTH - 4, HEIGHT - 4], o = {}) {
    const out = [];
    const smax = o.smax || C.stateMax || 13;
    for (const [en, polys] of [...S.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (C.states.noLabel.includes(en) || (o.skip && o.skip.has(en))) continue;
      const big = polys.reduce((m, p) => (Math.abs(ringArea(p.rings[0])) > Math.abs(ringArea(m.rings[0])) ? p : m));
      const xs = big.rings[0].map((p) => p[0]), ys = big.rings[0].map((p) => p[1]);
      const step = Math.max(0.4, Math.min(3, Math.sqrt(Math.abs(ringArea(big.rings[0]))) / 8));
      const cand = [];
      for (let y = Math.min(...ys); y <= Math.max(...ys); y += step) for (let x = Math.min(...xs); x <= Math.max(...xs); x += step) if (inPoly(big, x, y)) cand.push([x, y, distToRings(big.rings, x, y)]);
      cand.sort((a, b) => b[2] - a[2]);
      const words = en.split(/(?<=[ -])/), half = Math.ceil(words.length / 2);
      const variants = [[en.toUpperCase()], ...(words.length > 1 ? [[words.slice(0, half).join("").trim().toUpperCase(), words.slice(half).join("").trim().toUpperCase()]] : [])];
      const abbr = stateAbbr.get(en);
      let found = null;
      for (const blockers of (C.states.leaderOnly || []).includes(en) ? [] : C.statesFirst || o.first ? [avoid] : [avoid, dotBoxes(homeCities)]) { // leaderOnly: named beside the state on a short line // Germany: first clear of every city name; failing that, clear of the dots at least
        for (let size = smax; size >= 8 && !found; size--) for (const lines of variants) {
          const w = swide(lines, size), h = lines.length * size * 1.08;
          for (const [px, py] of cand.slice(0, 900)) {
            const box = [px - w / 2, py - h / 2, px + w / 2, py + h / 2];
            if (!boxInPolys(polys, box)) continue;
            const pad = [box[0] - 2, box[1] - 2, box[2] + 2, box[3] + 2];
            if (blockers.some((d) => overlap(pad, d)) || out.some((o) => overlap(box, o.box))) continue;
            found = { en, lines, x: px, y: py, size, box }; break;
          }
          if (found) break;
        }
        if (!found && abbr) for (let size = 11; size >= 7 && !found; size--) {
          const lines = [abbr], w = swide(lines, size), h = size * 1.08;
          for (const [px, py] of cand.slice(0, 900)) {
            const box = [px - w / 2, py - h / 2, px + w / 2, py + h / 2];
            if (!boxInPolys(polys, box)) continue;
            const pad = [box[0] - 1.5, box[1] - 1.5, box[2] + 1.5, box[3] + 1.5];
            if (blockers.some((d) => overlap(pad, d)) || out.some((o) => overlap(box, o.box))) continue;
            found = { en, lines, x: px, y: py, size, box, abbreviated: true }; break;
          }
        }
        if (found) break;
      }
      if (!found && !(o.noLeader && o.noLeader.has(en))) { // too small for any label inside: the short form (or the name) beside the state, on a line
        const [cx, cy] = cand.length ? cand[0] : [xs.reduce((a, b) => a + b, 0) / xs.length, ys.reduce((a, b) => a + b, 0) / ys.length];
        const lines = [abbr || en.toUpperCase()], size = abbr ? 9 : 8.5, w = swide(lines, size), h = size * 1.1;
        for (let rad = (C.states.leaderOnly || []).includes(en) ? 28 : 8; rad <= 110 && !found; rad += 5) for (let k = 0; k < 24 && !found; k++) {
          const ang = (k / 24) * Math.PI * 2, x = cx + rad * Math.cos(ang), y = cy + rad * Math.sin(ang), box = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
          if (box[0] < B[0] || box[2] > B[2] || box[1] < B[1] || box[3] > B[3]) continue;
          const pad = [box[0] - 1.5, box[1] - 1.5, box[2] + 1.5, box[3] + 1.5];
          if (avoid.some((d) => overlap(pad, d)) || out.some((o) => overlap(box, o.box))) continue;
          const [lx, ly] = nearestOnBox(box, cx, cy);
          found = { en, lines, x, y, size, box, abbreviated: !!abbr, leader: [cx, cy, lx, ly] };
        }
      }
      if (found) out.push(found); else if (!(o.noLeader && o.noLeader.has(en))) console.log(`no label spot for state ${en}`);
    }
    return out;
  }
  const stateLabels = placeStateLabels(placedP, states, undefined, { skip: inBoxOnly, noLeader: inBoxPartly });
  placedP.push(...stateLabels.map((l) => l.box));
  const homeLabelsP2 = C.statesFirst ? layoutCities(placedP, polCities) : homeLabelsP;
  const insetLayout = ins && (() => { // the inset: the cities first, then the subdivisions
    const B = [3, 3, ins.pw - 3, ins.ph - 3], placed = dotBoxes(insetCities);
    const cities = layoutCities(placed, insetCities, SZ, B); // there is room here: the city names first, then the subdivision names in the space left
    return { stateLabels: placeStateLabels(placed, insetStates, B, { first: true, smax: 12 }), cities };
  })();
  const abbrUsed = [...stateLabels, ...(insetLayout ? insetLayout.stateLabels : [])].filter((l) => l.abbreviated).map((l) => [l.lines[0], l.en]).sort((a, b) => a[0].localeCompare(b[0]));

  // --- markup pieces ---
  const labelText = (cls, x, y, size, text, extra = "") => `<text class="${cls}" x="${f1(x)}" y="${f1(y)}" font-size="${size}"${extra}>${esc(text)}</text>`;
  const multi = (l) => (l.lines.length === 1 ? esc(l.lines[0]) : l.lines.map((t, i) => `<tspan x="${f1(l.x)}" dy="${i === 0 ? f1(-((l.lines.length - 1) * l.size * 1.08) / 2 + l.size * 0.36) : f1(l.size * 1.08)}">${esc(t)}</tspan>`).join(""));
  const stateLabelsMarkup = (list) => list.map((l) => `${l.leader ? `<line class="leader" x1="${f1(l.leader[0])}" y1="${f1(l.leader[1])}" x2="${f1(l.leader[2])}" y2="${f1(l.leader[3])}" />` : ""}<text class="lbl state-lbl" x="${f1(l.x)}" y="${f1(l.y)}"${l.lines.length === 1 ? ` dy="${f1(l.size * 0.36)}"` : ""} font-size="${l.size}">${multi(l)}</text>`).join("\n      ");
  const stateLabelMarkup = stateLabelsMarkup(stateLabels);
  const neighbourMarkup = neighbourLabels.filter((l) => !l.callout).map((l) => `<text class="lbl context" x="${f1(l.x)}" y="${f1(l.y + l.size * 0.36)}"${l.rot ? ` transform="rotate(-90 ${f1(l.x)} ${f1(l.y)})"` : ""} font-size="${l.size}" letter-spacing="0.05em">${esc(l.text)}</text>`).join("\n      ");
  const seaMarkup = (legend) => C.seas.map(([n, lo, la, size], i) => { const [x, y] = project(lo, la), hw = tw(n, size, 0.08) / 2; if (x - hw < 6 || x + hw > WIDTH - 6 || y < size || y > HEIGHT - 6) { if (!legend) console.log(`sea label ${n} is not inside the frame (x ${f1(x)}, y ${f1(y)}, half width ${f1(hw)})`); return ""; } if ([scaleBox, legend].some((b) => b && overlap(b, seaBoxes[i].box))) { console.log(`sea label ${n} left off a map: the legend or scale bar is there`); return ""; } return `<text class="sea" x="${f1(x)}" y="${f1(y)}" text-anchor="middle" font-size="${size}" letter-spacing="0.08em">${esc(n)}</text>`; }).join("\n      ");
  const lakeLabelMarkup = C.lakeLabels.map(([ne, n, lo, la, anchor = "start"]) => { const [x, y] = project(lo, la); return `<text class="sea out" x="${f1(x)}" y="${f1(y)}" text-anchor="${anchor}" font-size="9.5" letter-spacing="0.04em">${esc(n)}</text>`; }).join("\n      ");
  const rangeMarkup = C.ranges.map(([n, lo, la]) => { let [x, y] = project(lo, la); const hw = tw(n, n === n.toUpperCase() ? 13 : 10.5, n === n.toUpperCase() ? 0.25 : 0.06) / 2; x = Math.max(8 + hw, Math.min(WIDTH - 8 - hw, x)); return `<text class="range" x="${f1(x)}" y="${f1(y)}" text-anchor="middle" font-size="${n === n.toUpperCase() ? 13 : 10.5}" letter-spacing="${n === n.toUpperCase() ? "0.25em" : "0.06em"}">${esc(n)}</text>`; }).join("\n      ");
  const riverLines = (set) => [...rivers.entries()].filter(([g]) => set.includes(g)).map(([g, r]) => `<path class="river${r.rank <= 5 ? " big" : ""}" d="${r.runs.map((run) => "M" + run.map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L")).join("")}" />`).join("\n      ");
  const allRiverNames = [...rivers.keys()];
  // River names run along the river on the straightest free stretch (so no letter is thrown around a bend), kept whole and well inside the frame.
  function riverLabels(placed) {
    const out = [], M = 26, seg = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
    const turn = (a, b) => { let d = Math.abs(a - b); return d > Math.PI ? 2 * Math.PI - d : d; };
    for (const [g, size] of C.riverLabels) {
      const r = rivers.get(g); if (!r) continue;
      const need = (tw(g, size, 0.06) * 1.2 + 12) * 1.2, N = 7;
      // join the river's pieces end to end first (Natural Earth cuts the Rhine into several features)
      const chains = r.runs.map((x) => x.slice());
      for (let merged = true; merged;) {
        merged = false;
        outer: for (let i = 0; i < chains.length; i++) for (let j = 0; j < chains.length; j++) {
          if (i === j) continue;
          const A = chains[i], B = chains[j], close = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1.5;
          if (close(A.at(-1), B[0])) chains[i] = A.concat(B.slice(1));
          else if (close(A.at(-1), B.at(-1))) chains[i] = A.concat(B.slice(0, -1).reverse());
          else continue;
          chains.splice(j, 1); merged = true; break outer;
        }
      }
      let best = null;
      for (const [maxTotal, maxWorst] of [[0.5, 0.3], [1.0, 0.5], [1.6, 0.8]]) {
        for (const run of chains) {
          const cum = [0]; for (let i = 1; i < run.length; i++) cum.push(cum[i - 1] + Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]));
          const len = cum.at(-1); if (len < need) continue;
          const at = (t) => { let i = 1; while (i < cum.length - 1 && cum[i] < t) i++; const u = (t - cum[i - 1]) / (cum[i] - cum[i - 1] || 1); return [run[i - 1][0] + u * (run[i][0] - run[i - 1][0]), run[i - 1][1] + u * (run[i][1] - run[i - 1][1])]; };
          for (let s0 = 0; s0 + need <= len; s0 += 5) {
            const pts = Array.from({ length: N }, (_, k) => at(s0 + (need * k) / (N - 1)));
            if (pts.some(([x, y]) => x < M || x > WIDTH - M || y < M || y > HEIGHT - M)) continue;
            const dirs = pts.slice(1).map((q, k) => seg(pts[k], q));
            const turns = dirs.slice(1).map((d, k) => turn(d, dirs[k]));
            const total = turns.reduce((a, b) => a + b, 0), worst = Math.max(...turns);
            if (total > maxTotal || worst > maxWorst) continue;
            const boxes = pts.map(([x, y]) => [x - size * 0.7, y - size * 0.85, x + size * 0.7, y + size * 0.55]);
            if (placed.some((p) => boxes.some((b) => overlap(b, p)))) continue;
            if (!best || total < best.score) best = { score: total, pts, boxes };
          }
        }
        if (best) break;
      }
      if (!best) { console.log(`no clean stretch for the ${g} label`); continue; }
      const { pts, boxes } = best;
      if (pts.at(-1)[0] < pts[0][0] || (Math.abs(pts.at(-1)[0] - pts[0][0]) < 1 && pts.at(-1)[1] > pts[0][1])) pts.reverse();
      // a smooth Catmull-Rom curve through the points
      let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
      for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
        d += `C${f1(p1[0] + (p2[0] - p0[0]) / 6)} ${f1(p1[1] + (p2[1] - p0[1]) / 6)} ${f1(p2[0] - (p3[0] - p1[0]) / 6)} ${f1(p2[1] - (p3[1] - p1[1]) / 6)} ${f1(p2[0])} ${f1(p2[1])}`;
      }
      boxes.forEach((b) => placed.push(b));
      out.push({ g, size, d });
    }
    return out;
  }

  // ----- the three maps -----
  const cityMarkup = (cities, labelled) => {
    const shown = cities.filter((c) => labelled.some((l) => l.name === c.name));
    const mark = (c) => {
      const [x, y] = c.xy;
      if (c.fed) return `<circle class="cap big" cx="${f1(x)}" cy="${f1(y)}" r="3.8" />`;
      if (c.stateCap) return `<rect class="city sc" x="${f1(x - 3.3)}" y="${f1(y - 3.3)}" width="6.6" height="6.6" transform="rotate(45 ${f1(x)} ${f1(y)})" />`;
      return `<circle class="city" cx="${f1(x)}" cy="${f1(y)}" r="2.5" />`;
    };
    const leaders = labelled.filter((c) => c.leader).map((c) => `<line class="leader" x1="${f1(c.leader[0])}" y1="${f1(c.leader[1])}" x2="${f1(c.leader[2])}" y2="${f1(c.leader[3])}" />`).join("\n      ");
    const names = labelled.map((c) => `<text class="capname${c.fed ? " capital" : ""}" x="${f1(c.tx)}" y="${f1(c.ty)}" text-anchor="${c.anchor}" font-size="${c.size || SZ}"${(c.size || SZ) !== 11 ? ` style="font-size:${c.size || SZ}px"` : ""}>${esc(c.name)}</text>`).join("\n      ");
    return `<g class="capitals">\n      ${leaders}\n      ${shown.map(mark).join("\n      ")}\n      ${names}\n      </g>`;
  };
  const neighbourCapMarkup = (placed) => {
    const lab = layoutCities(placed, neighbourCapitals, 9.5);
    const dots = neighbourCapitals.filter((c) => lab.some((l) => l.name === c.name)).map((c) => `<circle class="city ctx-city" cx="${f1(c.xy[0])}" cy="${f1(c.xy[1])}" r="2" />`).join("\n      ");
    const names = lab.map((c) => `<text class="capname ctx-name" x="${f1(c.tx)}" y="${f1(c.ty)}" text-anchor="${c.anchor}" font-size="9.5">${esc(c.name)}</text>`).join("\n      ");
    return `<g class="ctx-capitals">\n      ${dots}\n      ${names}\n      </g>`;
  };
  const scaleBar = `<g class="scalebar" transform="translate(${scaleOnLeft ? 24 : WIDTH - 24 - kmToUnits(SK)} ${HEIGHT - 26})"><path d="M0 -4V0H${f1(kmToUnits(SK))}V-4M${f1(kmToUnits(SK / 2))} -4V0" /><text x="0" y="-8">0</text>${kmToUnits(SK) > 150 ? `<text x="${f1(kmToUnits(SK / 2))}" y="-8">${SK / 2}</text>` : ""}<text x="${f1(kmToUnits(SK))}" y="-8" text-anchor="end">${SK} km</text></g>`;
  const legendBox = (x, y, w, h) => `<rect class="legend-box" x="${x}" y="${y}" width="${w}" height="${h}" rx="6" />`;

  const svgOpen = (id, title, desc) => `<svg class="map-svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="${id}-title ${id}-desc" xmlns="http://www.w3.org/2000/svg">
    <title id="${id}-title">${esc(title)}</title>
    <desc id="${id}-desc">${esc(desc)}</desc>
    <g clip-path="url(#d-frame)">`;
  const neighbours = landShapes.filter(([a3]) => a3 !== C.a3);
  const useLand = (cls) => neighbours.map(([a3]) => `<use class="c ${cls}" href="#shape-${a3}" />`).join("\n      ");
  const imageLayer = (kind) => `<image class="raster" data-light="${kind}-light.webp" data-dark="${kind}-dark.webp" x="0" y="0" width="${WIDTH}" height="${HEIGHT}" preserveAspectRatio="none" />`;

  // political close-up
  const insetMarkup = !ins ? "" : (() => {
    const w = f1(ins.pw), h = f1(ins.HEAD + ins.ph), pathZ = (polys) => pathOf(polys);
    const lands = neighbours.map(([, polys]) => ins.zoom(polys)).filter((q) => q.length).map((q) => `<path class="c ctx" d="${pathZ(q)}" />`).join("\n          ");
    const sts = [...insetStates.entries()].map(([en, polys]) => `<path class="c c${colour.get(en)} state" d="${pathZ(polys)}"><title>${esc(en)}</title></path>`).join("\n          ");
    return `<rect class="inset-outline" x="${f1(ins.x0)}" y="${f1(ins.y0)}" width="${f1(ins.x1 - ins.x0)}" height="${f1(ins.y1 - ins.y0)}" />
      <g class="inset" transform="translate(${f1(ins.ax)} ${f1(ins.ay)})">
        <clipPath id="d-inset-clip"><rect width="${w}" height="${h}" rx="6" /></clipPath>
        <g clip-path="url(#d-inset-clip)">
          <rect class="ocean" width="${w}" height="${h}" />
          <g transform="translate(0 ${ins.HEAD})">
          ${lands}
          ${sts}
          <path class="nat-outline" d="${pathZ(ins.zoom(homeShape))}" />
          <g class="labels">
          ${stateLabelsMarkup(insetLayout.stateLabels)}
          </g>
          ${cityMarkup(insetCities, insetLayout.cities)}
          </g>
          <path class="inset-head" d="M0 ${ins.HEAD}V6a6 6 0 0 1 6-6H${f1(ins.pw - 6)}a6 6 0 0 1 6 6V${ins.HEAD}Z" />
          <text class="inset-title" x="10" y="16.5">${esc(C.inset.title)}</text>
        </g>
        <rect class="inset-border" width="${w}" height="${h}" rx="6" />
      </g>`;
  })();
  const neighbourCapP = neighbourCapMarkup(placedP);
  const rl = riverLabels(placedP);
  const riverLabelMarkup = rl.map((r, i) => `<path id="rv-${i}" d="${r.d}" fill="none" stroke="none" /><text class="river-name" font-size="${r.size}" letter-spacing="0.06em"><textPath href="#rv-${i}" startOffset="50%" text-anchor="middle">${esc(r.g)}</textPath></text>`).join("\n      ");
  const political = `${svgOpen("pol", `Political map of ${name}`, `${name}'s ${C.desc.political}.`)}
      <rect class="ocean" width="${WIDTH}" height="${HEIGHT}" />
      <g class="seas">
      ${seaMarkup(ins && ins.panel)}
      </g>
      <g class="land" filter="url(#d-shadow)">
      ${useLand("ctx")}
      ${[...states.entries()].map(([en, polys]) => `<path class="c c${colour.get(en)} state" d="${pathOf(polys)}"><title>${esc(en)}</title></path>`).join("\n      ")}
      <use class="nat-outline" href="#shape-${C.a3}" />
      </g>
      <path class="lake" d="${lakePath}" />
      <g class="rivers">
      ${riverLines(allRiverNames)}
      </g>
      <g class="labels">
      ${neighbourMarkup}
      ${stateLabelMarkup}${calloutBlock}
      </g>
      <g class="lake-names">
      ${lakeLabelMarkup}
      </g>
      ${neighbourCapP}
      ${cityMarkup(polCities, homeLabelsP2)}
      <g class="river-names">
      ${riverLabelMarkup}
      </g>
      ${insetMarkup}
      ${scaleBar}
    </g>
  </svg>`;

  // population density
  const placedD = labelSet([...neighbourLabels.map((l) => l.box), legendD.box, scaleBox], bigCities); // the legend box is kept clear
  const labD = layoutCities(placedD, bigCities);
  const legendRows = DENSITY.labels.map((l, i) => `<rect class="legend-sw d${i}" x="14" y="${40 + i * 17}" width="22" height="12" rx="2" /><text class="legend-text" x="44" y="${50 + i * 17}">${l}</text>`).join("");
  const density = `${svgOpen("den", `Population density map of ${name}`, `${name} shaded by people per square kilometer in 1 km cells, with the largest cities marked.`)}
      <rect class="ocean" width="${WIDTH}" height="${HEIGHT}" />
      <g class="seas">
      ${seaMarkup(legendD.box)}
      </g>
      <g class="land" filter="url(#d-shadow)">
      ${useLand("ctx")}
      <use class="c nodata" href="#shape-${C.a3}" />
      </g>
      ${imageLayer("density")}
      <use class="nat-outline" href="#shape-${C.a3}" />
      <path class="lake" d="${lakePath}" />
      <g class="labels">
      ${neighbourMarkup}${calloutBlock}
      </g>
      ${cityMarkup(bigCities, labD)}
      <g class="legend" transform="translate(${legendD.x} ${legendD.y})">
        ${legendBox(0, 0, 150, densH)}
        <text class="legend-title" x="14" y="24">People per km²</text>
        ${legendRows}
      </g>
      ${scaleBar}
    </g>
  </svg>`;

  // topography
  const placedR = labelSet([...lakeBoxes, ...C.ranges.map(([n, lo, la]) => { const [x, y] = project(lo, la); const w = tw(n, 11, 0.1); return [x - w / 2, y - 12, x + w / 2, y + 4]; }), ...callouts.map((o) => o.box), legendR.box, scaleBox], bigCities); // the legend box is kept clear
  const labR = layoutCities(placedR, bigCities);
  const stopOff = (stops) => stops.filter(([e]) => e <= BAR_MAX).map(([e, h]) => `<stop offset="${(e / BAR_MAX * 100).toFixed(1)}%" stop-color="${h}" />`).join("") + `<stop offset="100%" stop-color="${stops.find(([e]) => e > BAR_MAX)?.[1] || stops.at(-1)[1]}" />`;
  const barX = 14, barW = 190, ticks = [0, 1000, 2000, 3000];
  const relief = `${svgOpen("rel", `Topographic map of ${name}`, `${name}'s terrain: ${C.desc.relief}, shaded by elevation.`)}
      <rect class="ocean" width="${WIDTH}" height="${HEIGHT}" />
      <g class="seas">
      ${seaMarkup(legendR.box)}
      </g>
      ${imageLayer("relief")}
      <g class="veil">
      ${neighbours.map(([a3]) => `<use class="veil-shape" href="#shape-${a3}" />`).join("\n      ")}
      </g>
      <g class="rivers faint">
      ${riverLines(allRiverNames)}
      </g>
      <use class="nat-outline thin" href="#shape-${C.a3}" />
      <path class="lake" d="${lakePath}" />
      <g class="labels">
      ${neighbourMarkup}${calloutBlock}
      </g>
      <g class="range-names">
      ${rangeMarkup}
      </g>
      <g class="lake-names">
      ${lakeLabelMarkup}
      </g>
      ${cityMarkup(bigCities, labR)}
      <g class="legend" transform="translate(${legendR.x} ${legendR.y})">
        ${legendBox(0, 0, barW + 28, 76)}
        <text class="legend-title" x="14" y="24">Elevation above sea level</text>
        <rect class="relief-bar relief-l" x="${barX}" y="34" width="${barW}" height="12" fill="url(#d-grad-light)" />
        <rect class="relief-bar relief-d" x="${barX}" y="34" width="${barW}" height="12" fill="url(#d-grad-dark)" />
        ${ticks.map((t) => `<line class="tick" x1="${f1(barX + (t / BAR_MAX) * barW)}" x2="${f1(barX + (t / BAR_MAX) * barW)}" y1="46" y2="50" /><text class="legend-text tick-text" x="${f1(barX + (t / BAR_MAX) * barW)}" y="62" text-anchor="middle">${t.toLocaleString("en-US")}</text>`).join("")}
        <text class="legend-text tick-text" x="${barX + barW + 6}" y="62">m</text>
      </g>
      ${scaleBar}
    </g>
  </svg>`;

  // shared defs: the land shapes once, the clip paths, the shadow, the gradients
  const defs = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
    ${landShapes.map(([a3, polys]) => `<path id="shape-${a3}" d="${pathOf(polys)}" />`).join("\n    ")}
    <clipPath id="d-frame"><rect width="${WIDTH}" height="${HEIGHT}" rx="14" /></clipPath>
    <filter id="d-shadow" x="-5%" y="-5%" width="110%" height="115%"><feDropShadow dx="1.5" dy="3" stdDeviation="3" class="shadow-flood" /></filter>
    <linearGradient id="d-grad-light">${stopOff(RELIEF_LIGHT)}</linearGradient>
    <linearGradient id="d-grad-dark">${stopOff(RELIEF_DARK)}</linearGradient>
  </defs></svg>`;

  const abbrKey = abbrUsed.length ? `Short forms used where a name does not fit inside its ${C.states.unit || "state"} (${C.states.abbrNote ? C.states.abbrNote : "ISO 3166-2 codes"}): ${abbrUsed.map(([a, n]) => `<b>${esc(a)}</b> ${esc(n)}`).join(", ")}.` : "";
  return { slug, country, name, political, density, relief, defs, WIDTH, HEIGHT, outDir, politicalNote: C.politicalNote, stateWord: C.stateWord, abbrKey, stats: { states: states.size, cityLabels: homeLabelsP2.length, riverLabels: rl.map((r) => r.g), neighbourLabels: neighbourLabels.filter((l) => !l.callout).map((l) => l.text), stateLabels: stateLabels.map((l) => l.en) } };
}

// ---------- the page ----------
const CITE = (html, sources) => html.replace(/\[\[(\d+(?:,\s*\d+)*)\]\]/g, (_, ns) => `<sup class="cite">${ns.split(/,\s*/).map((n) => { if (!sources[n - 1]) throw new Error(`citation [${n}] has no source`); return `<a href="#src-${n}">[${n}]</a>`; }).join("")}</sup>`);

function pageFor(B, text) {
  const { slug, name, country } = B;
  const sources = text.sources;
  const mapBlock = (p, key, title, caption, svg, note) => `    <section class="page-card map-card details-map" id="map-${key}">
      <h2>${esc(title)}</h2>
      <p class="map-caption">${CITE(caption, sources)}</p>
      <p class="map-hint"><span class="hint-touch">Tap the map to open it full size, then pinch to zoom.</span><span class="hint-mouse">Click the map to open it full screen, then scroll to zoom and drag to move.</span></p>
      <button type="button" class="map-open" id="${p}-map-open" style="--ratio:${(B.WIDTH / B.HEIGHT).toFixed(4)}" aria-label="Open the ${esc(title.toLowerCase())} full size">
  ${svg}
      </button>
      <p class="map-note">${note}</p>
    </section>
    <div class="map-viewer" id="${p}-map-viewer" role="dialog" aria-modal="true" aria-label="${esc(title)}, full size" hidden>
      <div class="map-viewer-bar">
        <span class="map-viewer-help">Pinch or scroll to zoom, drag to move</span>
        <span class="map-viewer-buttons">
          <button type="button" id="${p}-map-zoom-out" aria-label="Zoom out">&minus;</button>
          <button type="button" id="${p}-map-zoom-in" aria-label="Zoom in">+</button>
          <button type="button" id="${p}-map-zoom-reset" aria-label="Reset zoom">Reset</button>
          <button type="button" id="${p}-map-close" aria-label="Close the full-size map">&times;</button>
        </span>
      </div>
      <div class="map-viewer-stage" id="${p}-map-stage"></div>
    </div>`;
  const NE = `<a href="https://www.naturalearthdata.com" target="_blank" rel="noopener">Natural Earth</a>`;
  const blocks = {
    political: mapBlock("pol", "political", `Political map of ${name}`, text.maps.political, B.political, `${B.politicalNote || "Borders are the internationally recognized ones; no area in this frame is disputed."} ${B.stateWord || "States"}, cities, rivers and lakes: ${NE} (public domain). City labels show the larger metropolitan areas in Natural Earth's data. Scale is approximate.${B.abbrKey ? ` ${B.abbrKey}` : ""}`),
    topography: mapBlock("rel", "topography", `Topographic map of ${name}`, text.maps.topography, B.relief, `Elevation: <a href="https://doi.org/10.25921/fd45-gt74" target="_blank" rel="noopener">NOAA NCEI, ETOPO 2022 15 Arc-Second Global Relief Model</a> (doi:10.25921/fd45-gt74). Shading is computed with exaggerated relief. Borders, rivers, lakes and cities: ${NE}. Scale is approximate.`),
    density: mapBlock("den", "density", `Population density of ${name}`, text.maps.density, B.density, `Population: <a href="https://www.worldpop.org" target="_blank" rel="noopener">WorldPop</a>, University of Southampton, 2024 estimates (R2024A, constrained, 1 km), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; DOI 10.5258/SOTON/WP00798. Cells are people per km², resampled to this map's projection. Borders and cities: ${NE}. Scale is approximate.`),
  };
  // The template for every detail page: one "About <country>" heading and three paragraphs of 150-250 words (overview and geography; history in
  // brief; economy and people), then the three maps, then 5-9 numbered sources, every one of them cited. See the README, "Country detail pages".
  const words = text.paragraphs.join(" ").replace(/\[\[[\d, ]+\]\]/g, "").split(/\s+/).filter(Boolean).length;
  if (text.paragraphs.length !== 3) throw new Error(`${slug}: the write-up must be exactly three paragraphs (has ${text.paragraphs.length})`);
  if (words < 150 || words > 250) throw new Error(`${slug}: the write-up must be 150-250 words (has ${words})`);
  if (sources.length > 9) throw new Error(`${slug}: at most 9 sources (has ${sources.length})`);
  const cited = new Set([...[...text.paragraphs, ...Object.values(text.maps)].join(" ").matchAll(/\[\[([\d, ]+)\]\]/g)].flatMap((m) => m[1].split(/,\s*/).map(Number)));
  sources.forEach((_, i) => { if (!cited.has(i + 1)) throw new Error(`${slug}: source ${i + 1} is never cited`); });
  const sectionsHtml = `    <section class="page-card details-text" id="about">
      <h2>${esc(text.heading)}</h2>
${text.paragraphs.map((p) => `      <p>${CITE(p, sources)}</p>`).join("\n")}
    </section>
${blocks.political}
${blocks.topography}
${blocks.density}`;
  const sourcesHtml = `    <section class="page-card details-text details-sources" id="sources">
      <h2>Sources</h2>
      <p class="sources-note">Every figure and date in the text above is numbered to one of these pages. Each was opened and read on the access date shown, except where a note says how a figure was read instead. Where the data on the maps comes from is credited under each map.</p>
      <ol>
${sources.map((s, i) => `        <li id="src-${i + 1}"><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>${s.note ? ` ${esc(s.note)}` : ""} <span class="src-url">${esc(s.url)}</span> Accessed ${esc(s.accessed)}.</li>`).join("\n")}
      </ol>
    </section>`;
  const title = `${name} in more detail: maps, geography and history | Country Facts`;
  const viewer = (p) => viewerSnippet({}).replace(/getElementById\("map-/g, `getElementById("${p}-map-`);
  // Raster layers load when their map nears the screen, in the active theme only (and swap when the theme is toggled). Observing the <svg> element,
  // not the <image> inside it, because some browsers do not report intersections for SVG children; if no report arrives at all, everything loads.
  const imageScript = `(function(){var im=[].slice.call(document.querySelectorAll("image.raster")),on=[];function dk(){return document.documentElement.classList.contains("dark")}
var dir=location.pathname.replace(/[^\/]*$/,"");function set(i){i.setAttribute("href",dir+i.getAttribute(dk()?"data-dark":"data-light"))}
function show(i){if(on.indexOf(i)<0)on.push(i);set(i)}
function all(){im.forEach(show)}
if(!window.IntersectionObserver){all()}else{var heard=false,o=new IntersectionObserver(function(es){heard=true;es.forEach(function(e){if(e.isIntersecting){var s=e.target;[].slice.call(s.querySelectorAll("image.raster")).forEach(show);o.unobserve(s)}})},{rootMargin:"600px"});
im.forEach(function(i){var s=i.ownerSVGElement;if(s&&!s.__o){s.__o=1;o.observe(s)}});setTimeout(function(){if(!heard)all()},1500)}
new MutationObserver(function(){on.forEach(set)}).observe(document.documentElement,{attributes:true,attributeFilter:["class"]})})();`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(text.description)}" />
  <meta name="robots" content="noindex" />
  <link rel="icon" type="image/png" sizes="32x32" href="../../../favicon-32.png" />
  <link rel="icon" type="image/png" sizes="192x192" href="../../../favicon-192.png" />
  <link rel="apple-touch-icon" href="../../../apple-touch-icon.png" />
  <script>${THEME_SNIPPET}</script>
  <link rel="stylesheet" href="../../../style.css" />
  <link rel="stylesheet" href="../../../country-page.css" />
  <link rel="stylesheet" href="../../../maps/maps.css" />
  <link rel="stylesheet" href="../../../country-details.css" />
</head>
<body>
  <header class="app-header">
    <div class="app-header-text">
      <a class="site-title" href="../../../">Country Facts</a>
      <p class="app-subtitle">Explore countries, browse the map, and test what you know.</p>
    </div>
    <button id="dark-mode-toggle" type="button" aria-pressed="false" title="Toggle dark mode">
      <span id="dark-mode-icon" aria-hidden="true">🌙</span>
    </button>
  </header>
  ${B.defs}
  <main class="country-page maps-page details-page">
    <nav class="crumbs" aria-label="Breadcrumb"><a href="../../../">Country Facts</a> <span aria-hidden="true">›</span> <a href="../../">Countries</a> <span aria-hidden="true">›</span> <a href="../">${esc(name)}</a> <span aria-hidden="true">›</span> <span>In more detail</span></nav>
    <section class="page-card map-card details-head">
      <a class="map-back" href="../">← ${esc(name)} facts</a>
      <h1>${esc(name)} in more detail</h1>
      <p class="map-lede">${esc(text.lede)}</p>
      <p class="beta-note"><strong>Beta.</strong> This page is a preview and is not listed in search engines yet.</p>
      <p class="details-jump"><a href="#map-political">Political map</a> <span aria-hidden="true">·</span> <a href="#map-topography">Topography</a> <span aria-hidden="true">·</span> <a href="#map-density">Population density</a> <span aria-hidden="true">·</span> <a href="#sources">Sources</a></p>
    </section>
${sectionsHtml}
${sourcesHtml}
  </main>
  <footer class="site-footer">
    <p class="data-credits">
      Data:
      <a href="https://www.naturalearthdata.com" target="_blank" rel="noopener">Natural Earth</a>,
      <a href="https://www.worldpop.org" target="_blank" rel="noopener">WorldPop</a>,
      <a href="https://www.ncei.noaa.gov/products/etopo-global-relief-model" target="_blank" rel="noopener">NOAA ETOPO 2022</a>.
    </p>
    <p class="footer-feedback"><a href="../../../maps/">Maps</a> <span aria-hidden="true">·</span> <a href="mailto:hello@countryfacts.app">Send feedback</a> <span aria-hidden="true">·</span> <a href="https://ko-fi.com/countryfacts" target="_blank" rel="noopener">☕ Support Country Facts</a></p>
  </footer>
  <script>${imageScript}</script>
  <script>${viewer("pol")}</script>
  <script>${viewer("rel")}</script>
  <script>${viewer("den")}</script>
  <script>${TOGGLE_SNIPPET}</script>
${ANALYTICS_SNIPPET}
</body>
</html>
`;
}

const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
for (const slug of only.length ? only : Object.keys(PILOT)) {
  if (!PILOT[slug]) throw new Error(`unknown country ${slug}`);
  const B = buildCountry(slug, PILOT[slug]);
  const textFile = path.join(ROOT, "map-data/country-details", `${slug}-text.json`);
  const text = JSON.parse(fs.readFileSync(textFile, "utf8"));
  fs.writeFileSync(path.join(B.outDir, "index.html"), pageFor(B, text));
  console.log(`country/${slug}/details/index.html written (${B.WIDTH}x${B.HEIGHT});`, JSON.stringify(B.stats));
}
