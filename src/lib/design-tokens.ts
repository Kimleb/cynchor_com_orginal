export const DESIGN_TOKENS = {
  colors: {
    bg: '#09090B',
    surface: '#111114',
    surface2: '#17171B',
    border: '#26262C',
    text: '#E5E6E6',
    muted: '#A1A1AA',
    teal: '#17ABA9',
    teal400: '#22d3ee',
    teal600: '#0E8583',
    coral: '#EA694B',
    coral600: '#C94B2C',
    red: '#EF4444',
  },
  gradients: {
    brand: 'linear-gradient(180deg, #17ABA9 0%, #EA694B 100%)',
    brandH: 'linear-gradient(90deg, #17ABA9 0%, #EA694B 100%)',
  },
  shadows: {
    glowTeal: '0 0 40px rgba(23,171,169,0.18)',
    glowCoral: '0 0 40px rgba(234,105,75,0.18)',
    glowCombo: '0 0 50px rgba(23,171,169,0.12), 0 0 50px rgba(234,105,75,0.12)',
  },
} as const;

export interface RankTier {
  id: 'recruit' | 'operative' | 'specialist' | 'veteran';
  label: string;
  minXp: number;
  nextXp: number | null;
  accent: 'muted' | 'teal' | 'coral';
}

export const RANK_TIERS: RankTier[] = [
  { id: 'recruit', label: 'Recruit', minXp: 0, nextXp: 250, accent: 'muted' },
  { id: 'operative', label: 'Operative', minXp: 250, nextXp: 1000, accent: 'teal' },
  { id: 'specialist', label: 'Specialist', minXp: 1000, nextXp: 2500, accent: 'teal' },
  { id: 'veteran', label: 'Veteran', minXp: 2500, nextXp: null, accent: 'coral' },
];

export function getRankForXp(xp: number): RankTier {
  let current = RANK_TIERS[0];
  for (const tier of RANK_TIERS) {
    if (xp >= tier.minXp) current = tier;
  }
  return current;
}

export interface SkillCategoryMeta {
  key: 'recon' | 'sqli' | 'idor' | 'logic' | 'auth' | 'chaining';
  label: string;
  shortLabel: string;
  description: string;
}

export const SKILL_CATEGORIES: SkillCategoryMeta[] = [
  {
    key: 'recon',
    label: 'Recon',
    shortLabel: 'Recon',
    description: 'Service discovery, surface mapping, and initial range telemetry.',
  },
  {
    key: 'sqli',
    label: 'SQL Injection',
    shortLabel: 'SQLi',
    description: 'Unparameterized query bypasses and authentication injection.',
  },
  {
    key: 'idor',
    label: 'Access Control / IDOR',
    shortLabel: 'IDOR',
    description: 'Object-level authorization flaws and hidden admin exposure.',
  },
  {
    key: 'logic',
    label: 'Business Logic',
    shortLabel: 'Logic',
    description: 'Transfer amount tampering, ledger invariants, and race/validation flaws.',
  },
  {
    key: 'auth',
    label: 'Auth / Session',
    shortLabel: 'Auth',
    description: 'Session hardening, exploit blocking, and credential defense.',
  },
  {
    key: 'chaining',
    label: 'Post-Exploit / Chaining',
    shortLabel: 'Chaining',
    description: 'Multi-stage exploit chaining to drain or lock down the Central Vault.',
  },
];
