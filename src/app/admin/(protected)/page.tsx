import { ChangeMySiteLink } from "@/components/admin/assistant/change-my-site-link";
import { DecisionsBoardCard } from "@/components/admin/decisions/decisions-board-card";
import { StudioBoardWorkspace } from "@/components/admin/studio-board-workspace";
import { getStudioBoardPageData } from "@/lib/admin/studio-board";

export const metadata = {
  title: "Board · Sweet Fork Studio",
};

export default async function AdminStudioBoardPage() {
  const boardData = await getStudioBoardPageData();

  return (
    <>
      <DecisionsBoardCard />
      <ChangeMySiteLink />
      <StudioBoardWorkspace initialData={boardData} />
    </>
  );
}
