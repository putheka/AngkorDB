/**
 * A text literal that means the same whatever `standard_conforming_strings` is: with a
 * backslash it is an E-string with backslashes and quotes both doubled.
 */
export function literal(text: string): string {
  const quoted = text.replaceAll("'", "''");
  return text.includes("\\") ? `E'${quoted.replaceAll("\\", "\\\\")}'` : `'${quoted}'`;
}
