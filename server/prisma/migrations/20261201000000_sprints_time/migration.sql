-- AlterTable
ALTER TABLE "Folder" ADD COLUMN     "sprint" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "List" ADD COLUMN     "sprintEnd" TIMESTAMP(3),
ADD COLUMN     "sprintStart" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "TaskAssignee" ADD COLUMN     "estimate" INTEGER;

-- AlterTable
ALTER TABLE "TimeEntry" ADD COLUMN     "tags" TEXT NOT NULL DEFAULT '[]';

