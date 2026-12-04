"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, RotateCw } from "lucide-react";

import { resumeCampaign } from "@/lib/campaign/actions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

/**
 * ResumeCampaignButton — sends a finished, failed, or stopped campaign to the
 * recipients who did not get it: rows the SMTP server refused TEMPORARILY (4xx,
 * e.g. an hourly sending limit) and rows a stop left unsent. `unsentCount` is the
 * page's count of those rows (display only — the server recomputes the set).
 * Delivered, permanently failed, and interrupted rows are never re-sent.
 *
 * SECURITY: the client only proposes `campaignId`; resumeCampaign re-derives
 * userId server-side and owner-scopes the transaction.
 */
export function ResumeCampaignButton({
  campaignId,
  unsentCount,
}: {
  campaignId: number;
  unsentCount: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const label = `Send to ${unsentCount} unsent ${unsentCount === 1 ? "recipient" : "recipients"}`;

  async function onConfirm() {
    setWorking(true);
    const res = await resumeCampaign({ campaignId }).catch(() => null);
    setWorking(false);
    setOpen(false);

    if (res?.ok) {
      toast.success(`Sending resumed for ${res.data.toSend} recipients.`);
    } else if (res && !res.ok && res.error.kind === "nothing_to_send") {
      toast.info("There is nothing left to send for this campaign.");
    } else {
      toast.error("We couldn't resume this send. Try again.");
      return;
    }
    router.refresh();
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!working) setOpen(next);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button type="button">
          <RotateCw />
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`${label}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            This sends the email to recipients who have not received it: those your
            SMTP server refused temporarily (for example because of an hourly
            sending limit) and those left unsent by a stop. Nobody who already
            received it gets it again. If the server is still limiting you, the
            send pauses and resumes on its own.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={working}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={working}
            onClick={(e) => {
              e.preventDefault();
              void onConfirm();
            }}
          >
            {working ? (
              <>
                <Loader2 className="animate-spin" />
                Resuming…
              </>
            ) : (
              "Send"
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
