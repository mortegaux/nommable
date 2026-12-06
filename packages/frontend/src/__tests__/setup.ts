import '@testing-library/jest-dom';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});

// Node >= 22 exposes experimental `localStorage`/`sessionStorage` globals that
// resolve to undefined without --localstorage-file, and they shadow the jsdom
// implementations inside the vitest environment (jsdom itself works fine).
// Modules like auth.store touch localStorage at import time, so install a
// minimal in-memory Storage whenever the real one is missing. Only activates
// when the global is broken; healthy environments keep jsdom's Storage.
class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
}

function ensureStorage(name: 'localStorage' | 'sessionStorage'): void {
  const targets: Array<Record<string, unknown>> = [globalThis as never];
  if (typeof window !== 'undefined' && window !== (globalThis as never)) {
    targets.push(window as never);
  }
  const broken = targets.filter((target) => {
    try {
      const current = target[name];
      return !(current && typeof (current as Storage).getItem === 'function');
    } catch {
      return true;
    }
  });
  if (broken.length === 0) return;
  // One shared instance so window and globalThis never diverge.
  const store = new MemoryStorage();
  for (const target of broken) {
    Object.defineProperty(target, name, {
      configurable: true,
      writable: true,
      value: store,
    });
  }
}

ensureStorage('localStorage');
ensureStorage('sessionStorage');

// jsdom has no matchMedia; the theme store calls it at import time when the
// stored theme is 'system'. Stub it so any test importing layout components works.
if (typeof window !== 'undefined' && !window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}
