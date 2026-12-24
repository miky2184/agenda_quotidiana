import { db } from '../db/client.js';
import { dailyPages } from '../db/schema.js';

/**
 * Foto e schizzi dipendono dalla pagina del giorno (FK): se l'utente non ha ancora scritto nulla,
 * crea una pagina vuota senza toccarne una esistente.
 */
export async function ensurePage(userId: string, date: string): Promise<void> {
  await db.insert(dailyPages).values({ userId, pageDate: date, contentJson: {} }).onConflictDoNothing();
}
