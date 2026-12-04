"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Square } from "lucide-react";

import { stopCampaign } from "@/lib/campaign/actions";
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
 * StopCampaignButton — stops a queued or running send after a confirm step. The
 * server flips the campaign to `stopped`; the worker sends at most the message
 * already in flight. Messages already sent stay sent; the rest stay unsent until
 * the user resumes the campaign (ResumeCampaignButton).
 *
 * SECURITY: the client only proposes `campaignId`; stopCampaign re-derives userId
 * server-side and owner-scopes the update.
 */
export function StopCampaignButton({ campaignId }: { campaignId: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState(false);

  async function onConfirm() {
    setStopping(true);
    const res = await stopCampaign({ campaignId }).catch(() => null);
    setStopping(false);
    setOpen(false);

    if (res?.ok) {
      toast.success("Send stopped. No more messages will go out.");
    } else if (res && !res.ok && res.error.kind === "not_active") {
      toast.info("This send had already finished.");
    } else {
      toast.error("We couldn't stop this send. Try again.");
      return;
    }
    router.refresh();
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!stopping) setOpen(next);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button type="button" variant="destructive">
          <Square />
          Stop sending
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Stop this send?</AlertDialogTitle>
          <AlertDialogDescription>
            Messages already sent stay sent. A message that is sending right now
            may still go out. The rest will not be sent unless you resume this
            send later from this page.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={stopping}>Keep sending</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={stopping}
            onClick={(e) => {
              e.preventDefault(); // close only after the action resolves
              void onConfirm();
            }}
          >
            {stopping ? (
              <>
                <Loader2 className="animate-spin" />
                Stopping…
              </>
            ) : (
              "Stop sending"
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
