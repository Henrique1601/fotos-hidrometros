import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_ZOOM_PREFS,
  ZOOM_MODE_OPTIONS,
  ZOOM_PRESETS,
  clampZoomLevel,
  getZoomModeOption,
  loadZoomPrefs,
  saveZoomPrefs,
} from './zoomPrefs';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => {
      map.clear();
    },
  };
}

describe('zoomPrefs', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    });
  });

  it('retorna padrão (hover, 2.3x) quando não há preferências salvas', () => {
    expect(loadZoomPrefs()).toEqual(DEFAULT_ZOOM_PREFS);
  });

  it('salva e carrega modo e nível de zoom corretamente', () => {
    saveZoomPrefs({ mode: 'lens', level: 3.0 });
    expect(loadZoomPrefs()).toEqual({ mode: 'lens', level: 3.0 });

    saveZoomPrefs({ mode: 'wheel', level: 4.0 });
    expect(loadZoomPrefs()).toEqual({ mode: 'wheel', level: 4.0 });
  });

  it('normaliza valores inválidos de modo e nível', () => {
    localStorage.setItem('foto-hidro:zoom-mode', 'invalid-mode');
    localStorage.setItem('foto-hidro:zoom-level', '99');
    expect(loadZoomPrefs()).toEqual({ mode: 'hover', level: 5 });

    expect(clampZoomLevel(0.5)).toBe(1.2);
    expect(clampZoomLevel(Number.NaN)).toBe(2.3);
  });

  it('oferece os 5 modos e presets esperados', () => {
    expect(ZOOM_MODE_OPTIONS.map((m) => m.id)).toEqual(['hover', 'lens', 'click', 'wheel', 'off']);
    expect(ZOOM_PRESETS).toContain(2.3);
    expect(getZoomModeOption('lens').shortLabel).toBe('Lupa');
  });
});
