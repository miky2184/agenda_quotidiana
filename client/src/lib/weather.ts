import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun, type LucideIcon } from 'lucide-react';

/** Codici meteo WMO (Open-Meteo) → icona + etichetta italiana. */
export function describeWeather(code: number): { icon: LucideIcon; label: string } {
  if (code === 0) return { icon: Sun, label: 'Sereno' };
  if (code <= 2) return { icon: CloudSun, label: code === 1 ? 'Prevalentemente sereno' : 'Parzialmente nuvoloso' };
  if (code === 3) return { icon: Cloud, label: 'Coperto' };
  if (code <= 48) return { icon: CloudFog, label: 'Nebbia' };
  if (code <= 57) return { icon: CloudDrizzle, label: 'Pioviggine' };
  if (code <= 67) return { icon: CloudRain, label: code >= 66 ? 'Pioggia gelata' : 'Pioggia' };
  if (code <= 77) return { icon: CloudSnow, label: 'Neve' };
  if (code <= 82) return { icon: CloudRain, label: 'Rovesci' };
  if (code <= 86) return { icon: CloudSnow, label: 'Rovesci di neve' };
  return { icon: CloudLightning, label: 'Temporale' };
}
