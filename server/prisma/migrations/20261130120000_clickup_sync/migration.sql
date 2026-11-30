-- AlterTable
ALTER TABLE "Space" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "Folder" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "List" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "dueDateTime" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "startDateTime" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Comment" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "TimeEntry" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "CustomField" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "Doc" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "Goal" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "GoalTarget" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "ChatChannel" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "ImportJob" ADD COLUMN     "mode" TEXT NOT NULL DEFAULT 'new',
ADD COLUMN     "report" TEXT NOT NULL DEFAULT '[]';

-- CreateIndex
CREATE INDEX "Task_workspaceId_externalId_idx" ON "Task"("workspaceId", "externalId");


-- Completed tasks were hidden by default ("Closed" filter off). Show them, like ClickUp's Board.
UPDATE "View" SET "config" = replace("config", '"showClosed":false', '"showClosed":true');

-- Remember the ClickUp id of tasks imported before this column existed (taken from the
-- "imported" activity, whose url looks like https://app.clickup.com/t/<id>).
UPDATE "Task" t
SET "externalId" = substring(a."data" from '/t/([^"/]+)"')
FROM "Activity" a
WHERE a."taskId" = t."id" AND a."type" = 'imported' AND t."externalId" IS NULL;
