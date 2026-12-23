import { Pipe, PipeTransform } from '@angular/core';

let locale = 'en';
const formats = new Map<string, Intl.NumberFormat>();

/** Numbers follow the interface language; the shell calls this when the language changes. */
export function setNumberLocale(language: string): void {
  locale = language;
}

/** A number format of the interface language, built once per set of options. */
export function numberFormat(options: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const key = `${locale} ${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, options);
    formats.set(key, format);
  }
  return format;
}

/**
 * A number in the interface language: 47,031 in English, 47 031 in French. Impure, so a
 * change of language shows at once; each format is built once.
 */
@Pipe({ name: 'count', pure: false })
export class CountPipe implements PipeTransform {
  transform(value: number | null | undefined, fractionDigits = 0): string {
    return value === null || value === undefined
      ? ''
      : numberFormat({
          minimumFractionDigits: fractionDigits,
          maximumFractionDigits: fractionDigits,
        }).format(value);
  }
}
