import { assign, createActor, setup, SimulatedClock } from 'xstate';

export type BehaviorIntent = 'stroll' | 'explore' | 'focus' | 'recover' | 'descend';
export type BehaviorReaction = 'wave' | 'flip' | 'balance' | 'slide';
export type BehaviorMode =
  | 'idle'
  | 'walk'
  | 'run'
  | 'jump'
  | 'climb'
  | 'fall'
  | 'inspect'
  | 'rocket'
  | 'parachute'
  | BehaviorReaction;
export type BehaviorPhase =
  | 'resting'
  | 'ready'
  | 'moving'
  | 'inspecting'
  | 'dragging'
  | 'throwing'
  | 'scrolling'
  | 'landing'
  | 'settling'
  | 'reacting'
  | 'navigating'
  | 'paused'
  | 'inactive'
  | 'reduced';
export type BehaviorPolicy = {
  idleMs: number;
  inspectMs: number;
  recoveryMs: number;
  reactionMs: number;
  navigationMs: number;
  exploreEvery: number;
  strollDistance: number;
};
export const calmBehavior: Readonly<BehaviorPolicy> = Object.freeze({
  idleMs: 4200,
  inspectMs: 1800,
  recoveryMs: 1800,
  reactionMs: 1500,
  navigationMs: 800,
  exploreEvery: 3,
  strollDistance: 65,
});
/** Short pauses for an active screen companion, without speeding up his movement. */
export const livelyBehavior: Readonly<BehaviorPolicy> = Object.freeze({
  ...calmBehavior,
  idleMs: 1400,
  inspectMs: 900,
  recoveryMs: 550,
  exploreEvery: 2,
});
export type BehaviorSnapshot = Readonly<{
  phase: BehaviorPhase;
  owner: string;
  token: number;
  intent: BehaviorIntent;
  mode: BehaviorMode;
  target?: string;
  navigation?: number;
}>;
type Context = {
  owner: string;
  token: number;
  intent: BehaviorIntent;
  mode: BehaviorMode;
  target?: string;
  lastInspected?: string;
  navigation?: number;
  cycles: number;
  navigationMs?: number | null;
  pendingFocus?: boolean;
  pendingReaction?: BehaviorReaction;
  policy: BehaviorPolicy;
};
type Event =
  | { type: 'ENTER'; owner: string }
  | { type: 'OWNER'; owner: string }
  | { type: 'GATE'; gate: 'paused' | 'inactive' | 'reduced' | 'resting' }
  | { type: 'NAVIGATE'; owner: string; id: number; durationMs?: number | null }
  | { type: 'NAVIGATION_DONE' }
  | { type: 'FOCUS'; target?: string; intent: 'focus' | 'recover' | 'descend' }
  | { type: 'MOVE'; mode: BehaviorMode; target?: string }
  | { type: 'UPDATE'; mode: BehaviorMode; target?: string }
  | { type: 'COMPLETE'; inspect?: string }
  | { type: 'CANCEL' }
  | { type: 'DRAG' }
  | { type: 'RELEASE'; mode: 'jump' | 'slide' }
  | { type: 'SCROLL'; mode: 'rocket' | 'parachute' | 'run' }
  | { type: 'LAND' }
  | { type: 'SETTLED' }
  | { type: 'REACT'; mode: BehaviorReaction };

const behaviorMachine = setup({
  types: {
    context: {} as Context,
    events: {} as Event,
    input: {} as { owner: string; policy: BehaviorPolicy },
  },
  delays: {
    idle: ({ context }) => context.policy.idleMs,
    inspect: ({ context }) => context.policy.inspectMs,
    recover: ({ context }) => context.policy.recoveryMs,
    reaction: ({ context }) => context.policy.reactionMs,
    navigation: ({ context }) => context.navigationMs ?? context.policy.navigationMs,
  },
  actions: {
    invalidate: assign({ token: ({ context }) => context.token + 1 }),
    idle: assign({ mode: 'idle' as const }),
    clearPending: assign({ pendingFocus: false, pendingReaction: undefined }),
    choose: assign({
      intent: ({ context }) =>
        (context.cycles + 1) % context.policy.exploreEvery === 0
          ? ('explore' as const)
          : ('stroll' as const),
    }),
    complete: assign({
      cycles: ({ context }) =>
        context.cycles + (context.intent === 'stroll' || context.intent === 'explore' ? 1 : 0),
    }),
    motion: assign(({ event }) =>
      event.type === 'MOVE' || event.type === 'UPDATE'
        ? { mode: event.mode, target: event.target }
        : {},
    ),
    owner: assign(({ event }) =>
      event.type === 'OWNER' || event.type === 'ENTER'
        ? { owner: event.owner, target: undefined, navigation: undefined, cycles: 0 }
        : {},
    ),
  },
}).createMachine({
  id: 'companion',
  initial: 'resting',
  context: ({ input }) => ({
    owner: input.owner,
    token: 0,
    intent: 'stroll',
    mode: 'idle',
    cycles: 0,
    policy: input.policy,
  }),
  on: {
    ENTER: { target: '.resting', reenter: true, actions: ['owner', 'invalidate'] },
    OWNER: { actions: 'owner' },
    GATE: [
      { guard: ({ event }) => event.gate === 'inactive', target: '.inactive' },
      { guard: ({ event }) => event.gate === 'paused', target: '.paused' },
      { guard: ({ event }) => event.gate === 'reduced', target: '.reduced' },
      { target: '.resting' },
    ],
    NAVIGATE: {
      target: '.navigating',
      reenter: true,
      actions: assign(({ context, event }) => ({
        owner: event.owner,
        navigation: event.id,
        navigationMs: event.durationMs,
        target: undefined,
        token: context.token + 1,
        cycles: 0,
        pendingFocus: false,
        pendingReaction: undefined,
      })),
    },
    FOCUS: {
      target: '.ready',
      reenter: true,
      actions: assign(({ event }) => ({ intent: event.intent, target: event.target })),
    },
    DRAG: { target: '.dragging', reenter: true },
    SCROLL: { target: '.scrolling', actions: assign(({ event }) => ({ mode: event.mode })) },
    REACT: {
      target: '.reacting',
      reenter: true,
      actions: assign(({ event }) => ({ mode: event.mode, target: undefined })),
    },
  },
  states: {
    resting: { entry: 'idle', after: { idle: { target: 'ready', actions: 'choose' } } },
    ready: {
      entry: ['invalidate', 'idle', 'clearPending'],
      on: { MOVE: { target: 'moving', actions: 'motion' } },
    },
    moving: {
      on: {
        UPDATE: { actions: 'motion' },
        CANCEL: { target: 'ready' },
        COMPLETE: [
          {
            guard: ({ context, event }) =>
              !!event.inspect &&
              (context.intent === 'focus' || event.inspect !== context.lastInspected),
            target: 'inspecting',
            actions: [
              'complete',
              assign(({ event }) => ({
                lastInspected: event.inspect,
                target: event.inspect,
                mode: 'inspect' as const,
              })),
            ],
          },
          { target: 'resting', actions: 'complete' },
        ],
      },
    },
    inspecting: { after: { inspect: 'resting' } },
    dragging: {
      entry: ['invalidate', assign({ mode: 'wave' as const, target: undefined })],
      on: { RELEASE: { target: 'throwing' } },
    },
    throwing: {
      entry: assign(({ event }) => ({
        mode: event.type === 'RELEASE' ? event.mode : ('jump' as const),
      })),
      on: { SETTLED: 'settling' },
    },
    scrolling: {
      entry: 'invalidate',
      on: {
        SCROLL: { actions: assign(({ event }) => ({ mode: event.mode })) },
        LAND: 'landing',
        SETTLED: 'settling',
      },
    },
    landing: {
      on: {
        SCROLL: { target: 'scrolling', actions: assign(({ event }) => ({ mode: event.mode })) },
        SETTLED: 'settling',
      },
    },
    settling: { entry: 'idle', after: { recover: 'resting' } },
    reacting: { entry: 'invalidate', after: { reaction: 'settling' } },
    navigating: {
      entry: assign({ mode: 'jump' as const }),
      after: {
        navigation: [
          {
            guard: ({ context }) => context.navigationMs !== null && !!context.pendingFocus,
            target: 'ready',
            actions: assign({
              intent: 'focus' as const,
              pendingFocus: false,
              pendingReaction: undefined,
            }),
          },
          {
            guard: ({ context }) => context.navigationMs !== null && !!context.pendingReaction,
            target: 'reacting',
            actions: assign(({ context }) => ({
              mode: context.pendingReaction!,
              pendingReaction: undefined,
            })),
          },
          { guard: ({ context }) => context.navigationMs !== null, target: 'settling' },
        ],
      },
      on: {
        FOCUS: {
          actions: assign(({ event }) => ({
            pendingFocus: true,
            target: event.target,
            pendingReaction: undefined,
          })),
        },
        REACT: { actions: assign(({ event }) => ({ pendingReaction: event.mode })) },
        NAVIGATION_DONE: [
          {
            guard: ({ context }) => !!context.pendingFocus,
            target: 'ready',
            actions: assign({
              intent: 'focus' as const,
              pendingFocus: false,
              pendingReaction: undefined,
            }),
          },
          {
            guard: ({ context }) => !!context.pendingReaction,
            target: 'reacting',
            actions: assign(({ context }) => ({
              mode: context.pendingReaction!,
              pendingReaction: undefined,
            })),
          },
          { target: 'settling' },
        ],
      },
    },
    paused: { entry: ['invalidate', 'idle', 'clearPending'] },
    inactive: { entry: ['invalidate', 'idle', 'clearPending'] },
    reduced: { entry: ['invalidate', 'idle', 'clearPending'] },
  },
});

/** One authoritative behavior owner. Geometry and animation stay in renderer adapters. */
export class CompanionBehavior {
  readonly policy: Readonly<BehaviorPolicy>;
  private actor: ReturnType<typeof createActor<typeof behaviorMachine>>;
  private snapshot: BehaviorSnapshot;
  private listeners = new Set<() => void>();
  private flags = { active: true, paused: false, reduced: false };
  private manual?: SimulatedClock;
  private manualNow = 0;
  private disposed = false;
  private event = 'start';
  private trace: {
    event: string;
    from: BehaviorPhase;
    to: BehaviorPhase;
    owner: string;
    token: number;
  }[] = [];
  private started = false;
  private consumers = 0;
  constructor(
    options: {
      owner?: string;
      policy?: Partial<BehaviorPolicy>;
      clock?: SimulatedClock;
      manualNow?: number;
      autoStart?: boolean;
    } = {},
  ) {
    const policy = { ...calmBehavior, ...options.policy };
    for (const [key, value] of Object.entries(policy)) {
      if (!Number.isFinite(value) || value <= 0)
        throw new Error(`Invalid companion behavior policy: ${key}`);
    }
    policy.exploreEvery = Math.max(1, Math.floor(policy.exploreEvery));
    this.policy = Object.freeze(policy);
    this.manual =
      options.manualNow === undefined ? undefined : (options.clock ?? new SimulatedClock());
    this.manualNow = options.manualNow ?? 0;
    this.actor = createActor(behaviorMachine, {
      input: { owner: options.owner ?? 'default', policy },
      ...((options.clock ?? this.manual) ? { clock: options.clock ?? this.manual } : {}),
    });
    this.snapshot = this.read();
    this.actor.subscribe(() => {
      const next = this.read(),
        previous = this.snapshot;
      if (
        next.phase === previous.phase &&
        next.owner === previous.owner &&
        next.token === previous.token &&
        next.mode === previous.mode &&
        next.target === previous.target &&
        next.intent === previous.intent &&
        next.navigation === previous.navigation
      )
        return;
      this.trace = [
        ...this.trace.slice(-63),
        {
          event: this.event,
          from: previous.phase,
          to: next.phase,
          owner: next.owner,
          token: next.token,
        },
      ];
      this.snapshot = next;
      for (const listener of this.listeners) listener();
    });
    if (options.autoStart !== false) this.start();
    this.event = 'after';
  }
  start() {
    if (!this.started && !this.disposed) {
      this.started = true;
      this.actor.start();
    }
  }
  retain() {
    this.consumers++;
    this.start();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.consumers--;
      // React Strict Mode remounts effects in the same commit.
      queueMicrotask(() => {
        if (this.consumers === 0) this.dispose();
      });
    };
  }
  private read(): BehaviorSnapshot {
    const s = this.actor.getSnapshot(),
      c = s.context;
    return {
      phase: s.value as BehaviorPhase,
      owner: c.owner,
      token: c.token,
      intent: c.intent,
      mode: c.mode,
      target: c.target,
      navigation: c.navigation,
    };
  }
  getSnapshot = () => this.snapshot;
  getTrace = () => this.trace.map((entry) => ({ ...entry }));
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private send(event: Event) {
    if (!this.disposed) {
      this.start();
      this.event = event.type;
      this.actor.send(event);
      this.event = 'after';
    }
  }
  private gated() {
    return !this.flags.active || this.flags.paused || this.flags.reduced;
  }
  owns(owner: string) {
    return !this.disposed && this.snapshot.owner === owner;
  }
  private accepts(owner: string, phases: BehaviorPhase[]) {
    return this.owns(owner) && !this.gated() && phases.includes(this.snapshot.phase);
  }
  configure(flags: Partial<typeof this.flags>) {
    const before = !this.flags.active
      ? 'inactive'
      : this.flags.paused
        ? 'paused'
        : this.flags.reduced
          ? 'reduced'
          : 'resting';
    this.flags = { ...this.flags, ...flags };
    const gate = !this.flags.active
      ? 'inactive'
      : this.flags.paused
        ? 'paused'
        : this.flags.reduced
          ? 'reduced'
          : 'resting';
    if (before !== gate) this.send({ type: 'GATE', gate });
  }
  enter(owner: string) {
    if (owner === this.snapshot.owner) return;
    this.send({
      type: this.gated() ? 'OWNER' : 'ENTER',
      owner,
    });
  }
  /** Pass null when an adapter explicitly completes a measured landing. */
  navigate(owner: string, id: number, durationMs?: number | null) {
    if (this.gated()) {
      this.enter(owner);
      return;
    }
    this.send({
      type: 'NAVIGATE',
      owner,
      id,
      durationMs:
        durationMs === null
          ? null
          : durationMs && Number.isFinite(durationMs) && durationMs > 0
            ? durationMs
            : undefined,
    });
  }
  finishNavigation(id: number) {
    if (this.snapshot.phase === 'navigating' && this.snapshot.navigation === id)
      this.send({ type: 'NAVIGATION_DONE' });
  }
  focus(owner: string, target?: string, intent: 'focus' | 'recover' | 'descend' = 'focus') {
    if (intent !== 'focus' && this.snapshot.phase === 'navigating') return false;
    if (
      !this.accepts(owner, [
        'resting',
        'ready',
        'moving',
        'inspecting',
        'settling',
        'reacting',
        'scrolling',
        'landing',
        'navigating',
      ])
    )
      return false;
    this.send({ type: 'FOCUS', target, intent });
    return true;
  }
  beginMotion(owner: string, mode: BehaviorMode, target?: string) {
    if (!this.accepts(owner, ['ready'])) return undefined;
    this.send({ type: 'MOVE', mode, target });
    return this.snapshot.token;
  }
  updateMotion(owner: string, token: number, mode: BehaviorMode, target?: string) {
    if (this.accepts(owner, ['moving']) && token === this.snapshot.token)
      this.send({ type: 'UPDATE', mode, target });
  }
  complete(owner: string, token: number, inspect?: string) {
    if (this.accepts(owner, ['moving']) && token === this.snapshot.token)
      this.send({ type: 'COMPLETE', inspect });
  }
  cancel(owner: string, token: number) {
    if (this.accepts(owner, ['moving']) && token === this.snapshot.token)
      this.send({ type: 'CANCEL' });
  }
  drag(owner: string) {
    if (
      !this.accepts(owner, [
        'resting',
        'ready',
        'moving',
        'inspecting',
        'settling',
        'reacting',
        'scrolling',
        'landing',
        'throwing',
        'dragging',
      ])
    )
      return undefined;
    this.send({ type: 'DRAG' });
    return this.snapshot.token;
  }
  release(owner: string, token: number, mode: 'jump' | 'slide' = 'jump') {
    if (this.accepts(owner, ['dragging']) && token === this.snapshot.token)
      this.send({ type: 'RELEASE', mode });
  }
  scroll(owner: string, mode: 'rocket' | 'parachute' | 'run') {
    if (
      !this.accepts(owner, [
        'resting',
        'ready',
        'moving',
        'inspecting',
        'settling',
        'reacting',
        'scrolling',
        'landing',
      ])
    )
      return undefined;
    this.send({ type: 'SCROLL', mode });
    return this.snapshot.token;
  }
  land(owner: string, token: number) {
    if (this.accepts(owner, ['scrolling']) && token === this.snapshot.token)
      this.send({ type: 'LAND' });
  }
  settled(owner: string, token: number) {
    if (this.accepts(owner, ['throwing', 'scrolling', 'landing']) && token === this.snapshot.token)
      this.send({ type: 'SETTLED' });
  }
  react(owner: string, mode: BehaviorReaction) {
    if (
      !this.accepts(owner, [
        'resting',
        'ready',
        'moving',
        'inspecting',
        'settling',
        'reacting',
        'navigating',
      ])
    )
      return false;
    this.send({ type: 'REACT', mode });
    return true;
  }
  /** Standalone map/tests can supply time without a second set of real timers. */
  advance(now: number) {
    if (this.manual && now > this.manualNow) {
      const delta = now - this.manualNow;
      this.manualNow = now;
      this.manual.increment(delta);
    }
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.actor.stop();
    this.listeners.clear();
  }
}
