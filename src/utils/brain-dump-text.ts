/**
 * Placed between two thoughts written on the same page, which share one note.
 * It stays in the stored text, so sync, backups and AI apps read the same note.
 */
export const BRAIN_DUMP_MERGE_SEPARATOR = '\n\n---\n\n';

/** The separate thoughts of a note, oldest first. Views draw their own divider between them. */
export function splitBrainDumpText(text: string): string[] {
  const parts = text.split(/\n\s*---[^\S\n]*(?=\n|$)/).map(part => part.trim()).filter(Boolean);
  return parts.length ? parts : [text];
}

/** One line for lists that show only the start of a note. */
export function brainDumpLine(text: string): string {
  return splitBrainDumpText(text).map(part => part.replace(/\s+/g, ' ')).join(' \u00b7 ');
}
