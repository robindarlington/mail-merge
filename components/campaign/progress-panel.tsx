"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Clock, Loader2, PauseCircle } from "lucide-react";

import { getCampaignProgress, type ProgressData } from "@/lib/campaign/actions";
import { Progress } from "@/components/ui/progress";
import { CampaignSummaryLine } from "@/components/campaign/campaign-summary-line";
import { StopCampaignButton } from "@/components/campaign/stop-campaign-button";

/**
 * ProgressPanel (SEND-05) — the live-progress surface hosted on the campaign
 * detail page while a send is `queued`/`running`. It POLLS the userId-scoped
 * `getCampaignProgress` action every ~2s (06-RESEARCH.md A1: polling, not SSE) and
 * renders the server-authoritative counts. Every number here comes straight from
 * the server payload — `remaining` is the server-derived `data.remaining`, never
 * recomputed client-side from a cached list.
 *
 * Lifecycle:
 *  - Polls every POLL_INTERVAL_MS while status is non-terminal.
 *  - STOPS (the effect early-returns before scheduling, and the cleanup clears the
 *    interval) as soon as status is "completed", "failed", or "stopped", and
 *    refreshes the page so the server-rendered header and results catch up.
 *  - Offers "Stop sending" while the send is still queued or running.
 *  - On a poll error it KEEPS the last-known counts and shows a muted, non-blocking
 *    "Couldn't refresh progress — retrying." line (Assumption U9) — it never blanks
 *    the UI or raises a destructive Alert; the poller self-heals on the next tick.
 *
 * The `{current}` recipient renders as escaped JSX text (a CSV-derived value), never
 * as HTML.
 */

const POLL_INTERVAL_MS = 2000;

/** Local clock time for a unixepoch-seconds timestamp, e.g. "21:15". */
function formatTime(unixSeconds: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(unixSeconds * 1000));
}
const TERMINAL = new Set(["completed", "failed", "stopped"]);

export function ProgressPanel({
  campaignId,
  initialStatus,
  initialProgress,
}: {
  campaignId: number;
  initialStatus: string;
  initialProgress?: ProgressData;
}) {
  const [progress, setProgress] = useState<ProgressData | null>(
    initialProgress ?? null,
  );
  const [status, setStatus] = useState(initialStatus);
  const [staleError, setStaleError] = useState(false);
  const router = useRouter();

  // Reaching a terminal status while polling: re-render the server page so the
  // status badge, results table, and download button reflect the final state.
  useEffect(() => {
    if (TERMINAL.has(status) && status !== initialStatus) router.refresh();
  }, [status, initialStatus, router]);

  useEffect(() => {
    // Stop polling once terminal — no interval is scheduled at all.
    if (TERMINAL.has(status)) return;

    let active = true;
    async function poll() {
      try {
        const res = await getCampaignProgress({ campaignId });
        if (!active) return;
        if (!res.ok) {
          // Keep the last-known counts on screen; just flag the transient hiccup.
          setStaleError(true);
          return;
        }
        setStaleError(false);
        setProgress(res.data);
        setStatus(res.data.status);
      } catch {
        // A server action is a network fetch: on a deploy restart, a dropped
        // connection, or a proxy timeout the call REJECTS (not `{ ok:false }`).
        // Route that through the same last-known-counts retry path so the U9
        // "Couldn't refresh progress — retrying." line actually fires instead of
        // producing an unhandled rejection every 2s (WR-01).
        if (active) setStaleError(true);
      }
    }

    poll();
    const intervalId = setInterval(poll, POLL_INTERVAL_MS);
    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, [campaignId, status]);

  const total = progress?.total ?? 0;
  const sent = progress?.sent ?? 0;
  const failed = progress?.failed ?? 0;
  const remaining = progress?.remaining ?? 0;
  const current = progress?.current ?? null;
  const isTerminal = TERMINAL.has(status);
  const resumeAt = progress?.resumeAt ?? null;
  const isPaused = status === "queued" && resumeAt !== null;
  const percent = total > 0 ? Math.round(((sent + failed) / total) * 100) : 0;

  return (
    <div className="flex flex-col gap-4 rounded-lg border p-6">
      {/* Paused after a temporary SMTP refusal (e.g. an hourly sending limit). */}
      {isPaused ? (
        <div className="flex flex-col gap-1 text-sm">
          <div className="flex items-start gap-2">
            <PauseCircle className="mt-0.5 size-4 shrink-0" />
            <span>
              {`Paused — your SMTP server is refusing messages for now, often because of an hourly sending limit. Sending resumes automatically around ${formatTime(resumeAt)}. Nothing has been marked failed.`}
            </span>
          </div>
          {progress?.pauseReason ? (
            <p className="pl-6 text-xs text-muted-foreground break-words">
              Server reply: {progress.pauseReason}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Header / bar: determinate once records materialize, queued otherwise. */}
      {total > 0 ? (
        <div className="flex flex-col gap-2">
          {!isTerminal && !isPaused ? (
            <div className="flex items-center gap-2 text-sm">
              <Loader2 className="size-4 shrink-0 animate-spin" />
              <span>Sending…</span>
            </div>
          ) : null}
          <Progress value={percent} />
        </div>
      ) : (
        <div className="flex items-start gap-2 text-sm text-muted-foreground">
          <Clock className="mt-0.5 size-4 shrink-0" />
          <span>
            Queued — waiting for the worker to pick this up. This usually starts
            within a few seconds.
          </span>
        </div>
      )}

      {/* Big live counts (Display 28px) with muted Label captions. */}
      <div className="flex gap-8">
        <div className="flex flex-col">
          <span className="text-[28px] font-semibold leading-[1.2] text-success">
            {sent}
          </span>
          <span className="text-sm text-muted-foreground">sent</span>
        </div>
        <div className="flex flex-col">
          <span className="text-[28px] font-semibold leading-[1.2] text-destructive">
            {failed}
          </span>
          <span className="text-sm text-muted-foreground">failed</span>
        </div>
        <div className="flex flex-col">
          <span className="text-[28px] font-semibold leading-[1.2]">
            {remaining}
          </span>
          <span className="text-sm text-muted-foreground">remaining</span>
        </div>
      </div>

      {/* Current recipient — only while a row is in flight. */}
      {current && !isTerminal ? (
        <p className="text-sm">Currently sending to {current}</p>
      ) : null}

      {/* Terminal summary (reached live, mid-poll) — shared copy with the detail RSC. */}
      {isTerminal ? (
        <CampaignSummaryLine
          status={status}
          total={total}
          sent={sent}
          failed={failed}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            Live progress updates automatically. You can leave this page — the send
            continues in the background until it finishes or you stop it.
          </p>
          <StopCampaignButton campaignId={campaignId} />
        </div>
      )}

      {/* Non-blocking poll-hiccup line; last-known counts stay on screen. */}
      {staleError && !isTerminal ? (
        <p className="text-sm text-muted-foreground">
          Couldn&apos;t refresh progress — retrying.
        </p>
      ) : null}
    </div>
  );
}
