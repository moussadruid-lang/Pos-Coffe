export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = (hex || '#1E4D3B').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0');
  const num = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(num)) return [30, 77, 59];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixRgb(
  rgb: [number, number, number],
  target: [number, number, number],
  ratio: number
): [number, number, number] {
  return rgb.map((c, idx) => Math.round(c + (target[idx] - c) * ratio)) as [number, number, number];
}

export function applyBrandTheme(primaryHex: string, accentHex: string): void {
  if (typeof document === 'undefined') return;
  const pRgb = hexToRgbTuple(primaryHex || '#1E4D3B');
  const aRgb = hexToRgbTuple(accentHex || '#D97706');

  const pLight = mixRgb(pRgb, [255, 255, 255], 0.16);
  const pSoft = mixRgb(pRgb, [255, 255, 255], 0.89);
  const pDark = mixRgb(pRgb, [0, 0, 0], 0.24);

  const aLight = mixRgb(aRgb, [255, 255, 255], 0.84);
  const aDark = mixRgb(aRgb, [0, 0, 0], 0.18);

  const root = document.documentElement;
  root.style.setProperty('--primary', primaryHex || '#1E4D3B');
  root.style.setProperty('--accent', accentHex || '#D97706');
  root.style.setProperty('--primary-rgb', pRgb.join(' '));
  root.style.setProperty('--primary-light-rgb', pLight.join(' '));
  root.style.setProperty('--primary-soft-rgb', pSoft.join(' '));
  root.style.setProperty('--primary-dark-rgb', pDark.join(' '));
  root.style.setProperty('--accent-rgb', aRgb.join(' '));
  root.style.setProperty('--accent-light-rgb', aLight.join(' '));
  root.style.setProperty('--accent-dark-rgb', aDark.join(' '));
}

const THEME_PREF_KEY = 'nuzum_dark_slate_mode_v1';

export function getSavedDarkSlateMode(): boolean {
  try {
    return localStorage.getItem(THEME_PREF_KEY) === '1';
  } catch {
    return false;
  }
}

export function applyDarkSlateMode(enabled: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark-slate', enabled);
  try {
    localStorage.setItem(THEME_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota errors
  }
}
