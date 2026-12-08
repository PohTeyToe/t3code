import { assert, it } from "@effect/vitest";
import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  CommandId,
  MessageId,
  NodeId,
  type OrchestrationV2Checkpoint,
  type OrchestrationV2Run,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { selectThreadRunsToPrune } from "./ThreadRunsPrune.ts";

const threadId = ThreadId.make("thread:prune");
const providerInstanceId = ProviderInstanceId.make("codex");
const at = DateTime.makeUnsafe("2026-09-01T00:00:00.000Z");
const runId = (ordinal: number) => RunId.make(`run:prune:${ordinal}`);

const makeRun = (status: OrchestrationV2Run["status"], index: number): OrchestrationV2Run => ({
  id: runId(index + 1),
  threadId,
  ordinal: index + 1,
  providerInstanceId,
  modelSelection: { instanceId: providerInstanceId, model: "gpt-5.4" },
  providerThreadId: null,
  userMessageId: MessageId.make(`message:prune:${index + 1}`),
  rootNodeId: null,
  activeAttemptId: null,
  status,
  queuePosition: null,
  requestedAt: at,
  startedAt: at,
  completedAt: at,
  checkpointId: null,
  contextHandoffId: null,
});

/** One checkpoint per entry: the thread's base (`null`) or the one captured after that run. */
const makeCheckpoints = (
  entries: ReadonlyArray<readonly [number | null, OrchestrationV2Checkpoint["status"]]>,
): ReadonlyArray<OrchestrationV2Checkpoint> =>
  entries.map(([appRunOrdinal, status], index) => ({
    id: CheckpointId.make(`checkpoint:prune:${appRunOrdinal ?? "base"}`),
    threadId,
    scopeId: CheckpointScopeId.make("scope:prune"),
    runId: appRunOrdinal === null ? null : runId(appRunOrdinal),
    nodeId: NodeId.make("node:prune"),
    parentCheckpointId: null,
    ordinalWithinScope: index,
    appRunOrdinal,
    ref: CheckpointRef.make(`refs/t3/prune/${index}`),
    status,
    files: [],
    capturedAt: at,
  }));

const allReady = makeCheckpoints([
  [null, "ready"],
  [1, "ready"],
  [2, "ready"],
  [3, "ready"],
]);

it.each([
  {
    name: "a middle run leaves the newer ones, so nothing can be truncated",
    statuses: ["completed", "failed", "completed"],
    select: { runIds: [runId(2)] },
    runs: [2],
    tailCheckpoint: undefined,
  },
  {
    name: "every run after one truncates to that run's checkpoint",
    statuses: ["completed", "completed", "interrupted"],
    select: { afterRunId: runId(1) },
    runs: [2, 3],
    tailCheckpoint: "checkpoint:prune:1",
  },
  {
    name: "the newest run counts as the end when later ones were already removed",
    statuses: ["completed", "completed", "rolled_back"],
    select: { runIds: [runId(2)] },
    runs: [2],
    tailCheckpoint: "checkpoint:prune:1",
  },
  {
    name: "every run truncates to the thread's base checkpoint",
    statuses: ["completed", "cancelled"],
    select: { runIds: [runId(1), runId(2)] },
    runs: [1, 2],
    tailCheckpoint: "checkpoint:prune:base",
  },
  {
    name: "a queued run after the selection keeps it from being the end",
    statuses: ["completed", "completed", "queued"],
    select: { afterRunId: runId(1) },
    runs: [2],
    tailCheckpoint: undefined,
  },
  {
    name: "the end without a ready checkpoint cannot be truncated",
    statuses: ["completed", "completed"],
    select: { runIds: [runId(2)] },
    checkpoints: makeCheckpoints([
      [null, "ready"],
      [1, "stale"],
    ]),
    runs: [2],
    tailCheckpoint: undefined,
  },
  {
    name: "an active run blocks the removal",
    statuses: ["completed", "running"],
    select: { runIds: [runId(1)] },
    rejected: /Stop the current turn/,
  },
  {
    name: "a run that already left the conversation is not removable",
    statuses: ["completed", "rolled_back"],
    select: { runIds: [runId(2)] },
    rejected: /not a finished turn/,
  },
  {
    name: "an unknown anchor is rejected",
    statuses: ["completed"],
    select: { afterRunId: runId(9) },
    rejected: /is not in thread/,
  },
  {
    name: "nothing after the newest run",
    statuses: ["completed", "completed"],
    select: { afterRunId: runId(2) },
    rejected: /no finished turns/,
  },
] as const)("selects runs to prune: $name", (row) => {
  const selection = selectThreadRunsToPrune({
    command: {
      type: "thread.runs.prune",
      commandId: CommandId.make("command:prune"),
      threadId,
      ...row.select,
    },
    projection: {
      runs: row.statuses.map(makeRun),
      checkpoints: "checkpoints" in row ? row.checkpoints : allReady,
    },
  });
  if ("rejected" in row) {
    assert.equal(selection.type, "rejected");
    assert.match(selection.type === "rejected" ? selection.cause : "", row.rejected);
    return;
  }
  assert.deepEqual<unknown>(
    selection.type === "selected"
      ? {
          runs: selection.runs.map((run) => run.ordinal),
          tailCheckpoint: selection.tailCheckpoint?.id,
        }
      : selection,
    { runs: [...row.runs], tailCheckpoint: row.tailCheckpoint },
  );
});
