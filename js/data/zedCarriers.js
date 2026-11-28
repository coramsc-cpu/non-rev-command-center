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

/**
 * Built-in Non-Rev / ZED Carrier Reference Directory (42+ major US, oneworld, transpacific,
 * transatlantic, Canadian & Latin American carriers).
 * Note: Exact ZED fare tier (Low / Med / High) depends on your employee group — verify in myIDTravel / AlaskasWorld.
 */
export const ZED_CARRIER_DIRECTORY = {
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
export function getCarrierReference(rawCode, savedCarriers = [], fallbackName = '') {
  const code = String(rawCode || '').trim().toUpperCase();
  const custom = (savedCarriers || []).find((c) => String(c.code || '').trim().toUpperCase() === code) || null;
  const builtin = ZED_CARRIER_DIRECTORY[code] || null;

  if (custom) {
    return {
      ...builtin,
      ...custom,
      code,
      name: custom.name || builtin?.name || fallbackName || `${code} Airlines`,
      alliance: custom.alliance || builtin?.alliance || '',
      agreement: custom.agreement || builtin?.agreement || 'Check myIDTravel',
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
      isCustom: false,
      hasProfile: true
    };
  }

  return {
    id: '',
    code,
    name: fallbackName || `${code} Airlines`,
    alliance: '',
    agreement: 'Check myIDTravel',
    baggageRules: 'Verify active ZED agreement, check-in cutoff (typically T-45 dom / T-60 intl), and bag allowance in myIDTravel.',
    dressCode: 'Smart casual recommended (clean footwear, no torn jeans or gym wear).',
    nonRevTip: 'Tap "Edit Tips" to save your personal listing portal, terminal, and gate notes for this airline.',
    isCustom: false,
    hasProfile: false
  };
}

export function getAllKnownReferenceCarriers(savedCarriers = []) {
  const byCode = new Map();
  for (const code of Object.keys(ZED_CARRIER_DIRECTORY)) {
    byCode.set(code, getCarrierReference(code, savedCarriers));
  }
  for (const c of savedCarriers || []) {
    const code = String(c.code || '').trim().toUpperCase();
    if (code && !byCode.has(code)) {
      byCode.set(code, getCarrierReference(code, savedCarriers, c.name));
    }
  }
  return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
}
