// Shared setup of the AtomField specs; it holds only DOM, so it needs no test library

// Same size as the pool in hero.ts
const POOL_SIZE = 40;

// Fixed walkers that do not die during a test, so the counts do not depend on the defaults
export const STEADY = { maxWalkers: 4, lifespanHops: [1000, 1000] } as const;

export function createContainer(width = 1440, height = 796): HTMLElement {
  const container = document.createElement('div');
  const trails = document.createElement('div');
  for (let index = 0; index < POOL_SIZE; index++) {
    const trail = document.createElement('span');
    trail.classList.add('hero-trail');
    trails.append(trail);
    const dot = document.createElement('span');
    dot.classList.add('hero-atom-dot');
    container.append(dot);
  }
  container.append(trails);
  Object.defineProperty(container, 'clientWidth', { value: width, writable: true });
  Object.defineProperty(container, 'clientHeight', { value: height });
  return container;
}
