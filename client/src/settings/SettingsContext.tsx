import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { localDb } from '../lib/local';
import { tagPrefs } from '../lib/tagPrefs';

export type Theme = 'classic' | 'minimal' | 'dark';
export type PaperStyle = 'lined' | 'dotted' | 'plain';

export interface Settings {
  theme: Theme;
  paperStyle: PaperStyle;
  showSaint: boolean;
  showQuote: boolean;
  showWeather: boolean;
  weatherCity: string | null;
  weatherLat: number | null;
  weatherLon: number | null;
  /** Tag personalizzabili (senza "#"): attività, non stampare, privati. */
  todoTags?: string[];
  noprintTags?: string[];
  privateTags?: string[];
}

export type TagSettings = Pick<Required<Settings>, 'todoTags' | 'noprintTags' | 'privateTags'>;

function applyTags(s: Settings | null | undefined) {
  tagPrefs.set(s ? { todo: s.todoTags, noprint: s.noprintTags, private: s.privateTags } : null);
}

const FRAME_COLORS: Record<Theme, string> = { classic: '#EDE8DF', minimal: '#F4F5F7', dark: '#121214' };
const APPEARANCE_KEY = 'agenda:appearance';

/** Applica tema e foglio al documento + aggiorna <meta name="theme-color">. */
export function applyAppearance(theme: Theme, paper: PaperStyle): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.paper = paper;
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', FRAME_COLORS[theme]);
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ theme, paper }));
  } catch {
    /* storage non disponibile */
  }
}

interface SettingsState {
  settings: Settings | null;
  /** Salva i tag personalizzati; in caso di errore rilancia il messaggio del server. */
  saveTags: (patch: Partial<TagSettings>) => Promise<void>;
  update: (patch: Partial<Omit<Settings, 'weatherCity' | 'weatherLat' | 'weatherLon'>> & { weatherCity?: string; weatherLat?: number; weatherLon?: number }) => Promise<void>;
}

const Ctx = createContext<SettingsState | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    if (!user) {
      setSettings(null);
      return;
    }
    api<{ settings: Settings }>('/api/settings')
      .then(({ settings }) => {
        setSettings(settings);
        applyTags(settings);
        applyAppearance(settings.theme, settings.paperStyle);
        void localDb()?.cache.put({ key: '/api/settings', data: settings, at: Date.now() }).catch(() => {});
      })
      .catch(async () => {
        // Offline: ultime impostazioni note su questo dispositivo.
        const c = await localDb()?.cache.get('/api/settings').catch(() => undefined);
        if (c) {
          setSettings(c.data as Settings);
          applyTags(c.data as Settings);
        }
      });
  }, [user]);

  const update = useCallback<SettingsState['update']>(async (patch) => {
    // Ottimistico: il cambio di tema è istantaneo, poi si sincronizza col DB.
    let prev: Settings | null = null;
    setSettings((s) => {
      if (!s) return s;
      prev = s;
      const next = { ...s, ...patch };
      applyAppearance(next.theme, next.paperStyle);
      return next;
    });
    try {
      const { settings } = await api<{ settings: Settings }>('/api/settings', { method: 'PATCH', body: patch });
      setSettings(settings);
      void localDb()?.cache.put({ key: '/api/settings', data: settings, at: Date.now() }).catch(() => {});
      applyAppearance(settings.theme, settings.paperStyle);
    } catch (e) {
      // Non salvata: si torna a com'era (altrimenti al prossimo avvio cambierebbe da sola) e si segnala.
      const back = prev as Settings | null;
      if (back) {
        setSettings((s) => (s ? { ...s, ...Object.fromEntries(Object.keys(patch).map((k) => [k, back[k as keyof Settings]])) } : s));
        applyAppearance(back.theme, back.paperStyle);
      }
      throw e;
    }
  }, []);

  const saveTags = useCallback<SettingsState['saveTags']>(async (patch) => {
    const { settings } = await api<{ settings: Settings }>('/api/settings', { method: 'PATCH', body: patch });
    setSettings(settings);
    applyTags(settings);
    void localDb()?.cache.put({ key: '/api/settings', data: settings, at: Date.now() }).catch(() => {});
  }, []);

  return <Ctx.Provider value={{ settings, update, saveTags }}>{children}</Ctx.Provider>;
}

export function useSettings(): SettingsState {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSettings fuori da SettingsProvider');
  return c;
}
