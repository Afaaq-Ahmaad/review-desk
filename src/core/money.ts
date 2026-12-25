/**
 * Reading printed numbers.
 *
 * Receipts write the same amount as 45,500 or 45.500 or 45.500,00. The value a person corrects is
 * the printed text, but checks and comparisons need the number behind it, so everything that
 * compares goes through `normaliseNumber`.
 */

/** Amounts are held as whole ten-thousandths, so that adding prices never drifts. */
const SCALE = 10_000;

/** "Rp 45.500" becomes "45500", "12,50" becomes "12.5". Null when there is no number in it. */
export function normaliseNumber(printed: string | null | undefined): string | null {
  if (printed == null) return null;
  let text = printed.trim();
  const negative = /^\(.*\)$/.test(text) || /^[^\d]*-/.test(text) || /-\s*$/.test(text);

  text = text.replace(/[^\d.,]/g, '').replace(/^[.,]+|[.,]+$/g, '');
  if (!/\d/.test(text)) return null;

  const decimalAt = decimalSeparatorIndex(text);
  const whole = (decimalAt === -1 ? text : text.slice(0, decimalAt)).replace(/[.,]/g, '');
  const fraction = decimalAt === -1 ? '' : text.slice(decimalAt + 1);

  const cleanWhole = whole.replace(/^0+(?=\d)/, '') || '0';
  const cleanFraction = fraction.replace(/0+$/, '');
  const number = cleanFraction ? `${cleanWhole}.${cleanFraction}` : cleanWhole;
  return negative && number !== '0' ? `-${number}` : number;
}

/**
 * Where the decimal separator is, or -1 when every separator groups thousands.
 * A single separator followed by exactly three digits groups thousands (45.500), unless the part
 * before it is a lone zero (0.500).
 */
function decimalSeparatorIndex(text: string): number {
  const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
  if (last === -1) return -1;

  const digitsAfter = text.length - last - 1;
  const hasBothKinds = text.includes('.') && text.includes(',');
  const sameKindBefore = text.indexOf(text[last] as string) !== last;

  if (hasBothKinds) return sameKindBefore ? -1 : last;
  if (sameKindBefore) return digitsAfter === 3 ? -1 : last;
  if (digitsAfter !== 3) return last;
  return text.slice(0, last) === '0' ? last : -1;
}

/** Whole ten-thousandths of a normalised number, or null. */
export function toUnits(normalised: string | null): number | null {
  if (normalised === null) return null;
  const value = Number(normalised);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * SCALE);
}

export function hasCents(normalised: string | null): boolean {
  return normalised?.includes('.') ?? false;
}

/** 455000000 units becomes "45,500". Used in sentences, never as a field value. */
export function formatUnits(units: number): string {
  const sign = units < 0 ? '-' : '';
  const absolute = Math.abs(units);
  const whole = Math.floor(absolute / SCALE);
  const fraction = String(absolute % SCALE)
    .padStart(4, '0')
    .replace(/0+$/, '');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (!fraction) return `${sign}${grouped}`;
  return `${sign}${grouped}.${fraction.padEnd(2, '0')}`;
}
