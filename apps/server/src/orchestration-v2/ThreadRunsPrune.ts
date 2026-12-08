import type {
  OrchestrationV2Checkpoint,
  OrchestrationV2Command,
  OrchestrationV2DomainEvent,
  OrchestrationV2ProviderThread,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { isActiveRun } from "./CommandPolicy.ts";
import type { PendingOrchestrationEffectV2 } from "./EffectOutbox.ts";

type PruneCommand = Extract<OrchestrationV2Command, { readonly type: "thread.runs.prune" }>;

const DETACH_DETAIL = "Turns were removed from the conversation.";

const isFinished = (run: OrchestrationV2Run) =>
  run.status === "completed" ||
  run.status === "failed" ||
  run.status === "cancelled" ||
  run.status === "interrupted";

export type ThreadRunsPruneSelection =
  | { readonly type: "rejected"; readonly cause: string }
  | {
      readonly type: "selected";
      readonly runs: ReadonlyArray<OrchestrationV2Run>;
      readonly firstOrdinal: number;
      /**
       * Set when the runs are the end of the conversation and a ready checkpoint sits right
       * before them, so the provider can truncate its session instead of losing it.
       */
      readonly tailCheckpoint: OrchestrationV2Checkpoint | undefined;
    };

export function selectThreadRunsToPrune(input: {
  readonly command: PruneCommand;
  readonly projection: Pick<OrchestrationV2ThreadProjection, "runs" | "checkpoints">;
}): ThreadRunsPruneSelection {
  const { command, projection } = input;
  const rejected = (cause: string) => ({ type: "rejected" as const, cause });
  if (projection.runs.some(isActiveRun)) {
    return rejected("Stop the current turn before removing turns from this thread.");
  }
  const after =
    command.afterRunId === undefined
      ? undefined
      : projection.runs.find((run) => run.id === command.afterRunId);
  if (command.afterRunId !== undefined && after === undefined) {
    return rejected(`Run ${command.afterRunId} is not in thread ${command.threadId}.`);
  }
  const requested = new Set(command.runIds);
  const runs = projection.runs.filter(
    (run) =>
      isFinished(run) &&
      (requested.has(run.id) || (after !== undefined && run.ordinal > after.ordinal)),
  );
  const missing = command.runIds?.find((runId) => !runs.some((run) => run.id === runId));
  if (missing !== undefined) {
    return rejected(`Run ${missing} is not a finished turn of thread ${command.threadId}.`);
  }
  if (runs.length === 0) return rejected("There are no finished turns to remove.");

  const pruned = new Set(runs.map((run) => run.id));
  const firstOrdinal = Math.min(...runs.map((run) => run.ordinal));
  const inConversation = projection.runs.filter((run) => run.status !== "rolled_back");
  const isTail = inConversation.every((run) => run.ordinal < firstOrdinal || pruned.has(run.id));
  const kept = inConversation.findLast((run) => run.ordinal < firstOrdinal);
  return {
    type: "selected",
    runs,
    firstOrdinal,
    tailCheckpoint: isTail
      ? projection.checkpoints.findLast(
          (checkpoint) =>
            checkpoint.status === "ready" &&
            (kept === undefined
              ? checkpoint.ordinalWithinScope === 0 && checkpoint.appRunOrdinal === null
              : checkpoint.appRunOrdinal === kept.ordinal),
        )
      : undefined,
  };
}

/** A session used at or after the first pruned run holds it, as its own turn or as a handoff. */
export const holdsPrunedRuns = (
  providerThread: OrchestrationV2ProviderThread,
  firstOrdinal: number,
) =>
  providerThread.ownerNodeId === null &&
  providerThread.nativeThreadRef !== null &&
  (providerThread.lastRunOrdinal ?? 0) >= firstOrdinal;

export interface ThreadRunsPrunePlan {
  readonly events: ReadonlyArray<OrchestrationV2DomainEvent>;
  readonly effects: ReadonlyArray<PendingOrchestrationEffectV2>;
}

/**
 * Retires the runs like a rollback does, then drops every native session that saw them. The
 * next turn finds a provider thread with turns but no native ref and rebuilds its context from
 * the runs still in the conversation (ProviderTurnStartService).
 */
export const planThreadRunsDetach = Effect.fn("ThreadRunsPrune.planThreadRunsDetach")(
  function* (input: {
    readonly command: PruneCommand;
    readonly runs: ReadonlyArray<OrchestrationV2Run>;
    readonly activeProviderThreadId: OrchestrationV2ProviderThread["id"] | null;
    readonly projection: Pick<
      OrchestrationV2ThreadProjection,
      "nodes" | "providerThreads" | "providerSessions"
    >;
    readonly now: DateTime.Utc;
    readonly idAllocator: IdAllocator.IdAllocatorV2["Service"];
  }): Effect.fn.Return<ThreadRunsPrunePlan, IdAllocator.IdAllocatorV2Error> {
    const { command, runs, activeProviderThreadId, projection, now, idAllocator } = input;
    const events: Array<OrchestrationV2DomainEvent> = [];
    const effects: Array<PendingOrchestrationEffectV2> = [];
    const emitEvent = Effect.fn("ThreadRunsPrune.emitEvent")(function* <
      Event extends OrchestrationV2DomainEvent,
    >(event: Omit<Event, "id">) {
      const id = yield* idAllocator.allocate.event({
        threadId: event.threadId,
        commandId: command.commandId,
      });
      events.push({ ...event, id } as Event);
    });

    for (const run of runs) {
      const rootNode = projection.nodes.find((node) => node.id === run.rootNodeId);
      yield* emitEvent({
        type: "run.updated",
        threadId: command.threadId,
        runId: run.id,
        ...(rootNode === undefined ? {} : { nodeId: rootNode.id }),
        providerInstanceId: run.providerInstanceId,
        occurredAt: now,
        payload: { ...run, status: "rolled_back", completedAt: now },
      });
      if (rootNode === undefined) continue;
      yield* emitEvent({
        type: "node.updated",
        threadId: command.threadId,
        runId: run.id,
        nodeId: rootNode.id,
        providerInstanceId: run.providerInstanceId,
        occurredAt: now,
        payload: { ...rootNode, status: "rolled_back", completedAt: now },
      });
    }

    const firstOrdinal = Math.min(...runs.map((run) => run.ordinal));
    const holders = projection.providerThreads.filter((providerThread) =>
      holdsPrunedRuns(providerThread, firstOrdinal),
    );
    const active = projection.providerThreads.find(
      (providerThread) => providerThread.id === activeProviderThreadId,
    );
    // Each provider-thread.updated makes its thread the active one, so the active thread goes last.
    const updates =
      active === undefined || holders.length === 0
        ? holders
        : [...holders.filter((providerThread) => providerThread !== active), active];
    const detachedSessionIds = new Set<string>();
    for (const providerThread of updates) {
      const held = holders.includes(providerThread);
      yield* emitEvent({
        type: "provider-thread.updated",
        threadId: command.threadId,
        driver: providerThread.driver,
        providerInstanceId: providerThread.providerInstanceId,
        occurredAt: now,
        payload: held
          ? {
              ...providerThread,
              nativeThreadRef: null,
              nativeConversationHeadRef: null,
              // No run owns the thread now, so a late write from the dropped session is refused.
              lastRunOrdinal: null,
              updatedAt: now,
            }
          : providerThread,
      });
      if (!held) continue;
      const session = projection.providerSessions.find(
        (candidate) => candidate.id === providerThread.providerSessionId,
      );
      if (
        session === undefined ||
        session.status === "stopped" ||
        session.status === "error" ||
        detachedSessionIds.has(session.id)
      ) {
        continue;
      }
      detachedSessionIds.add(session.id);
      // A live process keeps the pruned turns in memory and could write its native ref back.
      yield* emitEvent({
        type: "provider-session.detached",
        threadId: command.threadId,
        driver: session.driver,
        providerInstanceId: session.providerInstanceId,
        occurredAt: now,
        payload: { providerSessionId: session.id, detachedAt: now, reason: DETACH_DETAIL },
      });
      effects.push({
        id: `effect:${command.commandId}:provider-session.detach:${session.id}`,
        commandId: command.commandId,
        threadId: command.threadId,
        request: {
          type: "provider-session.detach",
          providerSessionId: session.id,
          detail: DETACH_DETAIL,
        },
      });
    }
    return { events, effects };
  },
);
