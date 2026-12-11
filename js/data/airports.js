/**
 * Pre-configured airport profiles with ICAO codes & lat/lon coordinates
 * for AviationWeather.gov (METAR/TAF), Open-Meteo, and FAA NAS Status.
 * Primary Home Base: SEA | Secondary Home Base: PAE
 */

export const HOME_BASES = [
  { code: 'SEA', label: 'Primary Base', name: 'Seattle-Tacoma Intl' },
  { code: 'PAE', label: 'Secondary Base', name: 'Paine Field (Everett)' }
];

export const RIPPLE_HUBS = ['SEA', 'PAE', 'SFO', 'LAX', 'ANC', 'PDX', 'YVR', 'DTW', 'HND', 'NRT'];

export const AIRPORTS = {
  SEA: {
    code: 'SEA',
    icao: 'KSEA',
    name: 'Seattle-Tacoma Intl',
    city: 'Seattle, WA',
    tz: 'America/Los_Angeles',
    lat: 47.4502,
    lon: -122.3088,
    role: 'PRIMARY BASE',
    defaultRisk: 'LOW',
    mctDom: 45,
    mctIntl: 90,
    bottlenecks: 'Concourse S (Intl/DL) & N (AS) require underground train transfer (~10-15 min). Morning marine fog & winter de-icing can trigger arrival metering.',
    nonRevTip: 'Check both DL (S/A gates) and AS (N/C/D gates). Link Light Rail connects quickly if switching from PAE via I-5.'
  },
  PAE: {
    code: 'PAE',
    icao: 'KPAE',
    name: 'Paine Field / Snohomish County',
    city: 'Everett, WA',
    tz: 'America/Los_Angeles',
    lat: 47.9063,
    lon: -122.2816,
    role: 'SECONDARY BASE',
    defaultRisk: 'LOW',
    mctDom: 35,
    mctIntl: 90,
    bottlenecks: 'Boutique 2-gate Propeller terminal — ultra-fast security, zero concourse hike, but limited daily frequency (mostly AS/QX E175 & B737).',
    nonRevTip: 'E175 aircraft have strict weight/balance limits in winter or hot weather. Always keep a SEA fallback leg ready (~45-60 min drive south).'
  },
  PDX: {
    code: 'PDX',
    icao: 'KPDX',
    name: 'Portland International',
    city: 'Portland, OR',
    tz: 'America/Los_Angeles',
    lat: 45.5898,
    lon: -122.5951,
    role: 'PNW HUB',
    defaultRisk: 'LOW',
    mctDom: 40,
    mctIntl: 80,
    bottlenecks: 'Winter east Gorge winds & freezing rain can trigger de-icing queues and SEA/PDX shuttle ripples.',
    nonRevTip: 'Reliable AS reliever hub (~3 hr drive or quick QX hop south of SEA) with frequent California & PHX/DTW links.'
  },
  ANC: {
    code: 'ANC',
    icao: 'PANC',
    name: 'Ted Stevens Anchorage Intl',
    city: 'Anchorage, AK',
    tz: 'America/Anchorage',
    lat: 61.1743,
    lon: -149.9985,
    role: 'ALASKA HUB',
    defaultRisk: 'LOW',
    mctDom: 45,
    mctIntl: 90,
    bottlenecks: 'Heavy winter snow/icing & de-ice pads; summer cruise peaks fill SEA↔ANC flights rapidly. Watch aircraft rotations feeding SEA.',
    nonRevTip: 'Major AS crew & aircraft feeder into SEA — ANC weather meltdowns frequently ripple into PNW departures.'
  },
  DTW: {
    code: 'DTW',
    icao: 'KDTW',
    name: 'Detroit Metropolitan Wayne County',
    city: 'Detroit, MI',
    tz: 'America/Detroit',
    lat: 42.2162,
    lon: -83.3554,
    role: 'DOMESTIC HUB',
    defaultRisk: 'LOW',
    mctDom: 45,
    mctIntl: 75,
    bottlenecks: 'McNamara Terminal (DL, A/B/C) vs Evans Terminal (AS/UA/AA) require a 15-min shuttle bus if switching carriers on ZED.',
    nonRevTip: 'Strong DL hub connectivity with multiple SEA nonstops (including widebody rotations). Winter snow/de-ice pads add taxi time.'
  },
  PHX: {
    code: 'PHX',
    icao: 'KPHX',
    name: 'Phoenix Sky Harbor Intl',
    city: 'Phoenix, AZ',
    tz: 'America/Phoenix',
    lat: 33.4342,
    lon: -112.0116,
    role: 'DOMESTIC HUB',
    defaultRisk: 'LOW',
    mctDom: 45,
    mctIntl: 75,
    bottlenecks: 'Terminal 3 (AS/DL/UA/F9) vs Terminal 4 (AA/WN) connected by PHX Sky Train. High summer temps (>108°F) can cause density-altitude payload caps.',
    nonRevTip: 'Direct nonstop access from BOTH SEA and PAE makes PHX one of the easiest domestic hops & positioning hubs.'
  },
  TPA: {
    code: 'TPA',
    icao: 'KTPA',
    name: 'Tampa International',
    city: 'Tampa, FL',
    tz: 'America/New_York',
    lat: 27.9755,
    lon: -82.5332,
    role: 'DOMESTIC DEST',
    defaultRisk: 'LOW',
    mctDom: 45,
    mctIntl: 75,
    bottlenecks: 'Airside A/C/E/F people-movers require re-clearing TSA if changing airsides across airlines. Afternoon summer thunderstorms cause ground stops.',
    nonRevTip: 'Pair with co-terminal SRQ (~60 min south) when SEA→TPA nonstop fills up during spring break or snowbird peaks.'
  },
  SRQ: {
    code: 'SRQ',
    icao: 'KSRQ',
    name: 'Sarasota-Bradenton Intl',
    city: 'Sarasota, FL',
    tz: 'America/New_York',
    lat: 27.3954,
    lon: -82.5544,
    role: 'CO-TERMINAL ALT',
    defaultRisk: 'LOW',
    mctDom: 35,
    mctIntl: 75,
    bottlenecks: 'Single small concourse with seasonal leisure surge (Jan–Apr). Fewer late-night recovery flights if bumped.',
    nonRevTip: 'Often has surprise open seats on mid-week DL/UA/AA connections via ATL/DTW/ORD when TPA is oversold.'
  },
  HND: {
    code: 'HND',
    icao: 'RJTT',
    name: 'Tokyo Haneda Intl',
    city: 'Tokyo, Japan',
    tz: 'Asia/Tokyo',
    lat: 35.5494,
    lon: 139.7798,
    role: 'TYO PRIMARY',
    defaultRisk: 'LOW',
    mctDom: 60,
    mctIntl: 90,
    bottlenecks: 'Terminal 3 (Intl) peak arrival banks 14:30–17:30 JST create 45–60 min immigration queues. Strict check-in cutoff T-60 min.',
    nonRevTip: 'Closest to central Tokyo (25 min via Monorail/Keikyu). DL, JL, NH, UA, AA all serve HND from West Coast gateways.'
  },
  NRT: {
    code: 'NRT',
    icao: 'RJAA',
    name: 'Tokyo Narita Intl',
    city: 'Narita / Tokyo, Japan',
    tz: 'Asia/Tokyo',
    lat: 35.772,
    lon: 140.3929,
    role: 'TYO ALTERNATE',
    defaultRisk: 'LOW',
    mctDom: 60,
    mctIntl: 90,
    bottlenecks: 'Night curfew 23:00–06:00 JST. Terminal 1 (Star/SkyTeam) & Terminal 2 (oneworld/JL) require landside bus. ~60 min N’EX / Skyliner into Tokyo.',
    nonRevTip: 'Frequently has lighter non-rev standby lists than HND! Excellent valve on JL (SEA/SFO/LAX/YVR) and NH/UA.'
  },
  SFO: {
    code: 'SFO',
    icao: 'KSFO',
    name: 'San Francisco Intl',
    city: 'San Francisco, CA',
    tz: 'America/Los_Angeles',
    lat: 37.6213,
    lon: -122.379,
    role: 'INTL GATEWAY',
    defaultRisk: 'MOD',
    mctDom: 50,
    mctIntl: 90,
    bottlenecks: 'Frequent marine stratus / low ceilings trigger closely-spaced parallel runway Ground Delay Programs (GDPs) for inbound SEA/PAE hops.',
    nonRevTip: 'Allow 2.5–3+ hr buffer on positioning legs! Massive Tokyo capacity across UA, JL, and NH (both HND & NRT) from Intl Terminal A/G.'
  },
  LAX: {
    code: 'LAX',
    icao: 'KLAX',
    name: 'Los Angeles Intl',
    city: 'Los Angeles, CA',
    tz: 'America/Los_Angeles',
    lat: 33.9416,
    lon: -118.4085,
    role: 'INTL GATEWAY',
    defaultRisk: 'LOW',
    mctDom: 50,
    mctIntl: 105,
    bottlenecks: 'Airside walkways connect T1–T8 & TBIT, though walking T6 (AS) to TBIT takes ~20 min. Heavy West Coast non-rev competition.',
    nonRevTip: 'Deepest Tokyo seat bank on the West Coast (DL/JL/NH/UA/AA/SQ to HND & NRT), plus PAE→LAX nonstop positioning on AS.'
  },
  YVR: {
    code: 'YVR',
    icao: 'CYVR',
    name: 'Vancouver International',
    city: 'Vancouver, BC',
    tz: 'America/Vancouver',
    lat: 49.1967,
    lon: -123.1815,
    role: 'INTL GATEWAY',
    defaultRisk: 'LOW',
    mctDom: 50,
    mctIntl: 85,
    bottlenecks: 'Driving from PAE (~2 hrs) or SEA (~3 hrs) avoids SEA→YVR regional weight restrictions. Return flights use US CBP Preclearance at YVR.',
    nonRevTip: 'Hidden gem for Tokyo non-revs: JL (NRT), NH (HND), and AC (NRT) often carry lighter US-based standby lists than SFO/LAX.'
  },
  HNL: {
    code: 'HNL',
    icao: 'PHNL',
    name: 'Daniel K. Inouye Intl',
    city: 'Honolulu, HI',
    tz: 'Pacific/Honolulu',
    lat: 21.3187,
    lon: -157.9225,
    role: 'PAC GATEWAY',
    defaultRisk: 'LOW',
    mctDom: 50,
    mctIntl: 90,
    bottlenecks: 'High leisure demand on SEA→HNL; agricultural inspection on westbound returns. Terminal 2 walk to Diamond Head/Ewa gates takes 12–18 min.',
    nonRevTip: 'Huge widebody capacity HNL→HND/NRT (HA, JL, NH A380, DL, UA). Great warm-weather recovery stopover if Tokyo loads tighten.'
  }
};

export const INTL_IATA_TO_ICAO = {
  // Hawaii & Alaska
  HNL: 'PHNL', OGG: 'PHOG', KOA: 'PHKO', LIH: 'PHLI', ITO: 'PHTO',
  ANC: 'PANC', FAI: 'PAFA', JNU: 'PAJN', KTN: 'PAKT', SIT: 'PASI',
  OME: 'PAOM', ADQ: 'PADQ', BET: 'PABE', BRW: 'PABR', CDV: 'PACV',
  // Canada
  YVR: 'CYVR', YYZ: 'CYYZ', YUL: 'CYUL', YYC: 'CYYC', YEG: 'CYEG',
  YOW: 'CYOW', YHZ: 'CYHZ', YWG: 'CYWG', YYJ: 'CYYJ', YLW: 'CYLW',
  // Mexico, Caribbean & Central America
  MEX: 'MMMX', CUN: 'MMUN', SJD: 'MMSD', PVR: 'MMPR', GDL: 'MMGL',
  SJU: 'TJSJ', STT: 'TIST', NAS: 'MYNN', AUA: 'TNCA', MBJ: 'MKJS',
  PUJ: 'MDPC', SJO: 'MROC', LIR: 'MRLB', PTY: 'MPTO',
  // Europe
  LHR: 'EGLL', LGW: 'EGKK', MAN: 'EGCC', EDI: 'EGPH', DUB: 'EIDW',
  CDG: 'LFPG', ORY: 'LFPO', AMS: 'EHAM', FRA: 'EDDF', MUC: 'EDDM',
  ZRH: 'LSZH', GVA: 'LSGG', MAD: 'LEMD', BCN: 'LEBL', LIS: 'LPPT',
  FCO: 'LIRF', MXP: 'LIMC', VCE: 'LIPZ', ATH: 'LGAV', IST: 'LTFM',
  KEF: 'BIKF', CPH: 'EKCH', ARN: 'ESSA', OSL: 'ENGM', HEL: 'EFHK',
  VIE: 'LOWW', BRU: 'EBBR', PRG: 'LKPR', WAW: 'EPWA',
  // Asia-Pacific & Middle East
  HND: 'RJTT', NRT: 'RJAA', KIX: 'RJBB', NGO: 'RJGG', FUK: 'RJFF', CTS: 'RJCC',
  ICN: 'RKSI', GMP: 'RKSS', TPE: 'RCTP', HKG: 'VHHH', SIN: 'WSSS',
  BKK: 'VTBS', MNL: 'RPLL', KUL: 'WMKK', SGN: 'VVTS', HAN: 'VVNB',
  PVG: 'ZSPD', PEK: 'ZBAA', PKX: 'ZBAD', CAN: 'ZGGG',
  SYD: 'YSSY', MEL: 'YMML', BNE: 'YBBN', AKL: 'NZAA', CHC: 'NZCH',
  NAN: 'NFFN', GUM: 'PGUM', PPT: 'NTAA',
  DEL: 'VIDP', BOM: 'VABB', DXB: 'OMDB', DOH: 'OTHH', AUH: 'OMAA',
  // South America
  GRU: 'SBGR', GIG: 'SBGL', EZE: 'SAEZ', SCL: 'SCEL', BOG: 'SKBO', LIM: 'SPJC'
};

const ICAO_TO_IATA = {};
for (const [iata, icao] of Object.entries(INTL_IATA_TO_ICAO)) {
  ICAO_TO_IATA[icao] = iata;
}
for (const [iata, prof] of Object.entries(AIRPORTS)) {
  if (prof?.icao) ICAO_TO_IATA[prof.icao.toUpperCase()] = iata;
}

const DYNAMIC_AIRPORTS = {};

export function registerDynamicAirport(meta) {
  if (!meta || !meta.code) return null;
  const code = String(meta.code).trim().toUpperCase();
  const icao = String(meta.icao || '').trim().toUpperCase();
  if (!code) return null;
  const record = {
    code,
    icao: icao || (code.length === 3 ? `K${code}` : code),
    name: String(meta.name || `${code} Airport`).trim(),
    city: String(meta.city || 'Custom Station').trim(),
    tz: meta.tz || 'UTC',
    lat: typeof meta.lat === 'number' && !Number.isNaN(meta.lat) ? meta.lat : null,
    lon: typeof meta.lon === 'number' && !Number.isNaN(meta.lon) ? meta.lon : null,
    role: meta.role || 'CUSTOM STATION',
    defaultRisk: 'LOW',
    mctDom: 45,
    mctIntl: 90,
    bottlenecks: 'Live station telemetry loaded via AviationWeather.gov & Open-Meteo. Add terminal or gate notes below.',
    nonRevTip: 'Verify carrier ZED/pass check-in cutoff and backup flight frequency.'
  };
  DYNAMIC_AIRPORTS[code] = record;
  if (icao && icao !== code) {
    ICAO_TO_IATA[icao] = code;
  }
  return record;
}

export function resolveDisplayCodeFromIcao(icao) {
  const upper = String(icao || '').trim().toUpperCase();
  if (ICAO_TO_IATA[upper]) return ICAO_TO_IATA[upper];
  if (upper.length === 4 && (upper.startsWith('K') || upper.startsWith('C'))) {
    return upper.slice(1);
  }
  return upper;
}

export function resolveIcaoCandidates(rawCode) {
  const upper = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!upper || upper.length < 3 || upper.length > 4) return [];
  if (upper.length === 4) return [upper];
  if (AIRPORTS[upper]?.icao) return [AIRPORTS[upper].icao];
  if (DYNAMIC_AIRPORTS[upper]?.icao) return [DYNAMIC_AIRPORTS[upper].icao];
  if (INTL_IATA_TO_ICAO[upper]) return [INTL_IATA_TO_ICAO[upper]];
  if (upper.startsWith('Y')) return [`C${upper}`, `K${upper}`];
  return [`K${upper}`, `P${upper}`, `C${upper}`];
}

export function getAirportProfile(code) {
  const upper = (code || '').trim().toUpperCase();
  const base = AIRPORTS[upper] || DYNAMIC_AIRPORTS[upper] || (() => {
    const mappedIcao = INTL_IATA_TO_ICAO[upper];
    return {
      code: upper || '???',
      icao: mappedIcao || (upper.length === 3 ? (upper.startsWith('Y') ? `C${upper}` : `K${upper}`) : upper),
      name: `${upper || 'Custom'} Airport`,
      city: 'Custom Station',
      tz: 'UTC',
      lat: null,
      lon: null,
      role: 'STATION',
      defaultRisk: 'LOW',
      mctDom: 45,
      mctIntl: 90,
      bottlenecks: 'Custom airport station. Add terminal transfer, curfew, or payload notes below.',
      nonRevTip: 'Verify carrier ZED/pass check-in cutoff and backup flight frequency.'
    };
  })();

  const commuter = COMMUTER_HUB_PROFILES[upper] || null;
  return commuter ? { ...base, commuter } : base;
}

/**
 * Commuter Airport, Crew-Base, Business-Hour & Operational Bottleneck Directory.
 * Powers automatic non-rev surge detection without requiring extra manual flags.
 *
 * Fields:
 * - commuterTier: 'EXTREME' | 'HIGH' | 'MOD' (intensity of airline employee / crew commuting)
 * - crewBases: carrier IATA codes operating major pilot/FA/employee domiciles here
 * - businessHub: heavy Mon AM (05:30-10:30) & Thu/Fri PM (14:30-20:30) corporate travel banks
 * - congestedEveningHub: high afternoon/evening GDP & misconnect rollover exposure
 * - payloadSensitive: hot/high density altitude or short runway prone to RJ weight restrictions
 * - splitTerminal: switching airlines often requires shuttle/train/TSA re-clear
 * - leisurePeak: 'sun' (Mar-Apr spring break / winter warm) | 'alaska' (Jun-Aug cruise peak) | null
 */
export const COMMUTER_HUB_PROFILES = {
  SEA: {
    commuterTier: 'EXTREME',
    crewBases: ['AS', 'QX', 'DL'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: 'alaska',
    note: 'Major AS/QX/DL crew domicile & heavy PNW commuter bank (late T-2h crew listings common)'
  },
  PAE: {
    commuterTier: 'HIGH',
    crewBases: ['AS', 'QX'],
    businessHub: false,
    congestedEveningHub: false,
    payloadSensitive: true,
    splitTerminal: false,
    leisurePeak: null,
    note: 'High AS/QX employee commuter reliever; small E175 gauge & limited daily backup frequency'
  },
  PDX: {
    commuterTier: 'EXTREME',
    crewBases: ['AS', 'QX'],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Major AS/QX crew base & top SEA commuter feeder (heavy employee traffic Mon AM / Thu-Sun PM)'
  },
  ANC: {
    commuterTier: 'HIGH',
    crewBases: ['AS'],
    businessHub: false,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: 'alaska',
    note: 'AS crew base & heavy SEA↔ANC employee commuter trunk; summer cruise peak fills flights early'
  },
  SFO: {
    commuterTier: 'EXTREME',
    crewBases: ['UA', 'AS'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: null,
    note: 'Major UA/AS crew domicile, corporate tech corridor & frequent marine-stratus GDP rollovers'
  },
  LAX: {
    commuterTier: 'EXTREME',
    crewBases: ['AS', 'AA', 'DL', 'UA', 'WN'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: null,
    note: 'Multi-airline mega crew base (AS/AA/DL/UA/WN) with heavy West Coast commuter & ZED competition'
  },
  SAN: {
    commuterTier: 'HIGH',
    crewBases: ['AS', 'WN'],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: 'sun',
    note: 'AS crew base & heavy West Coast employee commuter city (single-runway curfew & fog risk)'
  },
  PHX: {
    commuterTier: 'EXTREME',
    crewBases: ['AA', 'WN'],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: true,
    splitTerminal: true,
    leisurePeak: 'sun',
    note: 'Massive AA/WN crew domicile & top PNW/Mountain commuter base; summer heat triggers payload limits'
  },
  LAS: {
    commuterTier: 'EXTREME',
    crewBases: ['WN', 'G4', 'NK', 'F9'],
    businessHub: false,
    congestedEveningHub: true,
    payloadSensitive: true,
    splitTerminal: true,
    leisurePeak: 'sun',
    note: 'Huge airline crew commuter residence city & intense Fri/Sun leisure banks; hot/high summer ops'
  },
  DEN: {
    commuterTier: 'EXTREME',
    crewBases: ['UA', 'WN', 'F9'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: true,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Mega UA/WN/F9 crew base & top US pilot commuter residence; 5,434 ft elevation hits RJ payload'
  },
  SLC: {
    commuterTier: 'EXTREME',
    crewBases: ['DL'],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: true,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Major DL crew hub & popular Mountain West commuter residence; high-elevation summer payload watch'
  },
  DTW: {
    commuterTier: 'HIGH',
    crewBases: ['DL'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: null,
    note: 'Major DL crew domicile; McNamara (DL) vs Evans (AS/UA/AA) requires 15-min bus transfer'
  },
  MSP: {
    commuterTier: 'HIGH',
    crewBases: ['DL', 'SY'],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: null,
    note: 'Major DL/SY crew domicile & Upper Midwest commuter hub'
  },
  ORD: {
    commuterTier: 'EXTREME',
    crewBases: ['UA', 'AA'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: null,
    note: 'Dual UA/AA mega crew base, heavy corporate business traffic & afternoon convective/snow rollovers'
  },
  DFW: {
    commuterTier: 'EXTREME',
    crewBases: ['AA'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Massive AA crew domicile & national non-rev commuter crossroads; afternoon storm rollovers'
  },
  ATL: {
    commuterTier: 'EXTREME',
    crewBases: ['DL', 'F9'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'World\'s largest DL crew domicile & non-rev commuter hub; intense evening misconnect rollovers'
  },
  CLT: {
    commuterTier: 'HIGH',
    crewBases: ['AA'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Major AA crew hub with tight connection banks & heavy Southeast employee commuting'
  },
  IAH: {
    commuterTier: 'HIGH',
    crewBases: ['UA'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Major UA crew base & energy-sector corporate hub'
  },
  JFK: {
    commuterTier: 'HIGH',
    crewBases: ['DL', 'B6', 'AA'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: null,
    note: 'Multi-carrier NYC crew base; heavy evening ATC/GDP congestion & inter-terminal AirTrain transfers'
  },
  EWR: {
    commuterTier: 'EXTREME',
    crewBases: ['UA'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: null,
    note: 'Major UA crew base with chronic afternoon/evening FAA GDPs & heavy commuter rollover'
  },
  LGA: {
    commuterTier: 'EXTREME',
    crewBases: ['DL', 'AA'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: null,
    note: 'Dense Northeast business shuttle & DL/AA crew base; high Mon AM / Thu-Fri PM demand & GDP risk'
  },
  BOS: {
    commuterTier: 'HIGH',
    crewBases: ['B6', 'DL'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: null,
    note: 'B6/DL crew base & heavy Northeast business corridor; afternoon coastal ceiling delays'
  },
  DCA: {
    commuterTier: 'HIGH',
    crewBases: ['AA'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: true,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Heavy government/corporate Mon AM & Thu PM shuttle peaks; slot-restricted with tight runways'
  },
  IAD: {
    commuterTier: 'HIGH',
    crewBases: ['UA'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Major UA crew domicile & transatlantic gateway'
  },
  BWI: {
    commuterTier: 'HIGH',
    crewBases: ['WN'],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Major WN crew base & DC/Mid-Atlantic airline employee commuter airport'
  },
  MIA: {
    commuterTier: 'HIGH',
    crewBases: ['AA'],
    businessHub: true,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: 'sun',
    note: 'Major AA crew base & Latin America/Caribbean gateway; strong winter & spring leisure surges'
  },
  FLL: {
    commuterTier: 'HIGH',
    crewBases: ['B6', 'NK'],
    businessHub: false,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: 'sun',
    note: 'Major B6/NK crew base & South Florida pilot commuter residence; heavy cruise/weekend loads'
  },
  MCO: {
    commuterTier: 'HIGH',
    crewBases: ['WN', 'B6', 'F9', 'NK'],
    businessHub: false,
    congestedEveningHub: true,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: 'sun',
    note: 'Massive crew commuter residence (Central FL) & year-round family leisure crunch'
  },
  TPA: {
    commuterTier: 'HIGH',
    crewBases: [],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: 'sun',
    note: 'Heavy Florida employee commuter city; separate airsides require TSA re-clear on carrier switch'
  },
  SRQ: {
    commuterTier: 'MOD',
    crewBases: [],
    businessHub: false,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: 'sun',
    note: 'Seasonal snowbird & spring-break surge station with thinner late-day backup options'
  },
  HNL: {
    commuterTier: 'HIGH',
    crewBases: ['HA'],
    businessHub: false,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: 'sun',
    note: 'HA crew base & high-demand West Coast leisure trunk'
  },
  OGG: { commuterTier: 'MOD', crewBases: ['HA'], businessHub: false, congestedEveningHub: false, payloadSensitive: false, splitTerminal: false, leisurePeak: 'sun', note: 'High-demand Hawaii leisure market with tighter recovery frequencies than HNL' },
  KOA: { commuterTier: 'MOD', crewBases: [], businessHub: false, congestedEveningHub: false, payloadSensitive: false, splitTerminal: false, leisurePeak: 'sun', note: 'Hawaii leisure station with limited daily mainland departures' },
  LIH: { commuterTier: 'MOD', crewBases: [], businessHub: false, congestedEveningHub: false, payloadSensitive: true, splitTerminal: false, leisurePeak: 'sun', note: 'Short runway (6,500 ft) & limited daily mainland flights — payload watch on full flights' },
  // Classic PNW & West Coast airline employee commuter cities
  BOI: {
    commuterTier: 'HIGH',
    crewBases: ['QX'],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: true,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Top AS/QX employee & pilot commuter city into SEA/PDX/SLC/DEN; high-desert summer heat'
  },
  GEG: {
    commuterTier: 'HIGH',
    crewBases: ['QX'],
    businessHub: false,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Heavy AS/QX Spokane↔SEA commuter trunk (high Mon AM / Thu-Sun PM employee standby lists)'
  },
  SMF: {
    commuterTier: 'HIGH',
    crewBases: [],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: true,
    leisurePeak: null,
    note: 'Major Northern California crew commuter residence feeding SEA, SFO, LAX & PHX'
  },
  OAK: {
    commuterTier: 'MOD',
    crewBases: ['WN'],
    businessHub: false,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'WN crew base & East Bay reliever commuter station'
  },
  SJC: {
    commuterTier: 'MOD',
    crewBases: [],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Silicon Valley business-hour commuter station (Mon AM / Thu PM peaks)'
  },
  SNA: {
    commuterTier: 'HIGH',
    crewBases: [],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: true,
    splitTerminal: false,
    leisurePeak: 'sun',
    note: 'Short 5,700 ft runway + strict 22:00/23:00 noise curfew; frequent payload caps & heavy business demand'
  },
  BUR: {
    commuterTier: 'MOD',
    crewBases: [],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: true,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Short runways & West Coast business commuter traffic; payload watch on hot days'
  },
  AUS: {
    commuterTier: 'HIGH',
    crewBases: [],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Major Texas tech/business & crew commuter city (Mon AM / Thu-Fri PM crunch)'
  },
  BNA: {
    commuterTier: 'HIGH',
    crewBases: ['WN'],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'WN crew base, heavy airline commuter residence & Thu-Sun weekend leisure spikes'
  },
  RDU: {
    commuterTier: 'MOD',
    crewBases: [],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Heavy Research Triangle business & East Coast crew commuter city'
  },
  DAL: {
    commuterTier: 'HIGH',
    crewBases: ['WN'],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: false,
    splitTerminal: false,
    leisurePeak: null,
    note: 'WN headquarters & primary crew domicile'
  },
  MDW: {
    commuterTier: 'HIGH',
    crewBases: ['WN'],
    businessHub: true,
    congestedEveningHub: false,
    payloadSensitive: true,
    splitTerminal: false,
    leisurePeak: null,
    note: 'Major WN crew base; short runways can trigger winter/wet payload limits'
  },
  JAC: { commuterTier: 'MOD', crewBases: [], businessHub: false, congestedEveningHub: false, payloadSensitive: true, splitTerminal: false, leisurePeak: null, note: '6,451 ft mountain elevation — frequent summer & winter RJ/narrowbody payload restrictions' },
  ASE: { commuterTier: 'MOD', crewBases: [], businessHub: false, congestedEveningHub: false, payloadSensitive: true, splitTerminal: false, leisurePeak: null, note: '7,820 ft mountain airport — extreme weight/balance & weather diversion risk' },
  EGE: { commuterTier: 'MOD', crewBases: [], businessHub: false, congestedEveningHub: false, payloadSensitive: true, splitTerminal: false, leisurePeak: null, note: 'High-elevation mountain airport — weight/balance & winter weather watch' },
  EYW: { commuterTier: 'MOD', crewBases: [], businessHub: false, congestedEveningHub: false, payloadSensitive: true, splitTerminal: false, leisurePeak: 'sun', note: '5,076 ft short runway — frequent seat blocks for weight & balance' },
  NRT: { commuterTier: 'MOD', crewBases: [], businessHub: false, congestedEveningHub: false, payloadSensitive: false, splitTerminal: true, leisurePeak: null, note: '23:00–06:00 JST curfew & split T1/T2 landside bus transfer' },
  HND: { commuterTier: 'MOD', crewBases: [], businessHub: true, congestedEveningHub: false, payloadSensitive: false, splitTerminal: true, leisurePeak: null, note: 'High business & non-rev demand into central Tokyo; stricter T-60 cutoff' }
};

function makeCorridorKey(a, b) {
  const c1 = String(a || '').trim().toUpperCase();
  const c2 = String(b || '').trim().toUpperCase();
  if (!c1 || !c2) return '';
  return c1 < c2 ? `${c1}-${c2}` : `${c2}-${c1}`;
}

const HEAVY_COMMUTER_CORRIDOR_PAIRS = [
  // PNW / Alaska Air Group commuter trunks
  ['ANC', 'SEA'], ['BOI', 'SEA'], ['DEN', 'SEA'], ['DFW', 'SEA'], ['DTW', 'SEA'], ['GEG', 'SEA'], ['HNL', 'SEA'],
  ['LAS', 'SEA'], ['LAX', 'SEA'], ['MSP', 'SEA'], ['ORD', 'SEA'], ['PDX', 'SEA'], ['PHX', 'SEA'], ['SAN', 'SEA'],
  ['SFO', 'SEA'], ['SLC', 'SEA'], ['SMF', 'SEA'], ['SNA', 'SEA'], ['ATL', 'SEA'],
  ['LAS', 'PAE'], ['LAX', 'PAE'], ['PAE', 'PHX'], ['PAE', 'SAN'], ['PAE', 'SFO'],
  ['BOI', 'PDX'], ['DEN', 'PDX'], ['LAS', 'PDX'], ['LAX', 'PDX'], ['PDX', 'PHX'], ['PDX', 'SAN'], ['PDX', 'SFO'], ['PDX', 'SLC'], ['PDX', 'SMF'],
  // Major US airline crew-commuter & business shuttle trunks
  ['DEN', 'LAX'], ['DEN', 'LAS'], ['DEN', 'ORD'], ['DEN', 'PHX'], ['DEN', 'SFO'], ['DEN', 'SLC'], ['DEN', 'DFW'], ['DEN', 'IAH'],
  ['LAS', 'LAX'], ['LAS', 'OAK'], ['LAS', 'PHX'], ['LAS', 'SFO'], ['LAS', 'SJC'],
  ['LAX', 'PHX'], ['LAX', 'SAN'], ['LAX', 'SFO'], ['LAX', 'SMF'], ['LAX', 'DFW'], ['LAX', 'JFK'], ['LAX', 'ORD'],
  ['PHX', 'DFW'], ['PHX', 'SAN'], ['PHX', 'SLC'], ['PHX', 'SMF'],
  ['EWR', 'SFO'], ['ORD', 'SFO'], ['SAN', 'SFO'],
  ['ATL', 'CLT'], ['ATL', 'DFW'], ['ATL', 'DTW'], ['ATL', 'FLL'], ['ATL', 'MCO'], ['ATL', 'MSP'], ['ATL', 'ORD'], ['ATL', 'TPA'], ['ATL', 'LGA'],
  ['DTW', 'MSP'], ['DTW', 'ORD'], ['DTW', 'LGA'], ['DTW', 'MCO'],
  ['DFW', 'IAH'], ['DFW', 'ORD'], ['DFW', 'MCO'], ['DFW', 'AUS'],
  ['BOS', 'DCA'], ['BOS', 'JFK'], ['BOS', 'LGA'], ['BOS', 'ORD'],
  ['DCA', 'LGA'], ['DCA', 'ORD'], ['DCA', 'CLT'],
  ['EWR', 'MCO'], ['EWR', 'ORD'], ['EWR', 'FLL'],
  ['FLL', 'JFK'], ['JFK', 'MCO'], ['JFK', 'MIA'], ['LGA', 'ORD'], ['LGA', 'MIA'],
  ['BNA', 'ATL'], ['BNA', 'DFW'], ['BNA', 'ORD'], ['AUS', 'DEN'], ['DAL', 'HOU']
];

export const HEAVY_COMMUTER_CORRIDORS = new Set(
  HEAVY_COMMUTER_CORRIDOR_PAIRS.map(([a, b]) => makeCorridorKey(a, b))
);

export function getCommuterProfile(code) {
  const upper = String(code || '').trim().toUpperCase();
  return COMMUTER_HUB_PROFILES[upper] || null;
}

export function isHeavyCommuterCorridor(origin, dest) {
  return HEAVY_COMMUTER_CORRIDORS.has(makeCorridorKey(origin, dest));
}

export function isCarrierCrewBase(carrierCode, airportCode) {
  const carrier = String(carrierCode || '').trim().toUpperCase();
  const prof = getCommuterProfile(airportCode);
  if (!carrier || !prof || !Array.isArray(prof.crewBases)) return false;
  return prof.crewBases.includes(carrier);
}
