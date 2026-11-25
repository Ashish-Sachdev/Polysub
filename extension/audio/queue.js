export class DropOldestQueue {
  constructor(worker, { maxPending = 2, onDrop = () => {}, onError = (error) => console.error(error) } = {}) {
    this.worker = worker;
    this.maxPending = maxPending;
    this.onDrop = onDrop;
    this.onError = onError;
    this.pending = [];
    this.running = false;
    this.idleResolvers = [];
  }

  push(item) {
    this.pending.push(item);
    while (this.pending.length > this.maxPending) this.onDrop(this.pending.shift());
    this.drain();
  }

  clear() {
    this.pending.length = 0;
  }

  onIdle() {
    if (!this.running && this.pending.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleResolvers.push(resolve));
  }

  async drain() {
    if (this.running) return;
    this.running = true;
    while (this.pending.length > 0) {
      const item = this.pending.shift();
      try {
        await this.worker(item);
      } catch (error) {
        this.onError(error, item);
      }
    }
    this.running = false;
    const resolvers = this.idleResolvers;
    this.idleResolvers = [];
    resolvers.forEach((resolve) => resolve());
  }
}
