/**
 * Minimal .xlsx reader: first worksheet as rows of text. An .xlsx file is a zip of XML parts, so this reads the
 * zip directory, inflates the parts it needs with the browser's DecompressionStream, and parses the XML.
 * Enough for lead lists; formulas come through as their last calculated value.
 */

type Entry = { name: string; method: number; size: number; offset: number };

const u16 = (b: DataView, o: number): number => b.getUint16(o, true);
const u32 = (b: DataView, o: number): number => b.getUint32(o, true);

const entries = (buf: ArrayBuffer): Entry[] => {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i -= 1) {
    if (u32(v, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This is not an Excel file');
  const count = u16(v, eocd + 10);
  let p = u32(v, eocd + 16);
  const dec = new TextDecoder();
  const out: Entry[] = [];
  for (let n = 0; n < count; n += 1) {
    if (u32(v, p) !== 0x02014b50) break;
    const nameLen = u16(v, p + 28);
    const extra = u16(v, p + 30);
    const comment = u16(v, p + 32);
    out.push({
      name: dec.decode(new Uint8Array(buf, p + 46, nameLen)),
      method: u16(v, p + 10), size: u32(v, p + 20), offset: u32(v, p + 42),
    });
    p += 46 + nameLen + extra + comment;
  }
  return out;
};

const readPart = async (buf: ArrayBuffer, e: Entry): Promise<string> => {
  const v = new DataView(buf);
  const start = e.offset + 30 + u16(v, e.offset + 26) + u16(v, e.offset + 28);
  const raw = new Uint8Array(buf, start, e.size);
  if (e.method === 0) return new TextDecoder().decode(raw);
  if (e.method !== 8) throw new Error('This Excel file uses compression the browser cannot read');
  const body = new Response(raw.slice()).body;
  if (!body) throw new Error('Could not read the Excel file');
  const stream = body.pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
};

const xml = (s: string): Document => new DOMParser().parseFromString(s, 'application/xml');
const texts = (n: Element): string => [...n.getElementsByTagName('t')].map((t) => t.textContent || '').join('');

/** "C12" → column index 2. */
const colIndex = (ref: string): number => {
  const letters = /^[A-Z]+/.exec(ref)?.[0] || 'A';
  return [...letters].reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 64, 0) - 1;
};

export const readXlsx = async (buf: ArrayBuffer): Promise<string[][]> => {
  const list = entries(buf);
  const find = (name: string) => list.find((e) => e.name === name);

  // The first sheet in the workbook, following its relationship id to the part name.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = find('xl/workbook.xml');
  const rels = find('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const rid = xml(await readPart(buf, wb)).getElementsByTagName('sheet')[0]?.getAttribute('r:id');
    const target = [...xml(await readPart(buf, rels)).getElementsByTagName('Relationship')]
      .find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target');
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  }
  const sheet = find(sheetPath);
  if (!sheet) throw new Error('No worksheet found in this file');

  const ssPart = find('xl/sharedStrings.xml');
  const shared = ssPart ? [...xml(await readPart(buf, ssPart)).getElementsByTagName('si')].map(texts) : [];

  const rows: string[][] = [];
  for (const r of xml(await readPart(buf, sheet)).getElementsByTagName('row')) {
    const row: string[] = [];
    for (const c of r.getElementsByTagName('c')) {
      const t = c.getAttribute('t');
      const raw = c.getElementsByTagName('v')[0]?.textContent ?? '';
      const value = t === 's' ? shared[Number(raw)] ?? '' : t === 'inlineStr' ? texts(c) : raw;
      const ref = c.getAttribute('r');
      row[ref ? colIndex(ref) : row.length] = value;
    }
    rows.push(Array.from(row, (x) => x ?? ''));
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
};
