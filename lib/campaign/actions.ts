"use server";

/**
 * lib/campaign/actions — the Server Action behind the whole-batch test-send
 * (TEST-01 / AUTH-02 / SMTP-04). This is the seam that ties Clerk identity to the
 * chunked test-send core and defines the typed result contract the campaign UI
 * consumes:
 *
 *   sendTestBatchChunk — { recipientSetId, templateId, testAddress, offset } →
 *     a userId-scoped, bounded chunk of personalized sends redirected to the one
 *     test address, plus a cursor ({nextOffset, done, total}) the client loops on.
 *
 * SECURITY:
 *  - T-5-IDOR / T-5-ENDPOINT / AUTH-02: every runtime export of a "use server"
 *    module is a client-invocable endpoint, so this file exports ONLY the action
 *    below — it re-derives `userId` server-side via `auth()` and passes it to the
 *    core; a client-supplied id is never trusted. The userId-accepting seam lives
 *    in ./actions-core.ts (no "use server"), where it is an import, not an
 *    endpoint.
 *  - T-5-CRED / SMTP-04 / D-06: no action return ever carries the password or a
 *    raw Error — a `raw` is always a message STRING.
 */

import {
  sendTestBatchChunkCore,
  prepareCampaignCore,
  buildConfirmSummaryCore,
  enqueueCampaignCore,
  getCampaignProgressCore,
  deleteCampaignCore,
  stopCampaignCore,
  resumeCampaignCore,
  type TestSendInput,
  type TestSendResult,
  type PrepareInput,
  type PrepareResult,
  type ConfirmInput,
  type SummaryResult,
  type EnqueueResult,
  type ProgressResult,
  type DeleteCampaignResult,
  type StopCampaignResult,
  type ResumeCampaignResult,
} from "./actions-core";
import { campaignIdSchema, TEST_SEND_DELAY_MS } from "./schema";

// Type-only re-exports are erased at compile time, so they are NOT registered as
// server actions — the campaign UI imports its contract from here.
export type {
  ActionError,
  TestSendData,
  TestSendResult,
  ConfirmSummary,
  PrepareResult,
  SummaryResult,
  EnqueueResult,
  ProgressData,
  ProgressResult,
  DeleteCampaignError,
  DeleteCampaignResult,
  StopCampaignError,
  StopCampaignResult,
  ResumeCampaignError,
  ResumeCampaignResult,
} from "./actions-core";

/**
 * sendTestBatchChunk (TEST-01): auth → delegate. Rejects unauthenticated callers
 * before any work, then delegates to `sendTestBatchChunkCore` with the
 * server-derived userId. Passes NO transportOverride — the wrapper always builds
 * the real transport — and injects the production inter-send throttle
 * (`TEST_SEND_DELAY_MS`) as the composition root, so every real send is paced.
 */
export async function sendTestBatchChunk(
  input: TestSendInput,
): Promise<TestSendResult> {
  // Lazy import: `@clerk/nextjs/server` resolves its `auth` export only under the
  // Next server runtime, so importing it lazily keeps this module loadable under
  // the plain test runner.
  const { auth } = await import("@clerk/nextjs/server");
  const { userId } = await auth();
  if (!userId) return { ok: false, error: { kind: "unauthenticated" } };
  return sendTestBatchChunkCore(userId, input, undefined, TEST_SEND_DELAY_MS);
}

/**
 * prepareCampaign (TEST-02/A1/U7): auth → delegate. Creates the draft campaign at
 * the "review and send" moment from the caller's selected recipient set + template
 * + saved SMTP config. Returns `{ campaignId }` the client then passes (and ONLY
 * that) to buildConfirmSummary + enqueueCampaign.
 */
export async function prepareCampaign(
  input: PrepareInput,
): Promise<PrepareResult> {
  const { auth } = await import("@clerk/nextjs/server");
  const { userId } = await auth();
  if (!userId) return { ok: false, error: { kind: "unauthenticated" } };
  return prepareCampaignCore(userId, input);
}

/**
 * buildConfirmSummary (TEST-02): auth → delegate. Returns the server-authoritative
 * review payload the confirm modal renders — every aggregate recomputed server-side
 * from the campaign's own FKs. The client passes ONLY a campaignId.
 */
export async function buildConfirmSummary(
  input: ConfirmInput,
): Promise<SummaryResult> {
  const { auth } = await import("@clerk/nextjs/server");
  const { userId } = await auth();
  if (!userId) return { ok: false, error: { kind: "unauthenticated" } };
  return buildConfirmSummaryCore(userId, input);
}

/**
 * enqueueCampaign (TEST-03): auth → delegate. Performs the atomic draft→queued
 * transition; a second confirm returns the benign `already_queued`. NOTE this
 * client-facing action name is DISTINCT from the DAL's `enqueueCampaign` (imported
 * into ./actions-core as `enqueueCampaignDal`); there is no shadowing here — this
 * file delegates to `enqueueCampaignCore`.
 */
export async function enqueueCampaign(
  input: ConfirmInput,
): Promise<EnqueueResult> {
  const { auth } = await import("@clerk/nextjs/server");
  const { userId } = await auth();
  if (!userId) return { ok: false, error: { kind: "unauthenticated" } };
  return enqueueCampaignCore(userId, input);
}

/**
 * getCampaignProgress (SEND-05): auth → delegate. The live-progress poll the
 * client loops on while a send runs. Re-derives `userId` server-side via `auth()`
 * and passes ONLY that to the core — a client-supplied userId is never trusted
 * (T-06-08). Returns counts + derived remaining + the current recipient.
 */
export async function getCampaignProgress(
  input: ConfirmInput,
): Promise<ProgressResult> {
  const { auth } = await import("@clerk/nextjs/server");
  const { userId } = await auth();
  if (!userId) return { ok: false, error: { kind: "unauthenticated" } };
  return getCampaignProgressCore(userId, input);
}

/**
 * deleteCampaign (mdt): auth → validate id → delete. Re-derives `userId`
 * server-side; a client-supplied `id` is only a proposal — the core owner-scopes it
 * (T-mdt-01 IDOR). Coerces the id with the shared `campaignIdSchema` (a
 * missing/non-numeric/0/negative id fails as `validation` before any DB touch), then
 * delegates to `deleteCampaignCore`. On success revalidates /campaigns so the gone
 * campaign drops off the history list. A queued/running campaign returns `in_use`.
 */
export async function deleteCampaign(
  id: unknown,
): Promise<DeleteCampaignResult> {
  const { auth } = await import("@clerk/nextjs/server");
  const { userId } = await auth();
  if (!userId) return { ok: false, error: { kind: "unauthenticated" } };

  const parsed = campaignIdSchema.safeParse(id);
  if (!parsed.success) {
    return { ok: false, error: { kind: "validation", issues: parsed.error.issues } };
  }

  const result = await deleteCampaignCore(userId, parsed.data);
  if (result.ok) {
    const { revalidatePath } = await import("next/cache");
    revalidatePath("/campaigns");
  }
  return result;
}

/**
 * stopCampaign: auth → delegate. Stops a queued or running send. Re-derives
 * `userId` server-side; the client-supplied id is only a proposal that the DAL
 * owner-scopes. On success revalidates the history list and the detail page so
 * both show the `stopped` status.
 */
export async function stopCampaign(
  input: ConfirmInput,
): Promise<StopCampaignResult> {
  const { auth } = await import("@clerk/nextjs/server");
  const { userId } = await auth();
  if (!userId) return { ok: false, error: { kind: "unauthenticated" } };
  const result = await stopCampaignCore(userId, input);
  if (result.ok) {
    const { revalidatePath } = await import("next/cache");
    revalidatePath("/campaigns");
    revalidatePath(`/campaigns/${String(input.campaignId)}`);
  }
  return result;
}

/**
 * resumeCampaign: auth → delegate. Re-queues a finished, failed, or stopped
 * campaign for the recipients who did not get the email (temporary SMTP refusals
 * and rows a stop left unsent). Owner-scoped server-side; revalidates the history
 * list and the detail page.
 */
export async function resumeCampaign(
  input: ConfirmInput,
): Promise<ResumeCampaignResult> {
  const { auth } = await import("@clerk/nextjs/server");
  const { userId } = await auth();
  if (!userId) return { ok: false, error: { kind: "unauthenticated" } };
  const result = await resumeCampaignCore(userId, input);
  if (result.ok) {
    const { revalidatePath } = await import("next/cache");
    revalidatePath("/campaigns");
    revalidatePath(`/campaigns/${String(input.campaignId)}`);
  }
  return result;
}
