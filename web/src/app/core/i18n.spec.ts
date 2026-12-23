import en from '../../../public/i18n/en.json';
import fr from '../../../public/i18n/fr.json';

type Texts = { [key: string]: string | Texts };

/** Every text of a translation file with its key path, such as "nav.start". */
function entries(texts: Texts, prefix = ''): [string, string][] {
  return Object.entries(texts).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [[`${prefix}${key}`, value] as [string, string]]
      : entries(value, `${prefix}${key}.`),
  );
}

/** The parameters a text interpolates, such as "count" in "{{count}} hops". */
function params(text: string): string[] {
  return [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]).sort();
}

describe('translations', () => {
  const english = new Map(entries(en));
  const french = new Map(entries(fr));

  it('give French every English text and nothing more', () => {
    expect([...french.keys()]).toEqual([...english.keys()]);
  });

  it('keep the parameters of each text', () => {
    const mismatched = [...english].filter(
      ([key, text]) => params(text).join() !== params(french.get(key) ?? '').join(),
    );
    expect(mismatched.map(([key]) => key)).toEqual([]);
  });
});
