"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Send,
  Square,
} from "lucide-react";

import { sendTestBatchChunk, type ActionError } from "@/lib/campaign/actions";
import {
  TEST_SEND_DEFAULT_LIMIT,
  TEST_SEND_DELAY_MS,
  TEST_SEND_LIMIT_OPTIONS,
  testAddressSchema,
} from "@/lib/campaign/schema";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/**
 * TestSendPanel (TEST-01) — the whole-batch test-send safety surface on /compose.
 *
 * It mirrors `components/smtp/step-test-send.tsx` verbatim in voice and structure
 * (address Input → Send/Loader2 CTA → typed-failure destructive Alert → Collapsible
 * technical details), but drives the WHOLE personalized batch to one address by
 * looping the chunked Server Action (`sendTestBatchChunk`) client-side over the
 * `{nextOffset, done, total}` cursor until `done`.
 *
 * Size and stop: the user picks how many rows to test (the first N, default
 * TEST_SEND_DEFAULT_LIMIT, or all) so a test does not use up a sending quota. Each
 * request sends one message, and the loop checks a stop flag before every
 * request. The Stop button sets the flag, and so does unmount: a client-side
 * navigation away from /compose keeps this JS alive, so without the cleanup the
 * loop would keep sending out of sight. The action
 * (Plans 02/03) keeps the decrypted SMTP password server-side; this client only
 * ever passes ids + the test address, and never renders a cell value as HTML.
 */

type Failure = {
  reason: string;
  raw?: string;
  /** Messages already sent in this batch before the failure. */
  sentBefore?: number;
};

type Progress = { sent: number; failed: number; done: number; total: number };

type Summary = {
  sent: number;
  failed: number;
  errors: string[];
  total: number;
  /** True when the user pressed Stop before the batch finished. */
  stopped: boolean;
};

/** The size picker value: a row count as a string, or "all". `null` = the
 *  default for the current list, so switching lists in compose re-applies it. */
type LimitChoice = string | null;

/**
 * Map a campaign ActionError to a short human reason + optional raw message
 * detail. Extends the `step-test-send.tsx` `failureFor` for the campaign union
 * (a `raw` is always a message STRING — never a raw Error, D-06).
 */
function failureFor(error: ActionError): Failure {
  switch (error.kind) {
    case "unauthenticated":
      return { reason: "your session has expired" };
    case "validation":
      return { reason: "the test address is invalid" };
    case "not_found":
      return { reason: "that recipient list or template is no longer available" };
    case "no_smtp_config":
      return {
        reason: "you haven't added an SMTP server yet — add one in settings",
      };
    case "parse_error":
      return { reason: "we couldn't read that CSV" };
    case "send_failed":
      return { reason: "the server rejected the messages", raw: error.raw };
    case "unknown":
      return { reason: "an unexpected error occurred", raw: error.raw };
    default:
      return { reason: "an unexpected error occurred" };
  }
}

/** Rough human duration for the soft note: ~0.5s pacing per message. */
function estimateDuration(count: number): string {
  const seconds = Math.round(count * (TEST_SEND_DELAY_MS / 1000));
  if (seconds < 60) return `${Math.max(seconds, 1)} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

export function TestSendPanel({
  recipientSetId,
  templateId,
  smtpConfigId,
  recipientCount,
  defaultTestEmail,
  disabled = false,
}: {
  recipientSetId: string;
  templateId: number;
  smtpConfigId: number;
  recipientCount: number;
  defaultTestEmail: string;
  disabled?: boolean;
}) {
  const [to, setTo] = useState(defaultTestEmail);
  const [sending, setSending] = useState(false);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [limitChoice, setLimitChoice] = useState<LimitChoice>(null);
  // Switching lists in compose resets the size to the default, so an "all"
  // chosen for a short list never carries over to a long one.
  const [limitListId, setLimitListId] = useState(recipientSetId);
  if (limitListId !== recipientSetId) {
    setLimitListId(recipientSetId);
    setLimitChoice(null);
  }
  const [stopRequested, setStopRequested] = useState(false);
  // Read by the send loop before every request. A ref (not state) so the running
  // loop sees the change without a re-render.
  const stopRef = useRef(false);

  // Leaving the page (client-side navigation or unmount) stops the batch.
  useEffect(() => {
    return () => {
      stopRef.current = true;
    };
  }, []);

  // Only offer sizes smaller than the list; "all" covers the rest. A choice that no
  // longer fits (the user switched to a shorter list) or no choice at all falls
  // back to the default: the first TEST_SEND_DEFAULT_LIMIT rows, or all of a list
  // that is not longer than that.
  const limitOptions = TEST_SEND_LIMIT_OPTIONS.filter((n) => n < recipientCount);
  const defaultChoice =
    recipientCount > TEST_SEND_DEFAULT_LIMIT ? String(TEST_SEND_DEFAULT_LIMIT) : "all";
  const choice =
    limitChoice === "all" || limitOptions.some((n) => String(n) === limitChoice)
      ? (limitChoice as string)
      : defaultChoice;
  const limit = choice === "all" ? undefined : Number(choice);
  const batchCount = limit === undefined ? recipientCount : Math.min(limit, recipientCount);

  const address = to.trim();
  const addressValid = testAddressSchema.safeParse(address).success;
  const duration = useMemo(() => estimateDuration(batchCount), [batchCount]);
  // A soft, non-blocking prominence threshold for long batches.
  const isLargeSet = batchCount > 50;

  function stop() {
    stopRef.current = true;
    setStopRequested(true);
  }

  async function send() {
    if (!addressValid) {
      setAddressError("Enter a valid test address.");
      return;
    }
    setAddressError(null);
    setSending(true);
    setFailure(null);
    setSummary(null);
    setProgress(null);
    stopRef.current = false;
    setStopRequested(false);

    let offset = 0;
    let sent = 0;
    let failed = 0;
    const errors: string[] = [];

    let total = batchCount;

    while (true) {
      if (stopRef.current) {
        setSummary({ sent, failed, errors, total, stopped: true });
        if (sent + failed > 0) {
          toast.info(`Test stopped after ${sent + failed} of ${total} messages.`);
        }
        break;
      }
      let res: Awaited<ReturnType<typeof sendTestBatchChunk>>;
      try {
        res = await sendTestBatchChunk({
          recipientSetId,
          templateId,
          smtpConfigId,
          testAddress: address,
          offset,
          limit,
        });
      } catch (err) {
        // A server action is a network fetch: a dropped connection or a deploy
        // restart REJECTS. End the loop instead of leaving the button spinning.
        setFailure({
          reason: "the connection to the server was lost",
          raw: (err as Error)?.message ?? String(err),
          sentBefore: sent,
        });
        break;
      }
      if (!res.ok) {
        // A failure on the very first chunk (e.g. verify failed) is a total
        // failure — nothing was sent. A later-chunk failure keeps the partial
        // progress already accumulated but still surfaces the reason.
        setFailure({ ...failureFor(res.error), sentBefore: sent });
        break;
      }
      sent += res.data.sent;
      failed += res.data.failed;
      errors.push(...res.data.errors);
      total = res.data.total;
      setProgress({
        sent,
        failed,
        done: res.data.nextOffset,
        total: res.data.total,
      });
      if (res.data.done) {
        setSummary({ sent, failed, errors, total: res.data.total, stopped: false });
        toast.success(`Sent ${sent} test messages to ${address}.`);
        break;
      }
      offset = res.data.nextOffset;
    }
    setSending(false);
    setStopRequested(false);
  }

  const reasonSentence = failure
    ? failure.reason.charAt(0).toUpperCase() + failure.reason.slice(1)
    : "";
  const controlsDisabled = disabled || sending;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-xl font-semibold leading-[1.2]">Send a test batch</h3>
        <p className="text-sm text-muted-foreground">
          Send the personalized emails for the first few recipients to one
          address, so you can check them before the real send.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="test-address">Test address</Label>
        <Input
          id="test-address"
          type="email"
          value={to}
          disabled={controlsDisabled}
          onChange={(e) => {
            setTo(e.target.value);
            if (addressError) setAddressError(null);
          }}
        />
        {addressError ? (
          <p className="text-sm text-destructive">{addressError}</p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="test-size">Recipients to test</Label>
        <Select
          value={choice}
          onValueChange={setLimitChoice}
          disabled={controlsDisabled}
        >
          <SelectTrigger id="test-size" className="w-full sm:w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {limitOptions.map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n === 1 ? "First recipient only" : `First ${n} recipients`}
              </SelectItem>
            ))}
            <SelectItem value="all">{`All ${recipientCount} recipients`}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLargeSet ? (
        <div className="flex items-start gap-2 text-sm text-foreground">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            {`Sending ${batchCount} test messages will take roughly ${duration}. Leaving this page or closing the tab stops the test.`}
          </span>
        </div>
      ) : (
        <div className="flex items-start gap-2 text-sm text-muted-foreground">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span>
            {`This sends ${batchCount} ${batchCount === 1 ? "message" : "messages"} to ${address || "your test address"}, about ${duration}. Leaving this page stops the test.`}
          </span>
        </div>
      )}

      {sending && progress ? (
        <p className="text-sm text-muted-foreground">
          {`Sent ${progress.done} of ${progress.total}…`}
        </p>
      ) : null}

      {summary ? (
        summary.stopped ? (
          <div className="flex items-start gap-2 text-sm text-muted-foreground">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>
              {`Test stopped. Sent ${summary.sent} of ${summary.total}${summary.failed > 0 ? `, ${summary.failed} failed` : ""}.`}
            </span>
          </div>
        ) : summary.failed === 0 ? (
          <div className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="size-4 shrink-0" />
            <span>{`Sent ${summary.sent} test ${summary.sent === 1 ? "message" : "messages"} to ${address}.`}</span>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">
              {`Sent ${summary.sent} of ${summary.total}. ${summary.failed} couldn't be delivered — see the reasons below.`}
            </p>
            <ul className="flex flex-col gap-1">
              {summary.errors.map((line, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2 text-sm text-muted-foreground"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      ) : null}

      {failure ? (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>Test batch failed to send</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            <span>
              {failure.sentBefore
                ? `The test stopped after ${failure.sentBefore} ${failure.sentBefore === 1 ? "message" : "messages"}. ${reasonSentence}. Your template and settings are unchanged.`
                : `None of the test messages could be sent. ${reasonSentence}. Your template and settings are unchanged.`}
            </span>
            {failure.raw ? (
              <Collapsible>
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="ghost" size="sm">
                    <ChevronDown />
                    Show technical details
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <pre className="mt-2 overflow-x-auto rounded-lg bg-muted p-2.5 text-sm text-muted-foreground">
                    {failure.raw}
                  </pre>
                </CollapsibleContent>
              </Collapsible>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap justify-start gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={controlsDisabled || !addressValid}
          onClick={send}
        >
          {sending ? (
            <>
              <Loader2 className="animate-spin" />
              Sending…
            </>
          ) : (
            <>
              <Send />
              Send test batch
            </>
          )}
        </Button>
        {sending ? (
          <Button
            type="button"
            variant="destructive"
            disabled={stopRequested}
            onClick={stop}
          >
            <Square />
            {stopRequested ? "Stopping…" : "Stop"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
