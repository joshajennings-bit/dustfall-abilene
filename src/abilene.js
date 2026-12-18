// What downtown Abilene actually has on its buildings: the lettering that goes on the sign sheet, and the places it
// belongs to. A place is found by the name on the map data, by its street address, or (in the built-in street map)
// by the lot it is given. Nothing here is a logo: every sign is plain lettering in a stock typeface.
//
// The sign sheet has 128 rows: 0..30, 32..54 and 64 onward are names that are really there, 55..63 plain words for
// the lots nobody has identified, and row 31 is the theatre's programme board.

// [lettering, what the shop behind it sells: 0 goods on shelves, 1 clothing, 2 food and drink, 3 office or parlour]
export const SIGN_ROWS = [
  // 0..14: lettering that belongs to one building
  ['HOTEL', 3], ['WOOTEN', 3], ['GRACE', 3], ['ABILENE', 3], ['TEXAS & PACIFIC', 3], ['NCCIL', 3], ['MIMS BUILDING', 3],
  ['ALEXANDER BUILDING', 3], ['UNITED STATES POST OFFICE', 3], ['THE GRACE MUSEUM', 3], ['HOTEL WOOTEN', 3],
  ['CYPRESS BUILDING', 3], ['B.P.O. ELKS', 3], ['PARAMOUNT', 3], ['GRANT BUILDING', 3],
  // 15..27: businesses that are there today, at the addresses given in PLACES
  ['TEXAS STAR TRADING CO.', 0], ['CYPRESS STREET STATION', 2], ['MONKS COFFEE SHOP', 2], ["BOGIE'S DELI", 2], ['FREE PLAY ARCADE', 2],
  ['BETTY & JUNE', 1], ['GRAIN THEORY', 2], ["FAT BOSS'S PUB", 2], ['UNDER ONE ROOF', 0], ['VAGABOND PIZZA', 2],
  ['CANDIES BY VLETAS', 2], ["O'KELLEY OFFICE SUPPLY", 3], ['PARKING', 3],
  // 28..30: spare
  ['WINDSOR', 3], ['FEDERAL BUILDING', 3], ['EVERMAN PARK', 3],
  // 31: the programme board under the theatre's marquee
  ['\u2605 GIANT \u2605', 3],
  // 32..54: more of what is on those streets today, at the addresses given in PLACES (looked up, not surveyed)
  ['CENTER FOR CONTEMPORARY ARTS', 3], ['UNITED WAY OF ABILENE', 3], ['LANDMARK ON CYPRESS', 3], ['MAJESTIC COFFEE', 2], ['K. ELLIS BOUTIQUE', 1],
  ['ART ATTACK TATTOO', 3], ['ABILENE ISD', 3], ['THE HALLOWS', 2], ['ABILENE PUBLIC LIBRARY', 3], ['CEDAR STREET COFFEE', 2], ['PFEIFER BUILDING', 3],
  ['FULWILER BUILDING', 3], ['THE ICE HOUSE', 2], ['LONE STAR DRY GOODS', 3], ['LIVING CHIC', 1], ['BIBLE HARDWARE', 0], ['THE ARRANGEMENT', 1],
  ['COCKERELL GALLERIES', 3], ['SEVEN AND ONE BOOKS', 0], ['THE LEAF', 0], ["AYLIN'S BRIDAL", 1], ['12TH ARMORED DIVISION MUSEUM', 3], ['BLIZZARD & ZIMMERMAN', 3],
  // 55..63: for a lot nobody has told us about, no invented trading name: only the plain words such a front carries
  ['FOR LEASE', 3], ['ANTIQUES', 0], ['OFFICES', 3], ['LAW OFFICES', 3], ['CAFE', 2], ['BARBER SHOP', 3], ['INSURANCE', 3], ['GALLERY', 3], ['LOFTS', 3],
  // 64..79: the rest of what was looked up, at the addresses given in PLACES
  ['SUPERIOR HAIR STUDIO', 3], ['LILY LANE PLANT CO.', 0], ['WAGSTAFF LLP', 3], ['NEW LIFE COUNSELING', 3], ['IN-FOCUS DIGITAL', 3], ['SIPCO', 3],
  ['THE KINGS BARBERS', 3], ['DATROO TECHNOLOGIES', 3], ['GOLDEN GIRLS TANNING', 3], ['BODEGISH', 2], ['TRADITIONS REAL ESTATE', 3], ['LIMONE RUSH', 2],
  ['ABILENE LODGE NO. 559', 3], ['ABILENE PRINTING & STATIONERY', 3], ['3RD STREET PRINTING & SIGN CO.', 3], ['CONDLEY AND COMPANY', 3],
];
export const ROW = { HOTEL: 0, WOOTEN: 1, GRACE: 2, ABILENE: 3, TP: 4, NCCIL: 5, MIMS: 6, ALEXANDER: 7, POST: 8, GRACE_MUSEUM: 9, CYPRESS_BLDG: 11, ELKS: 12, PARAMOUNT: 13, GRANT: 14, PARKING: 27, WINDSOR: 28, PROGRAMME: 31, GENERIC0: 55, GENERIC1: 64 };

const RED = [0.47, 0.19, 0.14], BUFF = [0.74, 0.62, 0.44], CREAM = [0.80, 0.74, 0.60], DARKRED = [0.40, 0.17, 0.13];

// levels: storeys. look: 'tower' | 'brick' | 'plain'. tint: wall colour. tenant: one business has the whole
// ground floor, under that row of the sheet. wall: carved or mounted lettering over the entrance. roof: an open-frame
// rooftop sign, lines of [row, neon colour]. tri: the rooftop sign has three faces. blade: a vertical neon sign.
export const PLACES = [
  { id: 'paramount', re: /paramount/i, addr: ['352 cypress'], levels: 3 },
  { id: 'wooten', re: /wooten/i, addr: ['1102 north 3rd', '302 cypress'], levels: 16, look: 'tower', tint: BUFF, roof: [[ROW.HOTEL, [1.0, 0.13, 0.08]], [ROW.WOOTEN, [0.22, 0.45, 1.0]]] },
  { id: 'grace', re: /grace (museum|hotel|cultural)|^the grace$|^grace$/i, addr: ['102 cypress'], levels: 4, look: 'brick', tint: RED, roof: [[ROW.GRACE, [1.0, 0.16, 0.10]]], tri: true, wall: ROW.GRACE_MUSEUM },
  { id: 'depot', re: /texas (and|&) pacific|\bt ?& ?p\b|(railway|railroad|train|passenger|abilene) (depot|station)|^(the )?depot$/i, addr: ['1101 north 1st'], levels: 1, wall: ROW.ABILENE },
  { id: 'nccil', re: /nccil|children'?s illustrated/i, addr: ['102 cedar'], levels: 1, look: 'brick', tint: BUFF, wall: ROW.NCCIL },
  { id: 'mims', re: /\bmims\b/i, addr: ['275 cypress', '1049 north 3rd'], levels: 8, look: 'tower', tint: CREAM, wall: ROW.MIMS },
  { id: 'alexander', re: /alexander (building|bldg)/i, addr: ['102 pine', '104 pine'], levels: 7, look: 'tower', tint: BUFF, wall: ROW.ALEXANDER },
  { id: 'federal', re: /federal building|federal courthouse|^(old |united states |u\.?s\.? )?post office/i, addr: ['341 pine'], levels: 3, look: 'brick', tint: BUFF, wall: ROW.POST, stone: true },
  { id: 'windsor', re: /windsor (hotel|building|apartments)|hotel windsor|hilton hotel/i, addr: ['401 pine'], levels: 10, look: 'tower', tint: BUFF, blade: ROW.WINDSOR },
  { id: 'cypress', re: /cypress building|texas star trading/i, addr: ['174 cypress'], levels: 3, look: 'brick', tint: DARKRED, tenant: 15, wall: ROW.CYPRESS_BLDG },
  { id: 'compton', re: /compton (building|bldg)|cypress street station/i, addr: ['158 cypress'], levels: 2, look: 'brick', tint: RED, tenant: 16 },
  { id: 'elks', re: /\belks\b/i, addr: ['1174 north 1st'], levels: 2, look: 'brick', tint: RED, wall: ROW.ELKS },
  { id: 'grant', re: /grant building|condley/i, addr: ['302 pine', '993 north 3rd'], levels: 3, look: 'brick', tint: BUFF, wall: ROW.GRANT, tenant: 79 },
  { id: 'monks', re: /\bmonks coffee/i, addr: ['233 cypress'], levels: 2, look: 'brick', tenant: 17 },
  { id: 'bogies', re: /bogie/i, addr: ['241 cypress'], levels: 2, look: 'brick', tenant: 18 },
  { id: 'local', re: /free ?play|^the local\b/i, addr: ['250 cypress'], levels: 2, look: 'brick', tenant: 19 },
  { id: 'okelley', re: /o.?kelley/i, addr: ['290 cypress'], levels: 4, look: 'brick', tint: BUFF, tenant: 26, blade: 26 },
  { id: 'bettyjune', re: /betty ?(&|and) ?june/i, addr: ['189 pine'], levels: 2, look: 'brick', tenant: 20 },
  { id: 'grain', re: /grain theory|k\.? ?ellis/i, addr: ['202 pine'], levels: 2, look: 'brick', tenant: 36, blade: 21 },   // the brewery is upstairs
  { id: 'fatboss', re: /fat boss/i, addr: ['216 pine'], levels: 2, look: 'brick', tenant: 22 },
  { id: 'underone', re: /under one roof|minter dry/i, addr: ['244 pine'], levels: 2, look: 'brick', tint: CREAM, tenant: 23 },
  { id: 'vagabond', re: /vagabond/i, addr: ['1056 north 2nd'], levels: 2, look: 'brick', tenant: 24 },
  { id: 'vletas', re: /vletas/i, addr: ['1201 north 1st'], levels: 1, look: 'brick', tint: RED, tenant: 25 },
  { id: 'cca', re: /center for contemporary arts/i, addr: ['220 cypress'], levels: 2, look: 'brick', tenant: 32 },
  { id: 'unitedway', re: /united way/i, addr: ['240 cypress'], levels: 2, look: 'brick', tenant: 33 },
  { id: 'landmark', re: /landmark on cypress|west texas utilities/i, addr: ['301 cypress'], levels: 3, look: 'brick', tint: BUFF, wall: 34 },
  { id: 'majestic', re: /majestic coffee/i, addr: ['181 pine'], levels: 2, look: 'brick', tenant: 35 },
  { id: 'artattack', re: /art attack/i, addr: ['226 pine'], levels: 2, look: 'brick', tenant: 37 },
  { id: 'aisd', re: /abilene (isd|independent school)/i, addr: ['241 pine'], levels: 2, look: 'brick', tint: BUFF, wall: 38 },
  { id: 'hallows', re: /\bhallows\b/i, addr: ['258 pine'], levels: 2, look: 'brick', tenant: 39 },
  { id: 'library', re: /public library/i, addr: ['202 cedar'], levels: 2, look: 'plain', tint: CREAM, wall: 40 },
  { id: 'cedarcoffee', re: /cedar street coffee/i, addr: ['218 cedar'], levels: 1, look: 'brick', tenant: 41 },
  { id: 'pfeifer', re: /pfeifer/i, addr: ['101 walnut'], levels: 2, look: 'brick', tint: RED, wall: 42 },
  { id: 'fulwiler', re: /fulwiler/i, addr: ['159 walnut'], levels: 2, look: 'brick', tint: RED, wall: 43 },
  { id: 'icehouse', re: /ice house|lone star dry goods/i, addr: ['173 walnut'], levels: 2, look: 'brick', tint: RED, tenant: 44, wall: 45 },
  { id: 'livingchic', re: /living chic/i, addr: ['201 walnut'], levels: 2, look: 'brick', tenant: 46 },
  { id: 'bible', re: /bible hardware/i, addr: ['333 walnut'], levels: 1, look: 'brick', tenant: 47 },
  { id: 'arrangement', re: /^the arrangement/i, addr: ['357 walnut'], levels: 1, look: 'brick', tenant: 48 },
  { id: 'cockerell', re: /cockerell/i, addr: ['1133 north 2nd'], levels: 2, look: 'brick', tenant: 49 },
  { id: 'sevenone', re: /seven (and|&) one/i, addr: ['1138 north 2nd'], levels: 2, look: 'brick', tenant: 50 },
  { id: 'leaf', re: /^the leaf\b/i, addr: ['1166 north 2nd'], levels: 1, look: 'brick', tenant: 51 },
  { id: 'aylins', re: /aylin/i, addr: ['1175 north 2nd'], levels: 1, look: 'brick', tenant: 52 },
  { id: 'armored', re: /12th armored/i, addr: ['1289 north 2nd'], levels: 2, look: 'brick', tint: BUFF, wall: 53 },
  { id: 'blizzard', re: /blizzard (&|and) zimmerman/i, addr: ['1174 north 3rd'], levels: 2, look: 'brick', tenant: 54 },
  { id: 'superior', re: /superior hair/i, addr: ['173 pine'], levels: 1, look: 'brick', tenant: 64 },
  { id: 'lilylane', re: /lily lane/i, addr: [], levels: 2, look: 'brick', tenant: 65 },
  { id: 'wagstaff', re: /wagstaff/i, addr: ['290 cedar'], levels: 2, look: 'brick', tint: BUFF, tenant: 66 },
  { id: 'newlife', re: /new life counseling/i, addr: ['318 cedar'], levels: 1, look: 'brick', tenant: 67 },
  { id: 'infocus', re: /in-?focus digital/i, addr: ['320 cypress'], levels: 2, look: 'brick', tenant: 68 },
  { id: 'sipco', re: /^sipco\b/i, addr: ['273 walnut'], levels: 2, look: 'brick', tenant: 69 },
  { id: 'kings', re: /kings barber/i, addr: [], levels: 1, look: 'brick', tint: RED, tenant: 70 },
  { id: 'datroo', re: /datroo/i, addr: ['1292 north 1st'], levels: 2, look: 'brick', tenant: 71 },
  { id: 'goldengirls', re: /golden girls/i, addr: ['959 north 2nd'], levels: 1, look: 'brick', tenant: 72 },
  { id: 'bodegish', re: /bodegish/i, addr: ['1120 north 2nd'], levels: 1, look: 'brick', tenant: 73 },
  { id: 'traditions', re: /traditions real estate/i, addr: ['1150 north 2nd'], levels: 1, look: 'brick', tenant: 74 },
  { id: 'limone', re: /limone rush/i, addr: ['1167 north 2nd'], levels: 1, look: 'brick', tenant: 75 },
  { id: 'lodge', re: /lodge (no\.? ?)?559/i, addr: ['1265 north 2nd'], levels: 2, look: 'brick', tint: BUFF, wall: 76 },
  { id: 'printing', re: /abilene printing/i, addr: ['1274 north 2nd'], levels: 1, look: 'brick', tenant: 77 },
  { id: 'thirdprint', re: /3rd street printing/i, addr: ['1230 north 3rd'], levels: 1, look: 'brick', tenant: 78 },
  { id: 'garage', re: /nccil.*(garage|parking)|dino(saur)? bob|^(city |downtown |public |cedar street )?parking garage$/i, addr: [], levels: 2, look: 'plain', tint: [0.72, 0.70, 0.66], wall: ROW.PARKING, dino: true },
];

const streetKey = (num, street) => {
  const s = String(street || '').toLowerCase().replace(/\./g, '').replace(/\b(street|st|avenue|ave)\b/g, '').replace(/^n\b/, 'north').replace(/^s\b/, 'south').replace(/\s+/g, ' ').trim();
  return String(num || '').trim() + ' ' + s;
};
// the place a building is, by the tags on its footprint
export function findPlace(tags) {
  let name = tags.name || '';
  if (/freight|warehouse/i.test(name)) name = '';   // the railway's freight house is not its passenger depot
  const key = tags['addr:housenumber'] && tags['addr:street'] ? streetKey(tags['addr:housenumber'], tags['addr:street']) : '';
  // the garage is tested before the museum it belongs to
  const order = [PLACES[PLACES.length - 1], ...PLACES.slice(0, -1)];
  for (const p of order) if ((name && p.re.test(name)) || (key && p.addr.includes(key))) return p;
  return null;
}
