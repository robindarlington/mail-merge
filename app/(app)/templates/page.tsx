import { auth } from "@clerk/nextjs/server";
import Link from "next/link";

import { listRecipientSetsForUser, listTemplatesForUser } from "@/lib/data";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { TemplateLibrary } from "@/components/templates/template-library";

/**
 * /templates — every saved template in one place, grouped by the recipient list
 * it was written for. Before this page, a template could only be found by opening
 * its list. Each subject opens the template in compose (`/compose?template=<id>`);
 * the list name links to the list.
 *
 * Reads go through the owner-scoped DAL only (listTemplatesForUser /
 * listRecipientSetsForUser), so another tenant's templates never appear. Templates
 * with no list (saved before templates were list-scoped) or whose list is gone are
 * grouped under "Not linked to a list".
 */
export default async function TemplatesPage() {
  const { userId } = await auth();
  const [templates, sets] = userId
    ? await Promise.all([listTemplatesForUser(userId), listRecipientSetsForUser(userId)])
    : [[], []];

  // Group templates by list. Lists keep their newest-first order; templates are
  // already newest first from the DAL.
  const setIds = new Set(sets.map((set) => set.id));
  const groups = sets
    .map((set) => ({
      set,
      templates: templates.filter((t) => t.recipient_set_id === set.id),
    }))
    .filter((group) => group.templates.length > 0);
  const unlinked = templates.filter(
    (t) => t.recipient_set_id === null || !setIds.has(t.recipient_set_id),
  );

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-[28px] font-semibold leading-[1.2]">Templates</h1>
        <p className="text-sm text-muted-foreground">
          Every saved template, grouped by the list it was written for. Open one to
          edit it or send it from Compose.
        </p>
      </div>

      {templates.length === 0 ? (
        <Card className="py-12">
          <CardHeader className="items-center text-center">
            <CardTitle className="text-xl">No saved templates yet</CardTitle>
            <CardDescription className="text-base">
              Write an email in Compose and save it. It will show up here.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <Button asChild>
              <Link href="/compose">Go to compose</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {groups.map(({ set, templates: setTemplates }) => (
            <TemplateLibrary
              key={set.id}
              templates={setTemplates}
              title={
                <Link
                  href={`/lists/${set.id}`}
                  className="underline-offset-4 hover:underline"
                >
                  {set.label ?? set.filename}
                </Link>
              }
            />
          ))}
          {unlinked.length > 0 ? (
            <TemplateLibrary templates={unlinked} title="Not linked to a list" />
          ) : null}
        </>
      )}
    </div>
  );
}
