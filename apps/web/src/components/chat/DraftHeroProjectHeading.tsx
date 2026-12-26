import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { DraftHeroHeadingLayout } from "./DraftHeroHeadingLayout";

const PROJECT_SLOT = "\uE000";

export function DraftHeroProjectHeading({
  children,
  projectName,
}: {
  children: ReactNode;
  projectName: string;
}) {
  const gt = useGT();
  // One sentence for translators; the layout places the project picker at the placeholder.
  // The flex gap stands in for the space before it; the suffix keeps its own leading space.
  const [before = "", after = ""] = gt`What should we build in ${{ project: PROJECT_SLOT }}?`.split(
    PROJECT_SLOT,
  );
  const buildIn = before.trim();
  const buildInSuffix = after.trimEnd();
  return (
    <DraftHeroHeadingLayout
      {...{ projectName, buildIn, buildInSuffix }}
      compactTitle={gt`What should we build?`}
    >
      {children}
    </DraftHeroHeadingLayout>
  );
}
