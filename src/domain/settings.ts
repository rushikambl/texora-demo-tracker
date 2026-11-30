/** Company details printed on reports and used in export file names. Stored in meta/settings. */
export interface Settings {
  company: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  gstin: string;
}

export const DEFAULT_SETTINGS: Settings = {
  company: 'Texora Technologies',
  tagline: '',
  address: '',
  phone: '',
  email: '',
  website: '',
  gstin: '',
};

/** Fill gaps with defaults and trim whatever came back from the database. */
export const normalizeSettings = (raw: Partial<Record<keyof Settings, unknown>> | null | undefined): Settings => {
  const out = { ...DEFAULT_SETTINGS };
  (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).forEach((k) => {
    const v = raw?.[k];
    if (typeof v === 'string') out[k] = v.trim();
  });
  if (!out.company) out.company = DEFAULT_SETTINGS.company;
  return out;
};

/** GSTIN: 2-digit state code, 10-character PAN, entity number, Z, check character. */
export const validGstin = (g: string): boolean =>
  !g || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g.trim().toUpperCase());

/** The second and third lines of the letterhead, without blanks. */
export const letterheadLines = (s: Settings): string[] => [
  s.address.replace(/\s*\n\s*/g, ', '),
  [s.phone, s.email, s.website].filter(Boolean).join('  |  '),
  s.gstin ? `GSTIN ${s.gstin.toUpperCase()}` : '',
].filter(Boolean);

/** Short, file-safe form of the company name for export file names. */
export const fileSlug = (s: Settings): string =>
  s.company.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'texora';
