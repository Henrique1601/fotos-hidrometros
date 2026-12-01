export type ZoomMode = 'hover' | 'lens' | 'click' | 'wheel' | 'off';

export interface ZoomPrefs {
  mode: ZoomMode;
  level: number;
}

export interface ZoomModeOption {
  id: ZoomMode;
  label: string;
  shortLabel: string;
  description: string;
}

export const ZOOM_PRESETS = [1.5, 2.0, 2.3, 3.0, 4.0] as const;

export const DEFAULT_ZOOM_PREFS: ZoomPrefs = {
  mode: 'hover',
  level: 2.3,
};

export const ZOOM_MODE_OPTIONS: ZoomModeOption[] = [
  {
    id: 'hover',
    label: 'Lupa no mouse',
    shortLabel: 'Mouse',
    description: 'Amplia a foto inteira onde o cursor passar',
  },
  {
    id: 'lens',
    label: 'Lupa circular',
    shortLabel: 'Lupa',
    description: 'Lente redonda focada só nos dígitos do medidor',
  },
  {
    id: 'click',
    label: 'Clique / Toque fixa',
    shortLabel: 'Fixar',
    description: 'Clique para travar o zoom no ponto e digitar livremente',
  },
  {
    id: 'wheel',
    label: 'Roda / Pinça livre',
    shortLabel: 'Livre',
    description: 'Use a roda do mouse ou pinça para ajustar e arrastar',
  },
  {
    id: 'off',
    label: 'Desativado',
    shortLabel: 'Off',
    description: 'Sem zoom na prévia (clique abre em tela cheia)',
  },
];

const MODE_KEY = 'foto-hidro:zoom-mode';
const LEVEL_KEY = 'foto-hidro:zoom-level';
const VALID_MODES = new Set<ZoomMode>(['hover', 'lens', 'click', 'wheel', 'off']);

export function clampZoomLevel(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_ZOOM_PREFS.level;
  return Math.round(Math.min(5, Math.max(1.2, value)) * 10) / 10;
}

export function getZoomModeOption(mode: ZoomMode): ZoomModeOption {
  return ZOOM_MODE_OPTIONS.find((opt) => opt.id === mode) ?? ZOOM_MODE_OPTIONS[0];
}

export function loadZoomPrefs(): ZoomPrefs {
  try {
    const rawMode = localStorage.getItem(MODE_KEY) as ZoomMode | null;
    const rawLevel = localStorage.getItem(LEVEL_KEY);
    const mode = rawMode && VALID_MODES.has(rawMode) ? rawMode : DEFAULT_ZOOM_PREFS.mode;
    const parsedLevel = rawLevel !== null ? Number(rawLevel) : DEFAULT_ZOOM_PREFS.level;
    const level =
      rawLevel !== null && Number.isFinite(parsedLevel)
        ? clampZoomLevel(parsedLevel)
        : DEFAULT_ZOOM_PREFS.level;
    return { mode, level };
  } catch {
    return { ...DEFAULT_ZOOM_PREFS };
  }
}

export function saveZoomPrefs(prefs: ZoomPrefs): ZoomPrefs {
  const normalized: ZoomPrefs = {
    mode: VALID_MODES.has(prefs.mode) ? prefs.mode : DEFAULT_ZOOM_PREFS.mode,
    level: clampZoomLevel(prefs.level),
  };
  try {
    localStorage.setItem(MODE_KEY, normalized.mode);
    localStorage.setItem(LEVEL_KEY, String(normalized.level));
  } catch {
    /* ignore storage errors */
  }
  return normalized;
}
