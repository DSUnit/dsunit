import type {
  DSUnitDomainEvent,
  DomainEventHandler,
  EventBus,
} from "@dsunit/ocpp-core";

export class InMemoryEventBus implements EventBus {
  private handlers = new Map<string, Set<DomainEventHandler<DSUnitDomainEvent>>>();

  async publish(event: DSUnitDomainEvent): Promise<void> {
    const listeners = this.handlers.get(event.type);
    if (!listeners || listeners.size === 0) return;

    await Promise.all(
      Array.from(listeners).map(async (handler) => {
        try {
          await handler(event);
        } catch (err) {
          console.error(`[EventBus] Handler error for ${event.type}:`, err);
        }
      })
    );
  }

  subscribe<TType extends DSUnitDomainEvent["type"]>(
    type: TType,
    handler: DomainEventHandler<Extract<DSUnitDomainEvent, { type: TType }>>
  ): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    const wrapped = handler as DomainEventHandler<DSUnitDomainEvent>;
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }
}
