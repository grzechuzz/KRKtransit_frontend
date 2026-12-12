import { useSyncExternalStore } from 'react';
import type { Page } from '../types/pages';

const PATHS: Record<Page, string> = {
  map: '/',
  stats: '/stats',
  delayMap: '/delay-map',
  info: '/about',
};

const listeners = new Set<() => void>();

function getPage(): Page {
  switch (window.location.pathname.replace(/\/+$/, '')) {
    case '/stats': return 'stats';
    case '/delay-map': return 'delayMap';
    case '/about':
    case '/info': return 'info';
    default: return 'map';
  }
}

function redirectLegacyMap() {
  const { pathname, search, hash } = window.location;
  if (pathname.replace(/\/+$/, '') === '/map') {
    window.history.replaceState(window.history.state, '', PATHS.map + search + hash);
  }
}

function subscribe(onChange: () => void) {
  redirectLegacyMap();
  const onPopState = () => {
    redirectLegacyMap();
    onChange();
  };
  listeners.add(onChange);
  window.addEventListener('popstate', onPopState);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('popstate', onPopState);
  };
}

export function replaceSearch(search: string) {
  window.history.replaceState(null, '', `${window.location.pathname}?${search}`);
  listeners.forEach((listener) => listener());
}

function navigate(page: Page, search = '') {
  window.history.pushState(null, '', PATHS[page] + (search ? `?${search}` : ''));
  // Notify form subscribers too, including navigation within the same page.
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function getLocation() {
  return window.location.pathname + window.location.search;
}

export function usePageNavigation() {
  useSyncExternalStore(subscribe, getLocation, () => '/');
  return { page: getPage(), navigate };
}
