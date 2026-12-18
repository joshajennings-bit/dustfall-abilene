// What downtown Abilene actually has on its buildings: the lettering that goes on the sign sheet, and the places it
// belongs to. A place is found by the name on the map data, by its street address, or (in the built-in street map)
// by the lot it is given. Nothing here is a logo: every sign is plain lettering in a stock typeface.
//
// The sign sheet has 64 rows: 0..30 and 32..63 are names, row 31 is the theatre's programme board.

// [lettering, what the shop behind it sells: 0 goods on shelves, 1 clothing, 2 food and drink, 3 office or parlour]
export const SIGN_ROWS = [
  // 0..14: lettering that belongs to one building
  ['HOTEL', 3], ['WOOTEN', 3], ['GRACE', 3], ['ABILENE', 3], ['TEXAS & PACIFIC', 3], ['NCCIL', 3], ['MIMS BUILDING', 3],
  ['ALEXANDER BUILDING', 3], ['UNITED STATES POST OFFICE', 3], ['THE GRACE MUSEUM', 3], ['HOTEL WOOTEN', 3],
  ['CYPRESS BUILDING', 3], ['B.P.O. ELKS', 3], ['PARAMOUNT', 3], ['GRANT BUILDING', 3],
  // 15..27: businesses that are there today, at the addresses given in PLACES
  ['TEXAS STAR TRADING CO.', 0], ['CYPRESS STREET STATION', 2], ['MONKS COFFEE SHOP', 2], ["BOGIE'S DELI", 2], ['THE LOCAL', 2],
  ['BETTY & JUNE', 1], ['GRAIN THEORY', 2], ["FAT BOSS'S PUB", 2], ['UNDER ONE ROOF', 0], ['VAGABOND PIZZA', 2],
  ['CANDIES BY VLETAS', 2], ["O'KELLEY OFFICE SUPPLY", 3], ['PARKING', 3],
  // 28..30: spare
  ['WINDSOR', 3], ['FEDERAL BUILDING', 3], ['EVERMAN PARK', 3],
  // 31: the programme board under the theatre's marquee
  ['\u2605 GIANT \u2605', 3],
  // 32..63: invented shops, in the manner of a West Texas main street, for every lot nobody has told us about
  ['ABILENE DRUG CO.', 0], ['WESTERN WEAR', 1], ['KEY CITY CAFE', 2], ['HARDWARE & FEED', 0], ['BOOTS & SADDLES', 1], ['FRONTIER BANK', 3],
  ['DRY GOODS', 1], ['LONE STAR BAKERY', 2], ['BARBER SHOP', 3], ['T&P LUNCH ROOM', 2], ['MERCANTILE CO.', 0], ['FURNITURE', 3],
  ['PINE ST. RECORDS', 0], ['JEWELERS', 3], ['KEY CITY NEWS', 0], ['SHOE REPAIR', 3], ['SODA FOUNTAIN', 2], ['TAILOR & CLEANERS', 1],
  ['FIVE & DIME', 0], ['PRAIRIE BOOKS', 0], ['CAMERA SHOP', 0], ['OPTICIAN', 3], ['MUSIC & PIANOS', 3], ['RADIO REPAIR', 0],
  ['FLORIST', 2], ['TOYS & HOBBIES', 0], ['STATIONERS', 0], ['SEED & GRAIN', 0], ['HATTER', 1], ['ICE CREAM PARLOR', 2],
  ['BIG COUNTRY ANTIQUES', 0], ['TAQUERIA', 2],
];
export const ROW = { HOTEL: 0, WOOTEN: 1, GRACE: 2, ABILENE: 3, TP: 4, NCCIL: 5, MIMS: 6, ALEXANDER: 7, POST: 8, GRACE_MUSEUM: 9, CYPRESS_BLDG: 11, ELKS: 12, PARAMOUNT: 13, GRANT: 14, PARKING: 27, WINDSOR: 28, PROGRAMME: 31, GENERIC0: 32 };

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
  { id: 'grant', re: /grant building/i, addr: ['302 pine'], levels: 3, look: 'brick', tint: BUFF, wall: ROW.GRANT },
  { id: 'monks', re: /\bmonks coffee/i, addr: ['233 cypress'], levels: 2, look: 'brick', tenant: 17 },
  { id: 'bogies', re: /bogie/i, addr: ['241 cypress'], levels: 2, look: 'brick', tenant: 18 },
  { id: 'local', re: /^the local\b/i, addr: ['250 cypress'], levels: 2, look: 'brick', tenant: 19 },
  { id: 'okelley', re: /o.?kelley/i, addr: ['290 cypress'], levels: 4, look: 'brick', tint: BUFF, tenant: 26, blade: 26 },
  { id: 'bettyjune', re: /betty ?(&|and) ?june/i, addr: ['189 pine'], levels: 2, look: 'brick', tenant: 20 },
  { id: 'grain', re: /grain theory/i, addr: ['202 pine'], levels: 2, look: 'brick', tenant: 21 },
  { id: 'fatboss', re: /fat boss/i, addr: ['216 pine'], levels: 2, look: 'brick', tenant: 22 },
  { id: 'underone', re: /under one roof|minter dry/i, addr: ['244 pine'], levels: 2, look: 'brick', tint: CREAM, tenant: 23 },
  { id: 'vagabond', re: /vagabond/i, addr: ['1056 north 2nd'], levels: 2, look: 'brick', tenant: 24 },
  { id: 'vletas', re: /vletas/i, addr: ['1201 north 1st'], levels: 1, look: 'brick', tint: RED, tenant: 25 },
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
