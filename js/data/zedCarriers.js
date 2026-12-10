/**
 * ZED Carrier Partner Reference Library, Plan Slots, Priority Tiers,
 * and Major Hub Operating Carrier Directory (fallback when offline or before live AeroDataBox scan).
 * User edits in state.zedCarriers override/extend this built-in library and sync via localStorage + GitHub Gist.
 */

export const PLAN_SLOTS = [
  {
    code: 'A',
    roleLabel: 'Primary Metal',
    defaultName: 'Plan A: Primary Metal',
    badgeClass: 'badge--cyan'
  },
  {
    code: 'B',
    roleLabel: 'Alternate Gateway',
    defaultName: 'Plan B: Alternate Gateway',
    badgeClass: 'badge--neutral'
  },
  {
    code: 'C',
    roleLabel: 'ZED Partner',
    defaultName: 'Plan C: ZED Partner',
    badgeClass: 'badge--neutral'
  },
  {
    code: 'D',
    roleLabel: 'Next-Day / Co-Terminal',
    defaultName: 'Plan D: Next-Day / Co-Terminal',
    badgeClass: 'badge--neutral'
  }
];

export const PRIORITY_OPTIONS = [
  { value: 'EMP_METAL_HIGH', label: 'Employee/Spouse Metal (S2/SA1)', weight: 1.25, tier: 'METAL' },
  { value: 'EMP_METAL_STD', label: 'Active Metal (S3/SA3)', weight: 1.08, tier: 'METAL' },
  { value: 'COMPANION', label: 'Companion / Buddy Pass', weight: 0.92, tier: 'METAL' },
  { value: 'ZED_HIGH', label: 'ZED High', weight: 0.9, tier: 'ZED' },
  { value: 'ZED_MED', label: 'ZED Medium', weight: 0.82, tier: 'ZED' },
  { value: 'ZED_LOW', label: 'ZED Low', weight: 0.72, tier: 'ZED' },
  { value: 'JUMPSEAT', label: 'Jumpseat / Cabin Auth', weight: 1.15, tier: 'METAL' }
];

export function getPriorityMeta(code) {
  return PRIORITY_OPTIONS.find((p) => p.value === code) || PRIORITY_OPTIONS[1];
}

export function createDefaultChecklist(idFn) {
  return [
    { id: idFn('chk'), text: 'ZED ticket issued', done: false }
  ];
}

export const DEFAULT_ZED_PORTAL_URLS = {
  myid: 'https://fly.alaskasworld.com/SignIn/Login?ReturnUrl=%2F',
  id90: 'https://www.id90travel.com/',
  flyzed: 'https://www.flyzed.info/{IATA}'
};

const LEGACY_DEFAULT_MYID_URL = 'https://www.myidtravel.com/myidtravel/ui/';
const LEGACY_DEFAULT_ID90_URL = 'https://www.id90travel.com/login';

export function normalizeZedPortalUrls(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const cleanUrl = (val, fallback, legacyDefault = '') => {
    const s = String(val || '').trim();
    if (!s || (legacyDefault && s === legacyDefault)) return fallback;
    return /^https?:\/\//i.test(s) ? s : fallback;
  };
  return {
    myid: cleanUrl(src.myid, DEFAULT_ZED_PORTAL_URLS.myid, LEGACY_DEFAULT_MYID_URL),
    id90: cleanUrl(src.id90, DEFAULT_ZED_PORTAL_URLS.id90, LEGACY_DEFAULT_ID90_URL),
    flyzed: cleanUrl(src.flyzed, DEFAULT_ZED_PORTAL_URLS.flyzed)
  };
}

export function formatFlyZedUrl(template, carrierCode) {
  const tpl = String(template || DEFAULT_ZED_PORTAL_URLS.flyzed).trim() || DEFAULT_ZED_PORTAL_URLS.flyzed;
  const code = encodeURIComponent(String(carrierCode || '').trim().toUpperCase());
  return tpl.includes('{IATA}') ? tpl.replace(/\{IATA\}/g, code) : tpl;
}

export function normalizeZedPortal(rawPortal) {
  const p = String(rawPortal || '').trim().toUpperCase();
  if (p === 'OWN_METAL' || p === 'OWN' || p === 'ALASKA') return 'OWN_METAL';
  if (p === 'MYID' || p === 'MYIDTRAVEL') return 'MYID';
  if (p === 'ID90' || p === 'ID90TRAVEL') return 'ID90';
  if (p === 'BOTH') return 'BOTH';
  return 'NONE';
}

export const ZED_PORTAL_OPTIONS = [
  { value: 'MYID', label: 'myIDTravel' },
  { value: 'ID90', label: 'ID90 Travel' },
  { value: 'BOTH', label: 'Both (ID90 & myIDTravel)' },
  { value: 'NONE', label: 'None (No AS ZED)' }
];

/**
 * Rich curated carrier notes (Dress Code, Check-In Cutoffs, Baggage & Gate Tips).
 * Merged with ALASKA_ZED_PORTAL_ROSTER below to build ZED_CARRIER_DIRECTORY.
 */
const CURATED_CARRIER_TIPS = {
  AS: {
    code: 'AS',
    name: 'Alaska Airlines',
    alliance: 'oneworld',
    agreement: 'Own Metal / JV',
    baggageRules: 'List in FlyAS / employee travel portal. T-40 domestic / T-60 international check-in cutoff. 2 free checked bags.',
    dressCode: 'Neat, clean casual; avoid frayed/torn attire, beachwear, or offensive graphics.',
    nonRevTip: 'Primary metal priority. Check standby list rollover closely on high-frequency SEA/PDX/SFO/LAX shuttles.'
  },
  HA: {
    code: 'HA',
    name: 'Hawaiian Airlines',
    alliance: 'oneworld',
    agreement: 'Own Metal / JV',
    baggageRules: 'Check-in T-45 domestic / T-60 international. Mandatory Hawaii Ag inspection on mainland returns.',
    dressCode: 'Aloha casual accepted; neat footwear required (avoid bare feet or swimwear).',
    nonRevTip: 'Strong SEA/PDX/LAX/SFO ↔ HNL/OGG capacity and HNL ↔ HND/NRT/ICN widebody backup bridge.'
  },
  AA: {
    code: 'AA',
    name: 'American Airlines',
    alliance: 'oneworld',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel. T-45 domestic / T-60 intl check-in. 1 carry-on + personal item; verify checked bag allowance on ticket.',
    dressCode: 'Neat, clean casual; business casual recommended if eligible for premium cabin.',
    nonRevTip: 'Huge PHX, DFW, ORD, CLT, MIA, LAX backup banks. Gate clears standbys ~T-30 to T-20.'
  },
  DL: {
    code: 'DL',
    name: 'Delta Air Lines',
    alliance: 'SkyTeam',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel. T-45 domestic / T-60 intl check-in cutoff. Employee ID badge required at counter/gate.',
    dressCode: 'Clean, neat casual; no swimwear, sleepwear, or clothing with offensive graphics.',
    nonRevTip: 'Massive SEA, DTW, MSP, SLC, ATL, LAX hubs — top backup when Alaska is oversold out of SEA or DTW.'
  },
  UA: {
    code: 'UA',
    name: 'United Airlines',
    alliance: 'Star Alliance',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel (or employeeRES). T-45 domestic / T-60 intl cutoff. Carry active employee badge.',
    dressCode: 'Clean casual; no torn jeans, bare midriffs, or flip-flops if aiming for premium cabins.',
    nonRevTip: 'Best SFO, DEN, ORD, EWR, IAH recovery network and heavy SFO/LAX → HND/NRT transpacific frequency.'
  },
  WN: {
    code: 'WN',
    name: 'Southwest Airlines',
    alliance: 'Independent',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-45 check-in cutoff. Check current Southwest bag allowance for non-rev/ZED at counter.',
    dressCode: 'Neat, clean casual; no offensive slogans or beachwear.',
    nonRevTip: 'Frequent West Coast & point-to-point domestic flights (PHX, LAS, DEN, OAK, SJC, BUR, SAN). Verify exact ZED eligibility in myIDTravel.'
  },
  B6: {
    code: 'B6',
    name: 'JetBlue Airways',
    alliance: 'Independent',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel. T-40 domestic / T-60 intl cutoff. Standard carry-on included; check ZED checked-bag fee policy.',
    dressCode: 'Clean, neat casual; avoid swimwear or overly revealing attire.',
    nonRevTip: 'Helpful BOS, JFK, FLL, MCO, SJU transcon/East Coast escape hatches.'
  },
  F9: {
    code: 'F9',
    name: 'Frontier Airlines',
    alliance: 'Independent',
    agreement: 'Check myIDTravel',
    baggageRules: 'Strict personal-item sizing at gate even for non-revs unless carry-on/checked bag is included under agreement.',
    dressCode: 'Clean casual attire.',
    nonRevTip: 'DEN/LAS/MCO/PHX backup option; confirm agreement status & bag fees in myIDTravel before listing.'
  },
  NK: {
    code: 'NK',
    name: 'Spirit Airlines',
    alliance: 'Independent',
    agreement: 'Check myIDTravel',
    baggageRules: 'Verify carry-on and checked bag exemptions for ZED travelers at check-in counter before heading to gate.',
    dressCode: 'Clean casual attire.',
    nonRevTip: 'LAS/FLL/MCO/DTW point-to-point backups; watch for limited daily frequencies on smaller spokes.'
  },
  G4: {
    code: 'G4',
    name: 'Allegiant Air',
    alliance: 'Independent',
    agreement: 'Check myIDTravel',
    baggageRules: 'Verify ZED/interline agreement availability in myIDTravel; secondary airports common.',
    dressCode: 'Neat casual.',
    nonRevTip: 'Operates mostly 2x–4x weekly leisure routes — always verify next-flight recovery before committing.'
  },
  SY: {
    code: 'SY',
    name: 'Sun Country Airlines',
    alliance: 'Independent',
    agreement: 'Check myIDTravel',
    baggageRules: 'List via myIDTravel if active. Check-in closes T-45 domestic / T-60 intl.',
    dressCode: 'Clean casual.',
    nonRevTip: 'Useful MSP hub backup flights to West Coast and warm-weather destinations.'
  },
  AC: {
    code: 'AC',
    name: 'Air Canada',
    alliance: 'Star Alliance',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel. T-45 domestic / T-60 US & intl cutoff. US CBP preclearance required returning via YVR/YYZ/YYC.',
    dressCode: 'Smart casual; avoid athletic loungewear, torn jeans, or flip-flops on international/transborder legs.',
    nonRevTip: 'Key YVR → NRT/ICN/LHR/FRA & YYZ transatlantic backup bridge. Watch DH8D weight limits on SEA ↔ YVR.'
  },
  WS: {
    code: 'WS',
    name: 'WestJet',
    alliance: 'Independent',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-45 domestic / T-60 transborder & intl check-in.',
    dressCode: 'Neat casual; clean footwear and attire.',
    nonRevTip: 'Strong YYC & YVR hubs with B789 widebodies to Europe and Tokyo (NRT).'
  },
  PD: {
    code: 'PD',
    name: 'Porter Airlines',
    alliance: 'Independent',
    agreement: 'Check myIDTravel',
    baggageRules: 'Check-in T-45 domestic / T-60 transborder. E195-E2 jets out of YYZ/YOW/YUL to West Coast.',
    dressCode: 'Smart casual.',
    nonRevTip: 'Growing E195-E2 transcon network from YYZ to SEA/LAX/SFO/LAS/PHX.'
  },
  JL: {
    code: 'JL',
    name: 'Japan Airlines',
    alliance: 'oneworld',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. Strict T-60 min intl check-in cutoff (SEA S-Gates / SFO A / LAX TBIT / YVR). 2 checked bags standard.',
    dressCode: 'Smart casual strictly encouraged; no torn jeans, flip-flops, tank tops, or gym wear — especially if eligible for J/W.',
    nonRevTip: 'Top transpacific oneworld partner (SEA→NRT, SFO/LAX→HND/KIX, YVR→NRT). List 24h+ ahead when possible.'
  },
  NH: {
    code: 'NH',
    name: 'All Nippon Airways (ANA)',
    alliance: 'Star Alliance',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. Strict T-60 min intl check-in cutoff. Carry employee badge & passport.',
    dressCode: 'Neat smart casual; closed-toe shoes strongly recommended at Tokyo check-in counters.',
    nonRevTip: 'High Y capacity on SEA→HND, SFO/LAX→HND/NRT, and HNL→NRT A380 flights.'
  },
  BA: {
    code: 'BA',
    name: 'British Airways',
    alliance: 'oneworld',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. Strict T-60 long-haul check-in cutoff (T-45 short-haul). Watch UK APD tax on ex-LHR departures.',
    dressCode: 'Smart casual; collared shirt/neat trousers recommended for long-haul and premium cabins.',
    nonRevTip: 'Double-daily SEA→LHR and heavy LAX/SFO/JFK/BOS banks. Check-in desks close strictly at T-60.'
  },
  CX: {
    code: 'CX',
    name: 'Cathay Pacific',
    alliance: 'oneworld',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. Strict T-60 min check-in cutoff. Passport & employee ID checked at counter.',
    dressCode: 'Smart casual required; no ripped denim, shorts, flip-flops, or sportswear (strict in Hong Kong).',
    nonRevTip: 'Strong YVR/LAX/SFO/JFK → HKG widebody backup hub for all of East & Southeast Asia.'
  },
  AY: {
    code: 'AY',
    name: 'Finnair',
    alliance: 'oneworld',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 long-haul / T-45 European check-in cutoff.',
    dressCode: 'Smart casual; clean, understated European attire.',
    nonRevTip: 'Seasonal SEA→HEL and year-round LAX/DFW/JFK→HEL — great Northern Europe & Asia oneworld bridge.'
  },
  IB: {
    code: 'IB',
    name: 'Iberia',
    alliance: 'oneworld',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 long-haul check-in cutoff. Watch strict carry-on weight checks in Madrid (MAD).',
    dressCode: 'Smart casual; neat attire required at MAD counters.',
    nonRevTip: 'Key oneworld gateway to Spain & Latin America via MAD from LAX/SFO/DFW/JFK/BOS/MIA.'
  },
  QF: {
    code: 'QF',
    name: 'Qantas',
    alliance: 'oneworld',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-90 recommended / T-60 hard intl cutoff. Australia ETA visa required before boarding.',
    dressCode: 'Smart casual strictly enforced in lounges and premium cabins (no thongs/flip-flops, singlets, or torn jeans).',
    nonRevTip: 'LAX/SFO/DFW/HNL/YVR → SYD/MEL/BNE. Always check payload limits on ultra-long-haul routes.'
  },
  QR: {
    code: 'QR',
    name: 'Qatar Airways',
    alliance: 'oneworld',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. Strict T-60 check-in cutoff. 2 checked bags standard on US routes.',
    dressCode: 'Smart casual strictly enforced — modest, neat clothing; no shorts, sleeveless tops, or flip-flops.',
    nonRevTip: 'Daily SEA/SFO/LAX/DFW/ORD/JFK → DOH connecting to Europe, Africa, India & Middle East.'
  },
  MH: {
    code: 'MH',
    name: 'Malaysia Airlines',
    alliance: 'oneworld',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 international check-in cutoff.',
    dressCode: 'Smart casual; neat collared attire preferred.',
    nonRevTip: 'Useful regional oneworld connector from HND/NRT/HKG/SYD/LHR via KUL.'
  },
  FJ: {
    code: 'FJ',
    name: 'Fiji Airways',
    alliance: 'oneworld',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 international check-in cutoff.',
    dressCode: 'Smart resort casual; neat footwear.',
    nonRevTip: 'LAX/SFO/YVR/HNL → NAN with onward links to Australia & New Zealand.'
  },
  EI: {
    code: 'EI',
    name: 'Aer Lingus',
    alliance: 'Independent',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 transatlantic check-in. US CBP preclearance at DUB/SNN on westbound returns!',
    dressCode: 'Neat casual / smart casual.',
    nonRevTip: 'SEA→DUB nonstop is a huge Europe escape hatch with easy onward connections across UK/EU.'
  },
  FI: {
    code: 'FI',
    name: 'Icelandair',
    alliance: 'Independent',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 intl check-in cutoff. Check ZED bag allowance (usually 1 checked bag).',
    dressCode: 'Neat, clean casual.',
    nonRevTip: 'Frequent SEA/PDX/DEN/BOS/JFK → KEF bridge into dozens of European cities.'
  },
  DE: {
    code: 'DE',
    name: 'Condor',
    alliance: 'Independent',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 long-haul check-in cutoff (SEA S-Gates / PDX / ANC / LAX / SFO → FRA).',
    dressCode: 'Neat casual; smart casual if listing for Business.',
    nonRevTip: 'Major Alaska partner with SEA/PDX/ANC/PHX/LAS → FRA seasonal & year-round A330neo flights.'
  },
  LH: {
    code: 'LH',
    name: 'Lufthansa',
    alliance: 'Star Alliance',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel. Strict T-60 long-haul / T-45 Schengen check-in cutoff.',
    dressCode: 'Smart casual; neat shoes and clean attire (strict for Business/First listings).',
    nonRevTip: 'Daily SEA/SFO/LAX/DEN/DTW/ORD → FRA/MUC — massive European recovery network.'
  },
  AF: {
    code: 'AF',
    name: 'Air France',
    alliance: 'SkyTeam',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel. T-60 long-haul check-in cutoff. Watch CDG terminal transfer times.',
    dressCode: 'Smart casual; avoid sweatpants, shorts, or flip-flops (strict at CDG).',
    nonRevTip: 'SEA/SFO/LAX/DTW/JFK → CDG. Note: CDG airport taxes on ZED tickets can be higher than AMS/FRA.'
  },
  KL: {
    code: 'KL',
    name: 'KLM Royal Dutch Airlines',
    alliance: 'SkyTeam',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel. T-60 long-haul check-in cutoff. Easy single-terminal transfers at AMS.',
    dressCode: 'Smart casual; neat, clean attire.',
    nonRevTip: 'Strong SEA/PDX/SFO/LAX/DTW/SLC → AMS network with fast European onward connections.'
  },
  VS: {
    code: 'VS',
    name: 'Virgin Atlantic',
    alliance: 'SkyTeam',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel. T-60 check-in cutoff. Watch high UK APD tax departing LHR.',
    dressCode: 'Smart casual; stylish neat attire.',
    nonRevTip: 'SEA/SFO/LAX/JFK/BOS → LHR backup alternative to BA.'
  },
  LX: {
    code: 'LX',
    name: 'SWISS',
    alliance: 'Star Alliance',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel. Strict T-60 long-haul cutoff.',
    dressCode: 'Smart casual strictly expected.',
    nonRevTip: 'SFO/LAX/ORD/JFK/BOS → ZRH with smooth European rail & flight connections.'
  },
  SK: {
    code: 'SK',
    name: 'SAS Scandinavian Airlines',
    alliance: 'SkyTeam',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel. T-60 long-haul check-in cutoff.',
    dressCode: 'Neat smart casual.',
    nonRevTip: 'SEA/SFO/LAX/ORD/EWR → CPH/ARN/OSL.'
  },
  KE: {
    code: 'KE',
    name: 'Korean Air',
    alliance: 'SkyTeam',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 international check-in cutoff. 2 checked bags standard on US–Asia.',
    dressCode: 'Smart casual strictly encouraged; avoid flip-flops, shorts, or worn athletic gear.',
    nonRevTip: 'Daily SEA/LAX/SFO/LAS/DFW/DTW → ICN — huge Asia recovery hub.'
  },
  OZ: {
    code: 'OZ',
    name: 'Asiana Airlines',
    alliance: 'Star Alliance',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 international check-in cutoff.',
    dressCode: 'Smart casual; neat attire.',
    nonRevTip: 'SEA/LAX/SFO/HNL → ICN backup flights to Korea & East Asia.'
  },
  SQ: {
    code: 'SQ',
    name: 'Singapore Airlines',
    alliance: 'Star Alliance',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. Strict T-60 check-in cutoff.',
    dressCode: 'Smart casual strictly enforced (no sleeveless shirts, shorts, torn jeans, or flip-flops).',
    nonRevTip: 'Nonstop SEA/SFO/LAX → SIN plus LAX→NRT fifth-freedom flight!'
  },
  BR: {
    code: 'BR',
    name: 'EVA Air',
    alliance: 'Star Alliance',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. Strict T-60 check-in cutoff.',
    dressCode: 'Smart casual; neat attire expected.',
    nonRevTip: 'High-frequency SEA/SFO/LAX/YVR → TPE — reliable Southeast Asia & Japan connector.'
  },
  CI: {
    code: 'CI',
    name: 'China Airlines',
    alliance: 'SkyTeam',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 international check-in cutoff.',
    dressCode: 'Smart casual.',
    nonRevTip: 'SEA/SFO/LAX/ONT/YVR → TPE backup option.'
  },
  JX: {
    code: 'JX',
    name: 'STARLUX Airlines',
    alliance: 'Independent',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel (verify active ZED tier). Strict T-60 check-in cutoff.',
    dressCode: 'Smart casual; neat attire.',
    nonRevTip: 'Alaska partner operating SEA/SFO/LAX/ONT → TPE A350 flights.'
  },
  EK: {
    code: 'EK',
    name: 'Emirates',
    alliance: 'Independent',
    agreement: 'ZED Medium',
    baggageRules: 'List via myIDTravel. Strict T-60 check-in cutoff. Generous checked baggage allowance.',
    dressCode: 'Smart casual strictly enforced — modest attire, closed shoes, no shorts or tank tops.',
    nonRevTip: 'Daily SEA/SFO/LAX/DFW/ORD/JFK → DXB widebody service.'
  },
  TK: {
    code: 'TK',
    name: 'Turkish Airlines',
    alliance: 'Star Alliance',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 long-haul check-in cutoff.',
    dressCode: 'Smart casual; neat attire.',
    nonRevTip: 'Daily SEA/SFO/LAX/DEN/DTW/ORD → IST connecting to more countries than any other carrier.'
  },
  AM: {
    code: 'AM',
    name: 'Aeromexico',
    alliance: 'SkyTeam',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 international check-in cutoff.',
    dressCode: 'Neat casual / smart casual.',
    nonRevTip: 'SEA/SFO/LAX/DEN/PHX/DFW → MEX/GDL backup flights into Mexico & Latin America.'
  },
  LA: {
    code: 'LA',
    name: 'LATAM Airlines',
    alliance: 'Independent',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 international check-in cutoff.',
    dressCode: 'Neat casual.',
    nonRevTip: 'Primary South America network from LAX/MIA/JFK/ATL → LIM/SCL/GRU/BOG.'
  },
  AV: {
    code: 'AV',
    name: 'Avianca',
    alliance: 'Star Alliance',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 international check-in cutoff.',
    dressCode: 'Neat casual.',
    nonRevTip: 'Central & South America coverage via SAL/BOG from LAX/SFO/MIA/JFK.'
  },
  TN: {
    code: 'TN',
    name: 'Air Tahiti Nui',
    alliance: 'Independent',
    agreement: 'ZED Low',
    baggageRules: 'List via myIDTravel. T-60 check-in cutoff.',
    dressCode: 'Smart resort casual.',
    nonRevTip: 'Alaska partner operating SEA/LAX → PPT (and PPT → CDG/AKL).'
  }
};

/**
 * Complete Alaska Airlines ZED & Own-Metal Portal Directory.
 * Tuple format: [code, name, portal, flagsObj?, alliance?]
 * portal: 'OWN_METAL' | 'ID90' | 'MYID' | 'BOTH' | 'NONE'
 * flags: { jZed?: boolean, r1?: boolean, noPartner?: boolean, warning?: string, agreement?: string }
 */
const ALASKA_ZED_ROSTER_SEED = [
  // Alaska Group Own Metal (no ZED ticket required)
  ['AS', 'Alaska Airlines', 'OWN_METAL', { agreement: 'Own Metal / JV' }, 'oneworld'],
  ['QX', 'Horizon Air (Alaska)', 'OWN_METAL', { agreement: 'Own Metal / JV', nonRevTip: 'Alaska Group regional metal (Q400 / E175). Watch weight/balance limits on short runways.' }, 'oneworld'],
  ['HA', 'Hawaiian Airlines', 'OWN_METAL', { agreement: 'Own Metal / JV' }, 'oneworld'],

  // ID90 Travel Only
  ['F9', 'Frontier Airlines', 'ID90', { agreement: 'ID90 Travel' }],
  ['SY', 'Sun Country Airlines', 'ID90', { agreement: 'ID90 Travel' }],
  ['UA', 'United Airlines', 'ID90', { agreement: 'ID90 Travel' }, 'Star Alliance'],
  ['Y4', 'Volaris', 'ID90', { agreement: 'ID90 Travel' }],

  // Both ID90 & myIDTravel
  ['G4', 'Allegiant Air', 'BOTH', { agreement: 'ID90 / myIDTravel' }],

  // myIDTravel Complete Alaska Airlines Roster
  ['AN', 'Advanced Air', 'MYID'],
  ['A3', 'Aegean Airlines', 'MYID', {}, 'Star Alliance'],
  ['EI', 'Aer Lingus', 'MYID', { r1: true }],
  ['AR', 'Aerolineas Argentinas S.A.', 'MYID', {}, 'SkyTeam'],
  ['AM', 'Aeromexico', 'MYID', { jZed: true, noPartner: true }, 'SkyTeam'],
  ['6I', 'Air Alsie', 'MYID', { r1: true }],
  ['G9', 'Air Arabia', 'MYID', { noPartner: true }],
  ['KC', 'Air Astana', 'MYID'],
  ['UU', 'Air Austral', 'MYID', { noPartner: true }],
  ['BT', 'Air Baltic', 'MYID'],
  ['TY', 'Air Caledonie', 'MYID', { noPartner: true }],
  ['AC', 'Air Canada', 'MYID', { jZed: true }, 'Star Alliance'],
  ['TX', 'Air Caraibes', 'MYID'],
  ['3E', 'Air Choice One', 'MYID'],
  ['XK', 'Air Corsica', 'MYID'],
  ['YN', 'Air Creebec', 'MYID'],
  ['HF', "Air Côte d'Ivoire", 'MYID', { noPartner: true }],
  ['EN', 'Air Dolomiti', 'MYID'],
  ['UX', 'Air Europa Lineas Aereas', 'MYID', { noPartner: true }, 'SkyTeam'],
  ['AF', 'Air France', 'MYID', { noPartner: true }, 'SkyTeam'],
  ['GL', 'Air Greenland', 'MYID', { jZed: true, noPartner: true }],
  ['AI', 'Air India', 'MYID', { noPartner: true }, 'Star Alliance'],
  ['IX', 'Air India Express', 'MYID', { noPartner: true }],
  ['3H', 'Air Inuit', 'MYID', { noPartner: true }],
  ['NM', 'Air Moana', 'MYID', { noPartner: true }],
  ['NZ', 'Air New Zealand', 'MYID', {}, 'Star Alliance'],
  ['4N', 'Air North (Canada)', 'MYID'],
  ['GZ', 'Air Rarotonga', 'MYID'],
  ['HM', 'Air Seychelles', 'MYID'],
  ['VT', 'Air Tahiti', 'MYID', { noPartner: true }],
  ['TN', 'Air Tahiti Nui', 'MYID', { noPartner: true }],
  ['8T', 'Air Tindi', 'MYID'],
  ['TS', 'Air Transat', 'MYID'],
  ['SB', 'Aircalin', 'MYID', { noPartner: true }],
  ['J5', 'Alaska Seaplanes', 'MYID'],
  ['NH', 'All Nippon Airways (ANA)', 'MYID', { noPartner: true }, 'Star Alliance'],
  ['AA', 'American Airlines', 'MYID', { jZed: true }, 'oneworld'],
  ['DM', 'Arajet', 'MYID'],
  ['IZ', 'Arkia Israeli Airlines', 'MYID', { noPartner: true }],
  ['OZ', 'Asiana Airlines', 'MYID', { noPartner: true, warning: 'Ceasing flight operations effective Dec 16, 2026' }, 'Star Alliance'],
  ['5O', 'ASL Airlines', 'MYID'],
  ['RC', 'Atlantic Airways', 'MYID', { noPartner: true }],
  ['OS', 'Austrian Airlines', 'MYID', { jZed: true }, 'Star Alliance'],
  ['XP', 'Avelo Airlines', 'MYID'],
  ['AV', 'Avianca', 'MYID', {}, 'Star Alliance'],
  ['AD', 'Azul Linhas Aereas Brasileiras', 'MYID'],
  ['UP', 'Bahamasair', 'MYID', { r1: true, jZed: true, noPartner: true }],
  ['PG', 'Bangkok Airways', 'MYID'],
  ['2T', 'BermudAir', 'MYID', { jZed: true }],
  ['3B', 'Binter Cabo Verde', 'MYID'],
  ['NT', 'Binter Canarias', 'MYID'],
  ['4B', 'Boutique Air', 'MYID', { noPartner: true }],
  ['TF', 'Braathens', 'MYID'],
  ['MX', 'Breeze', 'MYID', { jZed: true }],
  ['BA', 'British Airways', 'MYID', { jZed: true }, 'oneworld'],
  ['SN', 'Brussels Airlines', 'MYID', {}, 'Star Alliance'],
  ['MO', 'Calm Air', 'MYID'],
  ['5T', 'Canadian North', 'MYID'],
  ['9K', 'Cape Air', 'MYID'],
  ['BW', 'Caribbean Airlines', 'MYID', { jZed: true }],
  ['KA', 'Cathay Dragon', 'MYID', { noPartner: true }],
  ['CX', 'Cathay Pacific', 'MYID', { jZed: true }, 'oneworld'],
  ['KX', 'Cayman Airways', 'MYID'],
  ['9M', 'Central Mountain Air', 'MYID'],
  ['CS', 'Chair Airlines', 'MYID'],
  ['CI', 'China Airlines', 'MYID', { r1: true, noPartner: true }, 'SkyTeam'],
  ['MU', 'China Eastern', 'MYID', { noPartner: true }, 'SkyTeam'],
  ['WX', 'Cityjet', 'MYID'],
  ['DE', 'Condor', 'MYID', { jZed: true }],
  ['LF', 'Contour Airlines', 'MYID'],
  ['CM', 'Copa Airlines', 'MYID', {}, 'Star Alliance'],
  ['OU', 'Croatia Airlines', 'MYID', {}, 'Star Alliance'],
  ['DN', 'DAN AIR', 'MYID'],
  ['DX', 'DAT', 'MYID'],
  ['DL', 'Delta Air Lines', 'MYID', { noPartner: true }, 'SkyTeam'],
  ['4Y', 'Discover Airlines', 'MYID', { jZed: true }],
  ['WK', 'Edelweiss Air', 'MYID'],
  ['LY', 'EL AL Israel Airlines', 'MYID', { noPartner: true }],
  ['EK', 'Emirates', 'MYID', { noPartner: true }],
  ['ET', 'Ethiopian Airlines', 'MYID', { noPartner: true }, 'Star Alliance'],
  ['EY', 'Etihad Airways', 'MYID', { jZed: true }],
  ['EW', 'Eurowings', 'MYID', { jZed: true }],
  ['BR', 'EVA Airways', 'MYID', { noPartner: true }, 'Star Alliance'],
  ['ECA', 'Excellent Air', 'MYID', { jZed: true }],
  ['FJ', 'Fiji Airways', 'MYID', { jZed: true }, 'oneworld'],
  ['AY', 'Finnair', 'MYID', { jZed: true }, 'oneworld'],
  ['8D', 'Fits Aviation', 'MYID', { noPartner: true }],
  ['F8', 'Flair Airlines', 'MYID'],
  ['FZ', 'flydubai', 'MYID', { noPartner: true }],
  ['BF', 'French Bee', 'MYID'],
  ['GA', 'Garuda Indonesia', 'MYID', { noPartner: true }, 'SkyTeam'],
  ['G3', 'GOL', 'MYID'],
  ['GF', 'Gulf Air', 'MYID', { noPartner: true }],
  ['YB', 'Harbour Air', 'MYID'],
  ['2L', 'Helvetic Airways', 'MYID'],
  ['HX', 'Hong Kong Airlines', 'MYID'],
  ['UO', 'Hong Kong Express Airways', 'MYID'],
  ['IB', 'Iberia', 'MYID', {}, 'oneworld'],
  ['FI', 'Icelandair', 'MYID'],
  ['6E', 'IndiGo', 'MYID', { noPartner: true }],
  ['6H', 'Israir Airlines', 'MYID'],
  ['AZ', 'ITA Airways', 'MYID', { r1: true, noPartner: true }],
  ['JL', 'Japan Airlines', 'MYID', {}, 'oneworld'],
  ['NU', 'Japan Transocean Air', 'MYID', {}, 'oneworld'],
  ['B6', 'JetBlue', 'MYID', { jZed: true }],
  ['JQ', 'Jetstar', 'MYID'],
  ['GK', 'Jetstar Japan', 'MYID'],
  ['XE', 'JSX', 'MYID', { jZed: true }],
  ['KQ', 'Kenya Airways', 'MYID', { r1: true, noPartner: true }, 'SkyTeam'],
  ['KG', 'Key Lime Air', 'MYID'],
  ['KL', 'KLM Royal Dutch Airlines', 'MYID', { noPartner: true }, 'SkyTeam'],
  ['KM', 'KM Malta Airlines', 'MYID', { noPartner: true }],
  ['KE', 'Korean Air', 'MYID', { noPartner: true }, 'SkyTeam'],
  ['KU', 'Kuwait Airways', 'MYID', { noPartner: true }],
  ['B0', 'La Compagnie', 'MYID', { jZed: true, noPartner: true }],
  ['4M', 'LAN Argentina', 'MYID'],
  ['XL', 'LAN Ecuador', 'MYID'],
  ['LA', 'LATAM Airlines', 'MYID'],
  ['KK', 'LEAV', 'MYID', { r1: true }],
  ['FC', 'Link Airways', 'MYID'],
  ['LM', 'Loganair', 'MYID'],
  ['LO', 'LOT Polish Airlines', 'MYID', { jZed: true }, 'Star Alliance'],
  ['LH', 'Lufthansa', 'MYID', { jZed: true }, 'Star Alliance'],
  ['VL', 'Lufthansa City Airlines', 'MYID', { jZed: true }],
  ['LG', 'Luxair', 'MYID'],
  ['MH', 'Malaysia Airlines', 'MYID', {}, 'oneworld'],
  ['AE', 'Mandarin Airlines', 'MYID', { noPartner: true }],
  ['ME', 'Middle East Airlines', 'MYID', { noPartner: true }, 'SkyTeam'],
  ['XY', 'NAS Aviation', 'MYID', { jZed: true }],
  ['0N', 'North Star Air', 'MYID'],
  ['DY', 'Norwegian', 'MYID'],
  ['D8', 'Norwegian Air Sweden', 'MYID'],
  ['OA', 'Olympic Air', 'MYID'],
  ['WY', 'Oman Air', 'MYID', { jZed: true }, 'oneworld'],
  ['8P', 'Pacific Coastal Airlines', 'MYID'],
  ['PK', 'Pakistan International', 'MYID', { noPartner: true }],
  ['PB', 'PAL Airlines', 'MYID'],
  ['P6', 'Pascan', 'MYID'],
  ['JV', 'Perimeter Aviation', 'MYID'],
  ['PR', 'Philippine Airlines', 'MYID', { jZed: true, noPartner: true }],
  ['PD', 'Porter Airlines', 'MYID'],
  ['PW', 'Precision Air', 'MYID'],
  ['QF', 'Qantas', 'MYID', { jZed: true }, 'oneworld'],
  ['QR', 'Qatar Airways', 'MYID', { jZed: true }, 'oneworld'],
  ['AT', 'Royal Air Maroc', 'MYID', {}, 'oneworld'],
  ['BI', 'Royal Brunei Airlines', 'MYID'],
  ['RJ', 'Royal Jordanian', 'MYID', { jZed: true }, 'oneworld'],
  ['SK', 'SAS', 'MYID', {}, 'SkyTeam'],
  ['SP', 'SATA Air Açores', 'MYID'],
  ['S4', 'Sata Internacional', 'MYID'],
  ['SV', 'Saudi Arabian Airlines', 'MYID', { jZed: true, noPartner: true }, 'SkyTeam'],
  ['YR', 'Scenic Airlines', 'MYID', { noPartner: true }],
  ['BB', 'Seaborne Airlines', 'MYID'],
  ['FM', 'Shanghai Airlines', 'MYID', { noPartner: true }, 'SkyTeam'],
  ['H2', 'Sky Airline', 'MYID'],
  ['QS', 'Smartwings', 'MYID'],
  ['SA', 'South African Airways', 'MYID', {}, 'Star Alliance'],
  ['9X', 'Southern Airways Express', 'MYID'],
  ['WN', 'Southwest Airlines', 'MYID', { jZed: true, noPartner: true }],
  ['UL', 'SriLankan Airlines', 'MYID', {}, 'oneworld'],
  ['JX', 'STARLUX Airlines', 'MYID', { noPartner: true }],
  ['VC', 'Sterling Airways', 'MYID'],
  ['XQ', 'SunExpress', 'MYID'],
  ['LX', 'Swiss International Air Lines', 'MYID', {}, 'Star Alliance'],
  ['TP', 'TAP Air Portugal', 'MYID', {}, 'Star Alliance'],
  ['TG', 'Thai Airways', 'MYID', { noPartner: true }, 'Star Alliance'],
  ['IT', 'Tigerair Taiwan', 'MYID', { noPartner: true }],
  ['TJ', 'Tradewind', 'MYID', { r1: true, jZed: true }],
  ['TO', 'Transavia France', 'MYID'],
  ['HV', 'Transavia Netherlands', 'MYID', { noPartner: true }],
  ['4T', 'Transwest Air', 'MYID'],
  ['9N', 'Tropic Air', 'MYID', { r1: true }],
  ['X3', 'TUIfly', 'MYID'],
  ['TK', 'Turkish Airlines', 'MYID', { noPartner: true }, 'Star Alliance'],
  ['B7', 'Uni Air', 'MYID', { noPartner: true }],
  ['VN', 'Vietnam Airlines', 'MYID', { noPartner: true }, 'SkyTeam'],
  ['VS', 'Virgin Atlantic Airways', 'MYID', {}, 'SkyTeam'],
  ['VA', 'Virgin Australia', 'MYID', { r1: true, jZed: true }],
  ['VB', 'Viva Aerobus', 'MYID'],
  ['V7', 'Volotea', 'MYID'],
  ['VY', 'Vueling Airlines', 'MYID', { noPartner: true }],
  ['WP', 'Wasaya Airways', 'MYID'],
  ['WS', 'WestJet', 'MYID', { jZed: true }],
  ['WF', 'Wideroe', 'MYID'],
  ['WM', 'Windward Island Airways', 'MYID'],
  ['P5', 'Wingo', 'MYID'],
  ['IY', 'Yemenia - Yemen Airways', 'MYID', { noPartner: true }],

  // Non-AS-ZED reference entries retained for airport tips
  ['NK', 'Spirit Airlines', 'NONE', { agreement: 'No Agreement' }],
  ['SQ', 'Singapore Airlines', 'NONE', { agreement: 'No Agreement' }, 'Star Alliance']
];

export const ZED_CARRIER_DIRECTORY = (() => {
  const dir = {};
  for (const [code, name, portal, flags = {}, alliance = ''] of ALASKA_ZED_ROSTER_SEED) {
    const curated = CURATED_CARRIER_TIPS[code] || {};
    const normPortal = normalizeZedPortal(portal);
    const defaultPortalName = normPortal === 'ID90'
      ? 'ID90 Travel'
      : normPortal === 'BOTH'
        ? 'ID90 / myIDTravel'
        : normPortal === 'OWN_METAL'
          ? 'Own Metal / JV'
          : normPortal === 'NONE'
            ? 'No Agreement'
            : 'myIDTravel';

    dir[code] = {
      code,
      name: curated.name || name,
      alliance: curated.alliance || alliance || 'Independent',
      agreement: curated.agreement || flags.agreement || (normPortal === 'OWN_METAL' ? 'Own Metal / JV' : normPortal === 'NONE' ? 'No Agreement' : defaultPortalName),
      portal: normPortal,
      jZed: Boolean(flags.jZed),
      r1Eligible: Boolean(flags.r1),
      partnerEligible: flags.noPartner ? false : true,
      warning: flags.warning || '',
      baggageRules: curated.baggageRules || (normPortal === 'NONE'
        ? 'No active Alaska Airlines ZED agreement on record. Verify in myIDTravel / ID90 before planning.'
        : `Ticket via ${defaultPortalName}. Standard T-45 domestic / T-60 international check-in cutoff; verify bag allowance on FlyZED.`),
      dressCode: curated.dressCode || 'Neat, smart casual attire recommended (closed-toe shoes, no torn denim or beachwear).',
      nonRevTip: curated.nonRevTip || flags.nonRevTip || (normPortal === 'NONE'
        ? 'Not listed in Alaska ZED partner directory — verify or assign a portal override if needed.'
        : `Verify exact fare tier & embargo dates in ${defaultPortalName} and check FlyZED for station gate intel.`)
    };
  }

  for (const [code, curated] of Object.entries(CURATED_CARRIER_TIPS)) {
    if (!dir[code]) {
      dir[code] = {
        ...curated,
        portal: 'MYID',
        jZed: false,
        r1Eligible: false,
        partnerEligible: true,
        warning: ''
      };
    }
  }
  return dir;
})();

export const ALASKA_ZED_ELIGIBLE_CODES = new Set(
  Object.values(ZED_CARRIER_DIRECTORY)
    .filter((c) => c.portal && c.portal !== 'NONE')
    .map((c) => c.code)
);

/**
 * Extract leading 2-3 character IATA airline code from any flight number or carrier string.
 * Examples: "DL 1422" -> "DL", "UA512" -> "UA", "F9 811" -> "F9", "6E 204" -> "6E", "ECA 101" -> "ECA".
 */
export function extractCarrierCodeFromFlight(flightOrCarrierCode) {
  const raw = String(flightOrCarrierCode || '').trim().toUpperCase();
  if (!raw) return '';

  // Space-delimited prefix: "DL 1422", "6E 204", "ECA 101", "0N 12"
  const spaceMatch = raw.match(/^([A-Z0-9]{2,3})\s+\d/);
  if (spaceMatch) return spaceMatch[1];

  const cleaned = raw.replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return '';

  // Bare exact carrier code present in directory (e.g. "B0", "F9", "0N", "6E", "ECA", "AS")
  if (ZED_CARRIER_DIRECTORY[cleaned] && cleaned.length <= 3) {
    return cleaned;
  }

  // Standard 2-char alphanumeric IATA carrier prefix + flight digits
  const twoChar = cleaned.match(/^([A-Z]{2}|[A-Z]\d|\d[A-Z])(\d{1,4})[A-Z]?$/);
  if (twoChar) return twoChar[1];

  // 3-letter carrier prefix + flight digits (e.g. "ECA101")
  const threeChar = cleaned.match(/^([A-Z]{3})(\d{1,4})[A-Z]?$/);
  if (threeChar) return threeChar[1];

  if (/^[A-Z0-9]{2,3}$/.test(cleaned)) return cleaned;
  return cleaned.slice(0, 2);
}

/**
 * Curated fallback directory of major carriers operating at key airports.
 * Used instantly before a live AeroDataBox airport departure scan (or when offline).
 */
export const AIRPORT_KNOWN_CARRIERS = {
  SEA: ['AS', 'DL', 'UA', 'AA', 'WN', 'HA', 'AC', 'JL', 'NH', 'BA', 'DE', 'FI', 'EI', 'LH', 'AF', 'KL', 'VS', 'KE', 'OZ', 'SQ', 'BR', 'CI', 'JX', 'QR', 'EK', 'TK', 'AM', 'TN', 'F9', 'NK', 'B6', 'SY', 'AY', 'SK', 'WS'],
  PAE: ['AS'],
  PDX: ['AS', 'DL', 'UA', 'AA', 'WN', 'HA', 'AC', 'BA', 'KL', 'FI', 'DE', 'F9', 'NK', 'B6', 'SY'],
  ANC: ['AS', 'DL', 'UA', 'AA', 'DE', 'FI', 'AC'],
  SFO: ['UA', 'AS', 'DL', 'AA', 'WN', 'HA', 'B6', 'F9', 'AC', 'WS', 'JL', 'NH', 'BA', 'CX', 'QF', 'QR', 'EI', 'LH', 'AF', 'KL', 'VS', 'LX', 'KE', 'OZ', 'SQ', 'BR', 'CI', 'JX', 'EK', 'TK', 'AM', 'AV', 'FJ', 'DE'],
  LAX: ['AA', 'DL', 'UA', 'AS', 'WN', 'HA', 'B6', 'NK', 'F9', 'AC', 'WS', 'JL', 'NH', 'BA', 'CX', 'AY', 'IB', 'QF', 'QR', 'FJ', 'EI', 'LH', 'AF', 'KL', 'VS', 'LX', 'KE', 'OZ', 'SQ', 'BR', 'CI', 'JX', 'EK', 'TK', 'AM', 'LA', 'AV', 'TN', 'DE'],
  SAN: ['WN', 'AS', 'AA', 'DL', 'UA', 'B6', 'F9', 'NK', 'HA', 'BA', 'JL', 'LH', 'AC'],
  LAS: ['WN', 'NK', 'F9', 'DL', 'AA', 'UA', 'AS', 'B6', 'HA', 'AC', 'WS', 'BA', 'VS', 'KL', 'KE', 'AM', 'DE', 'G4'],
  PHX: ['AA', 'WN', 'DL', 'UA', 'AS', 'F9', 'NK', 'B6', 'HA', 'AC', 'WS', 'BA', 'AF', 'AM', 'DE'],
  DEN: ['UA', 'WN', 'F9', 'DL', 'AA', 'AS', 'B6', 'AC', 'BA', 'LH', 'AF', 'FI', 'TK', 'AM', 'EI'],
  DTW: ['DL', 'NK', 'AA', 'UA', 'WN', 'AS', 'F9', 'B6', 'AC', 'LH', 'AF', 'KL', 'TK', 'RJ'],
  ORD: ['UA', 'AA', 'WN', 'DL', 'AS', 'NK', 'F9', 'B6', 'AC', 'BA', 'JL', 'NH', 'IB', 'AY', 'QR', 'EI', 'LH', 'AF', 'KL', 'LX', 'KE', 'BR', 'EK', 'TK', 'AM', 'FI'],
  DFW: ['AA', 'DL', 'UA', 'AS', 'NK', 'F9', 'B6', 'AC', 'BA', 'JL', 'AY', 'IB', 'QF', 'QR', 'LH', 'AF', 'KE', 'EK', 'TK', 'AM', 'AV'],
  ATL: ['DL', 'WN', 'AA', 'UA', 'NK', 'F9', 'AS', 'B6', 'AC', 'BA', 'AF', 'KL', 'VS', 'LH', 'KE', 'QR', 'TK', 'AM', 'LA'],
  MSP: ['DL', 'SY', 'WN', 'AA', 'UA', 'AS', 'F9', 'NK', 'B6', 'AC', 'AF', 'KL', 'FI', 'LH', 'EI'],
  SLC: ['DL', 'WN', 'AA', 'UA', 'AS', 'F9', 'B6', 'HA', 'AC', 'AF', 'KL', 'AM'],
  JFK: ['DL', 'B6', 'AA', 'AS', 'HA', 'BA', 'JL', 'NH', 'CX', 'AY', 'IB', 'QF', 'QR', 'EI', 'LH', 'AF', 'KL', 'VS', 'LX', 'KE', 'OZ', 'SQ', 'BR', 'CI', 'EK', 'TK', 'AM', 'LA', 'AV', 'FI'],
  EWR: ['UA', 'AS', 'AA', 'DL', 'NK', 'B6', 'AC', 'BA', 'LH', 'AF', 'LX', 'SK', 'SQ', 'EK', 'TK', 'EI', 'FI'],
  BOS: ['DL', 'B6', 'AA', 'UA', 'WN', 'AS', 'HA', 'AC', 'BA', 'JL', 'IB', 'QR', 'EI', 'FI', 'LH', 'AF', 'KL', 'VS', 'LX', 'KE', 'EK', 'TK'],
  MIA: ['AA', 'DL', 'UA', 'WN', 'NK', 'F9', 'B6', 'AS', 'AC', 'BA', 'IB', 'QR', 'LH', 'AF', 'KL', 'LX', 'EK', 'TK', 'AM', 'LA', 'AV'],
  MCO: ['WN', 'NK', 'F9', 'DL', 'AA', 'UA', 'B6', 'AS', 'AC', 'WS', 'BA', 'VS', 'EI', 'FI', 'LH', 'EK', 'AM', 'AV', 'LA'],
  TPA: ['WN', 'DL', 'AA', 'UA', 'NK', 'F9', 'B6', 'AS', 'AC', 'BA', 'VS', 'LH'],
  HNL: ['HA', 'AS', 'UA', 'DL', 'AA', 'WN', 'JL', 'NH', 'QF', 'FJ', 'KE', 'OZ', 'AC', 'WS'],
  OGG: ['HA', 'AS', 'UA', 'DL', 'AA', 'WN', 'AC', 'WS'],
  YVR: ['AC', 'WS', 'PD', 'AS', 'DL', 'UA', 'AA', 'B6', 'JL', 'NH', 'BA', 'CX', 'QF', 'FJ', 'LH', 'AF', 'KL', 'KE', 'BR', 'CI', 'FI', 'DE', 'AM'],
  YYZ: ['AC', 'WS', 'PD', 'AA', 'DL', 'UA', 'AS', 'BA', 'CX', 'QR', 'EI', 'LH', 'AF', 'KL', 'VS', 'KE', 'BR', 'EK', 'TK', 'AM', 'AV'],
  HND: ['JL', 'NH', 'AA', 'DL', 'UA', 'HA', 'BA', 'CX', 'AY', 'QF', 'QR', 'MH', 'LH', 'AF', 'SQ', 'BR', 'CI', 'KE', 'OZ', 'EK', 'TK', 'AC'],
  NRT: ['JL', 'NH', 'AA', 'UA', 'HA', 'AS', 'AC', 'WS', 'CX', 'AY', 'QF', 'MH', 'FJ', 'SQ', 'BR', 'CI', 'JX', 'KE', 'OZ', 'KL', 'LX', 'TK', 'EK', 'AM'],
  LHR: ['BA', 'AA', 'DL', 'UA', 'VS', 'AC', 'JL', 'NH', 'CX', 'AY', 'IB', 'QF', 'QR', 'MH', 'EI', 'FI', 'LH', 'AF', 'KL', 'LX', 'SK', 'KE', 'OZ', 'SQ', 'BR', 'EK', 'TK', 'AM', 'LA', 'AV']
};

export function createDefaultZedCarriers() {
  // Keep user's custom-saved list lightweight; built-in ZED_CARRIER_DIRECTORY supplies the full 42+ carrier library.
  return [
    { ...ZED_CARRIER_DIRECTORY.JL, id: 'zed-jl' },
    { ...ZED_CARRIER_DIRECTORY.NH, id: 'zed-nh' },
    { ...ZED_CARRIER_DIRECTORY.DL, id: 'zed-dl' },
    { ...ZED_CARRIER_DIRECTORY.UA, id: 'zed-ua' },
    { ...ZED_CARRIER_DIRECTORY.AA, id: 'zed-aa' },
    { ...ZED_CARRIER_DIRECTORY.AC, id: 'zed-ac' }
  ];
}

/**
 * Resolve a carrier's complete ZED reference card by merging:
 * 1) User's saved custom note (state.zedCarriers, synced via Gist),
 * 2) Built-in ZED_CARRIER_DIRECTORY,
 * 3) Graceful fallback for any live-discovered airline not yet in the directory.
 */
export function getCarrierReference(rawCode, savedCarriers = [], fallbackName = '', portalUrls = null) {
  const code = String(rawCode || '').trim().toUpperCase();
  const custom = (savedCarriers || []).find((c) => String(c.code || '').trim().toUpperCase() === code) || null;
  const builtin = ZED_CARRIER_DIRECTORY[code] || null;
  const urls = normalizeZedPortalUrls(portalUrls);

  if (custom) {
    const portal = custom.portal ? normalizeZedPortal(custom.portal) : (builtin?.portal || 'NONE');
    return {
      ...builtin,
      ...custom,
      code,
      name: custom.name || builtin?.name || fallbackName || `${code} Airlines`,
      alliance: custom.alliance || builtin?.alliance || '',
      agreement: custom.agreement || builtin?.agreement || 'Check myIDTravel',
      portal,
      jZed: typeof custom.jZed === 'boolean' ? custom.jZed : Boolean(builtin?.jZed),
      r1Eligible: typeof custom.r1Eligible === 'boolean' ? custom.r1Eligible : Boolean(builtin?.r1Eligible),
      partnerEligible: typeof custom.partnerEligible === 'boolean'
        ? custom.partnerEligible
        : (builtin ? builtin.partnerEligible !== false : true),
      warning: custom.warning ?? builtin?.warning ?? '',
      portalUrls: {
        myid: urls.myid,
        id90: urls.id90,
        flyzed: formatFlyZedUrl(urls.flyzed, code)
      },
      baggageRules: custom.baggageRules || builtin?.baggageRules || '',
      dressCode: custom.dressCode || builtin?.dressCode || '',
      nonRevTip: custom.nonRevTip || builtin?.nonRevTip || '',
      isCustom: true,
      hasProfile: true
    };
  }

  if (builtin) {
    return {
      ...builtin,
      id: '',
      portalUrls: {
        myid: urls.myid,
        id90: urls.id90,
        flyzed: formatFlyZedUrl(urls.flyzed, code)
      },
      isCustom: false,
      hasProfile: true
    };
  }

  return {
    id: '',
    code,
    name: fallbackName || `${code} Airlines`,
    alliance: '',
    agreement: 'No AS ZED',
    portal: 'NONE',
    jZed: false,
    r1Eligible: false,
    partnerEligible: true,
    warning: '',
    portalUrls: {
      myid: urls.myid,
      id90: urls.id90,
      flyzed: formatFlyZedUrl(urls.flyzed, code)
    },
    baggageRules: 'Unlisted in Alaska ZED directory. Verify ZED eligibility or assign a portal manually.',
    dressCode: 'Smart casual recommended (clean footwear, no torn jeans or gym wear).',
    nonRevTip: 'Tap "Edit Tips" to assign a ticketing portal (myIDTravel / ID90) and personal gate notes.',
    isCustom: false,
    hasProfile: false
  };
}

/**
 * Resolve the Alaska Airlines ZED ticketing portal & agreement metadata for any flight # or carrier code.
 */
export function resolveZedPortal(flightOrCarrierCode, { savedCarriers = [], portalUrls = null } = {}) {
  const code = extractCarrierCodeFromFlight(flightOrCarrierCode);
  const ref = getCarrierReference(code, savedCarriers, '', portalUrls);
  return {
    code: ref.code,
    name: ref.name,
    portal: ref.portal,
    portalUrls: ref.portalUrls,
    jZed: Boolean(ref.jZed),
    r1Eligible: Boolean(ref.r1Eligible),
    partnerEligible: ref.partnerEligible !== false,
    warning: ref.warning || '',
    listed: Boolean(ref.hasProfile && ref.portal !== 'NONE')
  };
}

export function getAllKnownReferenceCarriers(savedCarriers = [], portalUrls = null) {
  const byCode = new Map();
  for (const code of Object.keys(ZED_CARRIER_DIRECTORY)) {
    byCode.set(code, getCarrierReference(code, savedCarriers, '', portalUrls));
  }
  for (const c of savedCarriers || []) {
    const code = String(c.code || '').trim().toUpperCase();
    if (code && !byCode.has(code)) {
      byCode.set(code, getCarrierReference(code, savedCarriers, c.name, portalUrls));
    }
  }
  return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
}
