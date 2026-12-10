// Fixed set of elements that the template renders; the atom field borrows and returns them
export class Pool<T extends Element> {
  private readonly free: T[];

  constructor(items: Iterable<T>) {
    this.free = [...items];
  }

  get size(): number {
    return this.free.length;
  }

  acquire(): T | undefined {
    return this.free.pop();
  }

  release(item: T): void {
    for (const animation of item.getAnimations()) {
      animation.cancel();
    }
    this.free.push(item);
  }
}
