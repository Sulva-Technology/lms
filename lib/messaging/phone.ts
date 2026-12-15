/**
 * Phone numbers as people type them ("0803 123 4567", "+234 803…",
 * "2348031234567") into E.164 ("+2348031234567"). A leading 0 is a national
 * number in the school's default country.
 */

export const CALLING_CODES: Record<string, string> = {
  NG: '234',
  GH: '233',
  KE: '254',
  ZA: '27',
  UG: '256',
  TZ: '255',
  RW: '250',
  CM: '237',
  SN: '221',
  EG: '20',
  GB: '44',
  US: '1',
  CA: '1',
};

export function normalizePhone(input: string, defaultCountry = 'NG'): string | null {
  const raw = input.trim();
  if (!raw) return null;
  let digits = raw.replace(/[\s().-]/g, '');
  if (!/^\+?\d+$/.test(digits)) return null;

  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) {
    const code = CALLING_CODES[defaultCountry.toUpperCase()];
    if (!code) return null;
    digits = code + digits.slice(1);
  } else {
    const code = CALLING_CODES[defaultCountry.toUpperCase()];
    // "8031234567" typed without the 0: national number, add the country code.
    if (code && !digits.startsWith(code) && digits.length <= 10) digits = code + digits;
  }

  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  // Nigerian mobiles are 234 + 10 digits; catch the common one-digit slip.
  if (digits.startsWith('234') && digits.length !== 13) return null;
  return `+${digits}`;
}

/** "+234 803 *** 4567" for showing a number back without exposing it. */
export function maskPhone(e164: string) {
  if (e164.length < 8) return e164;
  return `${e164.slice(0, 7)} *** ${e164.slice(-4)}`;
}
