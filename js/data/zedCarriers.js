/**
 * Default ZED Carrier Partner Reference & Per-Trip Action Checklist templates.
 * Fully editable by the user and synced via localStorage + GitHub Gist.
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
    { id: idFn('chk'), text: 'ZED ticket issued', done: false },
    { id: idFn('chk'), text: 'Listed on primary', done: false },
    { id: idFn('chk'), text: 'Backup listing created', done: false },
    { id: idFn('chk'), text: 'Hotel cancellation deadline checked', done: false }
  ];
}

export function createDefaultZedCarriers() {
  return [
    {
      id: 'zed-jl',
      code: 'JL',
      name: 'Japan Airlines',
      agreement: 'ZED Low',
      baggageRules: 'List via myIDTravel. Strict T-60 min intl check-in cutoff (SEA S-Gates / SFO A / LAX TBIT / YVR). 2 checked bags standard on ZED.',
      dressCode: 'Smart casual strongly recommended; no torn jeans, flip-flops, or gym wear — especially if eligible for Premium/Business.'
    },
    {
      id: 'zed-nh',
      code: 'NH',
      name: 'All Nippon Airways (ANA)',
      agreement: 'ZED Low',
      baggageRules: 'myIDTravel listing required. Check-in closes T-60 min intl. Generous Y capacity on HNL→NRT A380 and SEA/LAX/SFO→HND.',
      dressCode: 'Neat casual attire; closed-toe shoes recommended at Tokyo counters.'
    },
    {
      id: 'zed-ua',
      code: 'UA',
      name: 'United Airlines',
      agreement: 'ZED Medium',
      baggageRules: 'List via myIDTravel / United non-rev portal. Strong SFO→HND/NRT & LAX→HND backup banks. Gate clears ~T-30.',
      dressCode: 'Clean casual; no offensive graphics, swimwear, or bare feet.'
    },
    {
      id: 'zed-aa',
      code: 'AA',
      name: 'American Airlines',
      agreement: 'ZED Medium',
      baggageRules: 'myIDTravel listing. Useful PHX T4 & LAX T4/TBIT backups. 1 carry-on + personal item; verify checked bag allowance on ticket.',
      dressCode: 'Neat, clean casual; business casual if listing for premium cabin.'
    },
    {
      id: 'zed-ac',
      code: 'AC',
      name: 'Air Canada',
      agreement: 'ZED Medium',
      baggageRules: 'Key YVR→NRT escape hatch. Watch SEA→YVR DH8D weight limits; US CBP preclearance required on return through YVR.',
      dressCode: 'Smart casual; avoid athletic loungewear on transpacific segments.'
    },
    {
      id: 'zed-ha',
      code: 'HA',
      name: 'Hawaiian Airlines',
      agreement: 'ZED Low',
      baggageRules: 'SEA→HNL→HND/NRT routing option. Check-in T-45 domestic / T-60 international. Ag inspection on mainland returns.',
      dressCode: 'Aloha casual accepted; neat footwear required.'
    }
  ];
}
