/** "iPhone · Safari", "Mac · Chrome"…: il dispositivo di una sessione, ricavato dallo user agent. */
export function deviceLabel(ua: string): string {
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Macintosh|Mac OS X/.test(ua)
            ? 'Mac'
            : /CrOS/.test(ua)
              ? 'Chromebook'
              : /Linux/.test(ua)
                ? 'Linux'
                : '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\/|FxiOS/.test(ua)
      ? 'Firefox'
      : /CriOS|Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : '';
  if (!os && !browser) return 'Dispositivo sconosciuto';
  return [os, browser].filter(Boolean).join(' · ');
}

/** True per i dispositivi mobili (icona del telefono invece del computer). */
export const isMobileUa = (ua: string) => /iPhone|iPad|Android|Mobile/.test(ua);
