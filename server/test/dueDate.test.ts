import { describe, expect, it } from 'vitest';
import { parseDueDate } from '../src/lib/dueDate.js';

const PAGE = '2026-12-26'; // sabato
const due = (t: string, page = PAGE) => parseDueDate(t, page);

describe('scadenza nella frase', () => {
  it('date numeriche, con e senza anno', () => {
    expect(due('pagare il bollo entro il 31/12')).toEqual({ dueDate: '2026-12-31', title: 'pagare il bollo' });
    expect(due('rinnovo entro 10/1')).toEqual({ dueDate: '2027-01-10', title: 'rinnovo' }); // già passato: anno dopo
    expect(due('tasse entro il 16.06.2027')?.dueDate).toBe('2027-06-16');
    expect(due('tasse entro 16-6-27')?.dueDate).toBe('2027-06-16');
    expect(due('oggi stesso entro il 26/12')?.dueDate).toBe('2026-12-26');
  });

  it('mesi in lettere', () => {
    expect(due('dichiarazione entro il 30 settembre')?.dueDate).toBe('2027-09-30');
    expect(due('regalo entro 6 gen')).toEqual({ dueDate: '2027-01-06', title: 'regalo' });
    expect(due('visto entro 1 marzo 2028, poi prenotare')).toEqual({ dueDate: '2028-03-01', title: 'visto, poi prenotare' });
  });

  it('parole: oggi, domani, giorni della settimana, fine…', () => {
    expect(due('chiamare entro domani')?.dueDate).toBe('2026-12-27');
    expect(due('chiamare entro dopodomani')?.dueDate).toBe('2026-12-28');
    expect(due('chiamare entro stasera')?.dueDate).toBe('2026-12-26');
    expect(due('consegna entro venerdì')?.dueDate).toBe('2027-01-01');
    expect(due('consegna entro venerdi prossimo')?.dueDate).toBe('2027-01-01');
    expect(due('consegna entro sabato')?.dueDate).toBe('2027-01-02'); // stesso giorno della pagina → settimana dopo
    expect(due('consegna entro lun')?.dueDate).toBe('2026-12-28');
    expect(due('ordine entro fine settimana')?.dueDate).toBe('2026-12-27');
    expect(due('ordine entro fine mese')?.dueDate).toBe('2026-12-31');
    expect(due('ordine entro fine mese', '2027-02-10')?.dueDate).toBe('2027-02-28');
    expect(due('bilancio entro fine anno')?.dueDate).toBe('2026-12-31');
  });

  it('niente scadenza: senza "entro", date impossibili, parole simili', () => {
    expect(due('pagare il bollo')).toBeNull();
    expect(due('entro il 31/2')).toBeNull();
    expect(due('rientro il 31/12')).toBeNull();
    expect(due('entro marzolino')).toBeNull();
    expect(due('entro 32/1')).toBeNull();
  });

  it('maiuscole e punteggiatura', () => {
    expect(due('Bollo ENTRO IL 31/12!')).toEqual({ dueDate: '2026-12-31', title: 'Bollo!' });
  });
});
