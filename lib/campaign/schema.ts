/**
 * lib/campaign/schema — the shared zod 4 validators + tuning constants for the
 * test-send / confirmation-gate subsystem (TEST-01, Phase 5).
 *
 * ONE set of validators, parsed on both the client and the server (the
 * campaign action-core), so id / test-address validation can never diverge — the
 * same idiom as `lib/compose/schema.ts` and `lib/smtp/schema.ts`.
 *
 * zod 4 idioms only (Pitfall 7): top-level exported validators + the `z.email()`
 * form (not the removed zod-3 chained `.string().email()`), and
 * `z.coerce.number().int()` for the FormData string → number coercion.
 *
 * CHUNK-SIZE RATIONALE (decision A2/U2 + RESEARCH Pitfall 1): a single
 * synchronous request cannot send an arbitrarily large CSV under a self-hosted
 * Coolify/Traefik reverse-proxy read timeout (~60s), so the test batch is split
 * into client-driven requests. Each request sends ONE message
 * (`TEST_SEND_CHUNK_SIZE = 1`): the server cannot see the browser stop, leave
 * the page, or close the tab, so a request always runs to its end. One message
 * per request means Stop (or leaving the page) halts the batch after at most the
 * message already in flight. The transport is not pooled, so a smaller chunk
 * opens no extra SMTP connections.
 *
 * ROW LIMIT: the user picks how many rows to test (the first N, or all). The
 * server enforces the limit, so the cursor reports `done` at the limit.
 */

import { z } from "zod";

/** A campaign id from FormData — coerce a string to a positive int so a
 *  missing/non-numeric/0/negative value fails as `validation` rather than
 *  resolving a bogus row (compose/actions-core.ts:84 idiom). */
export const campaignIdSchema = z.coerce.number().int().positive();

/** A recipient-set id — same positive-int coercion (rejects "0" / "-1"). */
export const recipientSetIdSchema = z.coerce.number().int().positive();

/** A template id — same positive-int coercion. */
export const templateIdSchema = z.coerce.number().int().positive();

/** An SMTP-config id the client proposes when choosing which verified server a
 *  campaign sends through (06.1 multi-server). Same positive-int coercion, so a
 *  missing/non-numeric/0/negative selection fails as `validation` up front; the
 *  parsed id is then owner-re-resolved server-side (unknown/cross-tenant →
 *  not_found), never trusted as a storage path. */
export const smtpConfigIdSchema = z.coerce.number().int().positive();

/** The chunk cursor offset — a non-negative int (offset 0 is the first chunk). */
export const chunkOffsetSchema = z.coerce.number().int().min(0);

/** How many rows (from the top of the list) a test batch covers. Optional: an
 *  absent limit means the whole list. */
export const testLimitSchema = z.coerce.number().int().positive();

/** The row-count choices the test-send panel offers (plus "all"). */
export const TEST_SEND_LIMIT_OPTIONS = [1, 5, 10, 25] as const;

/** The default test size — small, so a test does not use up a sending quota. */
export const TEST_SEND_DEFAULT_LIMIT = 5;

/** The single test-send recipient address (mirror the top-level z.email() idiom,
 *  smtp/schema.ts:76). Every personalized message is redirected here. */
export const testAddressSchema = z.email("Enter a valid test address.");

/** Inter-send throttle in ms (decision A2/U2) — the delay BETWEEN consecutive
 *  messages of a batch. The server applies it before every message except the
 *  first, so pacing holds across request boundaries. */
export const TEST_SEND_DELAY_MS = 500;

/** Rows per client-driven request (see file-level chunk-size rationale). One row
 *  per request keeps Stop responsive; NOT a total cap. */
export const TEST_SEND_CHUNK_SIZE = 1;
