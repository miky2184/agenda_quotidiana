import { sql as dsql } from 'drizzle-orm';
import { db } from './client.js';
import { frasiDelGiorno, santiDelGiorno } from './schema.js';
import { SANTI } from './seed/santi.js';
import { FRASI } from './seed/frasi.js';

/** Giorni di un anno bisestile (incluso il 29 febbraio): 366 coppie (mese, giorno). */
export function leapYearDays(): Array<{ month: number; day: number }> {
  const out: Array<{ month: number; day: number }> = [];
  const lengths = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  lengths.forEach((len, i) => {
    for (let d = 1; d <= len; d++) out.push({ month: i + 1, day: d });
  });
  return out;
}

/** Seed idempotente delle tabelle statiche condivise (santi e frasi). */
export async function seedStaticTables(): Promise<{ santi: number; frasi: number }> {
  const days = leapYearDays();
  const santiFlat = SANTI.flat();
  if (santiFlat.length !== 366) throw new Error(`Seed santi: attese 366 righe, trovate ${santiFlat.length}`);
  if (FRASI.length !== 366) throw new Error(`Seed frasi: attese 366 righe, trovate ${FRASI.length}`);
  SANTI.forEach((m, i) => {
    const expected = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][i];
    if (m.length !== expected) throw new Error(`Seed santi: mese ${i + 1} ha ${m.length} giorni invece di ${expected}`);
  });

  await db.transaction(async (tx) => {
    await tx
      .insert(santiDelGiorno)
      .values(days.map((d, i) => ({ ...d, saintName: santiFlat[i]! })))
      .onConflictDoUpdate({
        target: [santiDelGiorno.month, santiDelGiorno.day],
        set: { saintName: dsql`excluded.saint_name` },
      });
    await tx
      .insert(frasiDelGiorno)
      .values(days.map((d, i) => ({ ...d, quote: FRASI[i]![0], author: FRASI[i]![1] })))
      .onConflictDoUpdate({
        target: [frasiDelGiorno.month, frasiDelGiorno.day],
        set: { quote: dsql`excluded.quote`, author: dsql`excluded.author` },
      });
  });
  return { santi: santiFlat.length, frasi: FRASI.length };
}
